import { test } from "node:test";
import assert from "node:assert/strict";
import { basisOverlaps, coveredByLive, isContentDecision, uncoveredTargets } from "@/domain/decision-basis";

test("내용 결정 항목: 처리 경로가 결정이고 유형이 결정권자가 아닌 것만", () => {
  assert.equal(isContentDecision({ category: "priority", route: "decide" }), true);
  assert.equal(isContentDecision({ category: "term", route: null }), true, "정렬 항목은 route가 없어도 결정으로 본다");
  assert.equal(isContentDecision({ category: "constraint", route: "inform" }), false);
  assert.equal(isContentDecision({ category: "goal", route: "clarify-goal" }), false);
  assert.equal(isContentDecision({ category: "owner", route: "decide" }), false);
  assert.equal(isContentDecision({ category: "goal", route: null }), false, "목적 유형은 정렬 항목이라도 내용 결정이 아니다");
});

test("근거가 겹치는지: 한쪽이 비어 있으면 안건 전체라 겹친다", () => {
  assert.equal(basisOverlaps(["a"], ["b"]), false);
  assert.equal(basisOverlaps(["a", "b"], ["b"]), true);
  assert.equal(basisOverlaps([], ["b"]), true);
  assert.equal(basisOverlaps(["a"], []), true);
});

test("아직 연결되지 않은 내용 결정 항목: 작성 중·승인된 결정만 가린다, 연결이 빈 결정은 전부 가린다", () => {
  const items = [{ id: "x", category: "priority", route: "decide" }, { id: "y", category: "term", route: "decide" }, { id: "z", category: "constraint", route: "inform" }];
  assert.deepEqual(uncoveredTargets(items, []).map((i) => i.id), ["x", "y"]);
  assert.deepEqual(uncoveredTargets(items, [{ status: "draft", divergenceIds: ["x"] }]).map((i) => i.id), ["y"]);
  assert.deepEqual(uncoveredTargets(items, [{ status: "rejected", divergenceIds: ["x"] }]).map((i) => i.id), ["x", "y"], "반려·미룸은 가리지 않는다");
  assert.deepEqual(uncoveredTargets(items, [{ status: "approved", divergenceIds: [] }]), []);
  assert.equal(coveredByLive([{ status: "approved", divergenceIds: [] }]).all, true);
});
