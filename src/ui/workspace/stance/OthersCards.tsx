"use client";
// 다른 사람의 공유 카드(역할별 Collapsible, 기본 접힘)와 바꿔 말하기(paraphrase-card). 고른 행에서만 입력이 열린다.
// 제출 전에는 몇 명이 냈는지만(맨 위 역할 카드 줄, StanceRoles).
import { useId, useState, type FormEvent } from "react";
import type { StanceCard } from "@/domain/types";
import type { TabProps } from "../types";
import { cleanDisplayProse } from "../../format";
import { CARD_KIND_LABEL, PARAPHRASE_STATUS_LABEL, STANCE_CARD_TEXT } from "../../labels";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { TextArea } from "../../kit/Field";
import { List, ListRow } from "../../kit/List";
import { Meta } from "../../kit/Meta";
import { OriginTag } from "../../kit/OriginTag";
import { RoleToken } from "../../kit/RoleToken";
import { TooltipText } from "../../kit/Tooltip";
import { roleAvatarSrc, rolePerson } from "../../role";
import { cardConfirmedBy } from "../confirm";
import { useAction } from "../overview/hooks";
import { sortCards } from "./MyCard";
import { agendaShort } from "./stance";
import styles from "./Stance.module.css";
import { isSynthetic } from "../../demo/model";
import { SyntheticMark } from "../../demo/SyntheticMark";

const DEMO_AGENT_ORIGIN: Record<string, string> = {
  나래: "AI 시안 대화에서 확정",
  다온: "코드·아키텍처 분석에서 확정",
  라온: "문의 로그 정리에서 확정",
};

/** 역할 카드 줄이 한 열(줄 폭 420px 미만)인지. 그때 줄은 사람마다 앞 1장만 보인다(Stance.module.css 컨테이너 규칙과 같은 폭). */
const NARROW_ROW = 420;

/** 제출을 누른 그 순간(이벤트 처리 안)에 잰다: 역할 카드 줄이 한 열이면 제출 직후 사람별 목록을 펼친다. */
export function roleRowIsNarrow(): boolean {
  const row = document.querySelector<HTMLElement>(`#stance-roles [aria-label="${STANCE_CARD_TEXT.row}"]`);
  return !!row && row.getBoundingClientRect().width < NARROW_ROW;
}

