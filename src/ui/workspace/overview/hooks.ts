"use client";
// 개요·내 입장 탭이 같이 쓰는 작은 도구: 명령 실행 상태, navigate로 들어온 항목 보이기, 링크 복사.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { errorMessage, isAbortError } from "../../api";
import { anchoredScrollDelta, shouldFocusTarget, targetScroll, type NavigationFocusOptions } from "../navFocus";

/** Workspace가 navigate마다 올리는 포커스 요청 번호. key={tab}으로 탭 컴포넌트를 유지하면서도 같은 대상 반복 이동을 처리한다. */
export const FocusSeqContext = createContext(0);
export const useFocusSeq = (): number => useContext(FocusSeqContext);

/**
 * 동작 하나의 진행·오류 상태. run이 던진 오류(서버 DomainError 문장)를 error에 그대로 담는다.
 * 성공하면 true, 실패하면 false.
 */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const run = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      // 사용자가 확인 창에서 취소한 것(AI 실행 전 확인)은 오류로 보이지 않는다.
      setError(isAbortError(e) ? null : errorMessage(e));
      return false;
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, []);
  const clear = useCallback(() => setError(null), []);
  return { pending, error, run, clear, setError };
}

/**
 * focusSeq를 함께 보는 대상 포커스 이동. 같은 탭 안에서 같은 focusId로 다시 navigate해도 언마운트 없이 동작한다.
 */
export function useSeqNavigationFocus(
  focusId: string | null,
  { ready = true, block = "center", skipFocus = false, anchorId = null }: NavigationFocusOptions = {},
): void {
  const focusSeq = useFocusSeq();
  const seen = useRef<string | null>(null);
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId) { seen.current = null; return; }
    const key = `${focusSeq}:${focusId}`;
    const entering = seen.current !== key;
    seen.current = key;
    if (done.current === key || !ready) return;
    const el = document.getElementById(focusId);
    if (!el) return;
    done.current = key;
    const active = document.activeElement;
    if (!shouldFocusTarget(entering, !active || active === document.body)) return;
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
  });
}

/**
 * navigate(tab, targetId)로 들어온 항목을 보이게 하고 포커스한다. 요소는 id=targetId.
 * 포커스를 받을 수 없는 요소(목록 행 li 등)면 tabIndex=-1을 붙인다.
 * skipFocus: 스크롤만 한다(양식처럼 안의 첫 칸이 autoFocus로 포커스를 가져가는 경우).
 */
export function useFocusTarget(focusId: string | null, skipFocus = false) {
  // 규칙은 navFocus 한 곳: 들어온 커밋에서 바로, 대상이 늦게 생기면 포커스를 잃었을 때만(그 사이 옮긴 자리를 빼앗지 않는다).
  useSeqNavigationFocus(focusId, { block: "center", skipFocus });
}

/** 앱 안 경로("/p/...")를 이 서버의 절대 주소로. */
export const absoluteUrl = (path: string) => (typeof window === "undefined" ? path : new URL(path, window.location.origin).toString());

/** 클립보드에 쓴다. 보안 문맥이 아니면(LAN http) 옛 방식으로. 실패하면 false. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 아래 방식으로 다시 시도
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** 복사 버튼 상태. copied는 마지막으로 복사한 key, 2초 뒤 비운다. */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const copy = useCallback(async (key: string, text: string) => {
    const ok = await copyText(text);
    if (timer.current) clearTimeout(timer.current);
    setCopied(ok ? key : null);
    setFailed(ok ? null : key);
    timer.current = setTimeout(() => setCopied(null), 2000);
  }, []);
  return { copied, failed, copy };
}
