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

// 한글 받침 판별 조사 헬퍼. 마지막 글자가 한글이면 받침, 숫자면 읽는 소리(영·일·삼·육·칠·팔은 받침 있음)로 판별한다.
// 영문 등 판별할 수 없으면 null이며, 호출부는 "을(를)"처럼 둘 다 쓰는 꼴로 되돌린다.
const DIGIT_BATCHIM = [true, true, false, true, false, false, true, true, true, false]; // 영 일 이 삼 사 오 육 칠 팔 구

function batchim(word: string): boolean | null {
  const tail = word.trimEnd().replace(/[^0-9A-Za-z가-힣]+$/u, "");
  const last = tail.slice(-1);
  if (!last) return null;
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  if (code >= 0x30 && code <= 0x39) return DIGIT_BATCHIM[code - 0x30];
  return null;
}

/** 받침 유무에 맞는 조사를 단어 뒤에 붙인다. 판별할 수 없으면 both(예: "을(를)")를 붙인다. */
export function withJosa(word: string, withBatchim: string, withoutBatchim: string, both = `${withBatchim}(${withoutBatchim})`): string {
  const b = batchim(word);
  return `${word}${b === null ? both : b ? withBatchim : withoutBatchim}`;
}

export const eulReul = (word: string) => withJosa(word, "을", "를");
export const iGa = (word: string) => withJosa(word, "이", "가");
export const eunNeun = (word: string) => withJosa(word, "은", "는");

export const forbidden = (message = "이 작업을 할 권한이 없습니다.") => new DomainError("forbidden", message);
export const notFound = (what: string) => new DomainError("not_found", `${eulReul(what)} 찾을 수 없습니다.`);
export const invalid = (message: string) => new DomainError("invalid", message);
export const conflict = (message = "다른 곳에서 먼저 바뀌었습니다. 새로 불러온 뒤 다시 시도하세요.") => new DomainError("conflict", message);
