"use client";
// 분류함 목록(Linear Inbox 행, 고른 항목의 카드 아래): 가운데 위 요지, 가운데 아래 12px 메타(분류 · 역할 · 안건 · 출처), 오른쪽 상태(보류일 때만).
// 후보·보류 다음에 바꿔 말하기 거절 신호를 다른 모양 행(아이콘 + 메타 "바꿔 말하기 거절")으로 둔다. 신호 상세도 여기.
import { MessageSquareX, Plus } from "lucide-react";
import type { Divergence, Paraphrase, StanceCard } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { Label } from "../../kit/Label";
import { List, ListRow } from "../../kit/List";
import { Meta } from "../../kit/Meta";
import { OriginTag } from "../../kit/OriginTag";
import { RoleToken } from "../../kit/RoleToken";
import { CATEGORY_LABEL, DIVERGENCE_STATUS_LABEL } from "../../labels";
import { rolePerson } from "../../role";
import { agendaLabel, personLabel, personOf, visibleSharedCards } from "../cases/model";
import { termPrefill, type DivergencePrefill } from "./prefill";
import styles from "./triage.module.css";

export const queueButtonId = (id: string) => `${id}-q`;

export type QueueItem =
  | { kind: "divergence"; id: string; d: Divergence }
  | { kind: "signal"; id: string; p: Paraphrase; card: StanceCard | null };

/** 후보 → 보류 → 바꿔 말하기 거절 신호 순서. */
export function buildQueue(view: MeetingView): QueueItem[] {
  const ds = [...view.divergences.filter((d) => d.status === "candidate"), ...view.divergences.filter((d) => d.status === "snoozed")];
  const cards = visibleSharedCards(view);
  const signals = view.paraphrases.filter((p) => p.status === "rejected");
  return [
    ...ds.map((d) => ({ kind: "divergence" as const, id: d.id, d })),
    ...signals.map((p) => ({ kind: "signal" as const, id: p.id, p, card: cards.find((c) => c.id === p.cardId) ?? null })),
  ];
}

/** 행 앞 역할 토큰(관련 참석자, 셋까지 + "+n"). 역할 글자는 메타에 함께 있어 토큰은 장식이다. */
export function RoleTokens({ view, ids }: { view: MeetingView; ids: string[] }) {
  if (ids.length === 0) return null;
  return (
    <span className={styles.tokens} aria-hidden="true">
      {ids.slice(0, 3).map((id) => { const p = rolePerson(view, id); return <RoleToken key={id} tone={p.tone} initial={p.initial} size="sm" />; })}
      {ids.length > 3 ? <span className={styles.tokensMore}>+{ids.length - 3}</span> : null}
    </span>
  );
}

/** 행 메타의 역할 표시: 관련 참석자의 역할(없으면 이름). 셋 넘으면 "외 n". */
export function rolesText(view: MeetingView, ids: string[]): string | null {
  const names = ids.map((id) => { const p = personOf(view, id); return p.roleLabel || p.name; });
  if (names.length === 0) return null;
  return names.length > 3 ? `${names.slice(0, 3).join("·")} 외 ${names.length - 3}` : names.join("·");
}

export function Queue({ view, items, selectedId, onSelect }: {
  view: MeetingView; items: QueueItem[]; selectedId: string | null; onSelect: (id: string) => void;
}) {
  return (
    <section aria-label="분류할 항목">
      {items.length === 0 ? null : <List label="분류할 후보와 신호">
        {items.map((item) => {
          if (item.kind === "divergence") {
            const d = item.d;
            return (
              <ListRow key={d.id} titleId={queueButtonId(d.id)} selected={d.id === selectedId} onSelect={() => onSelect(d.id)}
                leading={<RoleTokens view={view} ids={d.participantIds} />}
                title={<span className={styles.clamp}>{d.summary}</span>}
                meta={[CATEGORY_LABEL[d.category], rolesText(view, d.participantIds), agendaLabel(view, d.agendaId), <OriginTag key="o" origin={d.origin} />, d.evidenceChanged ? "근거 변경됨" : null]}
                status={d.status === "snoozed" ? <Label>{DIVERGENCE_STATUS_LABEL.snoozed}</Label> : undefined} />
            );
          }
          const { p, card } = item;
          const owner = card ? personOf(view, card.participantId).name : "카드 주인";
          return (
            <ListRow key={p.id} titleId={queueButtonId(p.id)} selected={p.id === selectedId} onSelect={() => onSelect(p.id)}
              leading={<MessageSquareX size={16} className={styles.warn} aria-hidden="true" />}
              title={<span className={[styles.clamp, styles.signalTitle].join(" ")}>{card ? card.text : "볼 수 없는 카드(철회됨)"}</span>}
              meta={["바꿔 말하기 거절", `${personOf(view, p.authorId).name} → ${owner}`, card ? agendaLabel(view, card.agendaId) : null, card && p.cardRevision !== card.revision ? `판 ${p.cardRevision}에 씀` : null]} />
          );
        })}
      </List>}
    </section>
  );
}

/** 바꿔 말하기 거절 신호의 상세: 누구의 카드를 누가 어떻게 읽었고, 카드 주인이 왜 거절했는지. */
export function SignalDetail({ view, item, onPrefill }: { view: MeetingView; item: Extract<QueueItem, { kind: "signal" }>; onPrefill: (draft: DivergencePrefill) => void }) {
  const { p, card } = item;
  const owner = card ? personLabel(personOf(view, card.participantId)) : "카드 주인";
  const author = personLabel(personOf(view, p.authorId));
  const headingId = `${p.id}-title`;
  return (
    <section id={p.id} tabIndex={-1} className={[styles.detail, styles.plain].join(" ")} aria-labelledby={headingId}>
      <div className={styles.head}>
        <Meta items={["바꿔 말하기 거절", card ? agendaLabel(view, card.agendaId) : null]} />
        <h2 id={headingId} className={styles.summary}>같은 말, 다른 뜻의 신호</h2>
      </div>
      <dl className={styles.facts}>
        <dt>{owner}의 카드</dt>
        <dd className={styles.quote}>{card ? card.text : "볼 수 없는 카드(철회됨)"}</dd>
        <dt>{author}의 바꿔 말하기</dt>
        <dd className={styles.quote}>{p.text}</dd>
        <dt>거절 사유</dt>
        <dd className={styles.quote}>{p.reason ?? "사유 없음"}</dd>
      </dl>
      <div className={styles.decide}>
        {card && !view.demo ? (
          <div className={styles.actions}>
            <Button variant="primary" icon={<Plus size={14} aria-hidden="true" />}
              onClick={() => onPrefill(termPrefill(p, card, { owner: personOf(view, card.participantId).name, author: personOf(view, p.authorId).name }))}>
              같은 말, 다른 뜻으로 추가
            </Button>
          </div>
        ) : null}
        <p className={styles.muted}>{card && p.cardRevision !== card.revision ? `판 ${p.cardRevision}에 쓴 거절이라 카드가 고쳐진 뒤의 갈린 지점 찾기에는 반영되지 않습니다.` : "갈린 지점 찾기를 다시 돌리면 이 신호도 반영됩니다."}</p>
      </div>
    </section>
  );
}
