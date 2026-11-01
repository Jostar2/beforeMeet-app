"use client";
// 내 입장 카드 하나: 종류·문장·출처·상태, 수정(update-card)·철회(withdraw-card), 제출 뒤 받은 바꿔 말하기(respond-paraphrase).
import { Pencil, Undo2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { CardKind, Paraphrase, StanceCard } from "@/domain/types";
import type { TabProps } from "../types";
import { CARD_KIND_LABEL, PARAPHRASE_STATUS_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Dialog } from "../../kit/Dialog";
import { Select, TextArea } from "../../kit/Field";
import { OriginTag } from "../../kit/OriginTag";
import { ExpressionStatus, UnderstandingStatus } from "../../kit/StatusLozenge";
import { useAction } from "../overview/hooks";
import { understandingOf } from "./stance";
import styles from "./Stance.module.css";

const AGENDA_KINDS: CardKind[] = ["requirement", "constraint", "priority", "assumption", "question"];

export function MyCard({ card, view, send }: { card: StanceCard } & Pick<TabProps, "view" | "send">) {
  const [editing, setEditing] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const withdraw = useAction();
  const withdrawn = card.status === "withdrawn";
  const received = view.paraphrases.filter((p) => p.cardId === card.id && p.authorId !== view.me.participantId);
  const understanding = understandingOf(card, received);
  const textId = useId();

  return (
    <article className={[styles.card, card.origin === "ai-verbatim" ? styles.cardAi : "", withdrawn ? styles.cardWithdrawn : ""].filter(Boolean).join(" ")} aria-labelledby={textId}>
      <div className={styles.cardTags}>
        <Badge tone={card.kind === "goal" ? "coral" : "info"}>{CARD_KIND_LABEL[card.kind]}</Badge>
        <OriginTag origin={card.origin} />
        <ExpressionStatus state={withdrawn ? "withdrawn" : card.status === "draft" ? "draft" : "confirmed"} />
        {card.status === "shared" ? <UnderstandingStatus state={understanding.state} count={understanding.count} /> : null}
        {card.revision > 1 ? <span className={styles.rev}>판 {card.revision}</span> : null}
      </div>
      {editing ? (
        <CardEditForm card={card} send={send} onDone={() => setEditing(false)} />
      ) : (
        <>
          <p id={textId} className={styles.cardText}>{card.text}</p>
          {withdrawn ? null : (
            <div className={styles.candActions}>
              <Button size="sm" variant="ghost" icon={<Pencil size={13} aria-hidden="true" />} onClick={() => setEditing(true)}>수정</Button>
              <Button size="sm" variant="ghost" icon={<Undo2 size={13} aria-hidden="true" />} onClick={() => { withdraw.clear(); setWithdrawing(true); }}>철회</Button>
            </div>
          )}
        </>
      )}

      {received.length > 0 ? (
        <div className={styles.received}>
          <h4 className={styles.receivedTitle}>받은 바꿔 말하기 {received.length}</h4>
          <ul>
            {received.map((p) => <ReceivedParaphrase key={p.id} p={p} card={card} view={view} send={send} />)}
          </ul>
        </div>
      ) : null}

      <Dialog
        open={withdrawing}
        tone="danger"
        title="카드 철회"
        description={card.status === "shared"
          ? "이 카드를 철회합니다. 되돌릴 수 없습니다. 이 카드를 인용한 곳에는 \"[철회됨]\"으로 보이고, 바꿔 말하기는 더 이상 확인할 수 없게 됩니다."
          : "이 카드를 철회합니다. 아직 공유 전이라 제출해도 공유되지 않습니다."}
        confirmLabel="철회"
        loading={withdraw.pending}
        onCancel={() => setWithdrawing(false)}
        onConfirm={async () => {
          const ok = await withdraw.run(() => send({ type: "withdraw-card", cardId: card.id }));
          if (ok) setWithdrawing(false);
        }}
      >
        <blockquote className={styles.quoteBox}>{card.text}</blockquote>
        {withdraw.error ? <Alert tone="error">{withdraw.error}</Alert> : null}
      </Dialog>
    </article>
  );
}

function CardEditForm({ card, send, onDone }: { card: StanceCard; send: TabProps["send"]; onDone: () => void }) {
  const id = useId();
  const [text, setText] = useState(card.text);
  const [kind, setKind] = useState<CardKind>(card.kind);
  const [error, setError] = useState<string | null>(null);
  const action = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) {
      setError("문장을 적으세요.");
      document.getElementById(`${id}-text`)?.focus();
      return;
    }
    const ok = await action.run(() => send({ type: "update-card", cardId: card.id, kind, text: text.trim(), expectedRevision: card.revision }));
    if (ok) onDone();
  }

  return (
    <form className={styles.inlineForm} onSubmit={submit} noValidate aria-label="카드 수정" onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onDone(); }}>
      <TextArea id={`${id}-text`} label="문장" rows={3} maxLength={1000} value={text} autoFocus
        onChange={(e) => { setText(e.target.value); setError(null); }} error={error} />
      {card.kind === "goal" ? null : (
        <Select label="종류" value={kind} options={AGENDA_KINDS.map((k) => ({ value: k, label: CARD_KIND_LABEL[k] }))} onChange={(e) => setKind(e.target.value as CardKind)} />
      )}
      {card.status === "shared" ? <p className={styles.warnNote}>공유된 카드를 고치면 판이 올라갑니다. 받은 바꿔 말하기는 &ldquo;카드 바뀜&rdquo;이 되고, 이 카드를 인용한 갈린 지점에는 &ldquo;근거 변경됨&rdquo;이 붙습니다.</p> : null}
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div className={styles.candActions}>
        <Button type="submit" size="sm" variant="primary" loading={action.pending}>저장</Button>
        <Button size="sm" variant="ghost" onClick={onDone} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}

