"use client";
// 결정 읽기(모두). 담당: B3. 문서처럼 읽는다: 결정 문장(승인되면 20/700, 승인 전 16/600 + "초안 · 승인 전" Label) → 이유 →
// 결정 경로 한 줄("AI 초안 → 가람(PM) 승인 · 시각 · 판 1": AI는 초안까지, 확정은 사람) → 남은 것.
// 한 화면에 28/700 글자는 하나(작업공간 제목)만 둔다(ui-rules 2절).
// 반대 의견·손해 보는 역할 같은 나머지 기록과 연결한 갈린 지점은 "결정 기록" 한 줄로 접는다. 적지 않은 칸은 그리지 않는다.
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode, Ref } from "react";
import type { Decision, Divergence } from "@/domain/types";
import { casebookPath, formatDate, formatDateTime } from "../../format";
import { Collapsible } from "../../kit/Collapsible";
import { Meta } from "../../kit/Meta";
import { Label } from "../../kit/Label";
import { DECISION_ORIGIN_LABEL, DECISION_STATUS_LABEL } from "../../labels";
import type { People } from "../brief/shared";
import styles from "./decisions.module.css";

/** 결정 경로: 작성(AI 초안·직접, DECISION_ORIGIN_LABEL) → 사람의 확정. 승인 전이면 누가 승인할 차례인지, 반려·미룸이면 그 상태. */
export function DecisionTrail({ decision, people }: { decision: Decision; people: People }) {
  const d = decision;
  const approved = d.status === "approved";
  return (
    <ol className={styles.trail} aria-label="결정 경로">
      <li className={styles.trailStep}>{DECISION_ORIGIN_LABEL[d.origin]}</li>
      <li className={[styles.trailStep, approved ? styles.trailDone : ""].filter(Boolean).join(" ")}>
        <ArrowRight size={14} className={styles.trailArrow} aria-hidden="true" />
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

export function DecisionRead({ decision, divergences, people, supersedesCode, headingRef, evidence, remaining }: {
  decision: Decision;
  divergences: Divergence[];
  people: People;
  supersedesCode: string | null;
  headingRef?: Ref<HTMLHeadingElement>;
  /** 연결한 갈린 지점 목록(AgendaDecision의 DivergenceList) */
  evidence?: ReactNode;
  /** 이 결정에 아직 남은 것(후속 작업 반영 등). 없으면 그리지 않는다. */
  remaining?: string[];
}) {
  const d = decision;
  const linked = d.divergenceIds.filter((id) => divergences.some((x) => x.id === id)).length;
  const approved = d.status === "approved";
  const rows = ([
    ["반대 의견", d.dissent],
    ["손해 보는 역할", d.consequences],
    ["확인 방법", d.confirmation],
    ["재검토일", d.reviewAt ? formatDate(d.reviewAt) : null],
    ["적용 조건", d.appliesWhen],
  ] as [string, string | null][]).filter(([, v]) => !!v && v.trim());
  const hasSupersedes = !!(supersedesCode || d.supersedes);
  const summary = [...rows.map(([k]) => k), hasSupersedes ? "대체할 판례" : null, linked > 0 ? `갈린 지점 ${linked}` : null].filter(Boolean).join(" · ");

  return (
    <div className={styles.read}>
      {approved ? <p className={styles.kicker}>승인된 결정</p> : (
        <p className={styles.kickerLabel}><Label>{d.status === "draft" ? "초안 · 승인 전" : DECISION_STATUS_LABEL[d.status]}</Label></p>
      )}
      <h4 ref={headingRef} tabIndex={-1} className={approved ? styles.statementApproved : styles.statement}>
        {d.statement || <span className={styles.muted}>결정문이 비어 있습니다.</span>}
      </h4>
      {d.rationale.trim() ? <p className={styles.rationale}>{d.rationale}</p> : null}
      <DecisionTrail decision={d} people={people} />
      {!approved && d.status === "draft" ? <p className={styles.muted}>승인하기 전에는 판례가 되지 않습니다.</p> : null}
      {remaining && remaining.length > 0 ? <Meta items={[<span key="k" className={styles.remainKey}>남은 것</span>, ...remaining]} /> : null}
      {summary ? (
        <Collapsible title="결정 기록" summary={summary}>
          {rows.length > 0 || hasSupersedes ? (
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
          ) : null}
          {linked > 0 ? (
            <div className={styles.recordPart}>
              <p className={styles.partName}>연결한 갈린 지점</p>
              {evidence}
            </div>
          ) : null}
        </Collapsible>
      ) : null}
    </div>
  );
}
