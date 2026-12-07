"use client";
// 성공 알림 공통 규칙(E4 3차, 지휘 결정 7.1의 4): 성공 알림은 그 행동의 결과 자리에 한 줄(DoneNote 꼴)로 두고, 알림을 둔 때의
// 회의 단계(체험이면 안내 n/5, 아니면 서버의 회의 단계)를 함께 기억했다가 단계가 달라지면 지운다(돌아와도 되살아나지 않는다).
// 초록 상자(Alert)로 성공을 알리지 않는다. 낭독(role="status"·LiveRegion)은 쓰는 쪽이 그대로 둔다. 분류함(B1)이 먼저 쓰고, 다른 화면은 이 훅을 다시 쓴다.
//
// 계약(쓰는 쪽이 지킬 것): set(value)는 그 행동의 명령 응답 뷰가 반영된 뒤에 부른다. 곧 `await send(...)`가 끝난 다음이다
// (store의 send는 응답의 뷰를 먼저 반영하고 돌아온다). 그래야 set 뒤 처음 그리는 때의 단계가 "그 행동의 결과 단계"가 된다.
// 명령을 보내기 전에 set을 부르면 보내기 전 단계를 기억해, 행동으로 단계가 바뀌는 순간 알림이 바로 사라진다.
import { useCallback, useState } from "react";
import type { MeetingView } from "@/domain/view-types";
import { demoProgress } from "../demo/model";

/** 알림을 둔 단계 값. 체험이면 안내 단계(n/5), 아니면 서버의 회의 단계. 값이 달라지면 단계가 바뀐 것이다. */
export function noticeStage(view: MeetingView): string {
  const demo = view.demo ? demoProgress(view) : null;
  return demo ? `demo:${demo.step}` : `phase:${view.readiness.phase}`;
}

export interface StageNotice<T> { value: T; stage: string | null }

/**
 * 렌더 때 알림 상태를 지금 단계에 맞춘다(순수 함수, 같은 값이면 그대로 돌려준다).
 * - 둔 직후(stage null)면 지금 단계를 기억한다.
 * - 기억한 단계와 지금 단계가 다르면 지운다(null). 단계가 다시 돌아와도 지운 알림은 되살아나지 않는다.
 */
export function reconcileNotice<T>(notice: StageNotice<T> | null, stage: string): StageNotice<T> | null {
  if (!notice) return null;
  if (notice.stage === null) return { value: notice.value, stage };
  return notice.stage === stage ? notice : null;
}

/**
 * 단계에 묶인 성공 알림 한 줄(문장, 또는 알림에 딸린 값). set(value)로 두고(위 계약), set(null)로 지운다.
 * shown은 기억한 단계와 지금 단계가 같을 때만 값이다. set은 렌더마다 같은 함수다.
 */
export function useStageNotice<T = string>(stage: string): [shown: T | null, set: (value: T | null) => void] {
  const [notice, setNotice] = useState<StageNotice<T> | null>(null);
  // 렌더 중 상태 맞추기(React의 "렌더 중 이전 값에 맞춰 상태 고치기"): 같은 값이면 다시 그리지 않는다.
  const next = reconcileNotice(notice, stage);
  if (next !== notice) setNotice(next);
  const set = useCallback((value: T | null) => setNotice(value !== null ? { value, stage: null } : null), []);
  return [next ? next.value : null, set];
}
