"use client";
// 작업공간 탭 이동의 포커스·주소 규칙 한 곳. 판단은 순수 함수(단위 테스트: tests/ui-nav-focus.test.ts), 훅은 그 판단을 커밋의 효과에서 쓴다.
//
// 늦게 오는 포커스 이동은 키보드 사용자가 이미 옮긴 자리를 빼앗는다(다음 프레임에 옮기면, 그 사이 누른 Tab·Enter가 엉뚱한 곳에 떨어진다).
// 그래서 다음 프레임·고정 지연·폴링을 쓰지 않고, 화면이 그려진 커밋의 효과에서 옮긴다.
// - 대상이 지정된 이동(navigate(tab, targetId)): 들어온 커밋(그 대상으로 처음 그린 커밋)에 대상이 있으면 바로 옮긴다. 사람이 누른 이동의 목적지다.
//   그 커밋에 대상이 없었으면(아직 준비 전) 뒤의 커밋에서 대상이 생길 때 한 번 보되, 포커스가 body(잃은 상태)일 때만 옮긴다.
//   작업공간의 대체 포커스(체험 안내·탭 내용)는 이런 이동에서는 하지 않는다(대상이 나타날 자리를 먼저 차지하지 않게).
// - 대상이 없는 이동: 누른 버튼이 사라져 포커스가 body면 그 커밋에서 대체 자리로 한 번.
// 분류함은 #28의 자체 효과(그린 커밋에서 카드로, 머리가 보이면 스크롤하지 않음)가 같은 규칙을 따른다.
// 스크롤: 대상 전부가 이미 화면 안이면 스크롤하지 않고, 화면보다 긴 대상은 위끝을 띠 아래에 맞춘다(targetScroll).
import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceTab } from "../format";

/** 대상 포커스를 지금 옮길지: 들어온 커밋이면 옮기고, 뒤의 커밋이면 포커스를 잃었을 때만. */
export function shouldFocusTarget(entering: boolean, activeIsBody: boolean): boolean {
  return entering || activeIsBody;
}

/** 처리 뒤 결과 자리로 포커스를 옮길지: 포커스를 잃었을 때(body)만. 기다리는 동안 사람이 옮긴 자리는 빼앗지 않는다(useFocusAfterAction). */
export function shouldFocusAfterAction(activeIsBody: boolean): boolean {
  return activeIsBody;
}

/** 작업공간의 대체 포커스(체험 안내·탭 내용)를 지금 옮길지: 탭을 옮겼고, 대상이 지정되지 않았고, 포커스를 잃었을 때만. */
export function shouldFallbackFocus(navigated: boolean, targetId: string | null, activeIsBody: boolean): boolean {
  return navigated && !targetId && activeIsBody;
}

/**
 * 주소의 탭 값(useSearchParams)이 바뀌었을 때 화면 탭이 따를지. 화면 탭이 정본이고 주소는 그것을 따라간다.
 * 지금 주소창(location)의 값과 같을 때만 따른다: 뒤로·앞으로 가기·주소 고침은 주소창이 그 값이다.
 * 내가 쓴 주소가 늦게 돌아온 것(그 사이 더 새 탭을 골라 주소창은 이미 다른 값)은 따르지 않는다(떠난 탭으로 되돌아가지 않게).
 */
export function shouldFollowUrlTab(fromUrl: WorkspaceTab, liveUrlTab: WorkspaceTab): boolean {
  return fromUrl === liveUrlTab;
}

/** html의 scroll-padding-bottom(모바일 아래 고정 주 버튼 높이)을 읽어 하단 가시 경계에서 뺀다. SSR·단위 테스트(Node)에서는 0. */
function readScrollPaddingBottom(): number {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function" || !document.documentElement) return 0;
  return Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
}

/**
 * 대상으로 옮길 때 어떻게 스크롤할지. 대상 전부가 이미 화면 안(맨 위에 붙은 띠 --sticky-top 아래부터 아래 고정바 위까지)이면 "none"
 * (탭 머리·탭 줄이 화면 밖으로 밀리지 않게). 대상이 가시 화면보다 길면 "top"(위끝을 띠 바로 아래에), 아니면 "into"(이전처럼
 * scrollIntoView). 분류함은 #28의 자체 규칙(카드 머리가 보이면 스크롤하지 않음)을 따로 쓴다.
 */
