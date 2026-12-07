"use client";
// 분류함의 "후보 n · 처리됨 n" 전환(E4 3차): 탭 머리 오른쪽의 조용한 글자 전환. 처리됨이 1개 이상이고 후보가 남았을 때만 그린다
// (처리됨이 0개면 후보뿐이라 전환이 없고, 후보가 0개면 다 분류한 화면이 처리됨 목록을 바로 보인다).
// 본 탭 줄과 같은 모양을 한 번 더 쓰지 않는다: 12/600 글자, 밑선·면 없음. 탭 역할(WAI-ARIA tabs, 자동 활성화: ←/→·Home/End로
// 옮기며 바로 연다)과 목록 이름("분류함 목록")은 그대로다. 열린 탭만 Tab 순서에 든다.
import { Fragment, type KeyboardEvent } from "react";
import { TRIAGE_TEXT } from "../../labels";
import styles from "./triage.module.css";

export type TriageView = "queue" | "done";

export const switchTabId = (v: TriageView) => `triage-tab-${v}`;
export const switchPanelId = (v: TriageView) => `triage-panel-${v}`;

const ITEMS: { value: TriageView; label: string }[] = [
  { value: "queue", label: TRIAGE_TEXT.switchQueue },
  { value: "done", label: TRIAGE_TEXT.switchDone },
];

export function ViewSwitch({ value, counts, onChange }: { value: TriageView; counts: Record<TriageView, number>; onChange: (v: TriageView) => void }) {
  function move(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (index + 1) % ITEMS.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + ITEMS.length) % ITEMS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = ITEMS.length - 1;
    if (next === null) return;
    e.preventDefault();
    const target = ITEMS[next].value;
    document.getElementById(switchTabId(target))?.focus();
    onChange(target);
  }
  return (
    <div role="tablist" aria-label={TRIAGE_TEXT.switchLabel} className={styles.switch}>
      {ITEMS.map((item, i) => {
        const selected = item.value === value;
        return (
          <Fragment key={item.value}>
            {i > 0 ? <span className={styles.switchSep} aria-hidden="true">·</span> : null}
            <button type="button" role="tab" id={switchTabId(item.value)} aria-selected={selected} aria-controls={switchPanelId(item.value)}
              tabIndex={selected ? 0 : -1} className={styles.switchTab} aria-label={`${item.label} ${counts[item.value]}개`}
              onClick={() => { if (!selected) onChange(item.value); }} onKeyDown={(e) => move(e, i)}>
              {item.label} {counts[item.value]}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}
