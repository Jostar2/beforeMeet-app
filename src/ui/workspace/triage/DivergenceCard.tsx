"use client";
// 갈린 지점 카드(E4 2차, 시안 "AI가 갈린 지점을 찾아 근거와 함께 올립니다"): 윗줄(갈림 표시 · 분류 · 출처 · 안건, 오른쪽 상태 하나)
// → 갈림 문장(카드에서 가장 크다) → 근거 인용 카드(펼치지 않아도 앞 3개, 나머지는 접힘) → 바닥(사람이 하는 일과 동작).
// 분류함 상세(lg, 테두리 카드), 사례 탭의 요지 목록(md, 상자 없이 구분선)에서 같은 모양으로 쓴다.
// 화면이 갈림을 판정하지 않는다: 분류·경로·관련 참석자·인용은 서버가 준 값 그대로, 인용은 뷰에 있는 것만 그린다.
import { useId, useState, type ReactNode } from "react";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { QuoteCard } from "../../kit/QuoteCard";
import { CARD_ORIGIN_LABEL, CATEGORY_LABEL, ORIGIN_LABEL, TRIAGE_TEXT } from "../../labels";
import { rolePerson } from "../../role";
import { cardConfirmedBy, citedCard } from "../confirm";
import { agendaLabel } from "../cases/model";
import { quoteSource, splitMarkOf, splitQuotes, type QuoteItem } from "./model";
import styles from "./DivergenceCard.module.css";

export interface DivergenceCardProps {
  view: MeetingView;
  d: Divergence;
  /** lg: 분류함 상세(테두리 카드, 문장 20/700). md: 사례 탭·개요·브리프의 목록(상자 없음, 문장 16/600). */
  size?: "lg" | "md";
  /** 갈림 문장 요소의 id(상세 section의 aria-labelledby가 가리킨다) */
  headingId?: string;
  /** 갈림 문장의 제목 수준. 없으면 문단(p). */
  level?: 2 | 3 | 4;
  /** 펼치지 않아도 보일 인용 수. 나머지는 "근거 n개 더 보기"로 접는다. */
  quoteLimit?: number;
  /** 윗줄에 "안건 n"을 쓸지(사례 탭처럼 안건 안에 있으면 끈다) */
  showAgenda?: boolean;
  /** 윗줄 오른쪽의 조용한 상태 Label 하나(없으면 그리지 않는다) */
  status?: ReactNode;
  /** 윗줄 메타 끝에 붙일 것(확정한 사람 등) */
  meta?: ReactNode[];
  /** 갈림 문장 오른쪽 동작(고치기·⋯) */
  titleAction?: ReactNode;
  /** 인용 아래 사실 줄(관련 참석자·경로) 등 */
  children?: ReactNode;
  /** 카드 바닥: 사람이 하는 일 문구와 동작 */
  footer?: ReactNode;
}

export function DivergenceCard({ view, d, size = "lg", headingId, level, quoteLimit = 3, showAgenda = true, status, meta = [], titleAction, children, footer }: DivergenceCardProps) {
  const mark = splitMarkOf(d);
  const quotes = splitQuotes(view, d.citations, quoteLimit);
  const H = level ? (`h${level}` as const) : "p";
  return (
    <div className={[styles.card, size === "lg" ? styles.lg : styles.md].join(" ")} data-divergence={d.id}>
      <div className={styles.top}>
        {mark ? <Label tone="accent">{mark}</Label> : null}
        <span className={styles.category}>{CATEGORY_LABEL[d.category]}</span>
        <Meta as="span" className={styles.meta} items={[ORIGIN_LABEL[d.origin], showAgenda ? agendaLabel(view, d.agendaId) : null, d.evidenceChanged ? "근거 변경됨" : null, ...meta]} />
        {status ? <span className={styles.status}>{status}</span> : null}
      </div>
      <div className={styles.titleRow}>
        <H id={headingId} className={styles.sentence}>{d.summary}</H>
        {titleAction ? <span className={styles.titleAction}>{titleAction}</span> : null}
      </div>
      {d.evidenceChanged && size === "lg" ? (
        <p className={styles.warn}>근거 변경됨: 인용한 카드가 그 뒤 바뀌었습니다. 인용의 &quot;내용 바뀜&quot;을 보고 지금 문장을 확인하세요.</p>
      ) : null}
      <Quotes view={view} d={d} shown={quotes.shown} hidden={quotes.hidden} unavailable={quotes.unavailable} />
      {children}
      {footer ? <div className={styles.footer}>{footer}</div> : null}
    </div>
  );
}

function Quotes({ view, d, shown, hidden, unavailable }: { view: MeetingView; d: Divergence; shown: QuoteItem[]; hidden: QuoteItem[]; unavailable: number }) {
  const [more, setMore] = useState(false);
  const moreId = useId();
  if (shown.length === 0 && unavailable === 0) return null;
  return (
    <div className={styles.quotesWrap}>
      {shown.length > 0 ? (
        <ul className={styles.quotes} aria-label="갈렸다고 본 근거">
          {shown.map((q) => <Quote key={q.key} view={view} q={q} />)}
        </ul>
      ) : null}
      {hidden.length > 0 ? (
        <>
          <ul id={moreId} className={styles.quotes} aria-label="갈렸다고 본 근거(이어서)" hidden={!more}>
            {hidden.map((q) => <Quote key={q.key} view={view} q={q} />)}
          </ul>
          <button type="button" className={styles.moreToggle} aria-expanded={more} aria-controls={moreId} onClick={() => setMore((v) => !v)}>
            {more ? "근거 접기" : TRIAGE_TEXT.more(hidden.length)}<span className="sr-only">: {d.summary.slice(0, 24)}</span>
          </button>
        </>
      ) : null}
      {unavailable > 0 ? <p className={styles.unavailable}>{TRIAGE_TEXT.unavailable(unavailable)}</p> : null}
    </div>
  );
}

/**
 * 근거 인용 하나(kit QuoteCard: 역할 톤 강조선, "역할 · 이름 · 입장 카드/공개된 답", 4줄 넘으면 펼치기).
 * 역할·이름·문장은 서버의 refIndex 값 그대로. 인용 뒤 카드가 바뀌었으면 "내용 바뀜"을 윗줄에 붙인다.
 */
function Quote({ view, q }: { view: MeetingView; q: QuoteItem }) {
  const rv = q.view;
  const who = rolePerson(view, rv.authorId);
  // 공유 카드 인용은 카드 주인이 제출로 확정한 것(screens.md "출처 표시": 본인 확정 · 시각). 이름은 윗줄에 이미 있다.
  const card = citedCard(view, q.ref);
  const confirmed = card ? cardConfirmedBy(view, card) : null;
  const flags = [rv.kind === "paraphrase" ? quoteSource(rv.kind) : null, rv.stale ? "내용 바뀜" : null].filter(Boolean).join(" · ");
  const extra = confirmed || flags ? (
    <>
      {card && confirmed ? <span className={styles.confirmed}>{CARD_ORIGIN_LABEL[card.origin]} · {confirmed.role} 확정 · {confirmed.at}</span> : null}
      {flags ? <span className={styles.flag}>{confirmed ? " · " : ""}{flags}</span> : null}
    </>
  ) : undefined;
  return (
    <QuoteCard as="li" tone={who.tone} roleLabel={rv.roleLabel} name={rv.authorName} synthetic={who.synthetic}
      source={rv.kind === "answer" ? "answer" : "card"} extra={extra}>
      {rv.text}
    </QuoteCard>
  );
}
