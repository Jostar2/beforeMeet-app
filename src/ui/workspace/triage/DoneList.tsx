"use client";
// "처리됨" 목록: 수락·기각·병합한 항목. 사라지지 않고 남는다. 되돌리기(reopen), 수락 항목 고치기(edit).
import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Alert } from "../../kit/Alert";
import { Badge, type BadgeTone } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { OriginTag } from "../../kit/OriginTag";
import { formatDateTime } from "../../format";
import { CATEGORY_LABEL, DIVERGENCE_STATUS_LABEL, ROUTE_LABEL } from "../../labels";
import { useAction } from "../cases/hooks";
import { agendaLabel, personOf } from "../cases/model";
import type { TabProps } from "../types";
import { informSentence } from "./Detail";
import { AcceptForm } from "./forms";
import styles from "./triage.module.css";

const STATUS_TONE: Partial<Record<Divergence["status"], BadgeTone>> = { accepted: "success", declined: "neutral", merged: "info" };

export function DoneList({ view, items, send, onDone }: { view: MeetingView; items: Divergence[]; send: TabProps["send"]; onDone: (message: string) => void }) {
  return (
    <section className={styles.done} aria-labelledby="triage-done-title">
      <div className={styles.queueHead}>
        <h2 id="triage-done-title" className={styles.queueTitle}>처리됨</h2>
        <span className={styles.count}>{items.length}개</span>
      </div>
      {items.length === 0 ? <p className={styles.muted}>처리한 항목이 여기에 남습니다.</p> : (
        <ul className={styles.doneList}>
          {items.map((d) => <DoneItem key={d.id} view={view} d={d} send={send} onDone={onDone} />)}
        </ul>
      )}
    </section>
  );
}

function DoneItem({ view, d, send, onDone }: { view: MeetingView; d: Divergence; send: TabProps["send"]; onDone: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  const reopen = useAction();
  const target = d.mergedInto ? view.divergences.find((x) => x.id === d.mergedInto) : null;
  const inform = d.status === "accepted" ? informSentence(view, d) : null;
  const by = d.triagedBy ? { role: "여는 사람", name: personOf(view, d.triagedBy).name, at: d.triagedAt ? formatDateTime(d.triagedAt, view.meeting.createdAt) : "" } : undefined;

  async function undo() {
    const ok = await reopen.run(() => send({ type: "triage-divergence", divergenceId: d.id, action: "reopen", category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null }));
    if (ok) onDone("되돌렸습니다. 다시 후보로 큐에 들어갔습니다.");
  }

  return (
    <Card as="li" padding="sm" id={d.id} tabIndex={-1} className={styles.doneItem}>
      <div className={styles.tags}>
        <Badge tone={STATUS_TONE[d.status] ?? "neutral"}>{DIVERGENCE_STATUS_LABEL[d.status]}</Badge>
        <Badge tone="coral" outline>{CATEGORY_LABEL[d.category]}</Badge>
        {d.status === "accepted" ? <Badge tone="neutral" outline>{ROUTE_LABEL[d.route]}</Badge> : null}
        <OriginTag origin={d.origin} confirmedBy={by} />
        {d.evidenceChanged ? <Badge tone="warn" icon={<TriangleAlert size={12} aria-hidden="true" />}>근거 변경됨</Badge> : null}
        <span className={styles.itemMeta}>{agendaLabel(view, d.agendaId)}</span>
      </div>
      <p className={styles.doneSummary}>{d.summary}</p>
      {inform ? <p className={styles.muted}>{inform}</p> : null}
      {d.status === "declined" ? <p className={styles.muted}>기각 사유: {d.declineReason ?? "없음"}</p> : null}
      {d.status === "merged" ? <p className={styles.muted}>병합 대상: {target ? target.summary : "찾을 수 없는 항목"}</p> : null}
      {reopen.error ? <Alert tone="error" onDismiss={reopen.clearError}>{reopen.error}</Alert> : null}
      {editing ? (
        <AcceptForm mode="edit" view={view} send={send} d={d} onCancel={() => setEditing(false)} onDone={(m) => { setEditing(false); onDone(m); }} />
      ) : d.status !== "merged" ? (
        <div className={styles.actions}>
          {d.status === "accepted" ? <Button size="sm" onClick={() => setEditing(true)}>고치기</Button> : null}
          <Button size="sm" variant="ghost" onClick={undo} loading={reopen.pending}>되돌리기</Button>
        </div>
      ) : null}
    </Card>
  );
}
