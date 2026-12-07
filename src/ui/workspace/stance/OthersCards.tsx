"use client";
// 다른 사람의 공유 카드(역할별 Collapsible, 기본 접힘)와 바꿔 말하기(paraphrase-card). 고른 행에서만 입력이 열린다.
// 제출 전에는 몇 명이 냈는지만(OthersLocked, 속성 열).
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { StanceCard } from "@/domain/types";
import type { TabProps } from "../types";
import { CARD_KIND_LABEL, PARAPHRASE_STATUS_LABEL } from "../../labels";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { TextArea } from "../../kit/Field";
import { List, ListRow } from "../../kit/List";
import { Meta } from "../../kit/Meta";
import { OriginTag } from "../../kit/OriginTag";
import { TooltipText } from "../../kit/Tooltip";
import { cardConfirmedBy } from "../confirm";
import { useAction } from "../overview/hooks";
import { sortCards } from "./MyCard";
import { agendaShort } from "./stance";
import styles from "./Stance.module.css";
import { isSynthetic } from "../../demo/model";
import { SyntheticMark } from "../../demo/SyntheticMark";

/** 제출 전: 남의 입장 대신 몇 명이 냈는지. */
export function OthersLocked({ view }: Pick<TabProps, "view">) {
  const n = view.participants.filter((p) => p.id !== view.me.participantId && p.submittedAt).length;
  return (
    <p id="stance-others" className={styles.asideNote}>
      다른 사람의 입장: {n > 0 ? `${n}명 제출함, 제출하면 볼 수 있습니다.` : "아직 아무도 제출하지 않았습니다. 제출하면 볼 수 있습니다."} 먼저 보면 내 입장이 그쪽으로 끌려가서 막아 둡니다.
    </p>
  );
}

export function OthersCards({ view, send, expandSignal }: Pick<TabProps, "view" | "send"> & {
  /** 값이 바뀌면 역할별 묶음을 모두 펼친다(방금 제출했을 때). */
  expandSignal: number;
}) {
  const others = view.participants.filter((p) => p.id !== view.me.participantId);
  const submittedOthers = others.filter((p) => p.submittedAt).length;
  const people = others
    .map((p) => ({ p, cards: sortCards(view.sharedCards.filter((c) => c.participantId === p.id), view.agenda) }))
    .filter((x) => x.cards.length > 0);

  const [picked, setPicked] = useState<string | null>(null);
  // 기본은 접힘. 방금 제출했으면(expandSignal > 0으로 바뀜) 모두 펼친다. 하나씩 연 것·닫은 것은 openMap이 이긴다.
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const [allOpen, setAllOpen] = useState(false);
  const [seenSignal, setSeenSignal] = useState(0);
  if (seenSignal !== expandSignal) {
    setSeenSignal(expandSignal);
    setAllOpen(true);
    setOpenMap({});
  }
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (expandSignal > 0) sectionRef.current?.focus();
  }, [expandSignal]);

  return (
    <section ref={sectionRef} id="stance-others" tabIndex={-1} className={styles.section} aria-labelledby="stance-others-title">
      <div className={styles.sectionHead}>
        <h2 id="stance-others-title" className={styles.sectionTitle}>다른 사람의 입장</h2>
        <Meta as="p" items={[`${submittedOthers}/${others.length}명 제출`, people.length > 0 ? "카드를 골라 내 말로 바꿔 말하면 카드 주인이 확인합니다" : null]} />
      </div>
      {people.length === 0 ? (
        <p className={styles.help}>아직 공유된 다른 사람의 카드가 없습니다.</p>
      ) : (
        people.map(({ p, cards }) => {
          const mineCount = cards.filter((c) => view.paraphrases.some((x) => x.cardId === c.id && x.authorId === view.me.participantId)).length;
          return (
            <Collapsible
              key={p.id}
              level={3}
              title={isSynthetic(view, p.id) ? <>{`${p.name} · ${p.roleLabel}`}<SyntheticMark /></> : `${p.name} · ${p.roleLabel}`}
              summary={[`카드 ${cards.length}개`, mineCount > 0 ? `내가 바꿔 말함 ${mineCount}` : null].filter(Boolean).join(" · ")}
              open={openMap[p.id] ?? allOpen}
              onOpenChange={(o) => setOpenMap((m) => ({ ...m, [p.id]: o }))}
            >
              <List label={`${p.name} · ${p.roleLabel}의 카드`}>
                {cards.flatMap((c) => {
                  const selected = picked === c.id;
                  const latest = latestMine(view, c);
                  const rows = [
                    <ListRow
                      key={c.id}
                      className={styles.cardRow}
                      leading={<span className={styles.kind}>{CARD_KIND_LABEL[c.kind]}</span>}
                      title={<span className={selected ? styles.sentenceOpen : styles.sentence}>{c.text}</span>}
                      // 확정한 사람·시각까지 붙은 출처는 고른 행에서만(아래 바꿔 말하기 줄 위).
                      meta={[
                        c.agendaId === null ? null : <TooltipText key="a" title={view.agenda.find((a) => a.id === c.agendaId)?.question}>{agendaShort(c.agendaId, view.agenda, "지운 안건")}</TooltipText>,
                        selected ? <OriginTag key="o" origin={c.origin} confirmedBy={cardConfirmedBy(view, c)} /> : null,
                        c.revision > 1 ? `판 ${c.revision}` : null,
                      ]}
                      status={latest ? <span className={styles.quietState}>내 바꿔 말하기 {PARAPHRASE_STATUS_LABEL[latest.status]}</span> : undefined}
                      onSelect={() => setPicked(selected ? null : c.id)}
                      selected={selected}
                    />,
                  ];
                  if (selected) rows.push(<ParaphraseRow key={`${c.id}-p`} card={c} view={view} send={send} onClose={() => setPicked(null)} />);
                  return rows;
                })}
              </List>
            </Collapsible>
          );
        })
      )}
    </section>
  );
}