function ReceivedParaphrase({ p, card, view, send }: { p: Paraphrase; card: StanceCard } & Pick<TabProps, "view" | "send">) {
  const author = view.participants.find((x) => x.id === p.authorId);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const action = useAction();
  const answerable = p.status === "pending" && p.cardRevision === card.revision && card.status === "shared";
  const reasonId = useId();

  async function reject(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) {
      setReasonError("거절하는 이유를 적으세요. 상대가 무엇을 다르게 이해했는지 알 수 있게.");
      document.getElementById(reasonId)?.focus();
      return;
    }
    const ok = await action.run(() => send({ type: "respond-paraphrase", paraphraseId: p.id, verdict: "rejected", reason: reason.trim() }));
    if (ok) setRejecting(false);
  }

  return (
    <li id={p.id} tabIndex={-1} className={styles.paraphrase}>
      <p className={styles.paraWho}>
        {author ? `${author.name} · ${author.roleLabel}` : "빠진 참석자"}
        <Badge tone={p.status === "confirmed" ? "success" : p.status === "pending" ? "info" : "warn"}>{PARAPHRASE_STATUS_LABEL[p.status]}</Badge>
        {p.cardRevision !== card.revision ? <span className={styles.rev}>판 {p.cardRevision}에 씀</span> : null}
      </p>
      <p className={styles.paraText}>{p.text}</p>
      {p.status === "rejected" && p.reason ? <p className={styles.help}>거절 이유: {p.reason}</p> : null}
      {answerable && !rejecting ? (
        <div className={styles.candActions}>
          <Button size="sm" variant="primary" loading={action.pending} onClick={() => void action.run(() => send({ type: "respond-paraphrase", paraphraseId: p.id, verdict: "confirmed", reason: null }))}>맞다고 확인</Button>
          <Button size="sm" onClick={() => setRejecting(true)} disabled={action.pending}>거절</Button>
        </div>
      ) : null}
      {rejecting ? (
        <form className={styles.inlineForm} onSubmit={reject} noValidate aria-label="바꿔 말하기 거절" onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) setRejecting(false); }}>
          <TextArea id={reasonId} label="거절 이유" required rows={2} maxLength={1000} value={reason} autoFocus
            onChange={(e) => { setReason(e.target.value); setReasonError(null); }} error={reasonError} />
          <div className={styles.candActions}>
            <Button type="submit" size="sm" variant="danger" loading={action.pending}>거절</Button>
            <Button size="sm" variant="ghost" onClick={() => setRejecting(false)} disabled={action.pending}>취소</Button>
          </div>
        </form>
      ) : null}
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
    </li>
  );
}
