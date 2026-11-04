"use client";
// 공유 산출물의 인용 칩 + 인용한 카드의 출처 표시("AI 제안 · 본인 확정 · 이름 · 시각"). 카드가 아니면 칩만.
import type { Ref } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { refKey } from "@/domain/ids";
import { CitationChip } from "../kit/CitationChip";
import { OriginTag } from "../kit/OriginTag";
import { cardConfirmedBy, citedCard } from "./confirm";

export function CardCitation({ view, target: r, defaultOpen }: { view: MeetingView; target: Ref; defaultOpen?: boolean }) {
  const card = citedCard(view, r);
  const origin = card ? <OriginTag origin={card.origin} confirmedBy={cardConfirmedBy(view, card)} /> : null;
  return <CitationChip citation={view.refIndex[refKey(r)]} origin={origin} defaultOpen={defaultOpen} />;
}
