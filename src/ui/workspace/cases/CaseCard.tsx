"use client";
// 사례 카드 하나: 상황·질문·판별 이유·상태, 상태별 동작(초안 편집·열기·삭제 / 답 / 강제 공개 / 이미 맞음).
import { CircleCheck, CircleDashed, EyeOff, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { Dialog } from "../../kit/Dialog";
import { Checkbox } from "../../kit/Field";
import { OriginTag } from "../../kit/OriginTag";
import { formatRatio } from "../../format";
import { CASE_OUTCOME_LABEL, CASE_STATUS_LABEL } from "../../labels";
import type { TabProps } from "../types";
import { AnswerPanel } from "./AnswerPanel";
import { CaseEditor } from "./CaseEditor";
import styles from "./cases.module.css";
import { useAction } from "./hooks";
import { personLabel, personOf } from "./model";
import { RevealedAnswers } from "./RevealedAnswers";
import { notTargetReason, unsubmittedParticipants } from "../lock";

export interface CaseCardProps {
  view: MeetingView;
  send: TabProps["send"];
  c: CaseView;
  index: number;
}

export function CaseStatusBadge({ c }: { c: CaseView }) {
  if (c.status === "draft") return <Badge tone="neutral">{CASE_STATUS_LABEL.draft}</Badge>;
  if (c.status === "open") {
    const done = c.answeredIds.filter((id) => c.answerTargets.includes(id)).length;
    return <Badge tone="info" title="답은 공개 전까지 본인만 봅니다">{`${CASE_STATUS_LABEL.open} · 제출 ${formatRatio(done, c.answerTargets.length)}`}</Badge>;
  }
  return <Badge tone="success">{CASE_STATUS_LABEL.revealed}</Badge>;
}

export function CaseCard({ view, send, c, index }: CaseCardProps) {
  const org = view.me.isOrganizer;
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<"open" | "reveal" | "delete" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();
  const headingId = useId();
  const isTarget = c.answerTargets.includes(view.me.participantId);

  async function act(command: Parameters<TabProps["send"]>[0], done: string) {
    setNotice(null);
    const ok = await action.run(() => send(command));
    if (ok) { setDialog(null); setNotice(done); }
  }

  return (
    <Card as="li" id={c.id} tabIndex={-1} tone={c.origin === "ai" ? "ai" : "default"} className={styles.case} aria-labelledby={headingId}>
      <div className={styles.caseHead}>
        <span className={styles.eyebrow}>사례 {index + 1}</span>
        <CaseStatusBadge c={c} />
        <OriginTag origin={c.origin} />
        {!c.discriminating ? (
          <Badge tone="warn" icon={<TriangleAlert size={12} aria-hidden="true" />} title="AI가 보기에 역할마다 답이 크게 갈리지 않을 사례입니다">판별력 낮음</Badge>
        ) : null}
        {c.outcome ? <Badge tone={c.outcome === "aligned" ? "success" : "warn"}>{CASE_OUTCOME_LABEL[c.outcome]}</Badge> : null}
      </div>

      {editing ? (
        <CaseEditor send={send} agendaId={c.agendaId} existing={c} onCancel={() => setEditing(false)}
          onDone={() => { setEditing(false); setNotice("초안을 고쳤습니다."); }} />
      ) : (
        <div className={styles.caseBody}>
          <h3 id={headingId} className={styles.caseQuestion}>{c.question}</h3>
          <dl className={styles.caseBody}>
            <div className={styles.labeled}><dt>상황</dt><dd>{c.scenario}</dd></div>
            {c.rationale ? <div className={styles.labeled}><dt>판별 이유</dt><dd className={styles.muted}>{c.rationale}</dd></div> : null}
          </dl>
          {!c.discriminating && org && c.status === "draft" ? <p className={styles.muted}>판별력 낮음: 역할마다 답이 비슷하게 나올 수 있습니다. 상황을 더 구체적으로 고치거나 지우세요.</p> : null}
        </div>
      )}

      <LiveRegion>{notice ? <Alert tone="success" announce={false} onDismiss={() => setNotice(null)}>{notice}</Alert> : null}</LiveRegion>
      {action.error && !dialog ? <Alert tone="error" onDismiss={action.clearError}>{action.error}</Alert> : null}

      {c.status === "draft" && org && !editing ? (
        <>
          {c.predicted && c.predicted.length > 0 ? <Predicted view={view} c={c} /> : null}
          <div className={styles.actions}>
            <Button variant="primary" size="sm" onClick={() => { action.clearError(); setDialog("open"); }}>열기</Button>
            <Button size="sm" onClick={() => { setNotice(null); setEditing(true); }}>초안 편집</Button>
            <Button size="sm" variant="ghost" onClick={() => { action.clearError(); setDialog("delete"); }}>삭제</Button>
          </div>
        </>
      ) : null}

      {c.status === "open" ? (
        <>
          <AnsweredList view={view} c={c} />
          {isTarget ? (
            <AnswerPanel view={view} send={send} c={c} onRevealed={(message) => {
              setNotice(message);
              // 답 양식이 사라지므로 포커스를 사례 카드로 옮긴다(공개된 답이 이어서 읽힌다).
              requestAnimationFrame(() => document.getElementById(c.id)?.focus());
            }} />
          ) : <p className={styles.muted}>{notTargetReason(c, view.participants.find((p) => p.id === view.me.participantId)?.submittedAt ?? null, view.timeline)}</p>}
          {org ? (
            <div className={styles.actions}>
              <Button size="sm" variant="danger" onClick={() => { action.clearError(); setDialog("reveal"); }}>
                {c.answerTargets.every((id) => c.answeredIds.includes(id)) ? "공개" : "강제 공개"}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}

      {c.status === "revealed" ? (
        <>
          <RevealedAnswers view={view} c={c} />
          {org ? (
            <div className={styles.actions}>
              {c.outcome === "aligned" ? (
                <Button size="sm" loading={action.pending} onClick={() => act({ type: "mark-case", caseId: c.id, outcome: null }, "'이미 맞음' 표시를 해제했습니다.")}>이미 맞음 해제</Button>
              ) : (
                <Button size="sm" icon={<CircleCheck size={14} aria-hidden="true" />} loading={action.pending} disabled={c.outcome === "diverged"} aria-describedby={c.outcome === "diverged" ? `${headingId}-mark` : undefined}
                  onClick={() => act({ type: "mark-case", caseId: c.id, outcome: "aligned" }, "'이미 맞음'으로 표시했습니다. 브리프의 '이미 맞는 것'에 들어갑니다.")}>이미 맞음 표시</Button>
              )}
              {c.outcome === "diverged" ? <span id={`${headingId}-mark`} className={styles.muted}>수락된 갈린 지점이 연결되어 &apos;이미 맞음&apos;으로 표시할 수 없습니다.</span> : null}
            </div>
          ) : null}
        </>
      ) : null}

      {org && c.status === "draft" ? (
        <OpenDialog view={view} c={c} open={dialog === "open"} pending={action.pending} error={dialog === "open" ? action.error : null}
          onCancel={() => { setDialog(null); action.clearError(); }}
          onConfirm={(targets) => act({ type: "open-case", caseId: c.id, answerTargets: targets }, "사례를 열었습니다. 답할 사람에게 '답할 사례'로 보입니다.")} />
      ) : null}
      {org && c.status === "draft" ? (
        <Dialog open={dialog === "delete"} tone="danger" title="이 초안을 지울까요?" description="지운 초안은 되살릴 수 없습니다." confirmLabel="삭제" loading={action.pending}
          onCancel={() => { setDialog(null); action.clearError(); }} onConfirm={() => act({ type: "delete-case", caseId: c.id }, "초안을 지웠습니다.")}>
          {action.error && dialog === "delete" ? <Alert tone="error">{action.error}</Alert> : null}
        </Dialog>
      ) : null}
      {org && c.status === "open" ? (
        <RevealDialog view={view} c={c} open={dialog === "reveal"} pending={action.pending} error={dialog === "reveal" ? action.error : null}
          onCancel={() => { setDialog(null); action.clearError(); }}
          onConfirm={() => act({ type: "reveal-case", caseId: c.id, force: true }, "사례를 공개했습니다.")} />
      ) : null}
    </Card>
  );
}

function Predicted({ view, c }: { view: MeetingView; c: CaseView }) {
  return (
    <div className={styles.predicted}>
      <p className={styles.predictedHead}><EyeOff size={14} aria-hidden="true" />AI 예측, 참석자에게 보이지 않음</p>
      <dl className={styles.predictedList}>
        {(c.predicted ?? []).map((p) => (
          <div key={p.participantId} className={styles.predictedRow}>
            <dt>{personLabel(personOf(view, p.participantId))}</dt>
            <dd>{p.answer}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function AnsweredList({ view, c }: { view: MeetingView; c: CaseView }) {
  return (
    <div className={styles.rules}>
      <h4 className={styles.subhead}>제출 현황 <span className={styles.muted}>남의 답은 공개 전까지 봉인됩니다</span></h4>
      <ul className={styles.answeredList}>
        {c.answerTargets.map((id) => {
          const done = c.answeredIds.includes(id);
          return (
            <li key={id} className={done ? styles.done : undefined}>
              {done ? <CircleCheck size={14} aria-hidden="true" /> : <CircleDashed size={14} aria-hidden="true" />}
              {personLabel(personOf(view, id))}
              <span className={styles.muted}>{done ? "제출" : "아직"}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface DialogBaseProps {
  view: MeetingView;
  c: CaseView;
  open: boolean;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
}

function OpenDialog({ view, open, pending, error, onCancel, onConfirm }: DialogBaseProps & { onConfirm: (targets: string[] | null) => void }) {
  const eligible = view.participants.filter((p) => p.submittedAt);
  const unsubmitted = unsubmittedParticipants(view.participants);
  const [selected, setSelected] = useState<string[] | null>(null); // null = 전원(기본)
  const id = useId();
  const chosen = selected ?? eligible.map((p) => p.id);
  const tooFew = chosen.length < 2;
  return (
    <Dialog open={open} title="사례 열기" confirmLabel="열기" loading={pending} confirmDisabled={tooFew}
      description="답할 사람을 고릅니다. 기본은 입장을 제출한 사람 전원입니다. 연 뒤에는 사례를 고칠 수 없습니다."
      onCancel={() => { setSelected(null); onCancel(); }}
      onConfirm={() => onConfirm(chosen.length === eligible.length ? null : chosen)}>
      <fieldset className={styles.dialogChecks}>
        <legend className={styles.legend}>답할 사람 ({chosen.length}/{eligible.length})</legend>
        {eligible.map((p) => (
          <Checkbox key={p.id} id={`${id}-${p.id}`} label={personLabel(p)} checked={chosen.includes(p.id)}
            onChange={(e) => setSelected(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} />
        ))}
      </fieldset>
      {tooFew ? <p className={styles.muted}>2명 이상 골라야 열 수 있습니다.</p> : null}
      {unsubmitted.length > 0 ? (
        <div className={styles.dialogNote}>
          <p className={[styles.legend, styles.dialogLabel].join(" ")}>입장 미제출 {unsubmitted.length}명</p>
          <ul className={styles.dialogList}>
            {unsubmitted.map((p) => <li key={p.id}>{personLabel(p)}</li>)}
          </ul>
          <p className={styles.muted}>이 사람들은 이 사례에 답할 수 없습니다. 모두 제출한 뒤 열면 전원이 답합니다.</p>
        </div>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </Dialog>
  );
}

function RevealDialog({ view, c, open, pending, error, onCancel, onConfirm }: DialogBaseProps & { onConfirm: () => void }) {
  const missing = c.answerTargets.filter((id) => !c.answeredIds.includes(id));
  return (
    <Dialog open={open} tone="danger" title={missing.length ? "아직 답하지 않은 사람이 있습니다" : "사례를 공개할까요?"} confirmLabel={missing.length ? "강제 공개" : "공개"} loading={pending}
      description={missing.length ? "지금 공개하면 미제출자가 기록되고, 공개 뒤에는 누구도 답을 고칠 수 없습니다." : "공개 뒤에는 누구도 답을 고칠 수 없습니다."}
      onCancel={onCancel} onConfirm={onConfirm}>
      {missing.length ? (
        <>
          <p className={[styles.legend, styles.dialogLabel].join(" ")}>미제출자 {missing.length}명</p>
          <ul className={styles.dialogList}>
            {missing.map((id) => <li key={id}>{personLabel(personOf(view, id))}</li>)}
          </ul>
        </>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </Dialog>
  );
}
