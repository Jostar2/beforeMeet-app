"use client";
// 개요·내 입장 탭이 같이 쓰는 작은 도구: 명령 실행 상태, navigate로 들어온 항목 보이기, 링크 복사.
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../../api";

/**
 * 동작 하나의 진행·오류 상태. run이 던진 오류(서버 DomainError 문장)를 error에 그대로 담는다.
 * 성공하면 true, 실패하면 false.
 */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    setPending(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      // 사용자가 확인 창에서 취소한 것(AI 실행 전 확인)은 오류로 보이지 않는다.
      setError(e instanceof DOMException && e.name === "AbortError" ? null : errorMessage(e));
      return false;
    } finally {
      setPending(false);
    }
  }, []);
  const clear = useCallback(() => setError(null), []);
  return { pending, error, run, clear, setError };
}

/**
 * navigate(tab, targetId)로 들어온 항목을 보이게 하고 포커스한다. 요소는 id=targetId.
 * 포커스를 받을 수 없는 요소(목록 행 li 등)면 tabIndex=-1을 붙인다.
 * skipFocus: 스크롤만 한다(양식처럼 안의 첫 칸이 autoFocus로 포커스를 가져가는 경우).
 */
export function useFocusTarget(focusId: string | null, skipFocus = false) {
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId || done.current === focusId) return;
    const el = document.getElementById(focusId);
    if (!el) return;
    done.current = focusId;
    el.scrollIntoView({ block: "center" });
    if (skipFocus) return;
    if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
  });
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
