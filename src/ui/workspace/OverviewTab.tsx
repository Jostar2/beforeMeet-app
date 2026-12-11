"use client";
// 개요 탭(Linear overview, GitHub PR 대화). 명세: docs/spec/screens.md "개요", 규칙: docs/spec/ui-rules.md 1·4·6·8절.
// 순서: (여는 사람, 필요할 때만) 링크 보내기 → 탭 머리(첫 할 일 하나에서 큰 문장·대상·주 버튼, overview/lead.ts) → (참석자, 처음) 내 링크 안내
// → (잠긴 사례) 공개 전 현황 → 안건 List → 참석자 → 직접 답변 수집 | 오른쪽: 목적과 성공 기준 → 타임라인(최근 10개).
import { ArrowRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { MeetingView, Todo } from "@/domain/view-types";
import { formatDateTime, formatRatio, formatRelative } from "../format";
import { ApiError, sendNowNotify } from "../api";
import { COLLECTION_TEXT, LOCK_TEXT, TAB_LABEL } from "../labels";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Collapsible } from "../kit/Collapsible";
import { List, ListRow } from "../kit/List";
import { StageLead } from "../kit/StageLead";
import { Timeline, TimelineItem } from "../kit/Timeline";
import { TooltipText } from "../kit/Tooltip";
import { AgendaSection } from "./overview/AgendaSection";
import { InviteCodeCard } from "./overview/InviteCodeCard";
import { MeetingInfo } from "./overview/MeetingInfo";
import { ParticipantsSection } from "./overview/ParticipantsSection";
import { SendLinks } from "./overview/SendLinks";
import { useAction } from "./cases/hooks";
import { caseLockEntries, clip } from "./cases/model";
import { LockBoard } from "./cases/LockBoard";
import { OwnLinkNotice } from "./OwnLink";
import { useFocusSeq, useFocusTarget } from "./overview/hooks";
import { SyntheticMark } from "../demo/SyntheticMark";
import { INTENT_ADD_AGENDA, INTENT_ADD_PERSON, INTENT_EDIT_MEETING, isOverviewIntent } from "./overview/intents";
import { timelineLines } from "./overview/timeline";
import { allDecided, overviewLead } from "./overview/lead";
import { PUBLISH_OPEN_ID, PUBLISH_SUBMIT_ID } from "./brief/shared";
import type { TabProps } from "./types";
import styles from "./overview/Overview.module.css";

