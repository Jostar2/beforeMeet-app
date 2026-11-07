"use client";
// 쓰임새: 끝난 단계·참고 자료를 한 줄 요약으로 접는다(예: "내 작업물 · 작업물 1 · 후보 3개 처리함 ▸"). 펼치면 상세(ui-rules 1절).
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import styles from "./Collapsible.module.css";

export interface CollapsibleProps {
  /** 단계·영역 이름(굵게) */
  title: ReactNode;
  /** 접혔을 때 보이는 한 줄 요약(회색). 예: "작업물 1 · 후보 3개 처리함 · 제출함" */
  summary?: ReactNode;
  children: ReactNode;
  /** 처음 펼침 여부(제어하지 않을 때) */
  defaultOpen?: boolean;
  /** 제어 모드: open과 onOpenChange를 함께 준다(할 일에서 이 영역으로 이동할 때 펼치기 등). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** 제목 수준. 주면 버튼을 그 제목 안에 넣는다(문서 위계 유지). */
  level?: 2 | 3 | 4;
  /** 줄 오른쪽 작은 동작(펼치지 않아도 쓸 수 있는 것) */
  actions?: ReactNode;
  id?: string;
  /** 접혀 있어도 내용을 DOM에 남긴다(입력 중인 값 보존). 기본 true. */
  keepMounted?: boolean;
  className?: string;
}

export function Collapsible({ title, summary, children, defaultOpen = false, open: controlled, onOpenChange, level, actions, id, keepMounted = true, className }: CollapsibleProps) {
  const [inner, setInner] = useState(defaultOpen);
  const open = controlled ?? inner;
  const panelId = useId();
  const toggle = () => {
    const next = !open;
    if (controlled === undefined) setInner(next);
    onOpenChange?.(next);
  };
  const button = (
    <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={open || keepMounted ? panelId : undefined} onClick={toggle}>
      <ChevronRight size={16} className={styles.chevron} aria-hidden="true" />
      <span className={styles.title}>{title}</span>
      {summary ? <span className={styles.summary}>{summary}</span> : null}
    </button>
  );
  const H = level ? (`h${level}` as const) : null;
  return (
    <div className={[styles.wrap, open ? styles.open : "", className ?? ""].filter(Boolean).join(" ")} id={id}>
      <div className={styles.bar}>
        {H ? <H className={styles.heading}>{button}</H> : button}
        {actions ? <span className={styles.actions}>{actions}</span> : null}
      </div>
      {open || keepMounted ? (
        <div id={panelId} className={styles.panel} hidden={!open}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
