// 단계에 묶인 성공 알림(src/ui/workspace/cases/notice.ts, E4 3차 지시 7.1의 4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { settleNotice, type StageNotice } from "@/ui/workspace/cases/notice";

test("성공 알림: 행동 뒤 처음 그릴 때 그 단계를 기억하고, 같은 단계에서는 남고, 단계가 바뀌면 지운다", () => {
  assert.equal(settleNotice(null, "demo:2"), null, "알림이 없으면 없다");
  const fresh: StageNotice = { text: "사례를 열었습니다", stage: null };
  const kept = settleNotice(fresh, "demo:2");
  assert.deepEqual(kept, { text: "사례를 열었습니다", stage: "demo:2" }, "행동이 끝나고 처음 그리는 렌더에서 그때 단계를 기억한다");
  assert.equal(settleNotice(kept, "demo:2"), kept, "같은 단계(체험 2/5)에서는 그대로 남는다(바뀔 것이 없으면 같은 값)");
  assert.equal(settleNotice(kept, "demo:3"), null, "체험 2/5에 둔 '사례를 열었습니다'는 3/5(공개 뒤)에서 지운다");
  assert.equal(
    settleNotice({ text: "답을 제출했습니다", stage: "phase:comparing" }, "phase:triage"),
    null,
    "체험이 아닌 회의는 준비도 단계가 바뀌면 지운다",
  );
});

test("성공 알림: 단계가 바뀌어 지운 알림은 단계가 돌아와도 되살아나지 않는다", () => {
  let n: StageNotice | null = settleNotice({ text: "사례를 열었습니다", stage: null }, "phase:comparing");
  n = settleNotice(n, "phase:triage");
  n = settleNotice(n, "phase:comparing");
  assert.equal(n, null, "comparing → triage → comparing으로 돌아와도 알림은 없다");
});