export function OverviewTab({ view, token, send, navigate, focusId }: TabProps) {
  const focusSeq = useFocusSeq();
  const intent = isOverviewIntent(focusId) ? focusId : null;
  // 머리 ⋯ 메뉴로 들어오면 양식을 열고 그 자리로 스크롤한다(포커스는 양식 첫 칸의 autoFocus).
  // key={tab}으로 탭이 유지돼도 같은 탭 안 반복 navigate(focusSeq 증가)마다 양식을 다시 연다.
  useFocusTarget(focusId, intent !== null);
  const [editingMeeting, setEditingMeeting] = useState(intent === INTENT_EDIT_MEETING);
  const [addingAgenda, setAddingAgenda] = useState(intent === INTENT_ADD_AGENDA);
  const [addingPerson, setAddingPerson] = useState(intent === INTENT_ADD_PERSON);
  const navKey = `${focusSeq}:${focusId ?? ""}`;
  const [seenNav, setSeenNav] = useState(navKey);
  if (seenNav !== navKey) {
    setSeenNav(navKey);
    if (intent === INTENT_EDIT_MEETING) setEditingMeeting(true);
    else if (intent === INTENT_ADD_AGENDA) setAddingAgenda(true);
    else if (intent === INTENT_ADD_PERSON) setAddingPerson(true);
  }

  return (
    // E4 6차(한 화면에 말 하나): 한 열. 첫 화면은 탭 머리 + 안건 목록. 그 아래 보조 구역은 모두 접힘 한 줄(기본 접힘)로 차례로.
    <div className={[styles.overview, styles.main].join(" ")}>
      {/* 체험을 마쳤으면 틀이 이 위에 "체험을 마쳤습니다" 완료 띠를 둔다(결정 탭과 동일하게 같은 완료 문장을 두 번 그리지 않는다). */}
      {view.demo && view.readiness.agendas.length > 0 && allDecided(view) ? null : <TodoLead view={view} navigate={navigate} />}
      {/* 참석자의 내 링크 안내는 큰 문장 아래(첫 화면 안, 보안 안내, C #46). */}
      {view.demo || view.me.isOrganizer ? null : <OwnLinkNotice view={view} token={token} send={send} />}
      <AgendaSection view={view} send={send} adding={addingAgenda} onAddingChange={setAddingAgenda} />
      {/* 여는 사람 전용 초대코드·GitHub 저장소 허브: 실제 회의 개요에서 바로 단톡방 초대 문구·초대코드·연결 저장소를 확인·복사한다. */}
      {view.demo || !view.me.isOrganizer ? null : <InviteCodeCard view={view} send={send} />}
      <div className={styles.detailsGroup}>
        <LockSection view={view} />
        <OtherTodos view={view} navigate={navigate} />
        {/* 체험 회의: 합성 참석자에게는 링크가 없고(발급·재발급은 서버가 거부한다) 방문자 혼자 진행하므로 링크 보내기를 두지 않는다. */}
        <ParticipantsSection
          view={view}
          send={send}
          adding={addingPerson}
          onAddingChange={setAddingPerson}
          links={view.demo || !view.me.isOrganizer ? null : <SendLinks view={view} send={send} />}
        />
        {/* 직접 답변 수집·정렬·Slack 알림은 체험 회의에서 쓰지 않는다(체험은 입장 카드와 사례로 진행). */}
        {view.demo ? null : <CollectionSection view={view} />}
        <MeetingInfo view={view} send={send} editing={editingMeeting} onEditingChange={setEditingMeeting} />
        <TimelineSection view={view} />
      </div>
    </div>
  );
}

/**
 * 할 일이 가리키는 탭 안의 자리. 서버 할 일은 대상 id를 주지 않는 것이 있다(브리프 게시). 게시 자리는 문서 끝이라(E4 6차)
 * 그 탭을 맨 위로 열면 첫 화면 밖이다: 게시 버튼(게시본이 있으면 "새 판 게시")으로 스크롤·포커스를 옮긴다(체험 안내 jumpTo와 같은 자리).
 */
function todoFocusId(view: TabProps["view"], todo: Pick<Todo, "kind" | "targetId">): string | null {
  if (todo.kind === "publish-brief") return view.brief.published ? PUBLISH_OPEN_ID : PUBLISH_SUBMIT_ID;
  return todo.targetId;
}

/**
 * 탭 머리(StageLead): 내 할 일이 있으면 큰 문장("~할 차례입니다")·설명(그 대상)·주 버튼을 모두 첫 할 일 하나에서, 없으면 지금 상태 한 문장.
 * 체험 안내(n/5)는 작업공간 틀이 이 바로 위에 붙인다. 나머지 할 일은 안건 아래 접힘 한 줄(OtherTodos).
 */
function TodoLead({ view, navigate }: Pick<TabProps, "view" | "navigate">) {
  // 큰 문장·설명·주 버튼은 첫 할 일 하나에서(overview/lead.ts).
  const lead = overviewLead(view);
  const action = lead.action;
  return (
    <section id="overview-todos" aria-label="내 할 일" className={styles.todos}>
      <StageLead
        title={lead.title}
        description={lead.description ?? undefined}
        action={action ? (
          <Button variant="primary" onClick={() => navigate(action.tab, lead.todo ? todoFocusId(view, lead.todo) : action.targetId)} aria-label={action.ariaLabel} icon={<ArrowRight size={16} aria-hidden="true" />}>{action.text}</Button>
        ) : undefined}
      />
    </section>
  );
}