export function OthersCards({ view, send, expandSignal, expand }: Pick<TabProps, "view" | "send"> & {
  /** 값이 바뀌면(방금 제출) expand일 때 사람별 묶음을 모두 펼친다. */
  expandSignal: number;
  /** 제출한 순간 역할 카드 줄이 한 열이었는지(roleRowIsNarrow) */
  expand: boolean;
}) {
  const others = view.participants.filter((p) => p.id !== view.me.participantId);
  const people = others
    .map((p) => ({ p, cards: sortCards(view.sharedCards.filter((c) => c.participantId === p.id), view.agenda) }))
    .filter((x) => x.cards.length > 0);

  const [picked, setPicked] = useState<string | null>(null);
  // 사람별 묶음은 기본 접힘. 방금 제출했을 때(E4 4차): 넓은 줄은 역할 카드가 사람마다 앞 2장을 보이고 "외 n장은 아래"가 이 목록을
  // 가리키므로 접힌 채(펼치면 같은 문장이 두 번). 좁은 줄(한 열)은 앞 1장만 보여 이 목록이 나머지를 보는 곳이라 모두 펼친다(검토 M1).
  // 줄 폭은 제출을 누른 순간 잰다(StanceTab). 하나씩 연 것·닫은 것은 openMap이 이긴다. 포커스·스크롤은 탭 머리(StanceTab)가 맡는다.
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const [allOpen, setAllOpen] = useState(false);
  // 0에서 시작한다: 이 섹션은 제출이 그려진 그 커밋에 처음 붙으므로(제출 전에는 없다) 붙을 때 이미 바뀐 신호도 센다.
  const [seenSignal, setSeenSignal] = useState(0);
  if (seenSignal !== expandSignal) {
    setSeenSignal(expandSignal);
    setAllOpen(expand);
    setOpenMap({});
  }
  // 공유된 남의 카드가 없으면 이 섹션을 그리지 않는다(E4 4차): 위 역할 카드 줄의 "아직" 카드와 큰 문장이 같은 말을 한다.
  if (people.length === 0) return null;
  return (
    <section id="stance-others" tabIndex={-1} className={styles.section} aria-labelledby="stance-others-title">
      <div className={styles.sectionHead}>
        <h2 id="stance-others-title" className={styles.sectionTitle}>다른 사람의 입장</h2>
        {/* 제출 수는 개요의 참석자 요약이 한 번 말한다. */}
        {/* 안내 문장은 14px(12px은 메타만, E4 3차 진단 8번의 1) */}
        <p className={styles.help}>카드를 골라 내 말로 바꿔 말하면 카드 주인이 확인합니다</p>
      </div>
      {people.map(({ p, cards }) => {
          const who = rolePerson(view, p.id);
          const mineCount = cards.filter((c) => view.paraphrases.some((x) => x.cardId === c.id && x.authorId === view.me.participantId)).length;
          const syntheticOrigin = isSynthetic(view, p.id) ? DEMO_AGENT_ORIGIN[p.name] ?? null : null;
          return (
            <Collapsible
              key={p.id}
              level={3}
              className={styles.otherFoldCard}
              title={(
                <span className={styles.personFoldTitle}>
                  <RoleToken size="sm" tone={who.tone} initial={who.initial} avatarSrc={roleAvatarSrc(who.tone)} />
                  <span className={styles.personFoldName}>
                    {`${p.name} · ${p.roleLabel}`}
                    {isSynthetic(view, p.id) ? <SyntheticMark /> : null}
                  </span>
                </span>
              )}
              summary={[syntheticOrigin, `카드 ${cards.length}개`, mineCount > 0 ? `내가 바꿔 말함 ${mineCount}` : null].filter(Boolean).join(" · ")}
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
                      title={<span className={selected ? styles.sentenceOpen : styles.sentence}>{cleanDisplayProse(c.text)}</span>}
                      status={latest ? <span className={styles.quietState}>내 바꿔 말하기 {PARAPHRASE_STATUS_LABEL[latest.status]}</span> : undefined}
                      onSelect={() => setPicked(selected ? null : c.id)}
                      selected={selected}
                    >
                      {/* 확정한 사람·시각까지 붙은 출처는 고른 행에서만(아래 바꿔 말하기 줄 위). 잘림 없이 정돈된 메타 줄 */}
                      <Meta
                        as="div"
                        className={[styles.cardMeta, selected ? styles.cardMetaSelected : ""].filter(Boolean).join(" ")}
                        items={[
                          <span key="k" className={styles.cardKind}>{CARD_KIND_LABEL[c.kind]}</span>,
                          c.agendaId === null ? null : <TooltipText key="a" title={view.agenda.find((a) => a.id === c.agendaId)?.question}>{agendaShort(c.agendaId, view.agenda, "지운 안건")}</TooltipText>,
                          selected ? <OriginTag key="o" origin={c.origin} confirmedBy={cardConfirmedBy(view, c)} /> : null,
                          c.revision > 1 ? `판 ${c.revision}` : null,
                        ]}
                      />
                    </ListRow>,
                  ];
                  if (selected) rows.push(<ParaphraseRow key={`${c.id}-p`} card={c} view={view} send={send} onClose={() => setPicked(null)} />);
                  return rows;
                })}
              </List>
            </Collapsible>
          );
        })}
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
        <div className={styles.paraBlock}>
          <div className={styles.paraHead}>
            <span className={styles.paraWho}>내가 바꿔 말한 것</span>
            <span className={styles.quietState}>{PARAPHRASE_STATUS_LABEL[latest.status]}</span>
          </div>
          <p className={styles.paraText}>&ldquo;{latest.text}&rdquo;</p>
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
