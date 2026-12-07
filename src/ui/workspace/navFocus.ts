"use client";
// navigate(tab, targetId)로 들어온 대상에 포커스를 옮기는 규칙 한 곳(개요·내 입장·사례·분류함·브리프·결정 탭이 같이 쓴다).
//
// 늦게 오는 포커스 이동은 키보드 사용자가 이미 옮긴 자리를 빼앗는다(다음 프레임에 옮기면, 그 사이 누른 Tab·Enter가 엉뚱한 곳에 떨어진다).
// 그래서 다음 프레임·고정 지연·폴링을 쓰지 않고, 화면이 그려진 커밋의 효과에서 옮긴다:
// - 들어온 커밋(그 대상으로 처음 그린 커밋): 대상이 있으면 바로 옮긴다. 사람이 누른 이동의 목적지다(누른 버튼은 사라졌거나 다른 글자로 바뀌었다).
// - 그 커밋에 대상이 없었으면(아직 준비 전) 뒤의 커밋에서 대상이 생길 때 한 번 보되, 포커스가 body(잃은 상태)일 때만 옮긴다.
//   그 사이 사람이 다른 곳으로 옮겼으면 건드리지 않는다.
import { useEffect, useRef } from "react";

export interface NavigationFocusOptions {
  /** false면 아직 보지 않는다(예: 제출 전 잠긴 탭). 준비된 뒤의 커밋은 "뒤의 커밋" 규칙을 따른다. */
  ready?: boolean;
  /** 스크롤 위치 */
  block?: ScrollLogicalPosition;
  /** 스크롤만 한다(양식처럼 안의 첫 칸이 스스로 포커스를 가져가는 경우) */
  skipFocus?: boolean;
}

export function useNavigationFocus(focusId: string | null, { ready = true, block = "center", skipFocus = false }: NavigationFocusOptions = {}): void {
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
    const active = document.activeElement;
    if (!entering && active && active !== document.body) return;
    el.scrollIntoView({ block });
    if (skipFocus) return;
    if (!el.hasAttribute("tabindex") && el.tabIndex < 0) el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
  });
}
