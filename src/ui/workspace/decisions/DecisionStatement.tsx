"use client";
// 결정 문장(결정 탭·결정 노트 상세 공용). 크기: 승인된 결정이 그 화면에 하나이고 80자 이하면 28/34·700(large), 그 밖의 승인 문장은 20/25·700(section),
// 승인 전 초안은 20/25·600(draft). 어느 크기든 8줄을 넘으면 접고 "더 보기"(접근 가능한 이름에 안건 구분)로 연다.
// 넘침은 글꼴을 다 받은 뒤에도 다시 잰다(useOverflow).
import type { Ref } from "react";
import { useId, useRef, useState } from "react";
import { useOverflow } from "../../kit/useOverflow";
import { DECISION_TEXT } from "../../labels";
import type { StatementSize } from "./statement";
import styles from "./DecisionStatement.module.css";

export function DecisionStatement({ text, size, as = "h4", headingRef, label }: {
  text: string;
  /** large·section: 승인 문장(700), draft: 승인 전(600) */
  size: StatementSize | "draft";
  /** 결정 탭은 h4(포커스 자리), 결정 노트 상세는 p(그 화면의 h1이 질문) */
  as?: "h4" | "p";
  headingRef?: Ref<HTMLHeadingElement>;
  /** "더 보기" 버튼 이름 앞에 붙는 구분(예: "안건 1 결정 문장") */
  label: string;
}) {
  const bodyRef = useRef<HTMLSpanElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const overflows = useOverflow(bodyRef, !open && !!text, text);
  const body = text
    ? <span ref={bodyRef} id={id} className={[styles.body, open ? "" : styles.clamped].filter(Boolean).join(" ")}>{text}</span>
    : <span className={styles.empty}>{DECISION_TEXT.emptyStatement}</span>;
  const cls = styles[size];
  return (
    <div className={styles.wrap}>
      {as === "h4" ? <h4 ref={headingRef} tabIndex={-1} className={cls}>{body}</h4> : <p className={cls}>{body}</p>}
      {text && (overflows || open) ? (
        <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={id} aria-label={DECISION_TEXT.statementToggle(label, open)} onClick={() => setOpen((v) => !v)}>
          {open ? DECISION_TEXT.statementLess : DECISION_TEXT.statementMore}
        </button>
      ) : null}
    </div>
  );
}
