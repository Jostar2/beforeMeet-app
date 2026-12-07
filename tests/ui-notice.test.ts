// 단계에 묶인 성공 알림(src/ui/workspace/cases/notice.ts, E4 3차 지시 7.1의 4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { noticeVisible } from "@/ui/workspace/cases/notice";

test("성공 알림: 둔 때의 단계를 아직 기억하지 않았으면 보이고, 기억한 단계와 지금 단계가 같을 때만 보인다", () => {
  assert.equal(noticeVisible(null, "demo:2"), true, "행동이 끝나고 처음 그리는 렌더(그때 단계를 기억한다)");
  assert.equal(noticeVisible("demo:2", "demo:2"), true, "같은 단계(체험 2/5)에서는 남는다");
  assert.equal(noticeVisible("demo:2", "demo:3"), false, "체험 2/5에 둔 '사례를 열었습니다'는 3/5(공개 뒤)에 그리지 않는다");
  assert.equal(noticeVisible("phase:comparing", "phase:triage"), false, "체험이 아닌 회의는 준비도 단계가 바뀌면 그리지 않는다");
});
