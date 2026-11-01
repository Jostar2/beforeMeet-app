"use client";
// 분류함 왼쪽 큐(후보·보류)와 바꿔 말하기 거절 신호.
import { Plus, TriangleAlert } from "lucide-react";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { OriginTag } from "../../kit/OriginTag";
import { CATEGORY_LABEL, DIVERGENCE_STATUS_LABEL } from "../../labels";
import { agendaLabel, personLabel, personOf, visibleSharedCards } from "../cases/model";
import { termPrefill, type DivergencePrefill } from "./prefill";
import styles from "./triage.module.css";

export const queueButtonId = (id: string) => `${id}-q`;

export function Queue({ view, items, selectedId, onSelect, onPrefill }: {
  view: MeetingView; items: Divergence[]; selectedId: string | null; onSelect: (id: string) => void; onPrefill: (draft: DivergencePrefill) => void;
}) {
  const candidates = items.filter((d) => d.status === "candidate").length;
  const snoozed = items.length - candidates;
  return (
    <section className={styles.queue} aria-labelledby="triage-queue-title">
      <div className={styles.queueHead}>
        <h2 id="triage-queue-title" className={styles.queueTitle}>분류할 항목</h2>
        <span className={styles.count} aria-live="polite">남은 후보 <strong>{candidates}</strong>{snoozed > 0 ? ` · 보류 ${snoozed}` : ""}</span>
      </div>
      {items.length === 0 ? (
        <p className={styles.muted}>남은 후보가 없습니다. 사례 탭에서 &quot;AI로 갈린 지점 찾기&quot;를 돌리거나 직접 추가하세요.</p>
      ) : (
        <ul className={styles.list}>
          {items.map((d) => (
            <li key={d.id}>
              <button type="button" id={queueButtonId(d.id)} className={styles.item} aria-current={d.id === selectedId ? "true" : undefined} onClick={() => onSelect(d.id)}>
                <span className={styles.itemTags}>
                  <Badge tone="coral" outline>{CATEGORY_LABEL[d.category]}</Badge>
                  <OriginTag origin={d.origin} />
                  {d.status === "snoozed" ? <Badge tone="neutral">{DIVERGENCE_STATUS_LABEL.snoozed}</Badge> : null}
                  {d.evidenceChanged ? <Badge tone="warn" icon={<TriangleAlert size={12} aria-hidden="true" />}>근거 변경됨</Badge> : null}
                </span>
                <span className={styles.itemSummary}>{d.summary}</span>
                <span className={styles.itemMeta}>{agendaLabel(view, d.agendaId)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <RejectedParaphrases view={view} onPrefill={onPrefill} />
    </section>
  );
}

/** 바꿔 말하기 거절 신호: 누구의 카드를 누가 어떻게 읽었고, 카드 주인이 왜 거절했는지. */
function RejectedParaphrases({ view, onPrefill }: { view: MeetingView; onPrefill: (draft: DivergencePrefill) => void }) {
  const rejected = view.paraphrases.filter((p) => p.status === "rejected");
  if (rejected.length === 0) return null;
  const cards = visibleSharedCards(view);
  return (
    <div className={styles.block}>
      <h3 className={styles.groupTitle}>바꿔 말하기 거절 <span className={styles.muted}>{rejected.length}건 · 같은 말, 다른 뜻의 신호</span></h3>
      <p className={styles.muted}>갈린 지점 찾기를 다시 돌리면 이 신호도 반영됩니다.</p>
      <ul className={styles.list}>
        {rejected.map((p) => {
          const card = cards.find((c) => c.id === p.cardId);
          const owner = card ? personLabel(personOf(view, card.participantId)) : "카드 주인";
          return (
            <li key={p.id} className={styles.signal}>
              <span className={styles.signalLabel}>{owner}의 카드</span>
              <p>{card ? card.text : "볼 수 없는 카드(철회됨)"}</p>
              <span className={styles.signalLabel}>{personLabel(personOf(view, p.authorId))}의 바꿔 말하기</span>
              <p>{p.text}</p>
              <span className={styles.signalLabel}>{owner}의 거절 사유</span>
              <p>{p.reason ?? "사유 없음"}</p>
              {card ? (
                <div>
                  <Button size="sm" icon={<Plus size={13} aria-hidden="true" />}
                    onClick={() => onPrefill(termPrefill(p, card, { owner: personOf(view, card.participantId).name, author: personOf(view, p.authorId).name }))}>
                    같은 말, 다른 뜻으로 추가
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
