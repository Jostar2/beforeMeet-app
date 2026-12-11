// 브라우저에서 서버 API를 부르는 fetch 래퍼. 경로·응답 형태: docs/spec/architecture.md "API".
// 토큰은 Authorization: Bearer 헤더로만 보낸다(쿼리에 넣지 않는다).
import type { AssistantReply, AssistantRequest } from "@/domain/assistant";
import type { Command, CreateMeetingInput } from "@/domain/commands";
import type { ErrorCode } from "@/domain/errors";
import type { ArtifactKind, DivergenceCategory, PrecedentStatus } from "@/domain/types";
import type { PlanId, UsageEstimate } from "@/domain/plan";
import type { MeetingDraft, MeetingDraftInput, MeetingDraftEstimate } from "@/domain/meeting-draft";
import type { ClaudeAuthStatus, MeetingView, PrecedentDetail, PrecedentListItem, SettingsView, StageSetting } from "@/domain/view-types";

/** 서버 오류 코드 + 네트워크·응답 해석 실패(클라이언트에서만 생김). */
export type ApiErrorCode = ErrorCode | "network";

export class ApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    message: string,
    public readonly status: number,
    public readonly retryable?: boolean,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

/** 요청 취소(AbortController 또는 AI 실행 전 확인 창 취소)인지. */
export function isAbortError(err: unknown): boolean {
  return (err instanceof DOMException && err.name === "AbortError")
    || (err instanceof Error && err.name === "AbortError");
}

/** 화면에 보일 오류 문장. ApiError는 서버 문장 그대로, 그 밖은 일반 문장. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (isAbortError(e)) return "요청이 취소되었습니다.";
  return "알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도하세요.";
}

const STATUS_CODE: Record<number, ErrorCode> = {
  401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict", 422: "invalid", 429: "rate_limited", 502: "ai_failed",
};
const KNOWN_CODES = new Set<string>(["unauthorized", "forbidden", "not_found", "conflict", "invalid", "rate_limited", "ai_failed", "internal"]);

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

// ── 관리자 토큰 ────────────────────────────────────────
// 서버를 띄운 컴퓨터의 데이터 폴더에 있는 admin-token 파일 값. 회의 만들기·설정 쓰기에 x-admin-token으로 보낸다.
// 탭을 닫으면 잊도록 sessionStorage에 둔다. 서버가 BM_ADMIN=1로 떠 있으면(adminVia "local") 필요 없다.

export const ADMIN_TOKEN_KEY = "beforemeet.adminToken";
export const ADMIN_TOKEN_HEADER = "x-admin-token";

function adminStorage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
}

export function getAdminToken(): string | null {
  try { return adminStorage()?.getItem(ADMIN_TOKEN_KEY)?.trim() || null; } catch { return null; }
}

/** 값을 저장한다. 빈 값이나 null이면 지운다. */
export function setAdminToken(value: string | null): void {
  const s = adminStorage();
  if (!s) return;
  try {
    const v = value?.trim();
    if (v) s.setItem(ADMIN_TOKEN_KEY, v); else s.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    // 저장이 막히면 이번 요청에만 쓰지 못한다.
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT";
  token?: string;
  body?: unknown;
  signal?: AbortSignal;
  accept?: "json" | "text";
  /** 저장된 관리자 토큰이 있으면 x-admin-token으로 보낸다. */
  admin?: boolean;
}

async function request(path: string, options: RequestOptions = {}): Promise<unknown> {
  const headers: Record<string, string> = { Accept: options.accept === "text" ? "text/markdown, text/plain" : "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.admin) {
    const adminToken = getAdminToken();
    if (adminToken) headers[ADMIN_TOKEN_HEADER] = adminToken;
  }
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(path, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
      credentials: "same-origin",
      signal: options.signal,
    });
  } catch (e) {
    if (isAbortError(e)) throw e;
    throw new ApiError("network", "서버에 연결하지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.", 0);
  }

  const contentType = res.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");

  if (!res.ok) {
    const body: unknown = isJson ? await res.json().catch(() => null) : null;
    const err = isObject(body) && isObject(body.error) ? body.error : null;
    const code = typeof err?.code === "string" && KNOWN_CODES.has(err.code) ? (err.code as ErrorCode) : STATUS_CODE[res.status] ?? "internal";
    const message = typeof err?.message === "string" && err.message ? err.message : `서버가 요청을 처리하지 못했습니다(HTTP ${res.status}). 잠시 뒤 다시 시도하세요.`;
    const retryable = typeof err?.retryable === "boolean" ? err.retryable : undefined;
    throw new ApiError(code, message, res.status, retryable);
  }

  if (options.accept === "text") return res.text();
  if (!isJson) throw new ApiError("network", "서버 응답 형식이 맞지 않습니다.", res.status);
  const body: unknown = await res.json().catch(() => {
    throw new ApiError("network", "서버 응답을 읽지 못했습니다.", res.status);
  });
  // 200인데 {ok:false} 봉투가 오는 경우도 오류로 다룬다.
  if (isObject(body) && body.ok === false) {
    const err = isObject(body.error) ? body.error : {};
    const code = typeof err.code === "string" && KNOWN_CODES.has(err.code) ? (err.code as ErrorCode) : "internal";
    const retryable = typeof err.retryable === "boolean" ? err.retryable : undefined;
    throw new ApiError(code, typeof err.message === "string" ? err.message : "요청이 실패했습니다.", res.status, retryable);
  }
  return body;
}