function latestMine(view: TabProps["view"], card: StanceCard) {
  return view.paraphrases
    .filter((x) => x.cardId === card.id && x.authorId === view.me.participantId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
}

function ParaphraseRow({ card, view, send, onClose }: { card: StanceCard; onClose: () => void } & Pick<TabProps, "view" | "send">) {
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const action = useAction();
  const latest = latestMine(view, card);
  const outdated = latest && (latest.cardRevision !== card.revision || latest.status === "stale");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) {
      setError("이 카드를 내 말로 바꿔 적으세요.");
      document.getElementById(`${id}-t`)?.focus();
      return;
    }
    const ok = await action.run(() => send({ type: "paraphrase-card", cardId: card.id, cardRevision: card.revision, text: text.trim() }));
    if (ok) setText("");
  }

  return (
    <li className={styles.subRow}>
      {latest ? (
        <div className={styles.paraLine}>
          <p className={styles.paraText}><span className={styles.paraWho}>내가 바꿔 말한 것</span><span aria-hidden="true"> · </span>&ldquo;{latest.text}&rdquo;</p>
          <span className={styles.quietState}>{PARAPHRASE_STATUS_LABEL[latest.status]}</span>
        </div>
      ) : null}
      {latest?.status === "rejected" && latest.reason ? <p className={styles.help}>거절 이유: {latest.reason}</p> : null}
      {outdated ? <p className={styles.humanText}>카드가 바뀌었습니다. 바뀐 문장을 보고 다시 바꿔 말하세요.</p> : null}
      <form className={styles.inlineForm} onSubmit={submit} noValidate aria-label="바꿔 말하기" onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onClose(); }}>
        <TextArea id={`${id}-t`} label={latest ? "다시 바꿔 말하기" : "내 말로 바꿔 말하기"} rows={2} maxLength={1000} value={text}
          onChange={(e) => { setText(e.target.value); setError(null); }} error={error}
          hint={latest?.status === "pending" ? "새로 쓰면 확인 대기 중인 앞의 것을 대신합니다." : "카드 주인이 맞다고 확인하면 상대이해가 됩니다."} />
        {action.error ? <p className={styles.errorText} role="alert">{action.error}</p> : null}
        <div className={styles.actionsRow}>
          <Button type="submit" size="sm" loading={action.pending}>보내기</Button>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={action.pending}>닫기</Button>
        </div>
      </form>
    </li>
  );
}
