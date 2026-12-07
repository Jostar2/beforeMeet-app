"use client";
// 쓰임새: 줄 수로 접은 글이 넘치는지 잰다("더 보기"·"이유 펼치기" 버튼을 넘칠 때만 두기 위해).
// 폭이 바뀌면(ResizeObserver), 글꼴을 다 받은 뒤(document.fonts.ready, 그 뒤 글꼴 로드가 끝날 때마다) 다시 잰다.
// 접힌 높이는 줄 수로 고정이라 글꼴만 바뀌어 글자가 다시 흐르면 ResizeObserver가 불리지 않기 때문이다. 고정 지연은 쓰지 않는다.
import { useLayoutEffect, useState, type RefObject } from "react";

/** 접힌 상자가 넘치는지(반올림 오차 1px은 넘침으로 보지 않는다). */
export function isOverflowing(scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight > clientHeight + 1;
}

/**
 * ref 요소가 접힌 상태에서 넘치는지. enabled가 false(펼친 동안)면 재지 않고 마지막 값을 둔다.
 * key가 바뀌면(글이 바뀌면) 다시 잰다.
 */
export function useOverflow(ref: RefObject<HTMLElement | null>, enabled: boolean, key: unknown): boolean {
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let live = true;
    const measure = () => { if (live) setOverflows(isOverflowing(el.scrollHeight, el.clientHeight)); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    void fonts?.ready.then(measure);
    fonts?.addEventListener("loadingdone", measure);
    return () => { live = false; observer.disconnect(); fonts?.removeEventListener("loadingdone", measure); };
  }, [ref, enabled, key]);
  return overflows;
}
