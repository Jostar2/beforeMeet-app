"use client";
// 결정의 근거 연결: 이 결정에 연결한 갈린 지점과 그 근거가 된 입장 카드·공개된 답. 접힌 한 줄("근거 · 갈린 지점 1 · 입장 카드 3")을
// 펼치면 갈린 지점마다 요지와 인용이 나온다. 수는 서버가 준 인용(citations)에서만 센다(화면이 근거를 만들지 않는다).
import { refKey } from "@/domain/ids";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { CitationChip, CitationList } from "../../kit/CitationChip";
import { Collapsible } from "../../kit/Collapsible";
import { Meta } from "../../kit/Meta";
import { CATEGORY_LABEL, DECISION_TEXT, ROUTE_LABEL } from "../../labels";
import styles from "./decisions.module.css";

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

/** 갈린 지점 목록(상자 없음): 분류·경로 글자, 요지, 근거 인용. */
export function DivergenceList({ divergences, view }: { divergences: Divergence[]; view: MeetingView }) {
  if (divergences.length === 0) return null;
  return (
    <ul className={styles.divList}>
      {divergences.map((d) => (
        <li key={d.id} className={styles.divItem}>
          <Meta items={[CATEGORY_LABEL[d.category], ROUTE_LABEL[d.route], d.evidenceChanged ? "근거 변경됨" : null]} />
          <p className={styles.body}>{d.summary}</p>
          {d.citations.length > 0 ? (
            <CitationList label={`${d.summary} 근거`}>
              {d.citations.map((r) => <CitationChip key={refKey(r)} citation={view.refIndex[refKey(r)]} />)}
            </CitationList>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
