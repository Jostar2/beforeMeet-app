// 첫 진입 시 화면 가이드(SpotlightTour) 자동 펼침 판정 단위 테스트.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldAutoOpenGuide } from "@/ui/guide/tour-steps";

test("shouldAutoOpenGuide: 첫 진입(autoOpen=true, seen=false)은 자동으로 펼치고, 한 번 본 뒤에는 다시 열지 않는다", () => {
  assert.equal(shouldAutoOpenGuide({ autoOpen: true, search: "", seen: false }), "first-visit");
  assert.equal(shouldAutoOpenGuide({ autoOpen: true, search: "", seen: true }), null);
});

test("shouldAutoOpenGuide: 테스트 모드(autoOpen=false)와 ?guide=0에서는 자동으로 열리지 않고, ?guide=1은 항상 연다", () => {
  assert.equal(shouldAutoOpenGuide({ autoOpen: false, search: "", seen: false }), null);
  assert.equal(shouldAutoOpenGuide({ autoOpen: true, search: "?guide=0", seen: false }), null);
  assert.equal(shouldAutoOpenGuide({ autoOpen: false, search: "?guide=1", seen: true }), "forced");
  assert.equal(shouldAutoOpenGuide({ autoOpen: true, search: "?foo=1&guide=1", seen: true }), "forced");
});
