// 역할 톤과 머리글자(ui-rules 3절 "역할 톤"). 같은 회의에서는 모든 화면이 같은 색을 쓴다.
// 배정: 회의의 참석자 순서(뷰가 주는 participants 순서)로 1부터, 7명째부터 1로 되풀이한다.
// 머리글자 규칙은 format.ts roleInitial 한 곳("디자인" → "디", "CS 운영" → "운", "기획(PM)" → "기").
// 색만으로 구분하지 않는다: 토큰에는 머리글자를, 카드·인용에는 역할과 이름을 함께 쓴다.
import type { MeetingView } from "@/domain/view-types";
import { roleInitial } from "./format";

export { roleInitial };

export const ROLE_TONE_COUNT = 6;
export type RoleTone = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * 참석자의 역할 톤(1..6). participants는 뷰가 준 순서 그대로 넘긴다(정렬하지 않는다).
 * 회의에서 빠진 사람(목록에 없음)은 마지막 톤(6, 청회색)을 쓴다.
 */
export function roleTone(participants: readonly { id: string }[], participantId: string): RoleTone {
  const i = participants.findIndex((p) => p.id === participantId);
  return ((i < 0 ? ROLE_TONE_COUNT - 1 : i % ROLE_TONE_COUNT) + 1) as RoleTone;
}

/** 역할 토큰·카드 머리에 쓰는 한 사람의 표기. */
export interface RolePerson {
  id: string;
  name: string;
  roleLabel: string;
  initial: string;
  tone: RoleTone;
  /** 체험 회의의 합성 참석자("합성 예시"를 붙인다) */
  synthetic: boolean;
}

/** 뷰에서 한 사람의 역할 표기를 꺼낸다. 회의에서 빠진 사람은 "알 수 없음". */
export function rolePerson(view: Pick<MeetingView, "participants"> & Partial<Pick<MeetingView, "demo">>, participantId: string): RolePerson {
  const p = view.participants.find((x) => x.id === participantId);
  const name = p?.name ?? "알 수 없음";
  const roleLabel = p?.roleLabel ?? "";
  return {
    id: participantId, name, roleLabel,
    initial: roleInitial(roleLabel, name),
    tone: roleTone(view.participants, participantId),
    synthetic: Boolean(view.demo?.syntheticParticipantIds.includes(participantId)),
  };
}