/**
 * 성공 응답 `{ok:true, <key>: 값}`에서 값을 꺼낸다(src/server/http.ts의 ok()).
 * key가 없으면 ok를 뺀 나머지 객체를 돌려준다.
 */
function unwrap<T>(body: unknown, key?: string): T {
  if (!isObject(body)) throw new ApiError("network", "서버 응답 형식이 맞지 않습니다.", 200);
  if (key) {
    if (!(key in body)) throw new ApiError("network", "서버 응답 형식이 맞지 않습니다.", 200);
    return body[key] as T;
  }
  const rest: Json = { ...body };
  delete rest.ok;
  return rest as T;
}

// ── 회의 ────────────────────────────────────────────────

export interface CreatedMeetingResponse {
  meetingId: string;
  /** 공유용 초대코드(체험 회의는 null). */
  inviteCode?: string | null;
  /** 여는 사람 링크 토큰. 이 브라우저에 저장한다. */
  organizerToken: string | null;
  /** 참석자별 링크 토큰(여는 사람 포함). 링크는 이 응답에서 한 번만 받는다(뷰에는 없다). */
  participants: { participantId: string; name: string; roleLabel: string; isOrganizer: boolean; token: string }[];
}

/** 회의 만들기. 관리자만(BM_ADMIN=1 실행 또는 저장된 관리자 토큰). */
export async function createMeeting(input: CreateMeetingInput, signal?: AbortSignal): Promise<CreatedMeetingResponse> {
  return unwrap<CreatedMeetingResponse>(await request("/api/meetings", { method: "POST", body: input, signal, admin: true }));
}

/** 여는 사람이 현재 회의의 공유 산출물 백업 JSON을 내보낸다. */
export async function exportMeetingJson(token: string, signal?: AbortSignal): Promise<unknown> {
  return unwrap<unknown>(await request("/api/meetings/export", { token, signal }), "bundle");
}

/** 내보낸 회의 JSON 번들을 검증해 복원한다(관리자 권한). */
export async function importMeetingJson(bundle: unknown, signal?: AbortSignal): Promise<CreatedMeetingResponse> {
  return unwrap<CreatedMeetingResponse>(await request("/api/meetings/import", { method: "POST", body: bundle, signal, admin: true }));
}

// ── 혼자 체험 ───────────────────────────────────────────

/** GET /api/demo: 혼자 체험을 켰는지(BM_DEMO=0이면 false). 인증 없음. */
export async function getDemoStatus(signal?: AbortSignal): Promise<boolean> {
  return unwrap<boolean>(await request("/api/demo", { signal }), "enabled") === true;
}

export interface CreatedDemoResponse {
  meetingId: string;
  /** 방문자 링크 토큰(합성 참석자 링크는 없다). 이 브라우저에 저장한다. */
  token: string;
  /** "/p/<token>" */
  path: string;
}

