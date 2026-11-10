// Slack 연동 설정·전송·요청 검증. 담당: 알림. 명세: 재설계/설계/아키텍처.md 5.1, 화면설계.md "Slack 화면".
// 원칙: 무료 플랜에서 동작해야 하므로 Workflow Builder를 쓰지 않는다(Block Kit + Webhook + Interactions만).
// 비밀값(Webhook URL·Bot Token·Signing Secret)은 뷰·로그·오류 문장에 절대 내보내지 않는다.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Db } from "./db";
import { invalid } from "@/domain/errors";
import { getSetting, setSetting } from "./repo";
import type { SlackMessage } from "@/domain/slack-blocks";

const SLACK_KEY = "slack";

export interface SlackSettings {
  /** Incoming Webhook URL. 없으면 null. */
  webhookUrl: string | null;
  /** Bot User OAuth Token (chat:write, im:write). 없으면 null. */
  botToken: string | null;
  /** Interactions 요청 서명 검증 키. 없으면 null. */
  signingSecret: string | null;
}

const EMPTY: SlackSettings = { webhookUrl: null, botToken: null, signingSecret: null };

const WEBHOOK_PREFIX = "https://hooks.slack.com/";
const BOT_TOKEN_PREFIX = "xoxb-";
const SIGNING_SECRET = /^[0-9a-f]{32}$/;

/** 저장된 설정. 값이 깨졌으면 그 항목만 null로 본다. */
export function getSlackSettings(db: Db): SlackSettings {
  const raw = getSetting(db, SLACK_KEY);
  if (!raw) return EMPTY;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof SlackSettings, unknown>>;
    return {
      webhookUrl: typeof parsed.webhookUrl === "string" && parsed.webhookUrl.startsWith(WEBHOOK_PREFIX) ? parsed.webhookUrl : null,
      botToken: typeof parsed.botToken === "string" && parsed.botToken.startsWith(BOT_TOKEN_PREFIX) ? parsed.botToken : null,
      signingSecret: typeof parsed.signingSecret === "string" && SIGNING_SECRET.test(parsed.signingSecret) ? parsed.signingSecret : null,
    };
  } catch {
    return EMPTY;
  }
}

/** 화면에 보여 줄 안전한 요약. 비밀값은 절대 넣지 않는다. */
export interface SlackStatus {
  configured: boolean;
  /** Webhook 호스트만(경로·토큰 제외). 예: "hooks.slack.com" */
  webhookHost: string | null;
  hasBotToken: boolean;
  hasSigningSecret: boolean;
}

export function slackStatus(db: Db): SlackStatus {
  const s = getSlackSettings(db);
  let host: string | null = null;
  if (s.webhookUrl) {
    try { host = new URL(s.webhookUrl).host; } catch { host = null; }
  }
  return {
    configured: Boolean(s.webhookUrl || s.botToken),
    webhookHost: host,
    hasBotToken: s.botToken !== null,
    hasSigningSecret: s.signingSecret !== null,
  };
}

/**
 * 설정 저장. 넘긴 항목만 바꾸고 나머지는 그대로 둔다.
 * `null`을 명시적으로 넘기면 그 값을 지운다(연동 해제). 넘기지 않은 항목은 건드리지 않는다.
 */
export function setSlackSettings(db: Db, patch: Partial<SlackSettings>): void {
  const current = getSlackSettings(db);
  const next: SlackSettings = { ...current };

  if ("webhookUrl" in patch) {
    const v = patch.webhookUrl;
    if (v !== null && (typeof v !== "string" || !v.startsWith(WEBHOOK_PREFIX))) {
      throw invalid("Incoming Webhook URL은 https://hooks.slack.com/ 로 시작해야 합니다.");
    }
    next.webhookUrl = v;
  }
  if ("botToken" in patch) {
    const v = patch.botToken;
    if (v !== null && (typeof v !== "string" || !v.startsWith(BOT_TOKEN_PREFIX))) {
      throw invalid("Bot Token은 xoxb- 로 시작해야 합니다.");
    }
    next.botToken = v;
  }
  if ("signingSecret" in patch) {
    const v = patch.signingSecret;
    if (v !== null && (typeof v !== "string" || !SIGNING_SECRET.test(v))) {
      throw invalid("Signing Secret은 32자리 16진수여야 합니다. Slack 앱 설정의 Basic Information에서 확인하세요.");
    }
    next.signingSecret = v;
  }

  setSetting(db, SLACK_KEY, JSON.stringify(next));
}

