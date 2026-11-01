"use client";
// 쓰임새: 행마다 붙는 조작(편집, 삭제, 재발급, 순서 등)을 ⋯ 버튼 하나 뒤로 옮긴다(ui-rules 6절). 기능은 빼지 않고 숨긴다.
// WAI-ARIA menu button: Enter·Space·↓로 열고 첫 항목, ↑로 열면 끝 항목. ↑↓ Home End로 옮기고 Esc·Tab·바깥 누름으로 닫는다.
import { Ellipsis } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import styles from "./Overflow.module.css";

export interface OverflowItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** danger: 지우기·빼기 같은 되돌리기 어려운 동작(빨간 글자) */
  tone?: "default" | "danger";
  /** 항목 아래 작은 설명(왜 잠겼는지 등) */
  hint?: string;
  icon?: ReactNode;
}

export interface OverflowProps {
  /**
   * 버튼 이름(보조기기·같은 이름 버튼 검사). 화면 안에서 겹치지 않게 대상까지 쓴다.
   * 예: "나래 참석자 동작", "안건 1 동작".
   */
  label: string;
  items: OverflowItem[];
  /** 메뉴를 버튼의 오른쪽 끝(end, 기본)이나 왼쪽 끝(start)에 맞춘다. */
  align?: "start" | "end";
  /** 버튼에 보이는 글자(기본은 ⋯ 아이콘만) */
  children?: ReactNode;
  size?: "md" | "sm";
}

const GAP = 4;
const EDGE = 8;

export function Overflow({ label, items, align = "end", children, size = "sm" }: OverflowProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const firstFocus = useRef<"first" | "last">("first");
  const menuId = useId();
  const triggerId = useId();

  const enabled = useCallback(() => Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? []), []);

  const close = useCallback((restore: boolean) => {
    setOpen(false);
    if (restore) triggerRef.current?.focus();
  }, []);

  // 메뉴는 position: fixed로 그려 목록의 overflow: hidden에 잘리지 않게 한다. 화면 밖으로 나가면 반대쪽에 붙인다.
  // 위치는 DOM에 바로 쓴다(스크롤마다 다시 그리지 않게).
  const place = useCallback(() => {
    const t = triggerRef.current;
    const m = menuRef.current;
    if (!t || !m) return;
    const r = t.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    m.style.minWidth = `${Math.min(Math.max(r.width, 160), vw - EDGE * 2)}px`;
    m.style.maxWidth = `${vw - EDGE * 2}px`;
    const mw = m.offsetWidth;
    const mh = m.offsetHeight;
    let left = align === "end" ? r.right - mw : r.left;
    left = Math.max(EDGE, Math.min(left, vw - mw - EDGE));
    let top = r.bottom + GAP;
    if (top + mh > vh - EDGE && r.top - GAP - mh > EDGE) top = r.top - GAP - mh;
    m.style.top = `${top}px`;
    m.style.left = `${left}px`;
    m.style.visibility = "visible";
  }, [align]);

  // 열리면 자리를 잡고 첫(또는 끝) 항목으로 포커스
  useLayoutEffect(() => {
    if (!open) return;
    place();
    const list = enabled();
    (firstFocus.current === "last" ? list[list.length - 1] : list[0])?.focus();
  }, [open, place, enabled]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onMove = () => place();
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, close, place]);

  function openMenu(focus: "first" | "last") {
    firstFocus.current = focus;
    setOpen(true);
  }

  function onTriggerKey(e: KeyboardEvent<HTMLButtonElement>) {
    // Enter·Space는 버튼의 click으로 연다(키보드 click과 겹쳐 두 번 토글되지 않게).
    if (e.key === "ArrowDown") {
      e.preventDefault();
      openMenu("first");
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      openMenu("last");
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      close(true);
    }
  }

  function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
    const list = enabled();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (e.key === "ArrowDown") next = list[(i + 1) % list.length];
    else if (e.key === "ArrowUp") next = list[(i - 1 + list.length) % list.length];
    else if (e.key === "Home") next = list[0];
    else if (e.key === "End") next = list[list.length - 1];
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); return; }
    else if (e.key === "Tab") { close(false); return; } // 포커스는 Tab 순서대로 다음 요소로 간다
    if (next) { e.preventDefault(); next.focus(); }
  }

  function choose(item: OverflowItem) {
    if (item.disabled) return;
    // 포커스를 먼저 버튼에 돌려야, 항목이 연 대화상자가 닫힐 때 이 버튼으로 돌아온다.
    close(true);
    item.onSelect();
  }

  return (
    <span className={styles.wrap}>
      <button
        ref={triggerRef}
        type="button"
        id={triggerId}
        className={[styles.trigger, size === "md" ? styles.md : "", children ? styles.withText : ""].filter(Boolean).join(" ")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={children ? undefined : label}
        title={children ? undefined : label}
        onClick={() => (open ? close(true) : openMenu("first"))}
        onKeyDown={onTriggerKey}
      >
        {children ?? <Ellipsis size={16} aria-hidden="true" />}
        {children ? <span className="sr-only">{` (${label})`}</span> : null}
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-labelledby={triggerId}
          className={styles.menu}
          onKeyDown={onMenuKey}
        >
          {items.map((item, i) => (
            <button
              key={`${item.label}-${i}`}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              className={[styles.item, item.tone === "danger" ? styles.danger : ""].filter(Boolean).join(" ")}
              onClick={() => choose(item)}
            >
              {item.icon ? <span className={styles.icon} aria-hidden="true">{item.icon}</span> : null}
              <span className={styles.text}>
                <span>{item.label}</span>
                {item.hint ? <span className={styles.hint}>{item.hint}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