/** POST /api/demo: 체험 회의를 하나 만든다. 꺼짐 404, 생성 한도 429(서버 문장 그대로 던진다). */
export async function createDemo(signal?: AbortSignal): Promise<CreatedDemoResponse> {
  const body = unwrap<Partial<CreatedDemoResponse>>(await request("/api/demo", { method: "POST", body: {}, signal }));
  if (typeof body.token !== "string" || typeof body.meetingId !== "string" || typeof body.path !== "string") {
    throw new ApiError("network", "서버 응답 형식이 맞지 않습니다.", 200);
  }
  return { meetingId: body.meetingId, token: body.token, path: body.path };
}

export async function getView(token: string, signal?: AbortSignal): Promise<MeetingView> {
  return unwrap<MeetingView>(await request("/api/view", { token, signal }), "view");
}

export interface CommandResponse<R = unknown> {
  view: MeetingView;
  result: R;
}

/** 명령 하나를 보낸다. 성공하면 서버가 새로 계산한 view와 result. 실패하면 ApiError(code, message). */
export async function sendCommand<R = unknown>(token: string, command: Command, signal?: AbortSignal): Promise<CommandResponse<R>> {
  const body = await request("/api/command", { method: "POST", token, body: command, signal });
  if (!isObject(body) || !isObject(body.view)) throw new ApiError("network", "서버 응답 형식이 맞지 않습니다.", 200);
  return { view: body.view as unknown as MeetingView, result: (body.result ?? null) as R };
}

/** AI 명령을 실행하지 않고 처리량 예상을 받는다(POST /api/estimate). 한도에 막히면 blocked에 이유가 온다. */
export async function estimateCommand(token: string, command: Command, signal?: AbortSignal): Promise<UsageEstimate> {
  return unwrap<UsageEstimate>(await request("/api/estimate", { method: "POST", token, body: command, signal }), "estimate");
}

/** 우측 패널 AI 회의 도우미 챗봇에 질문한다(POST /api/assistant). */
export async function askAssistant(token: string, input: AssistantRequest, signal?: AbortSignal): Promise<AssistantReply> {
  return unwrap<AssistantReply>(await request("/api/assistant", { method: "POST", token, body: input, signal }), "reply");
}

// ── 판례집 ──────────────────────────────────────────────

export interface CasebookFilters {
  status?: PrecedentStatus | "all"; // 서버 기본 "active"(유효)
  category?: DivergenceCategory;
  /** 역할. 서버 쿼리에 role이 없어 받은 목록을 여기서 거른다(PrecedentListItem.roles). */
  role?: string;
  q?: string;
}

/** 서버가 받는 쿼리(status, category, q)만 만든다. */
export function casebookQuery(filters: CasebookFilters = {}): string {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.category) params.set("category", filters.category);
  if (filters.q?.trim()) params.set("q", filters.q.trim());
  const s = params.toString();
  return s ? `?${s}` : "";
}

/** 역할 필터. 대소문자·앞뒤 공백 무시, 정확히 같은 역할명만. 순수 함수. */
export function filterByRole(items: PrecedentListItem[], role: string | undefined): PrecedentListItem[] {
  const r = role?.trim().toLowerCase();
  if (!r) return items;
  return items.filter((p) => p.roles.some((x) => x.trim().toLowerCase() === r) || p.owner.roleLabel.trim().toLowerCase() === r);
}

export async function getCasebook(token: string, filters: CasebookFilters = {}, signal?: AbortSignal): Promise<PrecedentListItem[]> {
  const items = unwrap<PrecedentListItem[]>(await request(`/api/casebook${casebookQuery(filters)}`, { token, signal }), "items");
  return filterByRole(items, filters.role);
}

export async function getPrecedent(token: string, code: string, signal?: AbortSignal): Promise<PrecedentDetail> {
  return unwrap<PrecedentDetail>(await request(`/api/casebook/${encodeURIComponent(code)}`, { token, signal }), "detail");
}

/** 판례 Markdown 내보내기. 링크 대신 Bearer로 받아 내려받기를 만든다. */
export async function getPrecedentMarkdown(token: string, code: string, signal?: AbortSignal): Promise<string> {
  return (await request(`/api/casebook/${encodeURIComponent(code)}?format=md`, { token, signal, accept: "text" })) as string;
}

export interface ImportedPrecedentItem {
  id: string;
  code: string;
  statement: string;
  linkedToMeetingId: string | null;
}