/** 다른 할 일: 첫 할 일(탭 머리)을 뺀 서버 할 일 그대로(탭 배지의 수와 같게, #44 2차 검토 L1). 안건 아래 접힘 한 줄. */
function OtherTodos({ view, navigate }: Pick<TabProps, "view" | "navigate">) {
  const lead = overviewLead(view);
  const rest = view.todos.filter((t) => t !== lead.todo);
  if (rest.length === 0) return null;
  return (
    <Collapsible id="overview-other-todos" level={2} title="다른 할 일" summary={`${rest.length}개`} className={styles.peopleFold}>
      <List label="다른 할 일">
        {rest.map((t, i) => (
          <ListRow key={`${t.kind}:${t.targetId ?? i}`} title={t.label} meta={[TAB_LABEL[t.tab]]} onSelect={() => navigate(t.tab, todoFocusId(view, t))} />
        ))}
      </List>
    </Collapsible>
  );
}

/**
 * 공개 전 현황(공개 전 상태판): 잠긴 사례마다 한 행(수 · 머리글자 원 · 질문, 아래 "아직" 이름). 공개 조건은 섹션에 한 번.
 * 서버 뷰가 주는 답할 사람·낸 사람 id(answerTargets, answeredIds)만 쓴다. 답 내용은 그리지 않는다. 잠긴 사례가 없으면 그리지 않는다.
 * 입장은 한꺼번에 열리지 않으므로(제출한 사람은 그때 남의 입장을 본다) 이 섹션에 넣지 않는다.
 */
const LOCK_ROWS_FIRST = 3;

function LockSection({ view }: Pick<TabProps, "view">) {
  const rows = view.agenda.flatMap((a) => view.cases.filter((x) => x.agendaId === a.id && x.status === "open"));
  if (rows.length === 0) return null;
  const row = (c: (typeof rows)[number]) => (
    <li key={c.id} className={styles.lockRow}>
      <LockBoard variant="row" entries={caseLockEntries(view, c)} noun="답" title={clip(c.question, 60)} />
    </li>
  );
  const first = rows.slice(0, LOCK_ROWS_FIRST);
  const rest = rows.slice(LOCK_ROWS_FIRST);
  return (
    <Collapsible id="overview-lock" level={2} title={LOCK_TEXT.overviewTitle} summary={LOCK_TEXT.overviewSummary(rows.length)} className={styles.peopleFold}>
      <p className={styles.muted}>{LOCK_TEXT.caseCondition}</p>
      <ul className={styles.lockList} aria-label="잠긴 사례">{first.map(row)}</ul>
      {rest.length > 0 ? (
        <Collapsible title={LOCK_TEXT.more(rest.length)}>
          <ul className={styles.lockList} aria-label="나머지 잠긴 사례">{rest.map(row)}</ul>
        </Collapsible>
      ) : null}
    </Collapsible>
  );
}

const TIMELINE_FIRST = 10;

type Line = ReturnType<typeof timelineLines>[number];
/**
 * 같은 사람이 같은 일을 잇달아 했으면 한 줄로 묶는다(예: "입장 후보를 포함했습니다 ×3"). 시각은 가장 최근 것.
 * 문장에 수가 든 줄("사례 초안 2개를 만들었습니다")은 묶지 않는다("2개 … ×2"처럼 수가 겹쳐 읽히지 않게).
 */
function groupLines(lines: Line[]): (Line & { count: number })[] {
  const out: (Line & { count: number })[] = [];
  for (const l of lines) {
    const last = out[out.length - 1];
    if (last && last.actor === l.actor && last.text === l.text && last.private === l.private && !/\d/.test(l.text)) last.count += 1;
    else out.push({ ...l, count: 1 });
  }
  return out;
}

