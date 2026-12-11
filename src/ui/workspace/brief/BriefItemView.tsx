"use client";
// 브리프 항목 하나: 제목(14/600, "회의에서 정할 것"은 20/700) + 본문 + "근거 n"(E4 6차: 읽는 문서라 보이는 메타는 근거 수뿐).
// 결정권자 · 되돌림 · 분류 · 출처 · 결정 탭 링크는 "근거 n"(근거가 없으면 "자세히")을 펼친 안에. id = item.key. 담당: B3.
// 상자 없이 구분선으로 나눈다. 인용 칩은 "근거 n"을 펼쳤을 때만, "이의 걸기"는 항목에 올리거나 포커스했을 때만 보인다.
import { AlertTriangle, ArrowRight, BookOpen, CheckCircle2, ChevronDown, Clock, FileText, FolderOpen, Scale, Send } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { refKey } from "@/domain/ids";
import type { BriefItem, BriefSection, CaseView, MeetingView, RefView } from "@/domain/view-types";
import { casebookPath } from "../../format";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { CitationList } from "../../kit/CitationChip";
import { OriginTag } from "../../kit/OriginTag";
import { RoleToken } from "../../kit/RoleToken";
import { CATEGORY_LABEL, REVERSIBILITY_LABEL } from "../../labels";
import { roleAvatarSrc, rolePerson } from "../../role";
import { CardCitation } from "../CardCitation";
import { cardConfirmedBy, citedCard, divergenceConfirmedBy } from "../confirm";
import type { TabProps } from "../types";
import { ConcernThread, revealScope } from "./ConcernThread";
import type { People } from "./shared";
import { TabLink } from "./TabLink";
import styles from "./brief.module.css";

function sectionIcon(section: BriefSection): ReactNode {
  if (section === "goal" || section === "owner") return <AlertTriangle size={16} className={styles.sectionIconWarn} aria-hidden="true" />;
  if (section === "decide") return <Scale size={16} className={styles.sectionIconDecide} aria-hidden="true" />;
  if (section === "inform") return <Send size={14} className={styles.sectionIconInform} aria-hidden="true" />;
  if (section === "aligned") return <CheckCircle2 size={15} className={styles.sectionIconAligned} aria-hidden="true" />;
  if (section === "precedents") return <BookOpen size={15} className={styles.sectionIconMuted} aria-hidden="true" />;
  return <Clock size={15} className={styles.sectionIconMuted} aria-hidden="true" />;
}

export interface BriefItemViewProps {
  item: BriefItem;
  view: MeetingView;
  token: string;
  people: People;
  send: TabProps["send"];
  navigate: TabProps["navigate"];
  /** "나와 관련된 것 먼저"가 켜졌고 이 항목이 나와 관련 있으면 표시 */
  markRelevant: boolean;
  /** 제목 수준. 머리 경고(목적·결정권자 없음)는 h2, 섹션 안 항목은 h3 */
  level?: 2 | 3;
  /** 이의 처리 성공 알림. 브리프 전체가 한 곳에서 들고 마지막으로 처리한 항목에만 준다(한 화면에 같은 뜻의 성공 문장 하나). */
  concernNotice: { text: string | null; set: (text: string | null) => void };
}

