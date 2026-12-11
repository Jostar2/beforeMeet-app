"use client";
// 갈린 지점 카드(E4 2차, 시안 "AI가 갈린 지점을 찾아 근거와 함께 올립니다"): 윗줄(갈림 표시 · 분류 · 출처 · 안건, 오른쪽 상태 하나)
// → 갈림 문장(카드에서 가장 크다) → 근거 인용 카드(펼치지 않아도 앞 3개, 나머지는 접힘) → 바닥(사람이 하는 일과 동작).
// 분류함 상세(lg, 테두리 카드), 사례 탭의 요지 목록(md, 상자 없이 구분선)에서 같은 모양으로 쓴다.
// 화면이 갈림을 판정하지 않는다: 분류·경로·관련 참석자·인용은 서버가 준 값 그대로, 인용은 뷰에 있는 것만 그린다.
import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { QuoteCard } from "../../kit/QuoteCard";
import { RoleToken } from "../../kit/RoleToken";
import { CARD_ORIGIN_LABEL, CATEGORY_LABEL, ORIGIN_LABEL, ROUTE_LABEL, TRIAGE_TEXT } from "../../labels";
import { roleAvatarSrc, rolePerson } from "../../role";
import { cardConfirmedBy, citedCard } from "../confirm";
import { agendaLabel } from "../cases/model";
import { categoryContextHint, pairSplitQuotes, quoteSource, splitMarkOf, splitQuotes, type QuoteItem } from "./model";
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

export function DivergenceCard({ view, d, size = "lg", headingId, level, quoteLimit = 3, status, meta = [], titleAction, children, footer }: DivergenceCardProps) {
  const mark = splitMarkOf(d);
  const quotes = splitQuotes(view, d.citations, quoteLimit);
  const [open, setOpen] = useState(false);
  const quotesId = useId();
  // 펼칠 것이 있을 때만 버튼: 접힌 나머지 인용, 또는 카드 인용의 출처 상세.
  const hasDetail = quotes.hidden.length > 0 || [...quotes.shown, ...quotes.hidden].some((q) => !!quoteOrigin(view, q));
  const H = level ? (`h${level}` as const) : "p";
  const contextHint = size === "lg" ? categoryContextHint(d) : null;
  const routeHint = size === "lg" && (d.status === "candidate" || d.status === "snoozed") && d.route !== "inform" ? ROUTE_LABEL[d.route] : null;
  return (
    <div className={[styles.card, size === "lg" ? styles.lg : styles.md].join(" ")} data-divergence={d.id}>
      <div className={styles.header}>
        <div className={styles.top}>
          {mark ? <Label tone="coral">{mark}</Label> : null}
          <Meta
            as="span"
            className={styles.meta}
            items={[
              <span key="cat" className={styles.category}>{CATEGORY_LABEL[d.category]}</span>,
              routeHint,
              contextHint,
              ORIGIN_LABEL[d.origin],
              agendaLabel(view, d.agendaId),
              d.evidenceChanged ? "근거 변경됨" : null,
              ...meta,
            ]}
          />
          {status ? <span className={styles.status}>{status}</span> : null}
        </div>
        <div className={styles.titleRow}>
          <H id={headingId} className={styles.sentence}>{d.summary}</H>
          {titleAction ? <span className={styles.titleAction}>{titleAction}</span> : null}
        </div>
      </div>
      {d.evidenceChanged && size === "lg" ? (
        <p className={styles.warn}>근거 변경됨: 인용한 카드가 그 뒤 바뀌었습니다. 인용의 &quot;내용 바뀜&quot;을 보고 지금 문장을 확인하세요.</p>
      ) : null}
      <Quotes view={view} shown={quotes.shown} hidden={quotes.hidden} open={open} id={quotesId} size={size} />
      {children || hasDetail || quotes.unavailable > 0 ? (
        // 인용 아래 한 줄: 사실 줄(왼쪽)과 근거 펼치기·볼 수 없는 근거(오른쪽). 수락 버튼이 첫 화면에 들어오게 줄을 하나로 둔다.
        <div className={styles.under}>
          {children ? <div className={styles.underMain}>{children}</div> : null}
          <span className={styles.underSide}>
            {quotes.unavailable > 0 ? <span className={styles.unavailable}>{TRIAGE_TEXT.unavailable(quotes.unavailable)}</span> : null}
            {hasDetail ? (
              <button type="button" className={styles.moreToggle} aria-expanded={open} aria-controls={quotesId} onClick={() => setOpen((v) => !v)}>
                <span>{open ? TRIAGE_TEXT.detailClose : TRIAGE_TEXT.detail(quotes.hidden.length)}</span>
                <ChevronDown size={13} aria-hidden="true" className={styles.moreChevron} />
                <span className="sr-only">: {d.summary.slice(0, 24)}</span>
              </button>
            ) : null}
          </span>
        </div>
      ) : null}
      {footer ? <div className={styles.footer}>{footer}</div> : null}
    </div>
  );
}

