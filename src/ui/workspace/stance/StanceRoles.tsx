"use client";
// 입장 제출 현황(화면 1, ui-rules 10절): 맨 위 큰 문장 하나 + 수 한 번, 그 아래 역할 카드가 나란히.
// 입장은 사례처럼 한꺼번에 열리지 않는다: 내가 제출하면 그때 이미 낸 사람의 카드를 서버가 준다(sharedCards).
// - 내가 내기 전: 낸 사람 locked("비공개로 냈음"), 안 낸 사람 pending("아직"), 나는 내 카드(준비 중인 카드 수). 남의 내용은 칸이 없다.
// - 내가 낸 뒤: 서버가 카드를 준 사람만 revealed(앞의 카드 2장, 나머지는 아래 '다른 사람의 입장'), 안 낸 사람은 pending.
// 수는 뷰의 participants[].submittedAt에서 센다(화면이 진행을 지어내지 않는다).
import type { StanceCard } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { RoleCard, RoleCardRow } from "../../kit/RoleCard";
import { CARD_KIND_LABEL, STANCE_CARD_TEXT } from "../../labels";
import { rolePerson } from "../../role";
import { roleOrder } from "../cases/model";
import { sortCards } from "./MyCard";
import styles from "./Stance.module.css";

const PREVIEW = 2;

function CardPreview({ cards }: { cards: StanceCard[] }) {
  return (
    <ul className={styles.rolePreview}>
      {cards.map((c) => (
        <li key={c.id}><span className={styles.roleKind}>{CARD_KIND_LABEL[c.kind]}</span><span className={styles.roleText}>{c.text}</span></li>
      ))}
    </ul>
  );
}

export function StanceRoles({ view }: { view: MeetingView }) {
  const me = view.me.participantId;
  const total = view.participants.length;
  const done = view.participants.filter((p) => p.submittedAt).length;
  const submitted = view.me.submitted;
  // 설명 한 줄은 그 설명이 필요한 상태에서만: 내가 내기 전에는 다른 사람이 낸 것이 있을 때(잠긴 카드가 왜 비었는지), 낸 뒤에는 아직 안 낸 사람이 있을 때.
  // 나만 냈으면 "낸 사람의 입장이 보입니다"가 사실이 아니다(보일 입장이 없다) → 나만 냈다는 문장과 다음에 일어날 일.
  const othersDone = view.participants.some((p) => p.id !== me && p.submittedAt);
  const head = !submitted ? STANCE_CARD_TEXT.headBefore : done >= total ? STANCE_CARD_TEXT.headAll : othersDone ? STANCE_CARD_TEXT.headMine : STANCE_CARD_TEXT.headMineAlone;
  const sub = !submitted ? (othersDone ? STANCE_CARD_TEXT.subBefore : null) : done >= total ? null : othersDone ? STANCE_CARD_TEXT.subMine : STANCE_CARD_TEXT.subMineAlone;
  const ids = roleOrder(view, view.participants.map((p) => p.id), me);
  const myCards = view.myCards.filter((c) => c.status !== "withdrawn");

  return (
    <section id="stance-roles" className={styles.roles} aria-labelledby="stance-roles-title">
      <div className={styles.rolesHead}>
        <h2 id="stance-roles-title" className={styles.rolesTitle}>{head}</h2>
        <p className={styles.rolesCount}>{STANCE_CARD_TEXT.count(done, total)}</p>
      </div>
      {sub ? <p className={styles.rolesSub}>{sub}</p> : null}
      <RoleCardRow label={STANCE_CARD_TEXT.row} columns={ids.length}>
        {ids.map((id) => {
          const who = rolePerson(view, id);
          const base = { tone: who.tone, initial: who.initial, roleLabel: who.roleLabel, name: who.name, synthetic: who.synthetic };
          if (id === me) {
            const shared = sortCards(myCards.filter((c) => c.status === "shared"), view.agenda);
            return (
              <RoleCard key={id} {...base} state="mine" footer={submitted ? STANCE_CARD_TEXT.mineShared(shared.length) : STANCE_CARD_TEXT.mineFooterBefore}>
                {submitted && shared.length > 0
                  ? <CardPreview cards={shared.slice(0, PREVIEW)} />
                  // 준비 중인 카드가 있을 때만 수를 적는다(없으면 바닥 줄 "제출 전 · 나만 봅니다"만, 쓰는 곳은 바로 아래).
                  : !submitted && myCards.length > 0 ? <p className={styles.help}>{STANCE_CARD_TEXT.mineDraft(myCards.length)}</p> : null}
              </RoleCard>
            );
          }
          const p = view.participants.find((x) => x.id === id);
          if (!p?.submittedAt) return <RoleCard key={id} {...base} state="pending" />;
          // 낸 사람: 내가 내기 전에는 잠김(서버가 카드를 주지 않는다). 낸 뒤에는 서버가 준 카드만.
          const cards = submitted ? sortCards(view.sharedCards.filter((c) => c.participantId === id), view.agenda) : [];
          // 내가 낸 뒤인데 카드가 없으면 숨긴 것이 아니라 공유한 카드가 없다(모두 철회): 잠김이 아니라 사실대로.
          if (cards.length === 0) return submitted ? <RoleCard key={id} {...base} state="pending" footer={STANCE_CARD_TEXT.othersNone} /> : <RoleCard key={id} {...base} state="locked" />;
          return (
            <RoleCard key={id} {...base} state="revealed" footer={STANCE_CARD_TEXT.othersCount(cards.length)}>
              <CardPreview cards={cards.slice(0, PREVIEW)} />
            </RoleCard>
          );
        })}
      </RoleCardRow>
    </section>
  );
}
