// 판례 스냅샷과 내보내기(순수). 담당: A2.
import type { PrecedentSnapshot } from "./types";
import type { PrecedentDetail } from "./view-types";

/** 판례 상세를 Markdown으로. 사용자 입력은 그대로 텍스트로 넣고 HTML로 해석될 일이 없게 한다. */
export function precedentToMarkdown(detail: PrecedentDetail): string {
  void detail;
  throw new Error("precedentToMarkdown: 아직 구현되지 않음");
}

export type { PrecedentSnapshot };