export function targetScroll(
  top: number,
  bottom: number,
  inset: number,
  viewportHeight: number,
  bottomInset: number = readScrollPaddingBottom(),
): "none" | "top" | "into" {
  const visibleBottom = Math.max(inset, viewportHeight - Math.max(0, bottomInset));
  if (top >= inset && bottom <= visibleBottom) return "none";
  return bottom - top > visibleBottom - inset ? "top" : "into";
}

/**
 * 대상 바로 위에 함께 보여야 할 것(앵커, 예: 사례 탭 머리의 다음 행동)이 있는 이동의 스크롤 양. 앵커가 이미 화면 안(띠 아래부터
 * 화면 아래끝까지)이면 0(스크롤하지 않는다. 대상은 앵커 바로 아래에서 시작한다). 아니면 앵커 위끝을 띠 바로 아래에 맞추는 양.
 * 대상 위끝을 띠에 맞추면 앵커(다음 행동)가 띠 밑으로 밀려 가려지므로 대상 대신 앵커로 잰다.
 */
export function anchoredScrollDelta(anchorTop: number, anchorBottom: number, inset: number, viewportHeight: number): number {
  return anchorTop >= inset && anchorBottom <= viewportHeight ? 0 : anchorTop - inset;
}

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/** 사람이 화면을 스크롤하려고 누른 키인지. 입력칸·선택 상자 안의 키는 글 편집·값 고르기라 세지 않는다. */
export function isUserScrollKey(key: string, editable: boolean): boolean {
  return !editable && SCROLL_KEYS.has(key);
}

export type ScrollInput =
  | { kind: "wheel" | "touchmove" | "pointerdown" | "pointerup" | "scroll" }
  | { kind: "key"; key: string; editable: boolean };
export interface ScrollWatch { moved: boolean; pressed: boolean }

/**
 * 기다리는 동안 사람이 화면을 스크롤했는지 한 입력씩 갱신한다(순수 함수). 사람의 스크롤 입력만 센다: 휠, 터치 끌기, 스크롤 키
 * (입력칸 밖), 누른 채 움직인 스크롤바(눌린 동안의 스크롤). 눌리지 않은 때의 스크롤 이벤트(문서 길이가 바뀌어 브라우저가 스스로
 * 옮긴 것, 맨 아래에서 멈춤·스크롤 고정)는 세지 않는다.
 */
export function watchScrollInput(s: ScrollWatch, e: ScrollInput): ScrollWatch {
  switch (e.kind) {
    case "wheel":
    case "touchmove":
      return s.moved ? s : { ...s, moved: true };
    case "key":
      return !s.moved && isUserScrollKey(e.key, e.editable) ? { ...s, moved: true } : s;
    case "pointerdown":
      return { ...s, pressed: true };
    case "pointerup":
      return { ...s, pressed: false };
    case "scroll":
      return s.pressed && !s.moved ? { ...s, moved: true } : s;
  }
}

/** 기다리는 동안의 스크롤 듣기. moved()는 듣기 시작한 뒤 사람이 화면을 스크롤했는지(watchScrollInput 규칙), stop()은 듣기를 끝낸다. */
export interface ScrollWatchHandle { moved: () => boolean; stop: () => void }

