"use client";
// 다른 사람의 공유 카드와 바꿔 말하기(paraphrase-card). 제출 전에는 몇 명이 냈는지만.
import { Lock, MessageSquareQuote } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { StanceCard } from "@/domain/types";
import type { TabProps } from "../types";
import { CARD_KIND_LABEL, PARAPHRASE_STATUS_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Section } from "../../kit/Card";
import { EmptyState } from "../../kit/EmptyState";
import { TextArea } from "../../kit/Field";
import { OriginTag } from "../../kit/OriginTag";
import { cardConfirmedBy } from "../confirm";
import { useAction } from "../overview/hooks";
import styles from "./Stance.module.css";

export function OthersCards({ view, send }: Pick<TabProps, "view" | "send">) {
  const others = view.participants.filter((p) => p.id !== view.me.participantId);
  const submittedOthers = others.filter((p) => p.submittedAt).length;

  if (!view.me.submitted) {
    return (
      <Section id="stance-others" title="다른 사람의 입장">
        <div className={styles.lockedOthers}>
          <Lock size={15} aria-hidden="true" />
          <p>{submittedOthers}명 제출함, 제출하면 볼 수 있습니다. 먼저 보면 내 입장이 그쪽으로 끌려가서 막아 둡니다.</p>
        </div>
      </Section>
    );
  }

  const agendaLabel = (agendaId: string | null) => {
    if (agendaId === null) return "목적 이해";
    const i = view.agenda.findIndex((a) => a.id === agendaId);
    return i >= 0 ? `안건 ${i + 1}. ${view.agenda[i].question}` : "지운 안건";
  };
  const agendaOrder = (c: StanceCard) => (c.agendaId === null ? -1 : view.agenda.findIndex((a) => a.id === c.agendaId));
  const people = others
    .map((p) => ({ p, cards: view.sharedCards.filter((c) => c.participantId === p.id).sort((a, b) => agendaOrder(a) - agendaOrder(b)) }))
    .filter((x) => x.cards.length > 0);

  return (
    <Section
      id="stance-others"
      title="다른 사람의 입장"
      description={`${submittedOthers}/${others.length}명 제출. 상대 문장을 내 말로 바꿔 말하면, 카드 주인이 맞는지 확인합니다.`}
    >
      {people.length === 0 ? (
        <EmptyState message="아직 공유된 다른 사람의 카드가 없습니다." />
      ) : (
        <div className={styles.othersGrid}>
          {people.map(({ p, cards }) => (
            <section key={p.id} className={styles.person} aria-label={`${p.name} · ${p.roleLabel}의 카드`}>
              <h3 className={styles.personHead}>{p.name} <span className={styles.personRole}>· {p.roleLabel}</span> <span className={styles.count}>{cards.length}</span></h3>
              <ul className={styles.otherList}>
                {cards.map((c) => <OtherCard key={c.id} card={c} label={agendaLabel(c.agendaId)} view={view} send={send} />)}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Section>
  );
}

function OtherCard({ card, label, view, send }: { card: StanceCard; label: string } & Pick<TabProps, "view" | "send">) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const action = useAction();
  const mine = view.paraphrases
    .filter((x) => x.cardId === card.id && x.authorId === view.me.participantId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const latest = mine[0];
  const outdated = latest && latest.cardRevision !== card.revision;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) {
      setError("이 카드를 내 말로 바꿔 적으세요.");
      document.getElementById(`${id}-t`)?.focus();
      return;
    }
    const ok = await action.run(() => send({ type: "paraphrase-card", cardId: card.id, cardRevision: card.revision, text: text.trim() }));
    if (ok) { setOpen(false); setText(""); }
  }

  return (
    <li className={[styles.card, card.origin === "ai-verbatim" ? styles.cardAi : ""].filter(Boolean).join(" ")}>
      <div className={styles.cardTags}>
        <Badge tone={card.kind === "goal" ? "coral" : "info"}>{CARD_KIND_LABEL[card.kind]}</Badge>
        <OriginTag origin={card.origin} confirmedBy={cardConfirmedBy(view, card)} />
        {card.revision > 1 ? <span className={styles.rev}>판 {card.revision}</span> : null}
      </div>
      <p className={styles.previewMeta}>{label}</p>
      <p className={styles.cardText}>{card.text}</p>

      {latest ? (
        <div className={styles.myPara}>
          <p className={styles.paraWho}>
            내가 바꿔 말한 것
            <Badge tone={latest.status === "confirmed" ? "success" : latest.status === "pending" ? "info" : "warn"}>{PARAPHRASE_STATUS_LABEL[latest.status]}</Badge>
          </p>
          <p className={styles.paraText}>{latest.text}</p>
          {latest.status === "rejected" && latest.reason ? <p className={styles.help}>거절 이유: {latest.reason}</p> : null}
          {outdated || latest.status === "stale" ? <p className={styles.warnNote}>카드가 바뀌었습니다. 바뀐 문장을 보고 다시 바꿔 말하세요.</p> : null}
        </div>
      ) : null}

      {open ? (
        <form className={styles.inlineForm} onSubmit={submit} noValidate aria-label="바꿔 말하기" onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) setOpen(false); }}>
          <TextArea id={`${id}-t`} label="내 말로 바꿔 말하기" rows={2} maxLength={1000} value={text} autoFocus
            onChange={(e) => { setText(e.target.value); setError(null); }} error={error}
            hint={latest?.status === "pending" ? "새로 쓰면 확인 대기 중인 앞의 것을 대신합니다." : "카드 주인이 맞다고 확인하면 상대이해가 됩니다."} />
          {action.error ? <Alert tone="error">{action.error}</Alert> : null}
          <div className={styles.candActions}>
            <Button type="submit" size="sm" variant="primary" loading={action.pending}>보내기</Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={action.pending}>취소</Button>
          </div>
        </form>
      ) : (
        <div className={styles.candActions}>
          <Button size="sm" icon={<MessageSquareQuote size={13} aria-hidden="true" />} onClick={() => { action.clear(); setOpen(true); }}>
            {latest ? "다시 바꿔 말하기" : "바꿔 말하기"}
          </Button>
        </div>
      )}
    </li>
  );
}
