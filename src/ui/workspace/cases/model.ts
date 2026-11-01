// 사례·분류함 탭이 함께 쓰는 순수 도우미. 뷰(MeetingView)에서 화면에 필요한 값을 꺼낸다.
import { refKey } from "@/domain/ids";
import type { CaseAnswer, Ref, StanceCard } from "@/domain/types";
import type { CaseView, MeetingView, RefView } from "@/domain/view-types";

export interface Person {
  id: string;
  name: string;
  roleLabel: string;
}

/** 참석자 id → 이름·역할. 회의에서 빠진 사람은 "알 수 없음". */
export function personOf(view: MeetingView, id: string): Person {
  const p = view.participants.find((x) => x.id === id);
  return p ? { id, name: p.name, roleLabel: p.roleLabel } : { id, name: "알 수 없음", roleLabel: "" };
}

/** "역할 · 이름" (역할이 없으면 이름만) */
export const personLabel = (p: Person) => (p.roleLabel ? `${p.roleLabel} · ${p.name}` : p.name);

export const namesOf = (view: MeetingView, ids: readonly string[]) => ids.map((id) => personOf(view, id).name).join(", ");

/** 내가 볼 수 있는 shared 카드(내 카드 + 남의 카드). agendaId가 undefined면 전부, null이면 목적 이해 카드. */
export function visibleSharedCards(view: MeetingView, agendaId?: string | null): StanceCard[] {
  const all = [...view.myCards.filter((c) => c.status === "shared"), ...view.sharedCards];
  return agendaId === undefined ? all : all.filter((c) => c.agendaId === agendaId);
}

/** 카드 → 지금 revision의 Ref. 인용 칩과 인용 고르기에 쓴다. */
export const cardRef = (card: Pick<StanceCard, "id" | "revision">): Ref => ({ type: "card", id: card.id, revision: card.revision });
export const answerRef = (a: Pick<CaseAnswer, "id" | "revision">): Ref => ({ type: "answer", id: a.id, revision: a.revision });

/** 인용 해석. 서버가 refIndex에 넣지 않은 대상(볼 수 없음·지워짐)은 undefined. */
export const refViewOf = (view: MeetingView, ref: Pick<Ref, "type" | "id">): RefView | undefined => view.refIndex[refKey(ref)];

/** 답의 근거 카드 id → 인용(refIndex에 있는 currentRevision). */
export function answerCardCitation(view: MeetingView, cardId: string): RefView | undefined {
  return refViewOf(view, { type: "card", id: cardId });
}

/** 카드 라벨("#3"). 서버가 refIndex에 그 카드를 넣었을 때만 안다. */
export const cardLabel = (view: MeetingView, cardId: string): string | null => refViewOf(view, { type: "card", id: cardId })?.label ?? null;

/** 공개된 사례의 답 열: 답 대상 순서, 그 뒤에 대상이 아닌데 낸 답. */
export function answerColumns(c: CaseView): { participantId: string; answer: CaseAnswer | null; missing: boolean }[] {
  const answers = c.answers ?? [];
  const ids = [...c.answerTargets, ...answers.map((a) => a.participantId).filter((id) => !c.answerTargets.includes(id))];
  return ids.map((participantId) => ({
    participantId,
    answer: answers.find((a) => a.participantId === participantId) ?? null,
    missing: c.missingAtReveal.includes(participantId),
  }));
}

export const casesOfAgenda = (view: MeetingView, agendaId: string) => view.cases.filter((c) => c.agendaId === agendaId);

export function agendaLabel(view: MeetingView, agendaId: string | null): string {
  if (agendaId === null) return "회의 목적";
  const i = view.agenda.findIndex((a) => a.id === agendaId);
  return i < 0 ? "지워진 안건" : `안건 ${i + 1}`;
}
