// 역할 톤과 머리글자(ui-rules 10절 "역할 톤과 역할 카드"). 같은 회의·같은 시점에는 모든 화면이 같은 색을 쓴다.
// 배정: 회의의 참석자 순서(뷰가 주는 participants 순서)로 1부터, 7명째부터 1로 되풀이한다.
// 한계(사실): 뷰는 회의에서 뺀 참석자를 participants에서 제외한다(서버 view.ts). 그래서 참석자를 빼면 그 뒤 사람들의 색이
// 한 칸씩 다시 배정되고, 뺀 사람이 남긴 내용은 톤 6으로 그려진다. 추가는 끝에 붙어 기존 색이 유지된다.
// 판례 스냅샷에는 참석자 순서가 없어 판례 화면은 이 함수로 회의 화면과 같은 색을 낼 수 없다.
// 쓰는 쪽: 톤은 rolePerson(view, id) 또는 roleTone(view.participants, id)로만 얻는다. 걸러낸 목록(답할 사람만, 낸 사람만)을 넘기면 화면마다 색이 달라진다.
// 머리글자 규칙은 format.ts roleInitial 한 곳("디자인" → "디", "CS 운영" → "운", "기획(PM)" → "기").
// 색만으로 구분하지 않는다: 토큰에는 머리글자를, 카드·인용에는 역할과 이름을 함께 쓴다.
import type { MeetingView } from "@/domain/view-types";
import { roleInitial } from "./format";
import { ROLE_TEXT } from "./labels";

export { roleInitial };

export const ROLE_TONE_COUNT = 6;
export type RoleTone = 1 | 2 | 3 | 4 | 5 | 6;

const ROLE_AVATARS: Record<RoleTone, string> = {
  1: "/images/avatars/seojin.webp",
  2: "/images/avatars/haram.webp",
  3: "/images/avatars/doyoon.webp",
  4: "/images/avatars/me.webp",
  5: "/images/avatars/minjun.webp",
  6: "/images/avatars/yujin.webp",
};

/** 역할 톤(1..6)에 대응하는 160x160 스튜디오 프로필 사진 경로. */
export function roleAvatarSrc(tone: RoleTone): string {
  return ROLE_AVATARS[tone];
}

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
  const name = p?.name ?? ROLE_TEXT.unknownPerson;
  const roleLabel = p?.roleLabel ?? "";
  return {
    id: participantId, name, roleLabel,
    initial: roleInitial(roleLabel, name),
    tone: roleTone(view.participants, participantId),
    synthetic: Boolean(view.demo?.syntheticParticipantIds.includes(participantId)),
  };
}
