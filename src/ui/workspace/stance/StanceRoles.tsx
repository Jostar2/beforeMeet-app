"use client";
// 입장 제출 현황(화면 1, ui-rules 10·11절): 탭 머리(StageLead) 큰 문장 하나, 그 아래 역할 카드가 나란히.
// 제출 수는 개요의 참석자 요약("n명 · 입장 제출 n")이 말한다(같은 수를 큰 문장에서 거듭 말하지 않는다).
// 입장은 사례처럼 한꺼번에 열리지 않는다: 내가 제출하면 그때 이미 낸 사람의 카드를 서버가 준다(sharedCards).
// - 내가 내기 전: 낸 사람 locked("비공개로 냈음"), 안 낸 사람 pending("아직"), 나는 내 카드("제출 전"). 남의 내용은 칸이 없다.
// - 내가 낸 뒤: 서버가 카드를 준 사람만 revealed(앞의 카드 2장, 더 있으면 "외 n장은 아래"), 안 낸 사람은 pending,
//   냈지만 공유 카드가 없는 사람은 "제출함 · 공유한 카드 없음"(숨긴 것이 아니다).
// 누가 냈는지는 뷰의 participants[].submittedAt으로 정한다(화면이 진행을 지어내지 않는다).
import { useState, type ReactNode } from "react";
import type { StanceCard } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { RoleCard, RoleCardRow } from "../../kit/RoleCard";
import { StageLead } from "../../kit/StageLead";
import { CARD_KIND_LABEL, STANCE_CARD_TEXT } from "../../labels";
import { roleAvatarSrc, rolePerson } from "../../role";
import { roleOrder } from "../cases/model";
import { startUnveil, type Unveil } from "../cases/unveil";
import { sortCards } from "./MyCard";
import styles from "./Stance.module.css";

const PREVIEW = 2;
/** 줄 폭 420px 미만(한 열)에서는 카드마다 앞 1장만 보인다(Stance.module.css 컨테이너 규칙). */
const PREVIEW_NARROW = 1;

/**
 * 남의 카드 바닥 "외 n장은 아래": 실제로 숨긴 수와 맞춘다(E4 4차 검토 M1). 넓은 줄은 앞 2장, 좁은 줄(420px 미만)은 앞 1장을 보이므로
 * 두 문장을 두고 줄 폭에 맞는 하나만 보인다(같은 컨테이너 규칙). 숨긴 것이 없으면 그 폭에서는 아무것도 보이지 않는다.
 */
function moreFooter(count: number): ReactNode {
  if (count <= PREVIEW_NARROW) return undefined;
  return (
    <>
      {count > PREVIEW ? <span className={styles.moreWide}>{STANCE_CARD_TEXT.othersMore(count - PREVIEW)}</span> : null}
      <span className={styles.moreNarrow}>{STANCE_CARD_TEXT.othersMore(count - PREVIEW_NARROW)}</span>
    </>
  );
}

function CardPreview({ cards }: { cards: StanceCard[] }) {
  return (
    <ul className={styles.rolePreview}>
      {cards.map((c) => (
        <li key={c.id}><span className={styles.roleKind}>{CARD_KIND_LABEL[c.kind]}</span><span className={styles.roleText}>{c.text}</span></li>
      ))}
    </ul>
  );
}

/** 탭 머리의 큰 문장과 기본 설명(실제 상태로 고른다). */
export function stanceLeadText(view: MeetingView): { title: string; sub: string | null } {
  const me = view.me.participantId;
  const total = view.participants.length;
  const done = view.participants.filter((p) => p.submittedAt).length;
  const submitted = view.me.submitted;
  // 설명 한 줄은 그 설명이 필요한 상태에서만: 내가 내기 전에는 다른 사람이 낸 것이 있을 때(잠긴 카드가 왜 비었는지), 낸 뒤에는 아직 안 낸 사람이 있을 때.
  // 나만 냈으면 "낸 사람의 입장이 보입니다"가 사실이 아니다(보일 입장이 없다) → 나만 냈다는 문장과 다음에 일어날 일.
  const othersDone = view.participants.some((p) => p.id !== me && p.submittedAt);
  const title = !submitted ? STANCE_CARD_TEXT.headBefore : done >= total ? STANCE_CARD_TEXT.headAll : othersDone ? STANCE_CARD_TEXT.headMine : STANCE_CARD_TEXT.headMineAlone;
  const sub = !submitted ? (othersDone ? STANCE_CARD_TEXT.subBefore : null) : done >= total ? null : othersDone ? STANCE_CARD_TEXT.subMine : STANCE_CARD_TEXT.subMineAlone;
  return { title, sub };
}

