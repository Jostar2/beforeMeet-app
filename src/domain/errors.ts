export type ErrorCode = "unauthorized" | "forbidden" | "not_found" | "conflict" | "invalid" | "rate_limited" | "ai_failed" | "internal";

export const HTTP_STATUS: Record<ErrorCode, number> = {
  unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409, invalid: 422, rate_limited: 429, ai_failed: 502, internal: 500,
};

/** 사용자에게 그대로 보여 줄 수 있는 한국어 메시지를 가진 오류. */
export class DomainError extends Error {
  constructor(public readonly code: ErrorCode, message: string) {
    super(message);
    this.name = "DomainError";
  }
}

export const forbidden = (message = "이 작업을 할 권한이 없습니다.") => new DomainError("forbidden", message);
export const notFound = (what: string) => new DomainError("not_found", `${what}을(를) 찾을 수 없습니다.`);
export const invalid = (message: string) => new DomainError("invalid", message);
export const conflict = (message = "다른 곳에서 먼저 바뀌었습니다. 새로 불러온 뒤 다시 시도하세요.") => new DomainError("conflict", message);
