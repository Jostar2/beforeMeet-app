// AI 실패 → 사용자 문장. 명세: docs/spec/ai.md "실패 분류와 재시도"
// 사용자 문장에는 키, 호출 주소, 제공사 응답 본문을 넣지 않는다. 서버 로그에는 failureLogTag(종류·상태 코드·제공사 오류 코드)만 남긴다.
import { DomainError } from "@/domain/errors";
import type { AiFailureKind } from "./transport";

/**
 * retry: 다시 시도하면 될 수 있다(시간 초과, 408·409, 일시 과부하 429·5xx, 연결 실패, 형식 오류, 취소, 서버 재시작).
 * input: 입력 때문에 실패했다(413, 컨텍스트 길이 초과·콘텐츠 정책 400). 자료를 줄이거나 나눠 다시 시도하게 한다.
 * operator: 운영자 조치가 필요하다(인증 401·403, 키·설정 없음, 모델 없음 404, 사용 한도·결제·계정 비활성, 코드로 구분할 수 없는 그 밖의 4xx).
 *   다시 시도를 권하지 않는다.
 * notice: 앱이 만든 안내 문장(체험 재생 불가, 처리량 재검사 등). 그대로 보인다.
 */
export type AiFailureAction = "retry" | "input" | "operator" | "notice";

export interface AiFailureNotice {
  action: AiFailureAction;
  message: string;
}

/**
 * 화면에 "다시 시도"를 둘지. 운영자 조치가 필요한 실패만 false다(입력 문제는 자료를 줄여 다시 시도한다).
 * 실행 기록 뷰(retryable)와 회의 초안 실패 응답(error.retryable)이 쓴다. 문장이 이미 말하는 것보다 많은 정보를 담지 않는다.
 */
export const isRetryable = (action: AiFailureAction): boolean => action !== "operator";

/** 회의 초안 AI 실패. HTTP 응답에 error.retryable을 함께 싣는다(src/server/http.ts toErrorResponse). */
export class AiFailedError extends DomainError {
  constructor(message: string, public readonly retryable: boolean) {
    super("ai_failed", message);
  }
}

/** 서버 전체 동시 실행 상한에 걸렸을 때(src/server/limits.ts AI_LIMITS.concurrentPerServer). */
export const AI_BUSY_MESSAGE = "지금 AI 요청이 많습니다. 잠시 뒤 다시 시도해 주세요.";

export const AI_FAILURE_MESSAGES = {
  timeout: "AI 응답이 제한 시간 안에 오지 않았습니다. 잠시 뒤 다시 시도해 주세요.",
  busy: (status: number | null) => `AI 서비스가 일시적으로 요청을 처리하지 못했습니다${status ? `(HTTP ${status})` : ""}. 잠시 뒤 다시 시도해 주세요.`,
  network: "AI 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.",
  stream: "AI 응답이 중간에 끊겼습니다. 다시 시도해 주세요.",
  format: "AI 응답 형식이 맞지 않아 결과를 저장하지 못했습니다. 다시 시도해 주세요.",
  model: "AI가 이 요청을 끝내지 못했습니다. 다시 시도해 주세요. 계속되면 운영자에게 알려 주세요.",
  cancel: "AI 실행이 취소되었습니다. 필요하면 다시 시도해 주세요.",
  input: "입력이 너무 길거나 AI가 처리할 수 없는 내용이 있어 실행하지 못했습니다. 자료를 줄이거나 나눠서 다시 시도해 주세요.",
  operator: (status: number | null) => `AI 연결 설정에 문제가 있어 지금은 실행할 수 없습니다${status ? `(HTTP ${status})` : ""}. 운영자에게 알려 주세요.`,
  /** Claude 구독 사용 한도 소진. 한도가 풀리기 전에는 다시 보내도 같은 실패라 운영자 조치로 둔다. */
  usageLimit: "AI 사용 한도에 도달해 지금은 실행할 수 없습니다. 한도가 초기화될 때까지 기다리거나 운영자에게 알려 주세요.",
  restart: "서버가 다시 시작되어 AI 실행이 중단되었습니다. 다시 시도해 주세요.",
  internal: "AI 실행 중 서버 내부 오류가 났습니다. 다시 시도해도 계속되면 운영자에게 알려 주세요.",
} as const;

