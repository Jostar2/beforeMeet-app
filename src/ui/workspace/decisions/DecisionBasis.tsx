"use client";
// 결정의 근거 연결: 이 결정에 연결한 갈린 지점과 그 근거가 된 입장 카드·공개된 답("근거 · 갈린 지점 1 · 입장 카드 3", 누르면 요지와 인용).
// 수는 서버가 준 인용(citations) 중 이 사람이 볼 수 있고 철회되지 않은 것만 센다(펼친 인용 카드 수와 같다. 화면이 근거를 만들지 않는다).
// 입장 카드·공개된 답 인용은 QuoteCard(역할 톤 강조선 + 역할 · 이름 · 출처 종류). 톤은 rolePerson(view, id)로만 얻는다.
import { refKey } from "@/domain/ids";
import type { Divergence } from "@/domain/types";
import type { MeetingView, RefView } from "@/domain/view-types";
import { CitationChip } from "../../kit/CitationChip";
import { Meta } from "../../kit/Meta";
import { QuoteCard } from "../../kit/QuoteCard";
import { CATEGORY_LABEL, DECISION_TEXT, ROUTE_LABEL } from "../../labels";
import { rolePerson } from "../../role";
import styles from "./decisions.module.css";

/** 인용 카드로 그리는 인용인지: 볼 수 있고, 철회되지 않은 입장 카드·공개된 답. 그 밖(없음·철회·바꿔 말하기)은 인용 칩. */
export function isQuotable(citation: RefView | undefined): citation is RefView {
  return !!citation && !citation.withdrawn && citation.kind !== "paraphrase";
}

/**
 * 연결한 갈린 지점의 인용을 종류별로 센다(같은 인용은 한 번). refIndex를 주면 볼 수 있고 철회되지 않은 인용만 센다.
 */
export function basisCounts(linked: readonly Divergence[], refIndex?: MeetingView["refIndex"]): { divergences: number; cards: number; answers: number } {
  const seen = new Map<string, "card" | "answer" | "paraphrase">();
  for (const d of linked) {
    for (const r of d.citations) {
      const key = refKey(r);
      if (refIndex && !isQuotable(refIndex[key])) continue;
      seen.set(key, r.type);
    }
  }
  const kinds = [...seen.values()];
  return { divergences: linked.length, cards: kinds.filter((k) => k === "card").length, answers: kinds.filter((k) => k === "answer").length };
}

/** "갈린 지점 n · 입장 카드 n · 공개된 답 n"(0인 종류는 쓰지 않는다). */
export function basisSummary(linked: readonly Divergence[], refIndex?: MeetingView["refIndex"]): string {
  const c = basisCounts(linked, refIndex);
  return [
    `${DECISION_TEXT.basisDivergence} ${c.divergences}`,
    c.cards > 0 ? `${DECISION_TEXT.basisCard} ${c.cards}` : null,
    c.answers > 0 ? `${DECISION_TEXT.basisAnswer} ${c.answers}` : null,
  ].filter(Boolean).join(" · ");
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
            <ul className={styles.quotes} aria-label={`${d.summary} 근거`}>
              {d.citations.map((r) => <BasisQuote key={refKey(r)} citation={view.refIndex[refKey(r)]} view={view} />)}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * 근거 인용 한 개. 입장 카드·공개된 답은 QuoteCard로 문장을 바로 보인다(서버가 준 공개된 문장만).
 * 지워졌거나 볼 수 없는 인용, 철회된 카드, 바꿔 말하기는 인용 칩("인용 대상 없음", "[철회됨]")으로 둔다.
 */
function BasisQuote({ citation, view }: { citation: RefView | undefined; view: MeetingView }) {
  if (!isQuotable(citation)) return <li className={styles.quoteChip}><CitationChip citation={citation} /></li>;
  const who = rolePerson(view, citation.authorId);
  return (
    <QuoteCard
      as="li"
      tone={who.tone}
      roleLabel={citation.roleLabel}
      name={citation.authorName}
      synthetic={who.synthetic}
      source={citation.kind === "answer" ? "answer" : "card"}
      extra={citation.stale ? <span className={styles.quoteStale}>{DECISION_TEXT.quoteStale}</span> : null}
    >
      {citation.text}
    </QuoteCard>
  );
}
