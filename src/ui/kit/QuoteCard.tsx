"use client";
// 쓰임새: 근거 인용 한 개(갈린 지점·결정의 근거). 왼쪽 역할 톤 강조선 3px, 윗줄 메타(역할 · 이름 · 출처 종류), 본문 인용문.
// 긴 인용은 4줄에서 접고 "펼치기"로 연다(넘칠 때만 버튼이 생긴다). 인용문은 서버가 준 공개된 내용만 넣는다.
// 상자로 세지 않는다(모서리 없음, 3변 테두리 없음): 카드 안에 두어도 상자 중첩 깊이가 늘지 않는다.
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SyntheticMark } from "../demo/SyntheticMark";
import { ROLE_TEXT } from "../labels";
import type { RoleTone } from "../role";
import styles from "./QuoteCard.module.css";

export interface QuoteCardProps {
  tone: RoleTone;
  roleLabel: string;
  name: string;
  /** 체험 회의의 합성 참석자 */
  synthetic?: boolean;
  /** 출처 종류: 입장 카드 / 공개된 답 */
  source: keyof typeof ROLE_TEXT.quoteSource;
  /** 인용문 */
  children: ReactNode;
  /** 윗줄 끝에 덧붙일 것(예: 인용 칩) */
  extra?: ReactNode;
  as?: "div" | "li";
  id?: string;
  className?: string;
}

export function QuoteCard({ tone, roleLabel, name, synthetic = false, source, children, extra, as: Tag = "div", id, className }: QuoteCardProps) {
  const bodyId = useId();
  const ref = useRef<HTMLQuoteElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);

  // 접힌 상태에서 4줄을 넘는지 잰다(폭이 바뀌면 다시). 펼친 동안에는 버튼을 그대로 둔다.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, children]);

  return (
    <Tag id={id} className={[styles.quote, className ?? ""].filter(Boolean).join(" ")} data-role-tone={tone}>
      <p className={styles.meta}>
        <span className={styles.who}>{ROLE_TEXT.tokenLabel(roleLabel, name)}</span>
        {synthetic ? <SyntheticMark /> : null}
        <span aria-hidden="true"> · </span>
        <span>{ROLE_TEXT.quoteSource[source]}</span>
        {extra ? <span className={styles.extra}>{extra}</span> : null}
      </p>
      <blockquote ref={ref} id={bodyId} className={[styles.text, open ? "" : styles.clamped].filter(Boolean).join(" ")}>{children}</blockquote>
      {overflows || open ? (
        <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
          {open ? ROLE_TEXT.quoteCollapse : ROLE_TEXT.quoteExpand}
        </button>
      ) : null}
    </Tag>
  );
}
