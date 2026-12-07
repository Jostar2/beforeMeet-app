"use client";
// 결정 읽기(모두). 문서처럼 읽는다. 승인 뒤: 승인 표시(선형 체크 "승인됨 · BM-xxxx") → 결정 문장(28/34·700, 이 화면의 가장 큰 글자) → 이유(길면 두 줄에서 접음)
// → 결정 경로 한 줄("AI 초안 → 가람(PM) 승인 · 시각 · 판 1": AI는 초안까지, 확정은 사람) → 근거 연결(갈린 지점·입장 카드·공개된 답 수, 펼치면 인용)
// → 남은 것. 승인 전: "AI 초안 · 아직 확정 아님" Label → 결정 문장(20/25·600) → 같은 순서.
// 반대 의견·손해 보는 역할 같은 나머지 기록은 "결정 기록" 한 줄로 접는다. 적지 않은 칸은 그리지 않는다.
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode, Ref } from "react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Decision, Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { casebookPath, formatDate, formatDateTime } from "../../format";
import { ApprovedMark } from "../../kit/ApprovedMark";
import { Collapsible } from "../../kit/Collapsible";
import { Meta } from "../../kit/Meta";
import { Label } from "../../kit/Label";
import { DECISION_ORIGIN_LABEL, DECISION_STATUS_LABEL, DECISION_TEXT } from "../../labels";
import type { People } from "../brief/shared";
import { DecisionBasis } from "./DecisionBasis";
import styles from "./decisions.module.css";

/** 결정 경로: 작성(AI 초안·직접, DECISION_ORIGIN_LABEL) → 사람의 확정. 승인 전이면 누가 승인할 차례인지, 반려·미룸이면 그 상태. */
export function DecisionTrail({ decision, people }: { decision: Decision; people: People }) {
  const d = decision;
  const approved = d.status === "approved";
  return (
    <ol className={styles.trail} aria-label="결정 경로">
      <li className={styles.trailStep}><span className={styles.trailKey}>작성</span>{DECISION_ORIGIN_LABEL[d.origin]}</li>
      <li className={[styles.trailStep, approved ? styles.trailDone : ""].filter(Boolean).join(" ")}>
        <ArrowRight size={14} className={styles.trailArrow} aria-hidden="true" />
        <span className={styles.trailKey}>확정</span>
        {approved ? (
          <span>
            <span className={styles.trailWho}>{people.short(d.ownerId)} 승인</span>
            {d.approvedAt ? <span className={styles.trailMeta}> · {formatDateTime(d.approvedAt)}</span> : null}
            <span className={styles.trailMeta}> · 판 {d.approvedRevision ?? d.revision}</span>
          </span>
        ) : (
          <span>
            {d.status === "draft" ? "승인 대기" : DECISION_STATUS_LABEL[d.status]}
            <span className={styles.trailMeta}> · 결정권자 {people.short(d.ownerId)} · 판 {d.revision}</span>
          </span>
        )}
      </li>
    </ol>
  );
}

/** 승인 전 결정의 상태 글자: 출처와 "아직 확정 아님"을 한 Label로(반려·미룸이면 그 상태). */
export function draftLabelText(d: Decision): string {
  if (d.status === "draft") return DECISION_TEXT.notFinal(DECISION_ORIGIN_LABEL[d.origin]);
  return DECISION_STATUS_LABEL[d.status];
}

/** 이유: 길면 두 줄에서 접고 "이유 펼치기". 넘칠 때만 버튼이 생긴다. */
export function Rationale({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, text]);
  return (
    <div className={styles.rationaleBlock}>
      <p ref={ref} id={id} className={[styles.rationale, open ? "" : styles.rationaleClamped].filter(Boolean).join(" ")}>
        <span className={styles.rationaleKey}>{DECISION_TEXT.reason}</span>{text}
      </p>
      {overflows || open ? (
        <button type="button" className={styles.textLink} aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
          {open ? DECISION_TEXT.reasonCollapse : DECISION_TEXT.reasonExpand}
        </button>
      ) : null}
    </div>
  );
}

export function DecisionRead({ decision, divergences, people, view, code, supersedesCode, headingRef, remaining }: {
  decision: Decision;
  /** 이 안건의 수락된 갈린 지점·정렬 항목(연결한 것만 근거로 쓴다) */
  divergences: Divergence[];
  people: People;
  view: MeetingView;
  /** 승인된 결정의 판례 코드(알면) */
  code?: string | null;
  supersedesCode: string | null;
  headingRef?: Ref<HTMLHeadingElement>;
  /** 이 결정에 아직 남은 것(후속 작업 반영 등). 없으면 그리지 않는다. */
  remaining?: string[];
}) {
  const d = decision;
  const linked = divergences.filter((x) => d.divergenceIds.includes(x.id));
  const approved = d.status === "approved";
  const rows = ([
    ["반대 의견", d.dissent],
    ["손해 보는 역할", d.consequences],
    ["확인 방법", d.confirmation],
    ["재검토일", d.reviewAt ? formatDate(d.reviewAt) : null],
    ["적용 조건", d.appliesWhen],
  ] as [string, string | null][]).filter(([, v]) => !!v && v.trim());
  const hasSupersedes = !!(supersedesCode || d.supersedes);
  const summary = [...rows.map(([k]) => k), hasSupersedes ? "대체할 판례" : null].filter(Boolean).join(" · ");

  return (
    <div className={[styles.read, approved ? styles.readApproved : ""].filter(Boolean).join(" ")}>
      {approved ? (
        <p className={styles.kicker}>
          <ApprovedMark code={code} href={code ? casebookPath(code) : undefined} extra={d.evidenceChanged ? "근거 변경됨" : null} />
        </p>
      ) : (
        <p className={styles.kickerLabel}><Label tone={d.status === "draft" ? "attention" : "neutral"}>{draftLabelText(d)}</Label></p>
      )}
      <h4 ref={headingRef} tabIndex={-1} className={approved ? styles.statementApproved : styles.statement}>
        {d.statement || <span className={styles.muted}>{DECISION_TEXT.emptyStatement}</span>}
      </h4>
      {d.rationale.trim() ? <Rationale text={d.rationale} /> : null}
      <DecisionTrail decision={d} people={people} />
      {!approved && d.status === "draft" ? <p className={styles.muted}>{DECISION_TEXT.notPrecedentYet}</p> : null}
      <DecisionBasis linked={linked} view={view} />
      {remaining && remaining.length > 0 ? <Meta items={[<span key="k" className={styles.remainKey}>{DECISION_TEXT.remaining}</span>, ...remaining]} /> : null}
      {summary ? (
        <Collapsible title={DECISION_TEXT.record} summary={summary}>
          <RecordRows rows={rows} supersedesCode={supersedesCode} hasSupersedes={hasSupersedes} />
        </Collapsible>
      ) : null}
    </div>
  );
}

function RecordRows({ rows, supersedesCode, hasSupersedes }: { rows: [string, string | null][]; supersedesCode: string | null; hasSupersedes: boolean }): ReactNode {
  if (rows.length === 0 && !hasSupersedes) return null;
  return (
    <dl className={styles.readList}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
      {hasSupersedes ? (
        <div>
          <dt>대체할 판례</dt>
          <dd>{supersedesCode ? <Link href={casebookPath(supersedesCode)} className={styles.code}>{supersedesCode}</Link> : "판례 1건"}</dd>
        </div>
      ) : null}
    </dl>
  );
}
