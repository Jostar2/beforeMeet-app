// 정렬 모드 판정 (순수). 아키텍처.md 4.1의 참여율 기준을 코드로 옮긴 것.
// 정렬의 신뢰도는 참여율에 종속되므로, 참여율에 따라 실행 여부와 표시를 나눈다.
import type { Id } from "./types";

/** 최소 참여 비율 60% (5명 중 3명). */
export const MIN_SUBMISSION_RATIO = 0.6;
/** 팀 규모가 커도 이 인원 미만이면 비교가 우연과 구분되지 않는다. */
export const MIN_ABSOLUTE_SUBMITTERS = 3;

export type AlignMode = "full" | "partial" | "insufficient" | "single";

export interface AlignModeInput {
  /** 삭제되지 않은 참석자 수(여는 사람 포함). */
  participantCount: number;
  /** 그 안건에 답변을 제출한 사람 수. */
  submitterCount: number;
  /** 여는 사람이 부족한 참여율에서도 강제로 실행했는지. */
  forced?: boolean;
}

export interface AlignModeResult {
  mode: AlignMode;
  /** 정렬을 실행해도 되는지. insufficient·single은 false(강제하면 true). */
  canRun: boolean;
  /** 화면에 그대로 쓰는 문장. 정상(전원 참여)이면 null. */
  message: string | null;
  /** 정렬 결과에 붙일 신뢰도. */
  confidence: "normal" | "low";
}

/**
 * 참여율로 정렬 모드를 정한다.
 * - full: 전원 제출
 * - partial: 60% 이상이면서 3명 이상
 * - insufficient: 60% 미만이거나 3명 미만
 * - single: 제출자 1명(비교 대상이 없음)
 */
export function alignMode(input: AlignModeInput): AlignModeResult {
  const { participantCount, submitterCount, forced = false } = input;

  if (submitterCount <= 0) {
    return {
      mode: "insufficient", canRun: false, confidence: "low",
      message: "아직 제출한 사람이 없습니다. 답변이 모이면 정렬할 수 있습니다.",
    };
  }
  if (submitterCount === 1) {
    return {
      mode: "single", canRun: false, confidence: "low",
      message: "제출자가 1명뿐이라 비교할 다른 답변이 없습니다.",
    };
  }
  if (participantCount > 0 && submitterCount >= participantCount) {
    return { mode: "full", canRun: true, message: null, confidence: "normal" };
  }

  const ratio = participantCount > 0 ? submitterCount / participantCount : 0;
  const enough = ratio >= MIN_SUBMISSION_RATIO && submitterCount >= MIN_ABSOLUTE_SUBMITTERS;

  if (enough) {
    const missing = participantCount - submitterCount;
    return {
      mode: "partial", canRun: true, confidence: "normal",
      message: `${missing}명이 제출하지 않아 제출한 ${submitterCount}명의 답변만 정렬합니다.`,
    };
  }

  const missing = participantCount - submitterCount;
  const reason = submitterCount < MIN_ABSOLUTE_SUBMITTERS
    ? `제출자가 ${submitterCount}명입니다. 비교하려면 최소 ${MIN_ABSOLUTE_SUBMITTERS}명이 필요합니다.`
    : `${missing}명이 제출하지 않아 참여율이 ${Math.round(ratio * 100)}%입니다. 정렬에는 ${Math.round(MIN_SUBMISSION_RATIO * 100)}% 이상이 필요합니다.`;

  return {
    mode: "insufficient", canRun: forced, confidence: "low",
    message: forced
      ? `${participantCount}명 중 ${submitterCount}명만 참여한 결과입니다.`
      : reason,
  };
}

/** 미제출자 이름 목록. 어느 모드에서나 화면에 표시한다. */
export function missingSubmitters(
  participants: { id: Id; name: string }[],
  respondedIds: Iterable<Id>,
): { id: Id; name: string }[] {
  const done = new Set(respondedIds);
  return participants.filter((p) => !done.has(p.id));
}