export function BriefItemView({ item, view, token, people, send, navigate, markRelevant, level = 3, concernNotice }: BriefItemViewProps) {
  const meId = view.me.participantId;
  const isOrganizer = view.me.isOrganizer;
  const [showRefs, setShowRefs] = useState(false);
  const refsId = useId();
  const concerns = view.concerns.filter((c) =>
    (c.targetType === "brief-item" && c.targetId === item.key)
    || (c.targetType === "divergence" && item.divergenceIds.includes(c.targetId)));
  const refs = item.refs.map((r) => ({ ref: r, view: view.refIndex[refKey(r)] as RefView | undefined }));
  const goalCards = item.section === "goal" ? refs.filter((r) => r.view?.kind === "goal") : [];
  const otherRefs = item.section === "goal" ? refs.filter((r) => r.view?.kind !== "goal") : refs;
  const cases = item.section === "decide"
    ? item.caseIds.map((id) => view.cases.find((c) => c.id === id)).filter((c): c is CaseView => c !== undefined)
    : [];
  // 요지를 만든 갈린 지점(AI 제안이면 여는 사람이 수락해 확정). 수락한 사람과 시각은 view.divergences의 triagedBy/At.
  const summaries = item.divergenceIds
    .map((id) => view.divergences.find((d) => d.id === id))
    .filter((d): d is NonNullable<typeof d> => d !== undefined);
  // 같은 출처 문장(출처 · 확정한 사람 · 시각)은 한 번만
  const origins = summaries.filter((d, i) => {
    const key = (x: typeof d) => `${x.origin}|${x.triagedBy ?? ""}|${divergenceConfirmedBy(view, x)?.at ?? ""}`;
    return summaries.findIndex((x) => key(x) === key(d)) === i;
  });
  const evidenceCount = goalCards.length + otherRefs.length + cases.length;
  const H = `h${level}` as const;
  const titleId = `${item.key}-title`;
  const ownerMissing = (item.section === "decide" || item.section === "owner") && !item.ownerId;
  const warn = item.section === "goal" || item.section === "owner";
  const who = people.short;

  // 펼친 안 구조화된 메타 그리드: 결정권자 · 되돌림 · 분류 · 결정 탭 링크(E4 6차에 보이는 메타 줄에서 옮김).
  const factRows: { key: string; label: string; value: ReactNode }[] = [];
  if ((item.section === "decide" || item.section === "owner") && item.ownerId) {
    const owner = rolePerson(view, item.ownerId);
    const label = who(item.ownerId);
    factRows.push({
      key: "owner",
      label: "결정권자",
      value: (
        <span className={styles.personInline}>
          <RoleToken size="sm" tone={owner.tone} initial={owner.initial} avatarSrc={roleAvatarSrc(owner.tone)} />
          <span className={styles.nowrap} title={`결정권자 ${label}`}>{label}</span>
        </span>
      ),
    });
  }
  // 되돌림을 모르면("모름") 쓰지 않는다(미정은 표시하지 않는다, ui-rules 5절)
  if ((item.section === "decide" || item.section === "owner") && item.reversibility && item.reversibility !== "unknown") {
    const label = REVERSIBILITY_LABEL[item.reversibility];
    factRows.push({
      key: "reversibility",
      label: "되돌림",
      value: <span className={styles.nowrap} title={label}>{label}</span>,
    });
  }
  if (item.section !== "owner" && item.section !== "goal" && item.categories.length > 0) {
    const label = item.categories.map((c) => CATEGORY_LABEL[c]).join(" · ");
    factRows.push({
      key: "categories",
      label: "분류",
      value: <span className={styles.nowrap} title={label}>{label}</span>,
    });
  }
  // 결정 탭으로 가는 링크는 펼친 안 메타 그리드 끝. 결정권자 지정(머리 경고의 할 일)은 보이는 줄에 남긴다.
  const decideJump = item.section === "decide" && item.agendaId ? (
    <TabLink token={token} tab="decisions" targetId={item.agendaId} navigate={navigate} label={`결정 탭에서 보기: ${item.title}`}>결정 탭에서 보기</TabLink>
  ) : null;
  if (decideJump) {
    factRows.push({
      key: "decide-jump",
      label: "결정 탭",
      value: <span className={styles.nowrap}>{decideJump}</span>,
    });
  }

  const hasPanel = evidenceCount > 0 || origins.length > 0 || factRows.length > 0;
  const toggleText = evidenceCount > 0 ? `근거 ${evidenceCount}` : "자세히";
  const meta: ReactNode[] = [];
  if (hasPanel) {
    meta.push(
      <button
        type="button"
        className={styles.metaButton}
        aria-expanded={showRefs}
        aria-controls={refsId}
        aria-label={`${toggleText}: ${item.title}`}
        onClick={() => setShowRefs((v) => !v)}
      >
        <ChevronDown size={14} className={[styles.chevron, showRefs ? styles.chevronOpen : ""].filter(Boolean).join(" ")} aria-hidden="true" />
        <span>{toggleText}</span>
      </button>,
    );
  }

  // 결정권자 지정하러 가기(여는 사람의 할 일)는 보이는 줄 끝
  const jump = item.section === "owner" && isOrganizer && item.agendaId ? (
    <TabLink token={token} tab="overview" targetId={item.agendaId} navigate={navigate} label={`결정권자 지정하러 가기: ${item.title}`}>결정권자 지정하러 가기</TabLink>
  ) : null;

  if (jump) meta.push(<span className={styles.nowrap}>{jump}</span>);

  const informFrom = item.section === "inform" && item.inform ? rolePerson(view, item.inform.fromId) : null;

  const lead = (
    <>
      <Meta items={meta} as="div" className={styles.metaLine} />
      {hasPanel ? (
        <div id={refsId} hidden={!showRefs} className={styles.refs}>
          {factRows.length > 0 ? (
            <dl className={[styles.factGrid, styles.refBlock].join(" ")}>
              {factRows.map((row) => (
                <div key={row.key} className={styles.factItem}>
                  <dt className={styles.factLabel}>{row.label}</dt>
                  <dd className={styles.factValue}>{row.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {origins.length > 0 ? (
            <div className={styles.refBlock}>
              <p className={styles.originLine}>
                <FileText size={13} className={styles.refIcon} aria-hidden="true" />
                <span className={styles.goalWho}>요지 출처</span>{" "}
                {origins.map((d, i) => <span key={d.id}>{i > 0 ? " / " : null}<OriginTag origin={d.origin} confirmedBy={divergenceConfirmedBy(view, d)} /></span>)}
              </p>
            </div>
          ) : null}
          {goalCards.length > 0 ? (
            <div className={styles.refBlock}>
              <ul className={styles.goalList} aria-label="참석자별 목적 이해">
                {goalCards.map(({ ref, view: rv }) => {
                  const card = citedCard(view, ref);
                  const author = rolePerson(view, rv!.authorId);
                  return (
                    <li key={refKey(ref)} className={styles.goalRow}>
                      <p className={styles.goalPerson}>
                        <RoleToken size="sm" tone={author.tone} initial={author.initial} avatarSrc={roleAvatarSrc(author.tone)} />
                        <span className={styles.goalWho}>{rv!.roleLabel} · {rv!.authorName}</span>
                      </p>
                      <p className={styles.body}>{rv!.text}</p>
                      <Meta
                        items={[
                          card ? <OriginTag origin={card.origin} confirmedBy={cardConfirmedBy(view, card)} /> : null,
                          rv!.stale && !rv!.withdrawn ? "인용 뒤 내용 바뀜" : null,
                        ]}
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
          {otherRefs.length > 0 ? (
            <div className={styles.refBlock}>
              <CitationList label={`${item.title} 근거`}>
                {otherRefs.map(({ ref }) => <CardCitation key={refKey(ref)} view={view} target={ref} />)}
              </CitationList>
            </div>
          ) : null}
          {cases.length > 0 ? (
            <div className={[styles.related, styles.refBlock].join(" ")}>
              <p className={styles.refHead}>
                <FolderOpen size={13} className={styles.refIcon} aria-hidden="true" />
                <span className={styles.goalWho}>관련 사례</span>
              </p>
              <ul>
                {cases.map((c) => (
                  <li key={c.id}>
                    <button type="button" className={styles.textLink} onClick={() => navigate("cases", c.id)}>
                      <ArrowRight size={13} className={styles.relatedArrow} aria-hidden="true" />
                      <span>{c.question}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );

  return (
    <article id={item.key} tabIndex={-1} className={[styles.item, warn ? styles.warn : "", revealScope].filter(Boolean).join(" ")} aria-labelledby={titleId}>
      <div className={styles.itemHead}>
        <span className={[styles.itemIcon, item.section === "decide" ? styles.itemIconDecide : ""].filter(Boolean).join(" ")}>
          {sectionIcon(item.section)}
        </span>
        {/* 브리프의 한 메시지는 "회의에서 정할 것": 그 항목 제목만 섹션 제목 크기(21/27·700)로, 다른 섹션은 17/26·600 그대로 */}
        <H id={titleId} className={[styles.itemTitle, item.section === "decide" ? styles.itemTitleDecide : ""].filter(Boolean).join(" ")}>
          {item.section === "precedents" ? <Link href={casebookPath(item.title)} className={styles.code}>{item.title}</Link> : item.title}
        </H>
        {ownerMissing ? <Label tone="attention">결정권자 없음</Label> : null}
        {markRelevant ? <Label tone="accent">나와 관련</Label> : null}
      </div>

      {item.section === "inform" && item.inform && informFrom ? (
        <div className={styles.informTray}>
          <div className={styles.informWho}>
            <span className={styles.personInline}>
              <RoleToken size="sm" tone={informFrom.tone} initial={informFrom.initial} avatarSrc={roleAvatarSrc(informFrom.tone)} />
              <span className={styles.personName}>{who(item.inform.fromId)}</span>
            </span>
            <ArrowRight size={14} className={styles.flowArrow} aria-hidden="true" />
            <span className="sr-only">에게서</span>
            <span className={styles.recipientGroup}>
              {item.inform.toIds.map((toId) => {
                const to = rolePerson(view, toId);
                return (
                  <span key={toId} className={styles.personInline}>
                    <RoleToken size="sm" tone={to.tone} initial={to.initial} avatarSrc={roleAvatarSrc(to.tone)} />
                    <span className={styles.personName}>{who(toId)}</span>
                  </span>
                );
              })}
            </span>
          </div>
          <p className={[styles.body, styles.informWhat].join(" ")}>{item.inform.what}</p>
        </div>
      ) : item.body ? (
        warn ? (
          <p className={styles.body}>{item.body}</p>
        ) : (
          <div className={styles.bodyTray}>
            <p className={styles.body}>{item.body}</p>
          </div>
        )
      ) : null}

      <ConcernThread
        concerns={concerns}
        target={{ type: "brief-item", id: item.key }}
        meId={meId}
        canDismiss={() => isOrganizer}
        people={people}
        send={send}
        targetLabel={item.title}
        lead={lead}
        revealRaise
        notice={concernNotice}
      />
    </article>
  );
}