/**
 * 사례 탭의 갈린 지점 요지 한 줄(E4 2차, 답 카드 줄 위): "갈림"/"갈림 후보" + 요지 문장(14/600, 사례 질문 16/600보다 작게) + "근거 n개 보기".
 * 사례 탭은 답을 나란히 보는 곳이라 인용은 접어 두고(분류함 카드는 근거를 보고 판단하는 곳이라 펼쳐 둔다), 펼치면 분류 · 출처 · 관련 사람과
 * 분류함 카드와 같은 인용 카드(역할 톤, 출처·본인 확정·시각까지)가 나온다. 인용은 서버가 준 citations 중 뷰에 있는 것만, 순서 그대로.
 */
export function DivergenceLine({ view, d, status, meta = [] }: { view: MeetingView; d: Divergence; status?: ReactNode; meta?: ReactNode[] }) {
  const mark = splitMarkOf(d);
  const quotes = splitQuotes(view, d.citations, Number.POSITIVE_INFINITY);
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const count = quotes.shown.length;
  return (
    <div className={styles.line} data-divergence={d.id}>
      <div className={styles.lineHead}>
        {mark ? <Label tone="coral">{mark}</Label> : null}
        <p className={styles.lineSentence} data-divergence-summary="">{d.summary}</p>
        {status ? <span className={styles.lineStatus}>{status}</span> : null}
        <button type="button" className={[styles.moreToggle, styles.lineToggle].join(" ")} aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((v) => !v)}>
          {open ? TRIAGE_TEXT.lineClose : TRIAGE_TEXT.lineOpen(count)}<span className="sr-only">: {d.summary.slice(0, 24)}</span>
        </button>
      </div>
      <div id={detailId} className={styles.lineDetail} hidden={!open}>
        {open ? (
          <>
            <Meta items={[CATEGORY_LABEL[d.category], ORIGIN_LABEL[d.origin], d.evidenceChanged ? "근거 변경됨" : null, ...meta]} />
            {count > 0 ? (
              <ul className={styles.quotes} aria-label="갈렸다고 본 근거">
                {quotes.shown.map((q) => <Quote key={q.key} view={view} q={q} detail />)}
              </ul>
            ) : null}
            {quotes.unavailable > 0 ? <p className={styles.unavailable}>{TRIAGE_TEXT.unavailable(quotes.unavailable)}</p> : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 근거 인용 묶음. 접힌 상태: 앞 quoteLimit개, 윗줄은 "역할 · 이름 · 입장 카드/공개된 답"까지만(수락 버튼이 첫 화면에 들어오게).
 * 펼치면(open) 나머지 인용과 카드 인용의 출처·본인 확정·시각이 함께 보인다. 경고(내용 바뀜·바꿔 말하기)는 접혀 있어도 늘 보인다.
 */
function Quotes({ view, shown, hidden, open, id, size }: { view: MeetingView; shown: QuoteItem[]; hidden: QuoteItem[]; open: boolean; id: string; size: "lg" | "md" }) {
  if (shown.length === 0) return null;
  const split = size === "lg" ? pairSplitQuotes(shown) : null;
  return (
    <div className={styles.quotesWrap} id={id}>
      {split ? (
        <ul className={[styles.quotes, styles.splitTray].join(" ")} aria-label="갈렸다고 본 근거">
          <Quote key={split.pair[0].key} view={view} q={split.pair[0]} detail={open} className={styles.splitLeft} showToken />
          <li aria-hidden="true" className={styles.bridgeCol}>
            <span className={styles.bridgeBadge} aria-hidden="true">⇄</span>
          </li>
          <Quote key={split.pair[1].key} view={view} q={split.pair[1]} detail={open} className={styles.splitRight} showToken />
          {split.rest.map((q) => <Quote key={q.key} view={view} q={q} detail={open} className={styles.splitRest} showToken />)}
        </ul>
      ) : (
        <ul className={styles.quotes} aria-label="갈렸다고 본 근거">
          {shown.map((q) => <Quote key={q.key} view={view} q={q} detail={open} showToken={size === "lg"} />)}
        </ul>
      )}
      {hidden.length > 0 && open ? (
        <ul className={styles.quotes} aria-label="갈렸다고 본 근거(이어서)">
          {hidden.map((q) => <Quote key={q.key} view={view} q={q} detail={open} />)}
        </ul>
      ) : null}
    </div>
  );
}

/** 카드 인용의 출처 상세(screens.md "출처 표시": 출처 · 본인 확정 · 시각). 카드가 아니거나 확정 전이면 null. 이름은 윗줄에 이미 있다. */
function quoteOrigin(view: MeetingView, q: QuoteItem): string | null {
  const card = citedCard(view, q.ref);
  const confirmed = card ? cardConfirmedBy(view, card) : null;
  return card && confirmed ? `${CARD_ORIGIN_LABEL[card.origin]} · ${confirmed.role} 확정 · ${confirmed.at}` : null;
}

/**
 * 근거 인용 하나(kit QuoteCard: 역할 톤 강조선, "역할 · 이름 · 입장 카드/공개된 답", 4줄 넘으면 펼치기).
 * 역할·이름·문장은 서버의 refIndex 값 그대로. 인용 뒤 카드가 바뀌었으면 "내용 바뀜"을 윗줄에 붙인다.
 * detail이면 카드 인용의 출처·본인 확정·시각(cardConfirmedBy)을 윗줄 끝에 붙인다.
 */
function Quote({ view, q, detail, className, showToken = false }: { view: MeetingView; q: QuoteItem; detail: boolean; className?: string; showToken?: boolean }) {
  const rv = q.view;
  const who = rolePerson(view, rv.authorId);
  const origin = detail ? quoteOrigin(view, q) : null;
  const flags = [rv.kind === "paraphrase" ? quoteSource(rv.kind) : null, rv.stale ? "내용 바뀜" : null].filter(Boolean).join(" · ");
  const extra = origin || flags ? (
    <>
      {origin ? <span className={styles.confirmed}>{origin}</span> : null}
      {origin && flags ? <span className={styles.metaSep} aria-hidden="true">·</span> : null}
      {flags ? <span className={styles.flag}>{flags}</span> : null}
    </>
  ) : undefined;
  return (
    <QuoteCard as="li" tone={who.tone} roleLabel={rv.roleLabel} name={rv.authorName}
      leading={showToken ? <RoleToken size="sm" tone={who.tone} initial={who.initial} avatarSrc={roleAvatarSrc(who.tone)} /> : undefined}
      synthetic={who.synthetic} source={rv.kind === "answer" ? "answer" : "card"} extra={extra} className={className}>
      {rv.text}
    </QuoteCard>
  );
}
