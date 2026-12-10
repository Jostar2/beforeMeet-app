"use client";
// 쓰임새: 근거 인용 한 개(갈린 지점·결정의 근거). 옅은 면 블록(한쪽 막대 없음, E4 5차), 윗줄 메타(역할 톤 글자의 역할 · 이름 · 출처 종류), 본문 인용문.
// 긴 인용은 4줄에서 접고 "펼치기"로 연다(넘칠 때만 버튼이 생긴다). 인용문은 서버가 준 공개된 내용만 넣는다.
// 상자로 세지 않는다(모서리 없음, 3변 테두리 없음): 카드 안에 두어도 상자 중첩 깊이가 늘지 않는다.
// 쓰는 쪽 주의(ui-rules 10절): 톤은 rolePerson(view, id)로만 얻는다(걸러낸 목록을 roleTone에 넘기지 않는다).
// 옅은 면 위 글자는 --tone-text만(--tone은 원 바탕 전용). extra는 윗줄 <p> 안에 그려지므로 글자·칩 같은 인라인만 넘긴다.
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SyntheticMark } from "../demo/SyntheticMark";
import { ROLE_TEXT } from "../labels";
import type { RoleTone } from "../role";
import styles from "./QuoteCard.module.css";

export interface QuoteCardProps {
  tone: RoleTone;
  roleLabel: string;
  name: string;
  /** 윗줄 맨 앞에 둘 역할 표식(예: RoleToken) */
  leading?: ReactNode;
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

export function QuoteCard({ tone, roleLabel, name, leading, synthetic = false, source, children, extra, as: Tag = "div", id, className }: QuoteCardProps) {
  const bodyId = useId();
  const ref = useRef<HTMLQuoteElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);

  // 접힌 상태에서 4줄을 넘는지 잰다. 폭이 바뀌면(ResizeObserver), 글꼴을 다 받은 뒤(document.fonts.ready, 그 뒤 글꼴 로드 끝마다) 다시 잰다.
  // 접힌 높이는 4줄로 고정이라 글꼴이 바뀌어 글자만 다시 흐르면 ResizeObserver가 불리지 않기 때문이다. 고정 지연은 쓰지 않는다.
  // 펼친 동안에는 버튼을 그대로 둔다.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    let live = true;
    const measure = () => { if (live) setOverflows(el.scrollHeight > el.clientHeight + 1); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    void fonts?.ready.then(measure);
    fonts?.addEventListener("loadingdone", measure);
    return () => { live = false; observer.disconnect(); fonts?.removeEventListener("loadingdone", measure); };
  }, [open, children]);
  const who = ROLE_TEXT.tokenLabel(roleLabel, name);

  return (
    <Tag id={id} className={[styles.quote, className ?? ""].filter(Boolean).join(" ")} data-role-tone={tone}>
      <p className={styles.meta}>
        {leading ? <span className={styles.leading}>{leading}</span> : null}
        <span className={styles.who}>{who}</span>
        {synthetic ? <SyntheticMark /> : null}
        <span aria-hidden="true"> · </span>
        <span>{ROLE_TEXT.quoteSource[source]}</span>
        {extra ? <span className={styles.extra}>{extra}</span> : null}
      </p>
      <blockquote ref={ref} id={bodyId} className={[styles.text, open ? "" : styles.clamped].filter(Boolean).join(" ")}>{children}</blockquote>
      {overflows || open ? (
        // 이름은 카드마다 다르게("백엔드 · 다온 인용 펼치기"): 한 화면에 인용이 여러 장이어도 같은 이름 버튼이 되지 않고,
        // 보조기기에서 누구의 인용인지 안다. 이름은 보이는 글자("펼치기"/"접기")를 포함한다(label-in-name).
        <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={bodyId} aria-label={ROLE_TEXT.quoteToggle(who, open)} onClick={() => setOpen((v) => !v)}>
          {open ? ROLE_TEXT.quoteCollapse : ROLE_TEXT.quoteExpand}
        </button>
      ) : null}
    </Tag>
  );
}
