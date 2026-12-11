"use client";
// 내 카드 목록(List 행: 종류 글자, 문장, 메타: 안건 · 출처 · 판 n). 수정(update-card)·철회(withdraw-card)는 고른 행의 ⋯.
// 받은 바꿔 말하기는 카드 행 아래 들여쓴 한 줄 + 확인/거절(respond-paraphrase). 상태 Label은 확인할 바꿔 말하기가 있을 때만.
import { useId, useState, type FormEvent } from "react";
import type { CardKind, Paraphrase, StanceCard } from "@/domain/types";
import type { TabProps } from "../types";
import { CARD_KIND_LABEL, PARAPHRASE_STATUS_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Dialog } from "../../kit/Dialog";
import { Select, TextArea } from "../../kit/Field";
import { Label } from "../../kit/Label";
import { List, ListRow } from "../../kit/List";
import { Meta } from "../../kit/Meta";
import { OriginTag } from "../../kit/OriginTag";
import { Overflow } from "../../kit/Overflow";
import { TooltipText } from "../../kit/Tooltip";
import { useAction } from "../overview/hooks";
import { agendaShort, clip } from "./stance";
import styles from "./Stance.module.css";

const AGENDA_KINDS: CardKind[] = ["requirement", "constraint", "priority", "assumption", "question"];

