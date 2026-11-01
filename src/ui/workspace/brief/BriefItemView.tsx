"use client";
// 브리프 항목 하나: 제목, 본문, 인용 칩, 이의. id = item.key. 담당: B3.
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { refKey } from "@/domain/ids";
import type { BriefItem, CaseView, MeetingView, RefView } from "@/domain/view-types";
import { casebookPath } from "../../format";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { CitationList } from "../../kit/CitationChip";
import { OriginTag } from "../../kit/OriginTag";
import { CATEGORY_LABEL, REVERSIBILITY_LABEL } from "../../labels";
import { CardCitation } from "../CardCitation";
import { cardConfirmedBy, citedCard, divergenceConfirmedBy } from "../confirm";
import type { TabProps } from "../types";
import { ConcernThread } from "./ConcernThread";
import type { People } from "./shared";
import styles from "./brief.module.css";

export interface BriefItemViewProps {
  item: BriefItem;
  view: MeetingView;
  people: People;
  send: TabProps["send"];
  navigate: TabProps["navigate"];
  /** "나와 관련된 것 먼저"가 켜졌고 이 항목이 나와 관련 있으면 표시 */
  markRelevant: boolean;
}

/** 내가 참석자로 들어 있거나 결정권자인 항목 */
export const isRelevant = (item: BriefItem, meId: string) => item.ownerId === meId || item.participantIds.includes(meId);

export function BriefItemView({ item, view, people, send, navigate, markRelevant }: BriefItemViewProps) {
  const meId = view.me.participantId;
  const isOrganizer = view.me.isOrganizer;
  const concerns = view.concerns.filter((c) =>
    (c.targetType === "brief-item" && c.targetId === item.key)
    || (c.targetType === "divergence" && item.divergenceIds.includes(c.targetId)));
  const refs = item.refs.map((r) => ({ ref: r, view: view.refIndex[refKey(r)] as RefView | undefined }));
  const goalCards = item.section === "goal" ? refs.filter((r) => r.view?.kind === "goal") : [];
  const otherRefs = item.section === "goal" ? refs.filter((r) => r.view?.kind !== "goal") : refs;
  const cases = item.caseIds.map((id) => view.cases.find((c) => c.id === id)).filter((c): c is CaseView => c !== undefined);
  // 요지를 만든 갈린 지점(AI 제안이면 여는 사람이 수락해 확정). 수락한 사람과 시각은 view.divergences의 triagedBy/At.
  const summaries = item.divergenceIds
    .map((id) => view.divergences.find((d) => d.id === id))
    .filter((d): d is NonNullable<typeof d> => d !== undefined);

  return (
    <article id={item.key} tabIndex={-1} className={styles.item} aria-labelledby={`${item.key}-title`}>
      <div className={styles.itemHead}>
        <h3 id={`${item.key}-title`} className={styles.itemTitle}>
          {item.section === "precedents" ? <Link href={casebookPath(item.title)} className={styles.code}>{item.title}</Link> : item.title}
        </h3>
        {markRelevant ? <Badge tone="info">나와 관련</Badge> : null}
      </div>

      {item.section === "inform" && item.inform ? (
        <div className={styles.inform}>
          <p className={styles.informWho}>
            <strong>{people.label(item.inform.fromId)}</strong>
            <ArrowRight size={14} aria-hidden="true" /><span className="sr-only">에게서</span>
            <span>{item.inform.toIds.map((id) => people.label(id)).join(", ")}</span>
          </p>
          <p className={styles.body}>{item.inform.what}</p>
        </div>
      ) : item.body ? (
        <p className={styles.body}>{item.body}</p>
      ) : null}

      {item.section === "decide" || item.section === "owner" ? (
        <dl className={styles.facts}>
          <div>
            <dt>결정권자</dt>
            <dd>{item.ownerId ? people.label(item.ownerId) : <Badge tone="coral">결정권자 없음</Badge>}</dd>
          </div>
          {item.reversibility ? <div><dt>되돌림</dt><dd>{REVERSIBILITY_LABEL[item.reversibility]}</dd></div> : null}
        </dl>
      ) : null}

      {summaries.length > 0 ? (
        <ul className={styles.origins} aria-label="요지 출처">
          {summaries.map((d) => <li key={d.id}><OriginTag origin={d.origin} confirmedBy={divergenceConfirmedBy(view, d)} /></li>)}
        </ul>
      ) : null}

      {item.categories.length > 0 && item.section !== "owner" && item.section !== "goal" ? (
        <p className={styles.badges}>
          {item.categories.map((c) => <Badge key={c} tone={c === "goal" || c === "owner" ? "coral" : "neutral"}>{CATEGORY_LABEL[c]}</Badge>)}
        </p>
      ) : null}

      {goalCards.length > 0 ? (
        <ul className={styles.goalCards} aria-label="참석자별 목적 이해">
          {goalCards.map(({ ref, view: rv }) => {
            const card = citedCard(view, ref);
            return (
              <li key={refKey(ref)} className={styles.goalCard}>
                <p className={styles.goalWho}>{rv!.roleLabel} · {rv!.authorName}</p>
                <p className={styles.body}>{rv!.text}</p>
                {card ? <p><OriginTag origin={card.origin} confirmedBy={cardConfirmedBy(view, card)} /></p> : null}
                {rv!.stale && !rv!.withdrawn ? <Badge tone="warn">인용 뒤 내용 바뀜</Badge> : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {otherRefs.length > 0 ? (
        <CitationList label={`${item.title} 근거`}>
          {otherRefs.map(({ ref }) => <CardCitation key={refKey(ref)} view={view} target={ref} />)}
        </CitationList>
      ) : null}

      {item.section === "decide" && cases.length > 0 ? (
        <div className={styles.related}>
          <span className={styles.muted}>관련 사례</span>
          <ul>
            {cases.map((c) => (
              <li key={c.id}>
                <button type="button" className={styles.textLink} onClick={() => navigate("cases", c.id)}>{c.question}</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {item.section === "decide" && item.agendaId ? (
        <div><Button size="sm" variant="ghost" onClick={() => navigate("decisions", item.agendaId)}>결정 탭에서 보기</Button></div>
      ) : null}
      {item.section === "owner" && isOrganizer && item.agendaId ? (
        <div><Button size="sm" onClick={() => navigate("overview", item.agendaId)}>결정권자 지정하러 가기</Button></div>
      ) : null}

      <ConcernThread
        concerns={concerns}
        target={{ type: "brief-item", id: item.key }}
        meId={meId}
        canDismiss={() => isOrganizer}
        people={people}
        send={send}
        targetLabel={item.title}
      />
    </article>
  );
}
