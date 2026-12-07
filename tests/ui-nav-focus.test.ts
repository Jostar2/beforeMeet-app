// 작업공간 탭 이동의 포커스·주소 판단(src/ui/workspace/navFocus.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { WorkspaceTab } from "@/ui/format";
import { searchWithTab, shouldFallbackFocus, shouldFocusTarget, shouldFollowUrlTab, shouldScrollToTarget, tabOfSearch } from "@/ui/workspace/navFocus";

const ALL: WorkspaceTab[] = ["overview", "stance", "cases", "triage", "align", "brief", "decisions"];
const PARTICIPANT: WorkspaceTab[] = ALL.filter((t) => t !== "triage");

test("대상 포커스: 들어온 커밋이면 포커스가 어디 있든 옮기고, 뒤의 커밋(대상이 늦게 생김)이면 포커스를 잃었을 때만", () => {
  assert.equal(shouldFocusTarget(true, false), true, "누른 안내 버튼이 같은 자리에 남아 있어도 목적지로");
  assert.equal(shouldFocusTarget(true, true), true);
  assert.equal(shouldFocusTarget(false, true), true, "늦게 생긴 대상: body면 옮긴다");
  assert.equal(shouldFocusTarget(false, false), false, "늦게 생긴 대상: 그 사이 사람이 옮긴 자리는 빼앗지 않는다");
});

test("대체 포커스: 탭을 옮겼고 대상이 지정되지 않았고 포커스를 잃었을 때만(대상이 지정된 이동에서는 대상이 나타날 자리를 먼저 차지하지 않는다)", () => {
  assert.equal(shouldFallbackFocus(true, null, true), true);
  assert.equal(shouldFallbackFocus(true, "agd_1", true), false, "대상이 지정됨: 아직 그려지지 않았어도 대체 자리로 옮기지 않는다");
  assert.equal(shouldFallbackFocus(true, null, false), false, "탭 줄에서 옮김: 탭 버튼에 남는다");
  assert.equal(shouldFallbackFocus(false, null, true), false, "처음 그릴 때는 옮기지 않는다");
});

test("주소 따르기: 지금 주소창 값과 같을 때만(늦게 돌아온 옛 주소는 따르지 않는다)", () => {
  // 탭을 사례 → 분류함으로 빠르게 바꿨고, 사례의 주소 변화가 늦게 도착: 주소창은 이미 분류함
  assert.equal(shouldFollowUrlTab("cases", "triage"), false);
  // 그 뒤 분류함 주소 도착
  assert.equal(shouldFollowUrlTab("triage", "triage"), true);
  // 뒤로 가기·주소 고침: 주소창이 그 값
  assert.equal(shouldFollowUrlTab("brief", "brief"), true);
});

test("대상 스크롤: 위끝이 띠 아래이고 화면 높이 60% 안이면 스크롤하지 않는다(#28 분류함과 같은 규칙)", () => {
  assert.equal(shouldScrollToTarget(300, 34, 900), false, "첫 화면 위쪽: 탭 머리가 밀려나지 않게 그대로");
  assert.equal(shouldScrollToTarget(540, 34, 900), false, "60% 경계는 안");
  assert.equal(shouldScrollToTarget(541, 34, 900), true, "화면 아래쪽이면 맞춘다");
  assert.equal(shouldScrollToTarget(20, 34, 900), true, "띠에 가린 위끝은 보이는 것으로 치지 않는다");
  assert.equal(shouldScrollToTarget(-200, 0, 900), true, "화면 위로 나간 대상");
  assert.equal(shouldScrollToTarget(1400, 0, 844), true, "첫 화면 밖");
});

test("tabOfSearch: 없거나 허용되지 않은 값은 개요", () => {
  assert.equal(tabOfSearch("?tab=brief", ALL), "brief");
  assert.equal(tabOfSearch("", ALL), "overview");
  assert.equal(tabOfSearch("?tab=zzz", ALL), "overview");
  assert.equal(tabOfSearch("?tab=triage", PARTICIPANT), "overview", "참석자에게 분류함은 없다");
  assert.equal(tabOfSearch("?x=1&tab=cases", ALL), "cases");
});

test("searchWithTab: 다른 검색어는 그대로, 개요는 tab을 지운다", () => {
  assert.equal(searchWithTab("", "cases"), "?tab=cases");
  assert.equal(searchWithTab("?tab=cases", "overview"), "");
  assert.equal(searchWithTab("?x=1&tab=cases", "brief"), "?x=1&tab=brief");
  assert.equal(searchWithTab("?x=1", "overview"), "?x=1");
});
