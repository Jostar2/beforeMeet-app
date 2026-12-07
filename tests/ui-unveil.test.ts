// 공개 순간 전환 상태(src/ui/workspace/cases/unveil.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { settleUnveil, startUnveil } from "@/ui/workspace/cases/unveil";

test("전환 시작: 가릴 남의 카드가 있고 움직임 줄이기가 아닐 때만 playing", () => {
  assert.equal(startUnveil(3, false), "playing");
  assert.equal(startUnveil(0, false), null, "내가 처음 낸 사람(가릴 카드 0장): animationend가 오지 않아 playing에 남지 않게 시작하지 않는다");
  assert.equal(startUnveil(3, true), null, "움직임 줄이기");
});

test("전환 정리: 도는 중 줄이 화면에서 빠지면(행 접음) done, 그 밖에는 그대로", () => {
  assert.equal(settleUnveil("playing", false), "done", "도는 중 행을 접음: 가림을 빼고 다시 펴도 돌지 않게");
  assert.equal(settleUnveil("playing", true), "playing");
  assert.equal(settleUnveil("done", false), "done");
  assert.equal(settleUnveil(null, false), null);
});
