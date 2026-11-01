"use client";
import type { KeyboardEvent, ReactNode } from "react";
import { useRef } from "react";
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
}

const tabId = (prefix: string, v: string) => `${prefix}-tab-${v}`;
const panelId = (prefix: string, v: string) => `${prefix}-panel-${v}`;

/**
 * WAI-ARIA tabs(자동 활성화). ←/→로 옮기며 바로 연다. Home/End는 처음/끝.
 * 열린 탭만 tabIndex 0이고, 패널은 열린 탭 하나만 그린다.
 */
export function Tabs<V extends string>({ items, value, onChange, label, idPrefix = "tabs", children }: TabsProps<V>) {
  const listRef = useRef<HTMLDivElement>(null);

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

  return (
    <div>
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
              {item.count ? (
                <span className={styles.count}>
                  <span aria-hidden="true">{item.count}</span>
                  <span className="sr-only">{item.countLabel ?? `${item.count}개`}</span>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={panelId(idPrefix, value)} aria-labelledby={tabId(idPrefix, value)} tabIndex={0} className={styles.panel}>
        {children}
      </div>
    </div>
  );
}
