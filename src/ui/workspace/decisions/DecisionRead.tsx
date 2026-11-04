"use client";
// 결정 읽기(모두). 담당: B3. 문서처럼 읽는다: 결정문(14/600, 안건 질문 16/600 아래) → 이유 → 메타 한 줄(승인한 사람 · 시각 · 판 · 출처).
// 반대 의견·손해 보는 역할 같은 나머지 기록과 연결한 갈린 지점은 "결정 기록" 한 줄로 접는다. 적지 않은 칸은 그리지 않는다.
import Link from "next/link";
import type { ReactNode, Ref } from "react";
import type { Decision, Divergence } from "@/domain/types";
import { casebookPath, formatDate, formatDateTime } from "../../format";
import { Collapsible } from "../../kit/Collapsible";
import { Meta } from "../../kit/Meta";
import { DecisionOriginTag } from "../../kit/OriginTag";
import { DECISION_STATUS_LABEL } from "../../labels";
import type { People } from "../brief/shared";
import styles from "./decisions.module.css";

export function DecisionRead({ decision, divergences, people, supersedesCode, headingRef, evidence }: {
  decision: Decision;
  divergences: Divergence[];
  people: People;
  supersedesCode: string | null;
  headingRef?: Ref<HTMLHeadingElement>;
  /** 연결한 갈린 지점 목록(AgendaDecision의 DivergenceList) */
  evidence?: ReactNode;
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
      <h4 ref={headingRef} tabIndex={-1} className={styles.statement}>
        {d.statement || <span className={styles.muted}>결정문이 비어 있습니다.</span>}
      </h4>
      {d.rationale.trim() ? <p className={styles.body}>{d.rationale}</p> : null}
      <Meta
        items={[
          approved ? `${people.short(d.ownerId)} 승인` : `결정권자 ${people.short(d.ownerId)}`,
          approved && d.approvedAt ? formatDateTime(d.approvedAt) : null,
          `판 ${approved ? d.approvedRevision ?? d.revision : d.revision}`,
          !approved ? DECISION_STATUS_LABEL[d.status] : null,
          <DecisionOriginTag key="origin" origin={d.origin} />,
          !approved && d.status === "draft" ? "결정권자가 아직 승인하지 않았습니다" : null,
        ]}
      />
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
