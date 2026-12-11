"use client";
// 3단계 제출(제출 전)과 제출 뒤 "내 카드". 목적 이해 카드(필수), 내 카드 목록, 직접 추가(create-card), 제출(submit-stance).
import { AlertTriangle, Plus, Send } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { CardKind } from "@/domain/types";
import type { TabProps } from "../types";
import { CARD_KIND_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Dialog } from "../../kit/Dialog";
import { Select, TextArea } from "../../kit/Field";
import { clearParticipantDrafts } from "../../store";
import { useAction } from "../overview/hooks";
import { MyCardList, sortCards } from "./MyCard";
import { agendaShort, cardsToShare, goalCardText, submitBlockers } from "./stance";
import styles from "./Stance.module.css";

const AGENDA_KINDS: CardKind[] = ["requirement", "constraint", "priority", "assumption", "question"];
const GOAL = "__goal__";

/** 내 카드 목록 + 목적 카드 쓰기 + 직접 추가 (+ 제출 전이면 제출 줄). */
export function SharedStance({ view, send, onSubmitted }: Pick<TabProps, "view" | "send"> & { onSubmitted: () => void }) {
  const hasGoal = view.myCards.some((c) => c.agendaId === null && c.status !== "withdrawn");
  const submitted = view.me.submitted;
  const [adding, setAdding] = useState(false);

  return (
    <div className={styles.stepBody}>
      <MyCardList view={view} send={send} label={submitted ? "내 카드" : "공유될 내 카드"} />
      {hasGoal ? null : <GoalForm view={view} send={send} />}
      {adding ? (
        <AddCardForm view={view} send={send} onDone={() => setAdding(false)} />
      ) : (
        <div><Button size="sm" variant="ghost" icon={<Plus size={13} aria-hidden="true" />} onClick={() => setAdding(true)}>카드 직접 추가</Button></div>
      )}
      {submitted ? null : <SubmitBar view={view} send={send} onSubmitted={onSubmitted} />}
    </div>
  );
}

function GoalForm({ view, send }: Pick<TabProps, "view" | "send">) {
  const id = useId();
  const [purpose, setPurpose] = useState("");
  const [success, setSuccess] = useState("");
  const [errors, setErrors] = useState<{ purpose?: string; success?: string }>({});
  const action = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = {
      purpose: purpose.trim() ? undefined : "이 회의의 목적을 내 말로 한 줄 적으세요.",
      success: success.trim() ? undefined : "내 역할에서 무엇이 되면 성공인지 적으세요.",
    };
    setErrors(next);
    if (next.purpose || next.success) {
      document.getElementById(next.purpose ? `${id}-p` : `${id}-s`)?.focus();
      return;
    }
    await action.run(() => send({ type: "create-card", agendaId: null, kind: "goal", text: goalCardText(purpose, success) }));
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label="목적 이해 카드 쓰기">
      <h4 className={styles.formTitle}>목적 이해 카드 <span className={styles.help}>(필수)</span></h4>
      {view.meeting.goal
        ? <p className={styles.help}>여는 사람이 적은 목표: {view.meeting.goal}</p>
        : <p className={styles.humanText}>이 회의는 목적이 정해지지 않았습니다. 내가 이해한 목적을 적으면 다른 사람과 비교됩니다.</p>}
      <TextArea id={`${id}-p`} label="이 회의의 목적을 내 말로" required rows={2} maxLength={600} value={purpose}
        onChange={(e) => { setPurpose(e.target.value); setErrors((x) => ({ ...x, purpose: undefined })); }} error={errors.purpose} />
      <TextArea id={`${id}-s`} label={`내 역할(${view.me.roleLabel})에서의 성공 기준`} required rows={2} maxLength={380} value={success}
        onChange={(e) => { setSuccess(e.target.value); setErrors((x) => ({ ...x, success: undefined })); }} error={errors.success} />
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div><Button type="submit" size="sm" loading={action.pending}>목적 카드 만들기</Button></div>
    </form>
  );
}

