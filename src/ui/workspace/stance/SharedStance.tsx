"use client";
// 3칸: 공유될 내 입장. 목적 이해 카드, 안건별 내 카드, 직접 추가(create-card), 제출(submit-stance).
import { Lock, Plus, Send } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { CardKind } from "@/domain/types";
import type { TabProps } from "../types";
import { formatDateTime } from "../../format";
import { CARD_KIND_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Dialog } from "../../kit/Dialog";
import { Select, TextArea } from "../../kit/Field";
import { useAction } from "../overview/hooks";
import { MyCard } from "./MyCard";
import { cardsToShare, goalCardText, submitBlockers } from "./stance";
import styles from "./Stance.module.css";

const AGENDA_KINDS: CardKind[] = ["requirement", "constraint", "priority", "assumption", "question"];
const GOAL = "__goal__";

export function SharedStance({ view, send, onSubmitted }: Pick<TabProps, "view" | "send"> & { onSubmitted: () => void }) {
  const goalCards = view.myCards.filter((c) => c.agendaId === null);
  const hasGoal = goalCards.some((c) => c.status !== "withdrawn");
  const submitted = view.me.submitted;
  const mySubmittedAt = view.participants.find((p) => p.id === view.me.participantId)?.submittedAt ?? null;
  const [adding, setAdding] = useState(false);

  return (
    <section className={styles.shareZone} aria-labelledby="stance-share-title" id="stance-share">
      <div className={styles.shareHead}>
        <h2 id="stance-share-title" className={styles.zoneTitle}>공유될 내 입장</h2>
        {submitted
          ? <Badge tone="success">{mySubmittedAt ? `제출함 · ${formatDateTime(mySubmittedAt)}` : "제출함"}</Badge>
          : <Badge tone="neutral">제출 전 · 나만 보임</Badge>}
      </div>
      <div className={styles.shareBody}>
        <p className={styles.help}>
          {submitted ? "제출한 카드는 모든 참석자가 봅니다. 새로 만드는 카드는 바로 공유됩니다." : "여기 있는 문장만 제출할 때 공유됩니다. 원문과 후보는 공유되지 않습니다."}
        </p>

        <div className={styles.cardGroup}>
          <h3 className={styles.groupTitle}>목적 이해 <span className={styles.required}>필수</span></h3>
          {goalCards.map((c) => <MyCard key={c.id} card={c} view={view} send={send} />)}
          {hasGoal ? null : <GoalForm view={view} send={send} />}
        </div>

        {view.agenda.map((a, i) => {
          const cards = view.myCards.filter((c) => c.agendaId === a.id);
          return (
            <div key={a.id} className={styles.cardGroup}>
              <h3 className={styles.groupTitle}>{i + 1}. {a.question}</h3>
              {cards.length === 0 ? <p className={styles.help}>이 안건에 대한 내 카드가 없습니다.</p> : cards.map((c) => <MyCard key={c.id} card={c} view={view} send={send} />)}
            </div>
          );
        })}

        {adding ? (
          <AddCardForm view={view} send={send} onDone={() => setAdding(false)} />
        ) : (
          <div><Button size="sm" icon={<Plus size={13} aria-hidden="true" />} onClick={() => setAdding(true)}>직접 추가</Button></div>
        )}

        {submitted ? null : <SubmitBar view={view} send={send} onSubmitted={onSubmitted} />}
      </div>
    </section>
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
    <form className={[styles.inlineForm, styles.goalForm].join(" ")} onSubmit={submit} noValidate aria-label="목적 이해 카드 쓰기">
      {view.meeting.goal
        ? <p className={styles.help}>여는 사람이 적은 목표: {view.meeting.goal}</p>
        : <p className={styles.warnNote}>이 회의는 목적이 정해지지 않았습니다. 내가 이해한 목적을 적으면 다른 사람과 비교됩니다.</p>}
      <TextArea id={`${id}-p`} label="이 회의의 목적을 내 말로" required rows={2} maxLength={600} value={purpose}
        onChange={(e) => { setPurpose(e.target.value); setErrors((x) => ({ ...x, purpose: undefined })); }} error={errors.purpose} />
      <TextArea id={`${id}-s`} label={`내 역할(${view.me.roleLabel})에서의 성공 기준`} required rows={2} maxLength={380} value={success}
        onChange={(e) => { setSuccess(e.target.value); setErrors((x) => ({ ...x, success: undefined })); }} error={errors.success} />
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div><Button type="submit" size="sm" variant="primary" loading={action.pending}>목적 카드 만들기</Button></div>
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
    <form className={styles.inlineForm} onSubmit={submit} noValidate aria-label="카드 직접 추가" onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onDone(); }}>
      <Select label="어디에" value={target} autoFocus onChange={(e) => setTarget(e.target.value)}
        options={[...view.agenda.map((a, i) => ({ value: a.id, label: `${i + 1}. ${a.question}` })), { value: GOAL, label: "목적 이해" }]} />
      {isGoal ? null : <Select label="종류" value={kind} options={AGENDA_KINDS.map((k) => ({ value: k, label: CARD_KIND_LABEL[k] }))} onChange={(e) => setKind(e.target.value as CardKind)} />}
      <TextArea id={`${id}-t`} label="문장" required rows={3} maxLength={1000} value={text} onChange={(e) => { setText(e.target.value); setError(null); }} error={error}
        hint={view.me.submitted ? "제출한 뒤라 만들면 바로 공유됩니다." : undefined} />
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div className={styles.candActions}>
        <Button type="submit" size="sm" variant="primary" loading={action.pending}>추가</Button>
        <Button size="sm" variant="ghost" onClick={onDone} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}

