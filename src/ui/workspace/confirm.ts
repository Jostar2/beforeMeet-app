// 출처 표시의 "확정" 정보(screens.md "출처 표시": 확정은 사람 이름과 시각). 순수 함수.
// 공유 카드: 카드 주인이 제출(또는 제출 뒤 고침)으로 확정한다 → "본인 확정".
// 분류 항목: 여는 사람이 분류함에서 수락한다 → "여는 사람 확정".
import type { Divergence, StanceCard } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { formatDateTime } from "../format";

export interface ConfirmedBy {
  /** 누구로서 확정했는지: "본인"(카드 주인), "여는 사람"(분류 수락) */
  role: "본인" | "여는 사람";
  name: string;
  /** 표시용 시각 문장 */
  at: string;
  /** ISO 시각 */
  iso: string;
}

/** 늦은 쪽 ISO 시각. 둘 다 없으면 null. */
const later = (a: string | null | undefined, b: string | null | undefined): string | null => {
  if (!a) return b ?? null;
  if (!b) return a;
  return a >= b ? a : b;
};

/**
 * 공유 카드의 확정: 카드 주인 이름 + 시각. 제출 때 공유된 카드는 제출 시각, 제출 뒤 만들거나 고친 카드는 updatedAt.
 * shared가 아닌 카드(초안·철회)는 확정이 아니므로 null.
 */
export function cardConfirmedBy(view: Pick<MeetingView, "participants" | "meeting">, card: Pick<StanceCard, "participantId" | "status" | "updatedAt">): ConfirmedBy | null {
  if (card.status !== "shared") return null;
  const owner = view.participants.find((p) => p.id === card.participantId);
  if (!owner) return null;
  const iso = later(owner.submittedAt, card.updatedAt);
  if (!iso) return null;
  return { role: "본인", name: owner.name, at: formatDateTime(iso, view.meeting.createdAt), iso };
}

/** 분류 항목(수락된 갈린 지점)의 확정: 수락한 사람(view.divergences의 triagedBy/At). 수락 전이면 null. */
export function divergenceConfirmedBy(view: Pick<MeetingView, "participants" | "meeting">, d: Pick<Divergence, "status" | "triagedBy" | "triagedAt">): ConfirmedBy | null {
  if (d.status !== "accepted" || !d.triagedBy || !d.triagedAt) return null;
  const who = view.participants.find((p) => p.id === d.triagedBy);
  return { role: "여는 사람", name: who?.name ?? "빠진 참석자", at: formatDateTime(d.triagedAt, view.meeting.createdAt), iso: d.triagedAt };
}

/** 인용(Ref)이 가리키는 공유 카드. 내 카드와 남의 shared 카드에서 찾는다. 카드가 아니거나 볼 수 없으면 null. */
export function citedCard(view: Pick<MeetingView, "myCards" | "sharedCards">, ref: { type: string; id: string }): StanceCard | null {
  if (ref.type !== "card") return null;
  return view.myCards.find((c) => c.id === ref.id) ?? view.sharedCards.find((c) => c.id === ref.id) ?? null;
}
