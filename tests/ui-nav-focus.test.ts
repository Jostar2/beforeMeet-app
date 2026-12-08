// 작업공간 탭 이동의 포커스·주소 판단(src/ui/workspace/navFocus.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { WorkspaceTab } from "@/ui/format";
import { anchoredScrollDelta, isOffscreen, isUserScrollKey, searchWithTab, watchScrollInput, shouldFallbackFocus, shouldFocusTarget, shouldFollowUrlTab, tabOfSearch, targetScroll } from "@/ui/workspace/navFocus";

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

test("대상 스크롤: 전부 화면 안이면 그대로, 화면보다 길면 위끝을 띠 아래로, 그 밖에는 이전처럼 옮긴다", () => {
  assert.equal(targetScroll(300, 700, 34, 900), "none", "전부 첫 화면 안: 탭 머리가 밀려나지 않게 그대로");
  assert.equal(targetScroll(34, 900, 34, 900), "none", "경계(띠 바로 아래 ~ 화면 아래끝)는 안");
  assert.equal(targetScroll(387, 1165, 34, 900), "into", "위끝만 보이고 아래(승인 버튼)가 화면 밖: 옮긴다");
  assert.equal(targetScroll(387, 1165, 33, 720), "top", "화면보다 긴 대상: 위끝을 띠 아래에");
  assert.equal(targetScroll(20, 300, 34, 900), "into", "띠에 가린 위끝은 보이는 것으로 치지 않는다");
  assert.equal(targetScroll(-200, 100, 0, 900), "into", "화면 위로 나간 대상");
  assert.equal(targetScroll(1400, 1500, 0, 844), "into", "첫 화면 밖");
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

test("anchoredScrollDelta: 대상 위 탭 머리(앵커)가 화면 안이면 스크롤하지 않고, 아니면 앵커 위끝을 띠 바로 아래에", () => {
  assert.equal(anchoredScrollDelta(194, 254, 61, 900), 0, "탭 머리가 띠 아래 화면 안: 그대로(안건이 길어도 안건 위끝에 맞추지 않는다)");
  assert.equal(anchoredScrollDelta(61, 121, 61, 900), 0, "경계(띠 바로 아래)는 안");
  assert.equal(anchoredScrollDelta(-200, -140, 61, 900), -261, "탭 머리가 화면 위로 나가 있으면 띠 아래로 내린다");
  assert.equal(anchoredScrollDelta(40, 100, 61, 900), -21, "탭 머리 위끝이 띠에 가렸으면 그만큼");
  assert.equal(anchoredScrollDelta(880, 940, 61, 900), 819, "탭 머리가 화면 아래로 걸쳤으면 위끝을 띠 아래로");
});

test("isUserScrollKey: 공개를 기다리는 동안 사람이 스크롤했는지는 스크롤 키로 본다(입력칸 안의 키는 글 편집)", () => {
  for (const key of ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "]) assert.equal(isUserScrollKey(key, false), true, key);
  assert.equal(isUserScrollKey("ArrowDown", true), false, "글상자 안의 화살표는 커서 이동");
  assert.equal(isUserScrollKey(" ", true), false, "글상자 안의 띄어쓰기");
  assert.equal(isUserScrollKey("Enter", false), false);
  assert.equal(isUserScrollKey("Tab", false), false, "Tab은 포커스 이동(스크롤 입력으로 세지 않는다)");
});

test("watchScrollInput: 브라우저가 스스로 옮긴 스크롤은 사람의 스크롤로 세지 않고, 사람의 스크롤 입력만 센다", () => {
  const start = { moved: false, pressed: false };
  const feed = (...inputs: Parameters<typeof watchScrollInput>[1][]) => inputs.reduce(watchScrollInput, start);
  assert.equal(feed({ kind: "scroll" }, { kind: "scroll" }).moved, false, "눌리지 않은 때의 스크롤 이벤트(문서 길이가 바뀌어 맨 아래에서 멈춤 등)는 세지 않는다");
  assert.equal(feed({ kind: "wheel" }).moved, true, "휠");
  assert.equal(feed({ kind: "touchmove" }).moved, true, "터치 끌기");
  assert.equal(feed({ kind: "key", key: "PageDown", editable: false }).moved, true, "스크롤 키");
  assert.equal(feed({ kind: "key", key: "ArrowDown", editable: true }).moved, false, "글상자 안의 화살표는 커서 이동");
  assert.equal(feed({ kind: "pointerdown" }, { kind: "scroll" }).moved, true, "누른 채 움직인 스크롤바");
  assert.equal(feed({ kind: "pointerdown" }, { kind: "pointerup" }, { kind: "scroll" }).moved, false, "누름이 끝난 뒤의 스크롤 이벤트는 세지 않는다");
  assert.equal(feed({ kind: "wheel" }, { kind: "pointerup" }).moved, true, "한 번 센 것은 남는다");
});

test("늦게 도착한 결과(AI 초안)의 화면 밖 판정: 띠 아래부터 화면 아래끝까지와 전혀 겹치지 않을 때만 화면 밖", () => {
  // 띠 높이 60, 화면 높이 800
  assert.equal(isOffscreen(100, 140, 60, 800), false, "화면 안");
  assert.equal(isOffscreen(780, 820, 60, 800), false, "아래끝에 걸침");
  assert.equal(isOffscreen(40, 70, 60, 800), false, "띠 밑에 걸침");
  assert.equal(isOffscreen(800, 840, 60, 800), true, "화면 아래");
  assert.equal(isOffscreen(1400, 1440, 60, 800), true, "한참 아래(기다리는 동안 위로 스크롤함)");
  assert.equal(isOffscreen(10, 60, 60, 800), true, "띠에 가려짐");
  assert.equal(isOffscreen(-300, -260, 60, 800), true, "화면 위");
});
