// 쓰임새: 출처 표시. 상자·점선 없이 회색 메타 글자 "AI 제안"·"AI 제안 → 본인 수정"·"직접 작성"(+ 확정한 사람·시각)으로만 보인다(ui-rules 4·7절).
import type { CardOrigin, DecisionOrigin, Origin } from "@/domain/types";
import styles from "./OriginTag.module.css";

export type AnyOrigin = CardOrigin | DecisionOrigin | Origin;

/** 확정한 사람. role이 있으면 "· 본인 확정 · 이름 · 시각"처럼 누구로서 확정했는지 먼저 쓴다. */
export interface ConfirmedByLabel { name: string; at: string; role?: string }

function confirmedText(by: ConfirmedByLabel): string {
  return by.role
    ? ` · ${by.role} 확정 · ${by.name}${by.at ? ` · ${by.at}` : ""}`
    : ` · ${by.name} ${by.at} 확정`;
}

function originText(origin: AnyOrigin): string {
  if (origin === "ai-draft") return "AI 초안";
  if (origin === "ai" || origin === "ai-verbatim") return "AI 제안";
  if (origin === "ai-edited") return "AI 제안 → 본인 수정";
  return "직접 작성";
}

function Tag({ text, confirmedBy }: { text: string; confirmedBy?: ConfirmedByLabel | null }) {
  return (
    <span className={styles.tag}>
      {text}
      {confirmedBy ? <span className={styles.by}>{confirmedText(confirmedBy)}</span> : null}
    </span>
  );
}

/**
 * 출처 표시(screens.md "출처 표시"): AI가 만든 것은 "AI 제안"(결정은 "AI 초안"), 사람이 고친 것은 "AI 제안 → 본인 수정",
 * 사람이 쓴 것은 "직접 작성". confirmedBy를 주면 확정한 사람 이름과 시각을 같은 메타 줄에 붙인다.
 */
export function OriginTag({ origin, confirmedBy }: { origin: AnyOrigin; confirmedBy?: ConfirmedByLabel | null }) {
  return <Tag text={originText(origin)} confirmedBy={confirmedBy} />;
}

/** 결정문 출처. ai-edited를 "AI 초안 → 본인 수정"으로 읽는다. */
export function DecisionOriginTag({ origin, confirmedBy }: { origin: DecisionOrigin; confirmedBy?: ConfirmedByLabel | null }) {
  return <Tag text={origin === "ai-edited" ? "AI 초안 → 본인 수정" : originText(origin)} confirmedBy={confirmedBy} />;
}