/** 사람의 스크롤 입력(휠·터치 끌기·스크롤 키·누른 채 움직인 스크롤바)을 듣기 시작한다. 사례 답 제출(CaseCard)과 같은 규칙. */
export function startScrollWatch(): ScrollWatchHandle {
  let watch: ScrollWatch = { moved: false, pressed: false };
  const feed = (e: ScrollInput) => { watch = watchScrollInput(watch, e); };
  const onWheel = () => feed({ kind: "wheel" });
  const onTouch = () => feed({ kind: "touchmove" });
  const onKey = (e: KeyboardEvent) => feed({ kind: "key", key: e.key, editable: isEditableTarget(e.target) });
  const onDown = () => feed({ kind: "pointerdown" });
  const onUp = () => feed({ kind: "pointerup" });
  const onScroll = () => feed({ kind: "scroll" });
  const passive = { passive: true, capture: true } as const;
  window.addEventListener("wheel", onWheel, passive);
  window.addEventListener("touchmove", onTouch, passive);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onUp, true);
  window.addEventListener("scroll", onScroll, { passive: true });
  let stopped = false;
  return {
    moved: () => watch.moved,
    stop: () => {
      if (stopped) return;
      stopped = true;
      window.removeEventListener("wheel", onWheel, passive);
      window.removeEventListener("touchmove", onTouch, passive);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("scroll", onScroll);
    },
  };
}

/** 대상이 가시 화면(띠 아래부터 아래 고정바 위까지)과 전혀 겹치지 않는지. */
export function isOffscreen(
  top: number,
  bottom: number,
  inset: number,
  viewportHeight: number,
  bottomInset: number = readScrollPaddingBottom(),
): boolean {
  const visibleBottom = Math.max(inset, viewportHeight - Math.max(0, bottomInset));
  return bottom <= inset || top >= visibleBottom;
}

/** 키 입력 대상이 글을 쓰거나 값을 고르는 칸인지(입력칸·글상자·선택 상자·편집 가능한 요소). */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** 주소의 tab 값을 허용 탭으로(없거나 허용되지 않으면 개요). */
export function tabOfSearch(search: string, allowed: readonly WorkspaceTab[]): WorkspaceTab {
  const v = new URLSearchParams(search).get("tab");
  return v !== null && (allowed as readonly string[]).includes(v) ? (v as WorkspaceTab) : "overview";
}

/** 지금 주소에 탭 값을 쓴 주소(다른 검색어는 그대로, 개요는 tab을 지운다). */
export function searchWithTab(search: string, tab: WorkspaceTab): string {
  const params = new URLSearchParams(search);
  if (tab === "overview") params.delete("tab");
  else params.set("tab", tab);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

const activeIsBody = () => { const a = document.activeElement; return !a || a === document.body; };

/**
 * 한 자리 안의 동작(이의·상태 바꾸기·AI 초안 받기 등)으로 누른 버튼이 사라졌을 때 그 결과 자리로 한 번 옮긴다.
 * 포커스를 잃었을 때(body)만 옮긴다(사람이 이미 옮긴 자리는 빼앗지 않는다). scroll이면 대상이 화면 밖일 때만 targetScroll 규칙으로
 * 옮기고(전부 보이면 그대로), 아니면 스크롤하지 않는다. onlyInView면 대상이 화면과 전혀 겹치지 않을 때 스크롤·포커스 모두 하지 않는다
 * (늦게 도착한 결과가 읽던 자리를 빼앗지 않게). 포커스를 받지 못하는 요소면 tabindex=-1을 붙인다. 옮겼으면 true.
 */
export function focusIfLost(el: HTMLElement | null, { scroll = false, onlyInView = false }: { scroll?: boolean; onlyInView?: boolean } = {}): boolean {
  if (!el || !shouldFocusTarget(false, activeIsBody())) return false;
  const inset = Number.parseFloat(getComputedStyle(el).getPropertyValue("--sticky-top")) || 0;
  const r = el.getBoundingClientRect();
  if (onlyInView && isOffscreen(r.top, r.bottom, inset, window.innerHeight)) return false;
  if (scroll) {
    const how = targetScroll(r.top, r.bottom, inset, window.innerHeight);
    if (how === "top") window.scrollBy({ top: r.top - inset });
    else if (how === "into") el.scrollIntoView({ block: "center" });
  }
  if (!el.hasAttribute("tabindex") && el.tabIndex < 0) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
  return true;
}

export interface NavigationFocusOptions {
  /** false면 아직 보지 않는다(예: 제출 전 잠긴 탭). 준비된 뒤의 커밋은 "뒤의 커밋" 규칙을 따른다. */
  ready?: boolean;
  /** 스크롤 위치 */
  block?: ScrollLogicalPosition;
  /** 스크롤만 한다(양식처럼 안의 첫 칸이 스스로 포커스를 가져가는 경우) */
  skipFocus?: boolean;
  /** 스크롤을 잴 앵커의 id(anchoredScrollDelta). 포커스는 대상으로 간다. 없거나 그려지지 않았으면 대상으로 잰다. */
  anchorId?: string | null;
}

export function useNavigationFocus(focusId: string | null, { ready = true, block = "center", skipFocus = false, anchorId = null }: NavigationFocusOptions = {}): void {
  const seen = useRef<string | null>(null);
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId) { seen.current = null; return; }
    const entering = seen.current !== focusId;
    seen.current = focusId;
    if (done.current === focusId || !ready) return;
    const el = document.getElementById(focusId);
    if (!el) return;
    done.current = focusId;
    if (!shouldFocusTarget(entering, activeIsBody())) return;
    scrollAndFocus(el, { block, skipFocus, anchorId });
  });
}

