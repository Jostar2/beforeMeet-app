"use client";
// 성공 알림 공통 규칙(E4 3차 지시 7.1의 4): 그 행동의 결과 자리에 DoneNote 한 줄. 알림을 둘 때의 회의 단계(체험이면 n/5)를
// 함께 기억하고, 단계가 달라지면 그리지 않는다(지나간 일의 알림이 다음 단계까지 남지 않게). 낭독(role="status")은 DoneNote가 한다.
import { useCallback, useState } from "react";
import type { MeetingView } from "@/domain/view-types";
import { demoProgress } from "../../demo/model";

/** 알림이 묶이는 회의 단계: 체험이면 n/5(마치면 done), 아니면 준비도 단계(readiness.phase). */
export function noticeStage(view: MeetingView): string {
  const d = demoProgress(view);
  if (d) return d.done ? "demo:done" : `demo:${d.step}`;
  return `phase:${view.readiness.phase}`;
}

/** 단계에 묶인 알림을 보일지: 기억한 단계가 없으면(아직 처음 그리기 전) 보이고, 있으면 지금 단계와 같을 때만. */
export function noticeVisible(saved: string | null, current: string): boolean {
  return saved === null || saved === current;
}

/**
 * 단계에 묶인 성공 알림 하나. set(text)는 행동이 끝난 뒤에 부르고, 알림이 처음 그려지는 렌더에서 그때(행동 뒤)의 단계를 기억한다.
 * text: 지금 그릴 문장(단계가 바뀌었으면 null).
 */
export function useStageNotice(stage: string): { text: string | null; set: (text: string | null) => void } {
  const [notice, setNotice] = useState<{ text: string; stage: string | null } | null>(null);
  if (notice && notice.stage === null) setNotice({ text: notice.text, stage });
  const set = useCallback((text: string | null) => setNotice(text ? { text, stage: null } : null), []);
  return { text: notice && noticeVisible(notice.stage, stage) ? notice.text : null, set };
}