/**
 * Claude 구독 CLI 오류 문장을 분류해 붙이는 앱 쪽 코드. CLI는 HTTP 응답 본문을 주지 않으므로 문장을 분류에만 쓰고,
 * 로그·오류 객체에는 이 코드만 남긴다(src/ai/transport.ts ClaudeCliTransport).
 */
export const CLI_FAILURE_CODES = {
  /** 구독 사용 한도 소진(5시간·주간 한도 등). 운영자 조치. */
  usageLimit: "cli_usage_limit",
  /** 429·속도 제한. 일시 과부하로 다시 시도. */
  rateLimit: "cli_rate_limit",
  /** 529·overloaded. 일시 과부하로 다시 시도. */
  overloaded: "cli_overloaded",
} as const;

/** 429로 오지만 다시 보내도 풀리지 않는 제공사 오류 코드(사용 한도·결제·계정 비활성). 운영자 조치로 분류한다. */
const ACCOUNT_CODES = new Set<string>(["insufficient_quota", "billing_not_active", "billing_hard_limit_reached", "account_deactivated", "billing_error", CLI_FAILURE_CODES.usageLimit]);

/** 입력 때문에 나는 400의 제공사 오류 코드(컨텍스트 길이 초과·콘텐츠 정책·요청 크기). */
const INPUT_CODES = new Set(["context_length_exceeded", "string_above_max_length", "content_policy_violation", "content_filter", "request_too_large"]);

/** 전송이 다시 보낼 HTTP 상태: 429(사용 한도·결제·계정 코드 제외)와 5xx. 그 밖의 4xx는 다시 보내지 않는다. */
export function isTransientHttp(status: number, providerCode: string | null = null): boolean {
  if (status === 429) return !ACCOUNT_CODES.has(providerCode ?? "");
  return status >= 500 && status <= 599;
}

