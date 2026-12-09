"use client";
// 쓰임새: 항목의 상태 표시 1개(Label)와 화면 머리의 주 상태 1개(StateLabel). 유형(요구·제약 등)에는 쓰지 않는다(ui-rules 5절).
import type { ReactNode } from "react";
import { TooltipText } from "./Tooltip";
import styles from "./Label.module.css";

/** human = "사람의 행동이 필요함"(coral). 나머지 상태는 neutral로 둔다. 한 화면의 상태색은 2종까지. */
export type LabelTone = "neutral" | "accent" | "coral" | "success" | "attention" | "danger" | "human";

export interface LabelProps {
  tone?: LabelTone;
  /** Label은 항상 글자를 가진다(색만으로 구분하지 않는다). */
  children: ReactNode;
  icon?: ReactNode;
  /** 마우스를 올렸을 때 줄 긴 설명 */
  title?: string;
  className?: string;
}

/** 테두리형 Label(높이 20, 12px/400). 항목당 1개, 많아야 2개. */
export function Label({ tone = "neutral", children, icon, title, className }: LabelProps) {
  const cls = [styles.label, styles[tone], className ?? ""].filter(Boolean).join(" ");
  return (
    <TooltipText className={cls} title={title}>
      {icon}
      <span className={styles.text}>{children}</span>
    </TooltipText>
  );
}

export type StateTone = "neutral" | "accent" | "success" | "attention" | "danger";

const STATE_CLASS: Record<StateTone, string> = {
  neutral: styles.stateNeutral,
  accent: styles.stateAccent,
  success: styles.stateSuccess,
  attention: styles.stateAttention,
  danger: styles.stateDanger,
};

/** 화면의 주 상태(회의 단계 등). 채움형. 머리에 1개만 둔다(PageHeader의 status). */
export function StateLabel({ tone = "neutral", children, icon, title }: { tone?: StateTone; children: ReactNode; icon?: ReactNode; title?: string }) {
  return (
    <TooltipText className={[styles.state, STATE_CLASS[tone]].join(" ")} title={title}>
      {icon}
      {children}
    </TooltipText>
  );
}
