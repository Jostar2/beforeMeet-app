// 정렬 모드 판정 (아키텍처.md 4.1). 참여율 임계값이 코드에 맞게 들어갔는지 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { alignMode, missingSubmitters, MIN_ABSOLUTE_SUBMITTERS } from "@/domain/align-mode";

test("정렬 모드: 전원 제출이면 full", () => {
  const r = alignMode({ participantCount: 5, submitterCount: 5 });
  assert.equal(r.mode, "full");
  assert.equal(r.canRun, true);
  assert.equal(r.message, null);
  assert.equal(r.confidence, "normal");
});

test("정렬 모드: 60% 이상이고 3명 이상이면 partial", () => {
  const r = alignMode({ participantCount: 5, submitterCount: 3 });
  assert.equal(r.mode, "partial");
  assert.equal(r.canRun, true);
  assert.match(r.message ?? "", /2명이 제출하지 않아/);
});

test("정렬 모드: 60% 미만이면 insufficient이고 실행하지 않는다", () => {
  const r = alignMode({ participantCount: 5, submitterCount: 2 });
  assert.equal(r.mode, "insufficient");
  assert.equal(r.canRun, false);
  // 5명 중 2명은 절대 인원(3명) 조건에서 먼저 걸린다. 더 구체적인 쪽을 안내한다.
  assert.match(r.message ?? "", /최소 3명이 필요합니다/);
});

test("정렬 모드: 절대 인원은 넘지만 비율이 모자라면 비율을 안내한다", () => {
  // 12명 중 3명 = 25%. 3명 이상이라 절대 조건은 통과, 비율에서 걸린다.
  const r = alignMode({ participantCount: 12, submitterCount: 3 });
  assert.equal(r.mode, "insufficient");
  assert.equal(r.canRun, false);
  assert.match(r.message ?? "", /60% 이상이 필요합니다/);
});

test("정렬 모드: 인원이 많아도 절대 3명 미만이면 insufficient", () => {
  // 10명 중 2명 = 20% → 비율·절대 인원 둘 다 미달
  const r = alignMode({ participantCount: 10, submitterCount: 2 });
  assert.equal(r.mode, "insufficient");
  assert.equal(r.canRun, false);
});

test("정렬 모드: 비율은 넘어도 3명 미만이면 insufficient", () => {
  // 4명 중 2명 = 50%. 절대 인원 조건도 걸린다.
  const r = alignMode({ participantCount: 4, submitterCount: 2 });
  assert.equal(r.mode, "insufficient");
  assert.match(r.message ?? "", new RegExp(`${MIN_ABSOLUTE_SUBMITTERS}명이 필요`));
});

test("정렬 모드: 제출자 1명이면 single이고 실행하지 않는다", () => {
  const r = alignMode({ participantCount: 5, submitterCount: 1 });
  assert.equal(r.mode, "single");
  assert.equal(r.canRun, false);
  assert.match(r.message ?? "", /비교할 다른 답변이 없습니다/);
});

test("정렬 모드: 제출자 0명이면 insufficient", () => {
  const r = alignMode({ participantCount: 5, submitterCount: 0 });
  assert.equal(r.mode, "insufficient");
  assert.equal(r.canRun, false);
});

test("정렬 모드: insufficient에서 강제하면 실행하되 신뢰도 low", () => {
  const r = alignMode({ participantCount: 5, submitterCount: 2, forced: true });
  assert.equal(r.mode, "insufficient");
  assert.equal(r.canRun, true);
  assert.equal(r.confidence, "low");
  assert.match(r.message ?? "", /2명 중 5명만 참여한 결과/);
});

test("정렬 모드: single은 강제해도 실행하지 않는다", () => {
  const r = alignMode({ participantCount: 5, submitterCount: 1, forced: true });
  assert.equal(r.mode, "single");
  assert.equal(r.canRun, false, "비교 대상이 없으면 강제해도 의미가 없다");
});

test("미제출자: 응답한 사람을 빼고 나머지를 이름과 함께 돌려준다", () => {
  const people = [{ id: "par_1", name: "김민준" }, { id: "par_2", name: "이지수" }, { id: "par_3", name: "박지영" }];
  const missing = missingSubmitters(people, ["par_2"]);
  assert.deepEqual(missing, [{ id: "par_1", name: "김민준" }, { id: "par_3", name: "박지영" }]);
});

test("미제출자: 전원 제출이면 빈 배열", () => {
  const people = [{ id: "par_1", name: "김민준" }];
  assert.deepEqual(missingSubmitters(people, ["par_1"]), []);
});