export interface StanceRolesProps {
  view: MeetingView;
  /** 큰 문장 위 12px 맥락(낸 뒤 "준비를 마쳤습니다") */
  eyebrow?: ReactNode;
  /** 설명 한 줄. 비우면(undefined) 상태 기본 설명. */
  description?: ReactNode;
  /** 다음 행동 하나(제출 전: 제출로 가는 주 행동, 낸 뒤: 다음 할 일). 체험 안내가 같은 행동을 들고 있으면 비운다. */
  action?: ReactNode;
  /** 탭 머리 자리 id(낸 뒤 "stance-share": 다음 행동 자리) */
  leadId?: string;
}

/** 움직임 줄이기(브라우저 설정). 서버 렌더에서는 false. */
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function StanceRoles({ view, eyebrow, description, action, leadId }: StanceRolesProps) {
  const me = view.me.participantId;
  const submitted = view.me.submitted;
  // 제출 순간 전환(사례 공개와 같은 unveil): 이 화면에서 제출 전 → 제출로 바뀐 그 한 번만, 잠겨 있던 남의 카드의 가림이 걷힌다.
  // 새로고침·탭 이동·직접 주소로 이미 낸 화면을 처음 그릴 때와 움직임 줄이기에서는 없다. 끝나면(첫 animationend) 가림을 DOM에서 뺀다.
  const [seenSubmitted, setSeenSubmitted] = useState(submitted);
  const [unveil, setUnveil] = useState<Unveil>(null);
  if (seenSubmitted !== submitted) {
    setSeenSubmitted(submitted);
    // 가릴 카드는 그 순간 열린 남의 카드(서버가 카드를 준 사람). 내가 처음 낸 사람이면 0장이라 시작하지 않는다
    // (끝을 알릴 animationend가 없어 playing에 남고, 나중에 다른 사람이 내면 그때 가림이 돌았다).
    if (!seenSubmitted && submitted) setUnveil(startUnveil(new Set(view.sharedCards.filter((c) => c.participantId !== me).map((c) => c.participantId)).size, prefersReducedMotion()));
  }
  const { title, sub } = stanceLeadText(view);
  const ids = roleOrder(view, view.participants.map((p) => p.id), me);
  const myCards = view.myCards.filter((c) => c.status !== "withdrawn");

  return (
    // 제출 직후 포커스는 이 탭 머리 묶음으로 온다(StanceTab, tabIndex -1).
    <section id="stance-roles" tabIndex={-1} className={styles.roles} aria-labelledby="stance-roles-title"
      data-first-reveal={unveil ?? undefined}
      onAnimationEnd={(e) => { if (unveil === "playing" && (e.target as HTMLElement).hasAttribute("data-veil")) setUnveil("done"); }}>
      <StageLead id={leadId} headingId="stance-roles-title" eyebrow={eyebrow} title={title} description={description === undefined ? sub : description} action={action} />
      <RoleCardRow label={STANCE_CARD_TEXT.row} columns={ids.length}>
        {ids.map((id) => {
          const who = rolePerson(view, id);
          const base = { tone: who.tone, initial: who.initial, avatarSrc: roleAvatarSrc(who.tone), roleLabel: who.roleLabel, name: who.name, synthetic: who.synthetic };
          if (id === me) {
            const shared = sortCards(myCards.filter((c) => c.status === "shared"), view.agenda);
            // 바닥은 상태만(제출 전/제출함). 제출 전 카드 수·"나만 보임"은 바로 아래 쓰는 곳이 말한다.
            return (
              <RoleCard key={id} {...base} state="mine" footer={submitted ? STANCE_CARD_TEXT.mineSubmitted : STANCE_CARD_TEXT.mineFooterBefore}>
                {submitted && shared.length > 0 ? <CardPreview cards={shared.slice(0, PREVIEW)} /> : null}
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
            <RoleCard key={id} {...base} state="revealed" unveil={unveil === "playing"} footer={moreFooter(cards.length)}>
              <CardPreview cards={cards.slice(0, PREVIEW)} />
            </RoleCard>
          );
        })}
      </RoleCardRow>
    </section>
  );
}
