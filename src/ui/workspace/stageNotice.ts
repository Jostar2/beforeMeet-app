"use client";
// 성공 알림 공통 규칙(E4 3차, 지휘 결정 7.1의 4): 성공 알림은 그 행동의 결과 자리에 한 줄(DoneNote 꼴)로 두고, 알림을 둔 때의
// 회의 단계(체험이면 안내 n/5, 아니면 서버의 회의 단계)를 함께 기억했다가 단계가 달라지면 그리지 않는다. 초록 상자(Alert)로 성공을
// 알리지 않는다. 낭독(role="status")은 쓰는 쪽이 그대로 둔다. 분류함(B1)이 먼저 쓰고, 다른 화면은 이 훅을 다시 쓴다.
import { useState } from "react";
import type { MeetingView } from "@/domain/view-types";
import { demoProgress } from "../demo/model";

/** 알림을 둔 단계 값. 체험이면 안내 단계(n/5), 아니면 서버의 회의 단계. 값이 달라지면 단계가 바뀐 것이다. */
export function noticeStage(view: MeetingView): string {
  const demo = view.demo ? demoProgress(view) : null;
  return demo ? `demo:${demo.step}` : `phase:${view.readiness.phase}`;
}

/**
 * 단계에 묶인 성공 알림 한 줄(문장, 또는 알림에 딸린 값). set(value)로 두면 그 행동의 결과가 반영된 뷰의 단계를 기억하고(명령 응답의 뷰가 먼저 들어온 뒤 그린다),
 * 그 뒤 단계가 달라지면 shown이 null이 된다. set(null)로 지운다.
 */
export function useStageNotice<T = string>(stage: string): [shown: T | null, set: (value: T | null) => void] {
  const [notice, setNotice] = useState<{ value: T; stage: string | null } | null>(null);
  // 둔 직후 처음 그리는 때의 단계를 기억한다(렌더 중 상태 맞추기. 명령 응답의 뷰가 이미 들어온 뒤다).
  if (notice && notice.stage === null) setNotice({ value: notice.value, stage });
  const shown = notice && (notice.stage === null || notice.stage === stage) ? notice.value : null;
  return [shown, (value) => setNotice(value !== null ? { value, stage: null } : null)];
}