/** 타임라인 문장 속 판례 코드(BM-0002)는 한 덩어리로: 줄 끝에서 "BM-"와 "0002"로 갈리지 않게 줄바꿈하지 않는 글자로 감싼다. */
function withCodes(text: string): ReactNode[] {
  return text.split(/(BM-\d+)/).map((part, i) => (/^BM-\d+$/.test(part) ? <span key={i} className={styles.code}>{part}</span> : part));
}

function TimelineSection({ view }: Pick<TabProps, "view">) {
  // 상대 시각의 기준. 렌더마다 바뀌지 않게 처음 그릴 때 한 번 잡는다(뷰가 바뀌면 탭이 다시 그려진다).
  const [now] = useState(() => Date.now());
  const groups = groupLines(timelineLines(view, view.timeline.length));
  const recent = groups.slice(0, TIMELINE_FIRST);
  const older = groups.slice(TIMELINE_FIRST);
  const olderCount = older.reduce((n, g) => n + g.count, 0);
  const item = (l: (typeof groups)[number]) => (
    <TimelineItem key={l.id} actor={l.synthetic ? <>{l.actor}<SyntheticMark /></> : l.actor} time={<TooltipText title={formatDateTime(l.at)}>{formatRelative(l.at, now)}{l.private ? " · 나만 보임" : ""}</TooltipText>} dateTime={l.at}>
      {withCodes(l.text)}{l.count > 1 ? <span className={styles.repeat}> ×{l.count}</span> : null}
    </TimelineItem>
  );
  return (
    <Collapsible id="overview-timeline" level={2} title="타임라인" summary={groups.length > 0 ? `${formatRelative(groups[0].at, now)} 기록까지` : undefined} className={styles.peopleFold}>
      {groups.length === 0 ? (
        <p className={styles.muted}>아직 기록이 없습니다.</p>
      ) : (
        <>
          <Timeline label="최근 기록" className={styles.timeline}>{recent.map(item)}</Timeline>
          {older.length > 0 ? (
            <Collapsible title="모두 보기" summary={`이전 기록 ${olderCount}개`}>
              <Timeline label="이전 기록" className={styles.timeline}>{older.map(item)}</Timeline>
            </Collapsible>
          ) : null}
        </>
      )}
    </Collapsible>
  );
}

/** 입장 카드로 준비한 회의인지: 입장을 낸 사람 가운데 직접 답변을 내지 않은 사람이 있다(카드는 사례에서 비교한다). */
const byCards = (view: MeetingView) =>
  view.readiness.submitted > 0 && view.collection.agendas.some((a) => a.submitterCount < view.readiness.submitted);

/**
 * 수집 현황. 답변 제출률과 미제출자 이름을 보인다(아키텍처.md 4.1 — 미제출자 명단은 어느 모드에서나 표시).
 * 안건·참석자 아래에 둔다(OverviewTab). 정렬 실행은 정렬 탭(내 입장 탭) 한 곳에서 하고 여기에는 버튼을 두지 않는다(다음 행동은 탭 머리 주 버튼).
 * 집계 범위 문장(14/22)은 마감이 있어도 늘 그리고, 마감은 그 아래 메타 한 줄(12). 카드로 준비한 회의에서는 안건별 세부 집계를 접는다.
 * 정렬 안내(a.message)는 정렬을 돌리는 여는 사람에게만: 모든 안건의 안내가 같으면 목록 아래 한 번, 다를 때만 행 아래 한 줄(메타와 같은 12).
 * 합계 문장은 행의 수와 같은 말이라 두지 않는다. 모두 냈으면 끝난 단계라 접힘 한 줄("직접 답변 8/8 · 모두 제출").
 * Slack 수집 알림은 아직 안 낸 사람이 있고 결정 단계 전일 때만.
 */