/** 판례 JSON 가져오기. 여는 사람 토큰이 있으면 해당 회의에 자동 연결한다. */
export async function importPrecedentJson(payload: unknown, token?: string, signal?: AbortSignal): Promise<ImportedPrecedentItem[]> {
  return unwrap<ImportedPrecedentItem[]>(await request("/api/casebook/import", { method: "POST", body: payload, token, admin: true, signal }), "imported");
}

// ── 설정 ────────────────────────────────────────────────

export async function getSettings(signal?: AbortSignal): Promise<SettingsView> {
  return unwrap<SettingsView>(await request("/api/settings", { signal, admin: true }), "settings");
}

export async function estimateMeetingDraft(input: MeetingDraftInput): Promise<MeetingDraftEstimate> {
  return unwrap<MeetingDraftEstimate>(await request("/api/meeting-draft", { method: "POST", admin: true, body: { ...input, action: "estimate" } }), "estimate");
}

export async function generateMeetingDraft(input: MeetingDraftInput, estimate: MeetingDraftEstimate): Promise<MeetingDraft> {
  return unwrap<MeetingDraft>(await request("/api/meeting-draft", { method: "POST", admin: true,
    body: { ...input, action: "generate", expectedInputHash: estimate.inputHash, requestId: estimate.requestId } }), "draft");
}

export async function putSettings(change: { stages?: StageSetting[]; plan?: PlanId }, signal?: AbortSignal): Promise<SettingsView> {
  return unwrap<SettingsView>(await request("/api/settings", { method: "PUT", body: change, signal, admin: true }), "settings");
}

export type { ClaudeAuthStatus };

/** 연결 시험(POST /api/settings/test 응답의 status). 기본은 Claude 구독 CLI, provider가 있으면 API 키 설정 여부. 연결 실패도 ok:false로 온다. */
export async function testClaudeAuth(signal?: AbortSignal): Promise<ClaudeAuthStatus> {
  const v = unwrap<unknown>(await request("/api/settings/test", { method: "POST", signal, admin: true }), "status");
  const p = isObject(v) ? v : {};
  return {
    ...(p.provider === "anthropic" || p.provider === "openai" ? { provider: p.provider } : {}),
    ok: p.ok === true,
    loggedIn: p.loggedIn === true,
    authMethod: typeof p.authMethod === "string" ? p.authMethod : null,
    subscriptionType: typeof p.subscriptionType === "string" ? p.subscriptionType : null,
    planTier: typeof p.planTier === "string" ? p.planTier : null,
    email: typeof p.email === "string" ? p.email : null,
    latencyMs: typeof p.latencyMs === "number" ? p.latencyMs : null,
    error: typeof p.error === "string" ? p.error : null,
  };
}

/** Slack 연동 상태. 비밀값은 서버가 내려주지 않는다(호스트·존재 여부만). */
export interface SlackStatusView {
  configured: boolean;
  webhookHost: string | null;
  hasBotToken: boolean;
  hasSigningSecret: boolean;
}

export interface SlackTestResult {
  sent: boolean;
  error: string | null;
}

function toSlackStatus(v: unknown): SlackStatusView {
  const s = isObject(v) ? v : {};
  return {
    configured: s.configured === true,
    webhookHost: typeof s.webhookHost === "string" ? s.webhookHost : null,
    hasBotToken: s.hasBotToken === true,
    hasSigningSecret: s.hasSigningSecret === true,
  };
}

/** 특정 회의에 수집 창 알림을 지금 바로 보낸다(관리자). */
export async function sendNowNotify(meetingId: string, signal?: AbortSignal): Promise<{ sent: number; error: string | null }> {
  const body = await request("/api/notify", { method: "POST", body: { meetingId }, signal, admin: true });
  const b = isObject(body) ? body : {};
  return {
    sent: typeof b.sent === "number" ? b.sent : 0,
    error: typeof b.error === "string" ? b.error : null,
  };
}

export async function getSlack(signal?: AbortSignal): Promise<SlackStatusView> {
  return toSlackStatus(unwrap<unknown>(await request("/api/slack", { signal, admin: true }), "slack"));
}

