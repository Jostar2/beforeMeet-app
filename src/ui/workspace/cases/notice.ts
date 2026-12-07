"use client";
// 성공 알림 공통 규칙(E4 3차 지시 7.1의 4): 그 행동의 결과 자리에 DoneNote 한 줄. 알림을 둘 때의 회의 단계(체험이면 n/5)를
// 함께 기억하고, 단계가 달라지면 알림을 지운다(지나간 일의 알림이 다음 단계까지 남거나, 단계가 돌아왔을 때 되살아나지 않게).
// 낭독(role="status")은 DoneNote가 한다.
import { useCallback, useState } from "react";
import type { MeetingView } from "@/domain/view-types";
import { demoProgress } from "../../demo/model";

/** 알림이 묶이는 회의 단계: 체험이면 n/5(마치면 done), 아니면 준비도 단계(readiness.phase). */
export function noticeStage(view: MeetingView): string {
  const d = demoProgress(view);
  if (d) return d.done ? "demo:done" : `demo:${d.step}`;
  return `phase:${view.readiness.phase}`;
}

export type StageNotice = { text: string; stage: string | null };

/**
 * 지금 단계에서 알림이 어떻게 되는지: 단계를 아직 기억하지 않았으면(행동 뒤 처음 그리는 렌더) 지금 단계를 기억하고,
 * 기억한 단계와 같으면 그대로, 다르면 지운다(null). 바뀔 것이 없으면 받은 값을 그대로 돌려준다.
 */
export function settleNotice(notice: StageNotice | null, stage: string): StageNotice | null {
  if (!notice) return null;
  if (notice.stage === null) return { text: notice.text, stage };
  return notice.stage === stage ? notice : null;
}

/**
 * 단계에 묶인 성공 알림 하나. set(text)는 행동이 끝난 뒤에 부르고, 알림이 처음 그려지는 렌더에서 그때(행동 뒤)의 단계를 기억한다.
 * text: 지금 그릴 문장(단계가 바뀌었으면 null이고, 알림은 지워져 단계가 돌아와도 다시 그리지 않는다).
 */
export function useStageNotice(stage: string): { text: string | null; set: (text: string | null) => void } {
  const [notice, setNotice] = useState<StageNotice | null>(null);
  const settled = settleNotice(notice, stage);
  if (settled !== notice) setNotice(settled);
  const set = useCallback((text: string | null) => setNotice(text ? { text, stage: null } : null), []);
  return { text: settled?.text ?? null, set };
}
