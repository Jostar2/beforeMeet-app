"use client";
// 답 카드 안의 근거 카드 인용. 답한 사람 자신의 카드는 OwnCitations("근거 카드 #3"/"근거 카드 n장", 회색 밑줄 글자)로 모으고,
// 그 밖(다른 사람의 카드, 볼 수 없는 인용)은 지금처럼 CitationChip("역할 · 이름 · #번호")으로 둔다.
import type { Id } from "@/domain/types";
import type { MeetingView, RefView } from "@/domain/view-types";
import { CitationChip, CitationList, OwnCitations } from "../../kit/CitationChip";
import { CASE_CARD_TEXT } from "../../labels";
import { answerCardCitation } from "./model";

export function AnswerCitations({ view, ownerId, cardIds, label, own = true }: {
  view: MeetingView;
  /** 답한 사람(카드 주인) */
  ownerId: Id;
  cardIds: readonly Id[];
  /** 묶음 이름(보조기기용) */
  label: string;
  /** false면 모든 인용을 CitationChip으로 둔다(분류함 상세의 "관련 사례의 답"은 이전 표기 그대로). */
  own?: boolean;
}) {
  if (cardIds.length === 0) return null;
  const cited = cardIds.map((cardId) => ({ cardId, citation: answerCardCitation(view, cardId) }));
  const mine: RefView[] = own ? cited.flatMap((x) => (x.citation && x.citation.authorId === ownerId ? [x.citation] : [])) : [];
  const rest = cited.filter((x) => !x.citation || !mine.includes(x.citation));
  return (
    <CitationList label={label}>
      {mine.length > 0 ? <OwnCitations citations={mine} summary={CASE_CARD_TEXT.ownCards(mine.length, mine[0]!.label)} /> : null}
      {rest.map((x) => <CitationChip key={x.cardId} citation={x.citation} />)}
    </CitationList>
  );
}
