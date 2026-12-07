"use client";
// 결정의 근거 연결: 이 결정에 연결한 갈린 지점과 그 근거가 된 입장 카드·공개된 답. 접힌 한 줄("근거 · 갈린 지점 1 · 입장 카드 3")을
// 펼치면 갈린 지점마다 요지와 인용이 나온다. 수는 서버가 준 인용(citations)에서만 센다(화면이 근거를 만들지 않는다).
import { refKey } from "@/domain/ids";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Collapsible } from "../../kit/Collapsible";
import { DECISION_TEXT } from "../../labels";
import { DivergenceList } from "./AgendaDecision";

/** 연결한 갈린 지점의 인용을 종류별로 센다(같은 인용은 한 번). */
export function basisCounts(linked: readonly Divergence[]): { divergences: number; cards: number; answers: number } {
  const seen = new Map<string, "card" | "answer" | "paraphrase">();
  for (const d of linked) for (const r of d.citations) seen.set(refKey(r), r.type);
  const kinds = [...seen.values()];
  return { divergences: linked.length, cards: kinds.filter((k) => k === "card").length, answers: kinds.filter((k) => k === "answer").length };
}

export function basisSummary(linked: readonly Divergence[]): string {
  const c = basisCounts(linked);
  return [
    `${DECISION_TEXT.basisDivergence} ${c.divergences}`,
    c.cards > 0 ? `${DECISION_TEXT.basisCard} ${c.cards}` : null,
    c.answers > 0 ? `${DECISION_TEXT.basisAnswer} ${c.answers}` : null,
  ].filter(Boolean).join(" · ");
}

export function DecisionBasis({ linked, view }: { linked: Divergence[]; view: MeetingView }) {
  if (linked.length === 0) return null;
  return (
    <Collapsible title={DECISION_TEXT.basisTitle} summary={basisSummary(linked)}>
      <DivergenceList divergences={linked} view={view} />
    </Collapsible>
  );
}