/** 대상이 화면 밖일 때만 스크롤하고(targetScroll·anchoredScrollDelta) 포커스한다. */
function scrollAndFocus(el: HTMLElement, { block = "center", skipFocus = false, anchorId = null }: Pick<NavigationFocusOptions, "block" | "skipFocus" | "anchorId">): void {
  const inset = Number.parseFloat(getComputedStyle(el).getPropertyValue("--sticky-top")) || 0;
  const anchor = anchorId ? document.getElementById(anchorId) : null;
  if (anchor) {
    const a = anchor.getBoundingClientRect();
    const delta = anchoredScrollDelta(a.top, a.bottom, inset, window.innerHeight);
    if (delta !== 0) window.scrollBy({ top: delta });
  } else {
    const r = el.getBoundingClientRect();
    const how = targetScroll(r.top, r.bottom, inset, window.innerHeight);
    if (how === "top") window.scrollBy({ top: r.top - inset });
    else if (how === "into") el.scrollIntoView({ block });
  }
  if (skipFocus) return;
  if (!el.hasAttribute("tabindex") && el.tabIndex < 0) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
}

/**
 * 처리(게시·이의 걸기·참석자 추가) 뒤 결과 자리로 포커스를 옮기는 함수를 준다. 누른 버튼이 양식과 함께 사라져 포커스가 body로
 * 떨어졌을 때만 옮긴다(shouldFocusAfterAction): 응답을 기다리는 동안 사람이 다른 입력칸으로 옮겨 타자 중이면 빼앗지 않는다.
 * 대상이 그 커밋에 아직 없으면(뷰가 뒤 커밋에 온다) 대상이 생기는 커밋에서 한 번 본다. 부를 때마다 한 번(같은 id도 다시).
 * 대상이 이미 화면 안이면 스크롤하지 않는다(읽던 자리를 당기지 않는다).
 */
export function useFocusAfterAction(block: ScrollLogicalPosition = "center"): (id: string) => void {
  const [request, setRequest] = useState<{ id: string; seq: number } | null>(null);
  const done = useRef(0);
  useEffect(() => {
    if (!request || done.current === request.seq) return;
    const el = document.getElementById(request.id);
    if (!el) return;
    done.current = request.seq;
    if (!shouldFocusAfterAction(activeIsBody())) return;
    scrollAndFocus(el, { block });
  });
  return useCallback((id: string) => setRequest((r) => ({ id, seq: (r?.seq ?? 0) + 1 })), []);
}

/** 탭을 옮긴 커밋의 효과에서 대체 포커스(체험 안내, 없으면 탭 내용). 자식(옮겨 간 탭)의 대상 포커스 효과가 먼저 돈 뒤다. */
export function useFallbackFocus(navSeq: number, tab: WorkspaceTab, targetId: string | null): void {
  useEffect(() => {
    if (!shouldFallbackFocus(navSeq > 0, targetId, activeIsBody())) return;
    const target = document.querySelector<HTMLElement>("[data-demo-step]") ?? document.getElementById(`ws-panel-${tab}`);
    target?.focus({ preventScroll: true });
  }, [navSeq, tab, targetId]);
}
