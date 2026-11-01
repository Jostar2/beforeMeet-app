"use client";
// 결정 읽기 보기(모두). 담당: B3.
import Link from "next/link";
import type { Ref } from "react";
import type { Decision, Divergence } from "@/domain/types";
import { casebookPath, formatDate, formatDateTime } from "../../format";
import { Badge } from "../../kit/Badge";
import { Card } from "../../kit/Card";
import { DecisionOriginTag } from "../../kit/OriginTag";
import { CATEGORY_LABEL, DECISION_STATUS_LABEL } from "../../labels";
import type { People } from "../brief/shared";
import styles from "./decisions.module.css";

export function DecisionRead({ decision, divergences, people, code, supersedesCode, headingRef }: {
  decision: Decision;
  divergences: Divergence[];
  people: People;
  code: string | null;
  supersedesCode: string | null;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const d = decision;
  const linked = d.divergenceIds.map((id) => divergences.find((x) => x.id === id)).filter((x): x is Divergence => !!x);
  const approved = d.status === "approved";
  const rows: [string, string | null][] = [
    ["이유", d.rationale],
    ["반대 의견", d.dissent],
    ["손해 보는 역할", d.consequences],
    ["확인 방법", d.confirmation],
    ["재검토일", d.reviewAt ? formatDate(d.reviewAt) : null],
    ["적용 조건", d.appliesWhen],
  ];

  return (
    <Card tone={d.origin === "ai-draft" && !approved ? "ai" : "default"} className={styles.read}>
      <div className={styles.editorHead}>
        <h4 ref={headingRef} tabIndex={-1} className={styles.editorTitle}>결정문</h4>
        <span className={styles.inline}>
          <DecisionOriginTag origin={d.origin} />
          {!approved ? <Badge tone={d.status === "draft" ? "info" : "warn"}>{DECISION_STATUS_LABEL[d.status]}</Badge> : null}
          {!approved ? <Badge outline>{`판 ${d.revision}`}</Badge> : null}
        </span>
      </div>
      {approved ? (
        <p className={styles.approvedLine}>
          판 {d.approvedRevision ?? d.revision} 승인 · {people.label(d.ownerId)}{d.approvedAt ? ` · ${formatDateTime(d.approvedAt)}` : ""} ·{" "}{code ? <>판례 <Link href={casebookPath(code)} className={styles.code}>{code}</Link></> : <Link href={casebookPath()}>판례집에서 보기</Link>}
        </p>
      ) : d.status === "draft" ? (
        <p className={styles.muted}>결정권자가 아직 승인하지 않았습니다. 바뀔 수 있습니다.</p>
      ) : null}
      <p className={styles.statement}>{d.statement || <span className={styles.muted}>결정문이 비어 있습니다.</span>}</p>
      <dl className={styles.readList}>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value && value.trim() ? value : <span className={styles.muted}>없음</span>}</dd>
          </div>
        ))}
        {supersedesCode || d.supersedes ? (
          <div>
            <dt>대체할 판례</dt>
            <dd>{supersedesCode ? <Link href={casebookPath(supersedesCode)} className={styles.code}>{supersedesCode}</Link> : "판례 1건"}</dd>
          </div>
        ) : null}
        <div>
          <dt>연결한 갈린 지점</dt>
          <dd>
            {linked.length === 0 ? <span className={styles.muted}>없음</span> : (
              <ul className={styles.plainList}>
                {linked.map((x) => <li key={x.id}><Badge tone={x.category === "goal" || x.category === "owner" ? "coral" : "neutral"}>{CATEGORY_LABEL[x.category]}</Badge> {x.summary}</li>)}
              </ul>
            )}
          </dd>
        </div>
      </dl>
    </Card>
  );
}