/** 제공사 오류 본문에서 짧은 오류 코드만 꺼낸다(예: invalid_api_key, insufficient_quota, model_not_found). 본문 문장은 버린다. */
export function providerErrorCode(raw: unknown): string | null {
  let body = raw;
  if (typeof raw === "string") {
    try {
      body = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const err = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
  if (!err || typeof err !== "object") return null;
  const { code, type, details } = err as { code?: unknown; type?: unknown; details?: unknown };
  const detailCode = details && typeof details === "object"
    ? ((details as { error_code?: unknown; code?: unknown }).error_code ?? (details as { code?: unknown }).code)
    : null;
  for (const v of [detailCode, code, type]) {
    if (typeof v === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(v)) return v;
  }
  return null;
}

export interface AiFailureFacts {
  kind: AiFailureKind;
  status?: number | null;
  providerCode?: string | null;
  /** kind "app"일 때만 쓰는 앱 문장. */
  message?: string;
}

/** 실패 분류 → 사용자 문장과 다시 시도 권유 여부. 본인 전용 실행과 공유 실행이 같은 문장을 쓴다. */
export function describeAiFailure(f: AiFailureFacts): AiFailureNotice {
  const status = f.status ?? null;
  switch (f.kind) {
    case "timeout": return { action: "retry", message: AI_FAILURE_MESSAGES.timeout };
    case "network": return { action: "retry", message: AI_FAILURE_MESSAGES.network };
    case "stream": return { action: "retry", message: AI_FAILURE_MESSAGES.stream };
    case "format": return { action: "retry", message: AI_FAILURE_MESSAGES.format };
    case "model": return { action: "retry", message: AI_FAILURE_MESSAGES.model };
    case "cancel": return { action: "retry", message: AI_FAILURE_MESSAGES.cancel };
    case "config": return { action: "operator", message: AI_FAILURE_MESSAGES.operator(null) };
    case "app": return { action: "notice", message: f.message ?? AI_FAILURE_MESSAGES.internal };
    case "http": {
      const code = f.providerCode ?? null;
      if (code === CLI_FAILURE_CODES.usageLimit) return { action: "operator", message: AI_FAILURE_MESSAGES.usageLimit };
      if (status === null || status < 400 || status > 499 || status === 408 || status === 409 || isTransientHttp(status, code)) {
        return { action: "retry", message: AI_FAILURE_MESSAGES.busy(status) };
      }
      if (status === 413 || INPUT_CODES.has(code ?? "")) return { action: "input", message: AI_FAILURE_MESSAGES.input };
      return { action: "operator", message: AI_FAILURE_MESSAGES.operator(status) };
    }
  }
}

export interface CliFailureClass {
  kind: AiFailureKind;
  status: number | null;
  providerCode: string | null;
}

// 구독 CLI는 자식 환경에서 API 키를 지우므로 "Invalid API key · Please run /login"도 구독 로그인 문제다.
const CLI_AUTH_RE = /not logged in|auth login|\/login\b|unauthorized|authentication|invalid api key|oauth token/i;
const CLI_INPUT_RE = /prompt is too long|context length|context window|too many tokens|input is too long/i;
const CLI_RATE_RE = /rate[ _-]?limit|\b429\b|too many requests/i;
const CLI_OVERLOAD_RE = /\b529\b|overloaded/i;

/** 구독 사용 한도 문장. "rate limit reached"는 속도 제한이라 여기서 뺀다. */
function isCliUsageLimit(text: string): boolean {
  if (/usage limit|hit your (?:usage )?limit|out of extra usage|credit balance is too low/i.test(text)) return true;
  return /limit reached/i.test(text) && !/rate[ _-]?limit/i.test(text);
}

/**
 * Claude 구독 CLI의 실패 문장(is_error 결과·stderr) → 실패 분류. 문장은 여기서 분류에만 쓰고 버린다.
 * 화면 문장은 이 분류로 describeAiFailure가 만든다(원문·키를 넣지 않는다).
 * - 로그인·인증 → config(운영자 조치)
 * - 프롬프트 길이·컨텍스트 초과 → http 400 context_length_exceeded(입력 문제: 자료를 줄여 다시 시도)
 * - 구독 사용 한도 → http 429 cli_usage_limit(운영자 조치, 한도 안내)
 * - 429·속도 제한 → http 429 cli_rate_limit(일시 과부하: 다시 시도)
 * - 529·overloaded → http 529 cli_overloaded(일시 과부하: 다시 시도)
 * - 그 밖 → model(다시 시도, 계속되면 운영자에게)
 */
export function classifyCliFailure(text: string): CliFailureClass {
  if (CLI_AUTH_RE.test(text)) return { kind: "config", status: null, providerCode: null };
  if (CLI_INPUT_RE.test(text)) return { kind: "http", status: 400, providerCode: "context_length_exceeded" };
  if (isCliUsageLimit(text)) return { kind: "http", status: 429, providerCode: CLI_FAILURE_CODES.usageLimit };
  if (CLI_RATE_RE.test(text)) return { kind: "http", status: 429, providerCode: CLI_FAILURE_CODES.rateLimit };
  if (CLI_OVERLOAD_RE.test(text)) return { kind: "http", status: 529, providerCode: CLI_FAILURE_CODES.overloaded };
  return { kind: "model", status: null, providerCode: null };
}

/** 서버 로그용 꼬리표. 종류·상태 코드·제공사 오류 코드만(본문·키·주소 없음). */
export function failureLogTag(f: Pick<AiFailureFacts, "kind" | "status" | "providerCode">): string {
  return [f.kind, f.status ? `HTTP ${f.status}` : null, f.providerCode ?? null].filter(Boolean).join(" ");
}
