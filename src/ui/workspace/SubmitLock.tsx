"use client";
// 제출 전 잠금 안내. 사례·분류함·브리프·결정 탭이 같은 문장을 쓴다(screens.md "제출 전 잠금").
import type { MeetingView } from "@/domain/view-types";
import { guideMoveTarget } from "../demo/DemoGuide";
import type { WorkspaceTab } from "../format";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { SUBMIT_LOCK_ACTION, SUBMIT_LOCK_TEXT } from "./lock";
import type { TabProps } from "./types";

export function SubmitLock({ view, tab, navigate }: { view: MeetingView; tab: WorkspaceTab; navigate: TabProps["navigate"] }) {
  // 체험 안내가 같은 곳(내 입장 탭)으로 옮기는 주 버튼을 들고 있으면 같은 버튼을 두 번 두지 않는다.
  const guided = guideMoveTarget(view, tab) === "stance";
  return (
    <EmptyState
      message={SUBMIT_LOCK_TEXT}
      action={guided ? undefined : <Button variant="primary" onClick={() => navigate("stance")}>{SUBMIT_LOCK_ACTION}</Button>}
    />
  );
}
