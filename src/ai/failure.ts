// AI 실패 → 사용자 문장. 명세: docs/spec/ai.md "실패 분류와 재시도"
// 사용자 문장에는 키, 호출 주소, 제공사 응답 본문을 넣지 않는다. 서버 로그에는 failureLogTag(종류·상태 코드·제공사 오류 코드)만 남긴다.
import type { AiFailureKind } from "./transport";

/**
 * retry: 다시 시도하면 될 수 있다(시간 초과, 일시 과부하 429·5xx, 연결 끊김, 형식 오류, 취소, 서버 재시작).
 * operator: 운영자 조치가 필요하다(인증 401·403, 키·설정 없음, 모델 없음 404, 사용 한도·결제, 그 밖의 4xx). 다시 시도를 권하지 않는다.
 * notice: 앱이 만든 안내 문장(체험 재생 불가, 처리량 재검사 등). 그대로 보인다.
 */
export type AiFailureAction = "retry" | "operator" | "notice";

export interface AiFailureNotice {
  action: AiFailureAction;
  message: string;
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
  cancel: "AI 실행이 취소되었습니다. 필요하면 다시 실행해 주세요.",
  operator: (status: number | null) => `AI 연결 설정에 문제가 있어 지금은 실행할 수 없습니다${status ? `(HTTP ${status})` : ""}. 운영자에게 알려 주세요.`,
  restart: "서버가 다시 시작되어 AI 실행이 중단되었습니다. 다시 시도해 주세요.",
  internal: "AI 실행 중 서버 내부 오류가 났습니다. 다시 시도해도 계속되면 운영자에게 알려 주세요.",
} as const;

/** 429지만 다시 보내도 풀리지 않는 제공사 오류 코드(사용 한도·결제). */
const QUOTA_CODES = new Set(["insufficient_quota"]);

/** 다시 보내면 풀릴 수 있는 HTTP 상태: 429(사용 한도·결제 소진 제외)와 5xx. 그 밖의 4xx는 다시 보내지 않는다. */
export function isTransientHttp(status: number, providerCode: string | null = null): boolean {
  if (status === 429) return !QUOTA_CODES.has(providerCode ?? "");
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
  const { code, type } = err as { code?: unknown; type?: unknown };
  for (const v of [code, type]) {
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
    case "http":
      if (status !== null && status >= 400 && status <= 499 && !isTransientHttp(status, f.providerCode ?? null)) {
        return { action: "operator", message: AI_FAILURE_MESSAGES.operator(status) };
      }
      return { action: "retry", message: AI_FAILURE_MESSAGES.busy(status) };
  }
}

/** 서버 로그용 꼬리표. 종류·상태 코드·제공사 오류 코드만(본문·키·주소 없음). */
export function failureLogTag(f: Pick<AiFailureFacts, "kind" | "status" | "providerCode">): string {
  return [f.kind, f.status ? `HTTP ${f.status}` : null, f.providerCode ?? null].filter(Boolean).join(" ");
}
