import { PenLine, Sparkles } from "lucide-react";
import type { CardOrigin, DecisionOrigin, Origin } from "@/domain/types";
import styles from "./OriginTag.module.css";

export type AnyOrigin = CardOrigin | DecisionOrigin | Origin;

/**
 * 출처 표시(screens.md "출처 표시"):
 * AI가 만든 것은 점선 + "AI 제안"(결정은 "AI 초안"), 사람이 고친 것은 "AI 제안 → 본인 수정", 사람이 쓴 것은 실선 + "직접 작성".
 * confirmedBy를 주면 확정한 사람 이름과 시각을 붙인다.
 */
export function OriginTag({ origin, confirmedBy }: { origin: AnyOrigin; confirmedBy?: { name: string; at: string } }) {
  const isDecision = origin === "ai-draft";
  let cls = styles.human;
  let text = "직접 작성";
  if (origin === "ai" || origin === "ai-verbatim" || origin === "ai-draft") {
    cls = styles.ai;
    text = isDecision ? "AI 초안" : "AI 제안";
  } else if (origin === "ai-edited") {
    cls = styles.edited;
    text = "AI 제안 → 본인 수정";
  }
  return (
    <span className={[styles.tag, cls].join(" ")}>
      {origin === "manual" ? <PenLine size={11} aria-hidden="true" /> : <Sparkles size={11} aria-hidden="true" />}
      {text}
      {confirmedBy ? <span className={styles.by}>· {confirmedBy.name} {confirmedBy.at} 확정</span> : null}
    </span>
  );
}

/** 결정문 출처. ai-edited를 "AI 초안 → 본인 수정"으로 읽는다. */
export function DecisionOriginTag({ origin, confirmedBy }: { origin: DecisionOrigin; confirmedBy?: { name: string; at: string } }) {
  if (origin !== "ai-edited") return <OriginTag origin={origin} confirmedBy={confirmedBy} />;
  return (
    <span className={[styles.tag, styles.edited].join(" ")}>
      <Sparkles size={11} aria-hidden="true" />
      AI 초안 → 본인 수정
      {confirmedBy ? <span className={styles.by}>· {confirmedBy.name} {confirmedBy.at} 확정</span> : null}
    </span>
  );
}