function AddCardForm({ view, send, onDone }: Pick<TabProps, "view" | "send"> & { onDone: () => void }) {
  const id = useId();
  const [target, setTarget] = useState(view.agenda[0]?.id ?? GOAL);
  const [kind, setKind] = useState<CardKind>("requirement");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const action = useAction();
  const isGoal = target === GOAL;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) {
      setError("문장을 적으세요.");
      document.getElementById(`${id}-t`)?.focus();
      return;
    }
    const ok = await action.run(() => send({ type: "create-card", agendaId: isGoal ? null : target, kind: isGoal ? "goal" : kind, text: text.trim() }));
    if (ok) onDone();
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label="카드 직접 추가" onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onDone(); }}>
      <div className={styles.form2}>
        <Select label="어디에" value={target} autoFocus onValueChange={(nextValue) => setTarget(nextValue)}
          options={[...view.agenda.map((a, i) => ({ value: a.id, label: `${i + 1}. ${a.question}` })), { value: GOAL, label: "목적 이해" }]} />
        {isGoal ? null : <Select label="종류" value={kind} options={AGENDA_KINDS.map((k) => ({ value: k, label: CARD_KIND_LABEL[k] }))} onValueChange={(nextValue) => setKind(nextValue as CardKind)} />}
      </div>
      <TextArea id={`${id}-t`} label="문장" required rows={3} maxLength={1000} value={text} onChange={(e) => { setText(e.target.value); setError(null); }} error={error}
        hint={view.me.submitted ? "제출한 뒤라 만들면 바로 공유됩니다." : undefined} />
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div className={styles.actionsRow}>
        <Button type="submit" size="sm" loading={action.pending}>추가</Button>
        <Button size="sm" variant="ghost" onClick={onDone} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}

function SubmitBar({ view, send, onSubmitted }: Pick<TabProps, "view" | "send"> & { onSubmitted: () => void }) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  const blockers = submitBlockers(view.candidates, view.myCards);
  const sharing = sortCards(cardsToShare(view.myCards), view.agenda);
  const locked = blockers.length > 0;
  const lockId = useId();

  return (
    <div className={styles.submitBar} id="stance-submit" data-tour="stance-submit">
      {locked ? (
        <div id={lockId} className={styles.blockerCallout}>
          <p className={styles.blockerTitle}><AlertTriangle size={15} aria-hidden="true" /><span>아직 제출할 수 없습니다</span></p>
          <ul className={styles.blockers}>{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        </div>
      ) : null /* 무엇이 공유되고 무엇이 열리는지는 확인 창이 말한다(같은 문장을 두 번 쓰지 않는다) */}
      <div>
        <Button variant={locked ? "secondary" : "primary"} icon={<Send size={14} aria-hidden="true" />} disabled={locked} aria-describedby={locked ? lockId : undefined}
          onClick={() => { action.clear(); setOpen(true); }}>
          제출
        </Button>
      </div>

      <Dialog
        open={open}
        title={`공유될 문장 ${sharing.length}개`}
        description="원문과 후보는 공유되지 않습니다. 제출하면 아래 문장만 모든 참석자가 보고, 나도 다른 사람의 입장을 보게 됩니다. 제출은 되돌릴 수 없습니다."
        confirmLabel="제출"
        loading={action.pending}
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          const ok = await action.run(() => send({ type: "submit-stance" }));
          if (ok) {
            clearParticipantDrafts(view.me.participantId, view.agenda.map((a) => a.id));
            setOpen(false);
            onSubmitted();
          }
        }}
      >
        <ol className={styles.preview}>
          {sharing.map((c) => (
            <li key={c.id}>
              {/* 안건 없는 카드(목적 이해)는 안건 자리와 종류가 같은 말이라 종류만 쓴다 */}
              <span className={styles.previewMeta}>{c.agendaId === null ? CARD_KIND_LABEL[c.kind] : `${agendaShort(c.agendaId, view.agenda, "안건")} · ${CARD_KIND_LABEL[c.kind]}`}</span>
              <span className={styles.previewText}>{c.text}</span>
            </li>
          ))}
        </ol>
        {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      </Dialog>
    </div>
  );
}