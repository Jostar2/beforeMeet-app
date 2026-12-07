"use client";
// 쓰임새: 화면 안 탭(작업공간 개요·내 입장·…). 탭 옆 숫자는 Counter(0이면 안 그림).
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";
import { Counter } from "./Counter";
import styles from "./Tabs.module.css";

export interface TabItem<V extends string = string> {
  value: V;
  label: string;
  /** 탭 옆 숫자(할 일 수 등). 0이면 그리지 않는다. */
  count?: number;
  /** 보조기기용 숫자 설명(예: "할 일 3개") */
  countLabel?: string;
}

export interface TabsProps<V extends string = string> {
  items: TabItem<V>[];
  /** 지금 열린 탭. URL(?tab=, #해시)과 맞추는 일은 쓰는 쪽이 한다. */
  value: V;
  onChange: (value: V) => void;
  label: string;
  /** 탭·패널 id 접두사. 한 화면에 Tabs가 둘 이상이면 서로 다르게. */
  idPrefix?: string;
  /** 열린 탭의 내용 */
  children?: ReactNode;
  /**
   * 탭 줄 바로 위에 붙는 줄(작업공간의 단계 탐색). 탭 줄과 같은 격자를 써서, 넓은 화면에서는 이 줄의 항목이 grid-column으로
   * 자기 탭들 위에 걸친다(탭마다 한 칸, 칸 수 --tab-count). 탭 목록 밖이라 탭 역할·키보드 동작에는 끼지 않는다.
   */
  rail?: ReactNode;
}

const tabId = (prefix: string, v: string) => `${prefix}-tab-${v}`;
const panelId = (prefix: string, v: string) => `${prefix}-panel-${v}`;

/**
 * WAI-ARIA tabs(자동 활성화). ←/→로 옮기며 바로 연다. Home/End는 처음/끝.
 * 열린 탭만 tabIndex 0이고, 패널은 열린 탭 하나만 그린다.
 */
export function Tabs<V extends string>({ items, value, onChange, label, idPrefix = "tabs", children, rail }: TabsProps<V>) {
  const listRef = useRef<HTMLDivElement>(null);

  // A deep link or a workflow action can select a tab without focusing it.
  // Move only the horizontal rail, preserving the reader's page position.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    function revealSelected() {
      const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!list || !selected) return;
      const rail = list.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (tab.left < rail.left + 8) list.scrollLeft -= rail.left + 8 - tab.left;
      else if (tab.right > rail.right - 8) list.scrollLeft += tab.right - rail.right + 8;
    }
    revealSelected();
    const observer = new ResizeObserver(revealSelected);
    observer.observe(list);
    for (const tab of list.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [value, items]);

  function move(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (index + 1) % items.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next === null) return;
    e.preventDefault();
    const target = items[next];
    listRef.current?.querySelector<HTMLButtonElement>(`#${CSS.escape(tabId(idPrefix, target.value))}`)?.focus();
    onChange(target.value);
  }

  const list = (
      <div ref={listRef} role="tablist" aria-label={label} className={styles.list}>
        {items.map((item, i) => {
          const selected = item.value === value;
          return (
            <button
              key={item.value}
              type="button"
              role="tab"
              id={tabId(idPrefix, item.value)}
              aria-selected={selected}
              aria-controls={panelId(idPrefix, item.value)}
              tabIndex={selected ? 0 : -1}
              className={styles.tab}
              onClick={() => { if (!selected) onChange(item.value); }}
              onKeyDown={(e) => move(e, i)}
            >
              {item.label}
              <Counter count={item.count} label={item.countLabel} />
            </button>
          );
        })}
      </div>
  );

  return (
    <div>
      {rail ? <div className={styles.rail} style={{ "--tab-count": items.length } as CSSProperties}>{rail}{list}</div> : list}
      <div role="tabpanel" id={panelId(idPrefix, value)} aria-labelledby={tabId(idPrefix, value)} tabIndex={0} className={styles.panel}>
        {children}
      </div>
    </div>
  );
}