/** Slack 전송 실패. 메시지에 URL·토큰을 넣지 않는다. */
export class SlackError extends Error {
  constructor(message: string, public readonly status: number | null = null) {
    super(message);
    this.name = "SlackError";
  }
}

export interface SlackSendResult {
  ok: boolean;
  /** 실패 사유(사용자 문장). 성공이면 null. */
  error: string | null;
}

/**
 * Incoming Webhook으로 보낸다. 채널은 Webhook이 정한다(우리가 채널을 고르지 않는다).
 * fetch는 테스트가 주입한다.
 */
export async function sendWebhook(
  settings: Pick<SlackSettings, "webhookUrl">,
  message: SlackMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<SlackSendResult> {
  if (!settings.webhookUrl) return { ok: false, error: "Slack Webhook이 설정되지 않았습니다." };
  try {
    const res = await fetchImpl(settings.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: message.text, blocks: message.blocks }),
    });
    if (!res.ok) {
      return { ok: false, error: `Slack이 요청을 거부했습니다(HTTP ${res.status}). Webhook URL을 확인하세요.` };
    }
    return { ok: true, error: null };
  } catch {
    return { ok: false, error: "Slack에 연결하지 못했습니다. 네트워크를 확인하세요." };
  }
}

/**
 * Bot Token으로 views.open을 호출한다.
 * triggerId는 block_actions 페이로드의 trigger_id(3초 유효).
 */
export async function openView(
  settings: Pick<SlackSettings, "botToken">,
  triggerId: string,
  view: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<SlackSendResult> {
  if (!settings.botToken) return { ok: false, error: "Bot Token이 설정되지 않았습니다." };
  try {
    const res = await fetchImpl("https://slack.com/api/views.open", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8", Authorization: `Bearer ${settings.botToken}` },
      body: JSON.stringify({ trigger_id: triggerId, view }),
    });
    const json = await res.json() as { ok: boolean; error?: string };
    if (!json.ok) return { ok: false, error: `views.open 실패: ${json.error ?? "알 수 없는 오류"}` };
    return { ok: true, error: null };
  } catch {
    return { ok: false, error: "Slack에 연결하지 못했습니다." };
  }
}

/**
 * Bot Token으로 views.update를 호출한다(모달 안 "다음 안건" 흐름).
 * viewId는 view_submission 페이로드의 view.id.
 */
export async function updateView(
  settings: Pick<SlackSettings, "botToken">,
  viewId: string,
  view: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<SlackSendResult> {
  if (!settings.botToken) return { ok: false, error: "Bot Token이 설정되지 않았습니다." };
  try {
    const res = await fetchImpl("https://slack.com/api/views.update", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8", Authorization: `Bearer ${settings.botToken}` },
      body: JSON.stringify({ view_id: viewId, view }),
    });
    const json = await res.json() as { ok: boolean; error?: string };
    if (!json.ok) return { ok: false, error: `views.update 실패: ${json.error ?? "알 수 없는 오류"}` };
    return { ok: true, error: null };
  } catch {
    return { ok: false, error: "Slack에 연결하지 못했습니다." };
  }
}

/**
 * Slack 요청 서명 검증(v0). `v0:{timestamp}:{body}`의 HMAC-SHA256을 hex로 비교한다.
 * 재전송 공격을 막으려고 5분이 지난 요청은 거부한다.
 */
export function verifySlackSignature(input: {
  signingSecret: string;
  timestamp: string;
  signature: string;
  body: string;
  nowSeconds: number;
  toleranceSeconds?: number;
}): boolean {
  const tolerance = input.toleranceSeconds ?? 300;
  const ts = Number(input.timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(input.nowSeconds - ts) > tolerance) return false;

  const expected = "v0=" + createHmac("sha256", input.signingSecret)
    .update(`v0:${input.timestamp}:${input.body}`)
    .digest("hex");

  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(input.signature, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
