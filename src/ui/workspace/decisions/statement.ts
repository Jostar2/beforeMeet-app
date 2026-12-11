// 결정 문장의 크기와 접기(ui-rules 2절 "결정 문장", 12절). 화면이 아닌 순수 함수라 단위 테스트로 본다.
// 한 화면에 28/700 문장은 하나다: 그 화면의 승인된 결정이 하나이고 80자 이하일 때만 28/34·700, 아니면 20/25·700.
// 어느 크기든 8줄을 넘으면 접고 "더 보기"로 연다(긴 문장이 화면을 덮지 않게).

/** 28/700으로 둘 수 있는 결정 문장의 최대 글자 수(공백 포함, 앞뒤 공백 제외). */
export const STATEMENT_LARGE_MAX = 80;
/** 결정 문장을 접는 줄 수. */
export const STATEMENT_CLAMP_LINES = 8;

/** 글자 수(한글·이모지를 한 글자로). */
export function statementLength(statement: string): number {
  return [...statement.trim()].length;
}

export type StatementSize = "large" | "section";

/**
 * 승인된 결정 문장의 크기. approvedOnScreen은 그 화면에 보이는 승인된 결정 수(결정 탭은 모든 안건의 승인된 결정, 결정 노트 상세는 1).
 * 하나이고 80자 이하면 large(28/700), 그 밖은 section(20/700).
 */
export function approvedStatementSize(statement: string, approvedOnScreen: number): StatementSize {
  return approvedOnScreen === 1 && statementLength(statement) <= STATEMENT_LARGE_MAX ? "large" : "section";
}