function CollectionSection({ view }: Pick<TabProps, "view">) {
  const { pending: notifying, error: notifyError, clearError: clearNotifyError, run: runNotify } = useAction();
  const [notifyResult, setNotifyResult] = useState<string | null>(null);
  const c = view.collection;
  if (c.agendas.length === 0) return null;

  const totalSubmit = c.agendas.reduce((n, a) => n + a.submitterCount, 0);
  const totalPeople = c.agendas.reduce((n, a) => n + a.participantCount, 0);
  const allIn = totalPeople > 0 && totalSubmit >= totalPeople;
  const cardComparison = byCards(view);
  const organizer = view.me.isOrganizer;
  const closes = c.closesAt ? `직접 답변 마감 ${formatDateTime(c.closesAt, view.meeting.createdAt)}` : null;
  // 정렬 안내(여는 사람만): 모든 안건의 안내가 같으면(아직 아무도 안 냄, 모두 "1명이 제출하지 않아…") 목록 아래 한 번, 다르면 행마다
  const notes = organizer && !cardComparison ? c.agendas.map((a) => a.message) : [];
  const sharedNote = notes.length > 0 && notes.every((m) => m && m === notes[0]) ? notes[0] : null;
  // 결정 단계부터이거나, 카드로 준비한 회의에서 이미 전원이 입장 카드를 제출했으면 수집을 재촉할 때가 지났다(Slack 수집 알림을 두지 않는다)
  const collecting = !["deciding", "done"].includes(view.readiness.phase)
    && !(cardComparison && view.readiness.submitted >= view.readiness.participants);
  const rows = (
    <List label="안건별 직접 답변 제출 현황">
      {c.agendas.map((a) => (
        <ListRow
          key={a.agendaId}
          title={view.agenda.find((x) => x.id === a.agendaId)?.question ?? ""}
          meta={[
            `직접 답변 ${formatRatio(a.submitterCount, a.participantCount)}`,
            a.missingNames.length > 0 ? `직접 답변 미제출: ${a.missingNames.join(", ")}` : null,
          ]}
        >
          {!sharedNote && notes.length > 0 && a.message ? <span className={styles.rowNote}>{a.message}</span> : null}
        </ListRow>
      ))}
    </List>
  );
  const scope = (
    <>
      <span className={styles.sentence}>{cardComparison ? COLLECTION_TEXT.scopeWithCards : COLLECTION_TEXT.scope}</span>
      {closes ? <span className={styles.descMeta}>{closes}</span> : null}
    </>
  );

  if (allIn) {
    return (
      <Collapsible id="overview-collection" level={2} title="직접 답변 수집" summary={COLLECTION_TEXT.allIn(formatRatio(totalSubmit, totalPeople))} className={styles.peopleFold}>
        <p className={styles.muted}>{scope}</p>
        {rows}
      </Collapsible>
    );
  }

  return (
    <Collapsible id="overview-collection" level={2} title="직접 답변 수집" summary={COLLECTION_TEXT.total(formatRatio(totalSubmit, totalPeople))} className={styles.peopleFold}>
      {/* 집계 범위는 읽어야 하는 문장, 마감이 있어도 늘 그린다. 마감 시각은 메타라 그 아래 한 줄. */}
      <p className={styles.muted}>{scope}</p>
      {organizer && collecting ? (
          <Button
            size="sm"
            loading={notifying}
            loadingLabel="보내는 중"
            onClick={() => {
              setNotifyResult(null);
              void runNotify(async () => {
                const result = await sendNowNotify(view.meeting.id);
                if (result.error) throw new ApiError("invalid", result.error, 200);
                setNotifyResult(result.sent > 0 ? "Slack 수집 알림을 보냈습니다." : "전송된 Slack 수집 알림이 없습니다.");
              });
            }}
          >
            Slack 수집 알림 보내기
          </Button>
      ) : null}
      {rows}
      {sharedNote ? <p className={styles.muted}>{sharedNote}</p> : null}
      {notifyError ? <Alert tone="error" onDismiss={clearNotifyError}>{notifyError}</Alert> : null}
      <LiveRegion>{notifyResult ? <p className={styles.muted}>{notifyResult}</p> : null}</LiveRegion>
    </Collapsible>
  );
}
