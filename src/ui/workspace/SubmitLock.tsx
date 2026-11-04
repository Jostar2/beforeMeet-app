"use client";
// 제출 전 잠금 안내. 사례·분류함·브리프·결정 탭이 같은 문장을 쓴다(screens.md "제출 전 잠금").
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { SUBMIT_LOCK_ACTION, SUBMIT_LOCK_TEXT } from "./lock";
import type { TabProps } from "./types";

export function SubmitLock({ navigate }: { navigate: TabProps["navigate"] }) {
  return (
    <EmptyState
      message={SUBMIT_LOCK_TEXT}
      action={<Button variant="primary" onClick={() => navigate("stance")}>{SUBMIT_LOCK_ACTION}</Button>}
    />
  );
}