/** 목적 이해 → 안건 순서 → 만든 순서 */
export function sortCards(cards: readonly StanceCard[], agenda: TabProps["view"]["agenda"]): StanceCard[] {
  const order = (c: StanceCard) => (c.agendaId === null ? -1 : agenda.findIndex((a) => a.id === c.agendaId));
  return [...cards].sort((a, b) => order(a) - order(b) || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

export function MyCardList({ view, send, label }: Pick<TabProps, "view" | "send"> & { label: string }) {
  const cards = sortCards(view.myCards, view.agenda);
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<StanceCard | null>(null);
  const withdraw = useAction();
  if (cards.length === 0) return null;

  return (
    <>
      <List label={label}>
        {cards.flatMap((card) => {
          const withdrawn = card.status === "withdrawn";
          const received = view.paraphrases.filter((p) => p.cardId === card.id && p.authorId !== view.me.participantId);
          const toAnswer = received.filter((p) => p.status === "pending" && p.cardRevision === card.revision && card.status === "shared").length;
          const selected = picked === card.id;
          const rows = [
            <ListRow
              key={card.id}
              id={`mycard-${card.id}`}
              className={[styles.cardRow, withdrawn ? styles.withdrawnRow : ""].filter(Boolean).join(" ")}
              title={<span className={selected ? styles.sentenceOpen : styles.sentence}>{card.text}</span>}
              status={toAnswer > 0 ? <Label tone="human">바꿔 말하기 확인 필요{toAnswer > 1 ? ` ${toAnswer}` : ""}</Label> : undefined}
              onSelect={() => setPicked(selected ? null : card.id)}
              selected={selected}
              actions={selected && !withdrawn && editing !== card.id ? (
                <Overflow label={`내 카드 동작: ${clip(card.text)}`} items={[
                  { label: "수정", onSelect: () => setEditing(card.id) },
                  { label: "철회", tone: "danger", onSelect: () => { withdraw.clear(); setWithdrawing(card); } },
                ]} />
              ) : undefined}
            >
              {/* 고른 행만 출처·판 전체. 나머지는 종류·안건과 예외(AI 제안, 판 2 이상, 철회)만 깔끔한 메타 줄로 정돈 */}
              <Meta
                as="div"
                className={[styles.cardMeta, selected ? styles.cardMetaSelected : ""].filter(Boolean).join(" ")}
                items={[
                  <span key="k" className={styles.cardKind}>{CARD_KIND_LABEL[card.kind]}</span>,
                  card.agendaId === null ? null : <TooltipText key="a" title={view.agenda.find((a) => a.id === card.agendaId)?.question}>{agendaShort(card.agendaId, view.agenda, "지운 안건")}</TooltipText>,
                  selected || card.origin !== "manual" ? <OriginTag key="o" origin={card.origin} /> : null,
                  selected || card.revision > 1 ? `판 ${card.revision}` : null,
                  withdrawn ? "철회함" : null,
                ]}
              />
            </ListRow>,
          ];
          if (editing === card.id) {
            rows.push(<li key={`${card.id}-edit`} className={styles.subRow}><CardEditForm card={card} send={send} onDone={() => setEditing(null)} /></li>);
          }
          for (const p of received) rows.push(<ReceivedParaphrase key={p.id} p={p} card={card} view={view} send={send} />);
          return rows;
        })}
      </List>

      <Dialog
        open={withdrawing !== null}
        tone="danger"
        title="카드 철회"
        description={withdrawing?.status === "shared"
          ? "이 카드를 철회합니다. 되돌릴 수 없습니다. 이 카드를 인용한 곳에는 \"[철회됨]\"으로 보이고, 바꿔 말하기는 더 이상 확인할 수 없게 됩니다."
          : "이 카드를 철회합니다. 아직 공유 전이라 제출해도 공유되지 않습니다."}
        confirmLabel="철회"
        loading={withdraw.pending}
        onCancel={() => setWithdrawing(null)}
        onConfirm={async () => {
          if (!withdrawing) return;
          const ok = await withdraw.run(() => send({ type: "withdraw-card", cardId: withdrawing.id }));
          if (ok) setWithdrawing(null);
        }}
      >
        <blockquote className={styles.quoteBox}>{withdrawing?.text}</blockquote>
        {withdraw.error ? <Alert tone="error">{withdraw.error}</Alert> : null}
      </Dialog>
    </>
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
        onChange={(e) => { setText(e.target.value); setError(null); }} error={error}
        hint={card.status === "shared" ? "공유된 카드를 고치면 판이 올라갑니다. 받은 바꿔 말하기는 “카드 바뀜”이 되고, 이 카드를 인용한 갈린 지점에는 “근거 변경됨”이 붙습니다." : undefined} />
      {card.kind === "goal" ? null : (
        <Select label="종류" value={kind} options={AGENDA_KINDS.map((k) => ({ value: k, label: CARD_KIND_LABEL[k] }))} onValueChange={(nextValue) => setKind(nextValue as CardKind)} />
      )}
      {action.error ? <p className={styles.errorText} role="alert">{action.error}</p> : null}
      <div className={styles.actionsRow}>
        <Button type="submit" size="sm" loading={action.pending}>저장</Button>
        <Button size="sm" variant="ghost" onClick={onDone} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}

function ReceivedParaphrase({ p, card, view, send }: { p: Paraphrase; card: StanceCard } & Pick<TabProps, "view" | "send">) {
  const author = view.participants.find((x) => x.id === p.authorId);
  const who = author ? `${author.name} · ${author.roleLabel}` : "빠진 참석자";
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
    <li id={p.id} tabIndex={-1} className={styles.subRow}>
      <div className={styles.paraHead}>
        <span className={styles.paraWho}>
          {who}
          <span className="sr-only">의 바꿔 말하기</span>
        </span>
        {answerable && !rejecting ? (
          <span className={styles.actionsRow}>
            <Button size="sm" loading={action.pending} aria-label={`맞다고 확인: ${who}`}
              onClick={() => void action.run(() => send({ type: "respond-paraphrase", paraphraseId: p.id, verdict: "confirmed", reason: null }))}>맞다고 확인</Button>
            <Button size="sm" variant="ghost" onClick={() => setRejecting(true)} disabled={action.pending} aria-label={`거절: ${who}`}>거절</Button>
          </span>
        ) : (
          <span className={styles.quietState}>
            {PARAPHRASE_STATUS_LABEL[p.status]}{p.cardRevision !== card.revision ? ` · 판 ${p.cardRevision}에 씀` : ""}
          </span>
        )}
      </div>
      <p className={styles.paraText}>&ldquo;{p.text}&rdquo;</p>
      {p.status === "rejected" && p.reason ? <p className={styles.help}>거절 이유: {p.reason}</p> : null}
      {rejecting ? (
        <form className={styles.inlineForm} onSubmit={reject} noValidate aria-label="바꿔 말하기 거절" onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) setRejecting(false); }}>
          <TextArea id={reasonId} label="거절 이유" required rows={2} maxLength={1000} value={reason} autoFocus
            onChange={(e) => { setReason(e.target.value); setReasonError(null); }} error={reasonError} />
          <div className={styles.actionsRow}>
            <Button type="submit" size="sm" variant="danger" loading={action.pending}>거절</Button>
            <Button size="sm" variant="ghost" onClick={() => setRejecting(false)} disabled={action.pending}>취소</Button>
          </div>
        </form>
      ) : null}
      {action.error ? <p className={styles.errorText} role="alert">{action.error}</p> : null}
    </li>
  );
}