function SubmitBar({ view, send, onSubmitted }: Pick<TabProps, "view" | "send"> & { onSubmitted: () => void }) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  const blockers = submitBlockers(view.candidates, view.myCards);
  const sharing = cardsToShare(view.myCards);
  const locked = blockers.length > 0;
  const agendaLabel = (agendaId: string | null) => {
    if (agendaId === null) return "목적 이해";
    const i = view.agenda.findIndex((a) => a.id === agendaId);
    return i >= 0 ? `안건 ${i + 1}` : "안건";
  };

  return (
    <div className={styles.submitBar}>
      {locked ? (
        <div id="submit-lock" className={styles.lock}>
          <p className={styles.lockTitle}><Lock size={13} aria-hidden="true" />아직 제출할 수 없습니다</p>
          <ul>{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        </div>
      ) : (
        <p className={styles.help}>제출하면 문장 {sharing.length}개가 공유되고, 다른 사람의 입장을 볼 수 있습니다. 제출 전에는 남의 입장을 볼 수 없습니다.</p>
      )}
      <Button variant="primary" icon={<Send size={14} aria-hidden="true" />} disabled={locked} aria-describedby={locked ? "submit-lock" : undefined}
        onClick={() => { action.clear(); setOpen(true); }}>
        제출
      </Button>

      <Dialog
        open={open}
        title={`공유될 문장 ${sharing.length}개`}
        description="원문과 후보는 공유되지 않습니다. 제출하면 아래 문장만 모든 참석자가 보고, 나도 다른 사람의 입장을 보게 됩니다. 제출은 되돌릴 수 없습니다."
        confirmLabel="제출"
        loading={action.pending}
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          const ok = await action.run(() => send({ type: "submit-stance" }));
          if (ok) { setOpen(false); onSubmitted(); }
        }}
      >
        <ol className={styles.preview}>
          {sharing.map((c) => (
            <li key={c.id}>
              <span className={styles.previewMeta}>{agendaLabel(c.agendaId)} · {CARD_KIND_LABEL[c.kind]}</span>
              <span className={styles.cardText}>{c.text}</span>
            </li>
          ))}
        </ol>
        {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      </Dialog>
    </div>
  );
}
