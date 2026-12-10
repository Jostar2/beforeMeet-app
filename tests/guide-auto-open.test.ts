// 화면별 첫 진입 화면 가이드(SpotlightTour) 자동 펼침 판정 및 결정 이유 UUID 정돈 단위 테스트.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanDisplayProse, cleanDisplayTitle } from "@/ui/format";
import { guideAreaFor, guideFlowMediaFor, guideSeenKey, shouldAutoOpenGuide } from "@/ui/guide/tour-steps";

test("shouldAutoOpenGuide: 화면별 첫 진입(autoOpen=true, seen=false)은 자동으로 펼치고, 본 뒤에는 다시 열지 않는다", () => {
  assert.equal(shouldAutoOpenGuide({ autoOpen: true, search: "", seen: false }), "first-visit");
  assert.equal(shouldAutoOpenGuide({ autoOpen: true, search: "", seen: true }), null);
});

test("shouldAutoOpenGuide: 테스트 모드(autoOpen=false)와 ?guide=0에서는 자동으로 열리지 않고, ?guide=1은 항상 연다", () => {
  assert.equal(shouldAutoOpenGuide({ autoOpen: false, search: "", seen: false }), null);
  assert.equal(shouldAutoOpenGuide({ autoOpen: true, search: "?guide=0", seen: false }), null);
  assert.equal(shouldAutoOpenGuide({ autoOpen: false, search: "?guide=1", seen: true }), "forced");
  assert.equal(shouldAutoOpenGuide({ autoOpen: true, search: "?foo=1&guide=1", seen: true }), "forced");
});

test("guideSeenKey & guideFlowMediaFor: 홈·새 회의·작업공간(체험 이어하기 포함)·결정 노트가 각자 독립 키와 플로우 모션을 갖는다", () => {
  assert.equal(guideAreaFor("/"), "home");
  assert.equal(guideAreaFor("/new"), "new");
  assert.equal(guideAreaFor("/p/par_abc.mac"), "workspace");
  assert.equal(guideAreaFor("/casebook"), "casebook");

  const keys = new Set([guideSeenKey("/"), guideSeenKey("/new"), guideSeenKey("/p/par_1.x"), guideSeenKey("/casebook")]);
  assert.equal(keys.size, 4);
  assert.equal(guideSeenKey("/p/par_1.x"), guideSeenKey("/p/par_2.y"));

  assert.equal(guideFlowMediaFor("/")?.src, "/guides/flow-home.webp");
  assert.equal(guideFlowMediaFor("/new")?.src, "/guides/flow-new.webp");
  assert.equal(guideFlowMediaFor("/p/par_1.x")?.src, "/guides/flow-workspace.webp");
  assert.equal(guideFlowMediaFor("/casebook")?.src, "/guides/flow-casebook.webp");
});

test("cleanDisplayProse & cleanDisplayTitle: 옛 AI 결정 이유의 내부 DB UUID와 [합성] 말머리를 깔끔히 정돈한다", () => {
  const dirty = "네 역할 중 PM(ans_1269949c1f3a4b0caf6ef6a9d0a6e27d), 디자인(ans_151c067079854b6882ea2a808d789c1f)이 답했다(ans_5f69ab20d00a445e99f11e55cc974cd9, ans_714893b7768244b9b10388ca2e01a9ea). 짚었다(card_9337b57107be47bd8cc22c2c22765c42).";
  assert.equal(
    cleanDisplayProse(dirty),
    "네 역할 중 PM, 디자인이 답했다. 짚었다.",
  );
  assert.equal(cleanDisplayTitle("[합성] 결제 실패 처리 사전 조율"), "[체험 예시] 결제 실패 처리 사전 조율");
  assert.equal(cleanDisplayTitle("[합성 예시] 결제 지연 사전 조율"), "[체험 예시] 결제 지연 사전 조율");
  assert.equal(cleanDisplayTitle("일반 회의 제목"), "일반 회의 제목");
});