export async function putSlack(
  patch: { webhookUrl?: string | null; botToken?: string | null; signingSecret?: string | null },
  signal?: AbortSignal,
): Promise<SlackStatusView> {
  return toSlackStatus(unwrap<unknown>(await request("/api/slack", { method: "PUT", body: patch, signal, admin: true }), "slack"));
}

/**
 * 연결 시험(POST /api/slack). 응답은 `{ slack, sent, error, ok }`이므로
 * `sent`는 boolean이고 `error`는 최상위에 있다(중첩 객체가 아니다).
 */
export async function testSlack(signal?: AbortSignal): Promise<{ slack: SlackStatusView; result: SlackTestResult }> {
  const body = await request("/api/slack", { method: "POST", signal, admin: true });
  const slack = toSlackStatus(unwrap<unknown>(body, "slack"));
  const raw = isObject(body) ? body : {};
  return {
    slack,
    result: {
      sent: raw.sent === true,
      error: typeof raw.error === "string" ? raw.error : null,
    },
  };
}

// ── 초대코드 합류 ───────────────────────────────────────

export interface JoinPreviewResponse {
  code: string;
  meeting: {
    title: string;
    goal: string | null;
    nonGoals: string | null;
    successCriteria: string | null;
    scheduledAt: string | null;
    organizerName: string | null;
    githubRepo: string | null;
  };
  agenda: { question: string }[];
  participantCount: number;
  plan: {
    label: string;
    maxParticipants: number | null;
    limitReached: boolean;
  };
}

export interface JoinedParticipantResponse {
  token: string;
  participantId: string;
  meetingId: string;
  title: string;
  roleLabel: string;
}

export async function getJoinPreview(code: string, signal?: AbortSignal): Promise<JoinPreviewResponse> {
  return unwrap<JoinPreviewResponse>(await request(`/api/join?code=${encodeURIComponent(code.trim())}`, { signal }));
}

export async function joinByInviteCode(
  input: { code: string; name: string; roleLabel: string },
  signal?: AbortSignal,
): Promise<JoinedParticipantResponse> {
  return unwrap<JoinedParticipantResponse>(await request("/api/join", { method: "POST", body: input, signal }));
}

// ── GitHub 연동 (폴더 불러오기 · 후속 작업 PR · 설정) ──────

export interface GithubStatusView {
  configured: boolean;
  via: "settings" | "env" | null;
  defaultRepo: string | null;
}

export interface GithubImportResponse {
  repo: string;
  branch: string;
  files: { name: string; content: string; kind: ArtifactKind }[];
  excluded: { path: string; reason: string }[];
}

export type GithubPrResponse =
  | {
    mode: "api";
    prUrl: string;
    prNumber: number;
    branchName: string;
    filePath: string;
    actionReflected: boolean;
  }
  | {
    mode: "web-fallback";
    prUrl: null;
    webUrl: string;
    filePath: string;
    fileContent: string;
    title: string;
    body: string;
    reason: string;
  };

export async function importGithubFolder(
  input: { repo: string; path?: string; branch?: string },
  options?: { token?: string; admin?: boolean; signal?: AbortSignal },
): Promise<GithubImportResponse> {
  return unwrap<GithubImportResponse>(
    await request("/api/github/import", {
      method: "POST",
      body: input,
      token: options?.token,
      admin: options?.admin,
      signal: options?.signal,
    }),
  );
}

export async function createGithubPr(
  token: string,
  input: {
    precedentCode: string;
    actionId?: string | null;
    repo?: string | null;
    baseBranch?: string | null;
    docsPath?: string | null;
    title?: string | null;
    body?: string | null;
  },
  signal?: AbortSignal,
): Promise<GithubPrResponse> {
  return unwrap<GithubPrResponse>(await request("/api/github/pr", { method: "POST", token, body: input, signal }));
}

export async function saveGithubSettings(
  patch: { token?: string | null; defaultRepo?: string | null },
  signal?: AbortSignal,
): Promise<GithubStatusView> {
  return unwrap<GithubStatusView>(await request("/api/settings/github", { method: "PUT", body: patch, signal, admin: true }), "github");
}

export async function testGithubSettings(token?: string | null, signal?: AbortSignal): Promise<{ login: string | null }> {
  return unwrap<{ login: string | null }>(await request("/api/settings/github", { method: "POST", body: token ? { token } : {}, signal, admin: true }));
}
