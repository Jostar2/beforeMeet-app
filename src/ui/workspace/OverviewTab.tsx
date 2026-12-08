"use client";
// 개요 탭(Linear overview, GitHub PR 대화). 명세: docs/spec/screens.md "개요", 규칙: docs/spec/ui-rules.md 1·4·6·8절.
// 순서: (필요할 때만) 상단 알림 1개 → 지금 상태 + 다음 행동 1개 → 안건 List → 참석자 List | 오른쪽: 회의 정보 → 타임라인(최근 10개).
import { ArrowRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { MeetingView, Todo } from "@/domain/view-types";
import { formatDateTime, formatRatio, formatRelative } from "../format";
import { ApiError, sendNowNotify } from "../api";
import { COLLECTION_TEXT, COMPARING_TEXT, LOCK_TEXT, TAB_LABEL, nextTodoText } from "../labels";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Section } from "../kit/Card";
import { Collapsible } from "../kit/Collapsible";
import { List, ListRow } from "../kit/List";
import { StageLead } from "../kit/StageLead";
import { Timeline, TimelineItem } from "../kit/Timeline";
import { TooltipText } from "../kit/Tooltip";
import { AgendaSection } from "./overview/AgendaSection";
import { MeetingInfo } from "./overview/MeetingInfo";
import { ParticipantsSection } from "./overview/ParticipantsSection";
import { SendLinks } from "./overview/SendLinks";
import { useAction } from "./cases/hooks";
import { caseLockEntries, clip } from "./cases/model";
import { LockBoard } from "./cases/LockBoard";
import { OwnLinkNotice } from "./OwnLink";
import { useFocusTarget } from "./overview/hooks";
import { SyntheticMark } from "../demo/SyntheticMark";
import { INTENT_ADD_AGENDA, INTENT_ADD_PERSON, INTENT_EDIT_MEETING, isOverviewIntent } from "./overview/intents";
import { timelineLines } from "./overview/timeline";
import { isCurrentNextTodo, NEXT_ACTION } from "./nextTodo";
import type { TabProps } from "./types";
import styles from "./overview/Overview.module.css";

export function OverviewTab({ view, token, send, navigate, focusId }: TabProps) {
  const intent = isOverviewIntent(focusId) ? focusId : null;
  // 머리 ⋯ 메뉴로 들어오면 양식을 열고 그 자리로 스크롤한다(포커스는 양식 첫 칸의 autoFocus).
  useFocusTarget(focusId, intent !== null);
  const [editingMeeting, setEditingMeeting] = useState(intent === INTENT_EDIT_MEETING);
  const [addingAgenda, setAddingAgenda] = useState(intent === INTENT_ADD_AGENDA);
  const [addingPerson, setAddingPerson] = useState(intent === INTENT_ADD_PERSON);

  return (
    <div className={styles.overview}>
      {/* 체험 회의: 합성 참석자에게는 링크가 없고(발급·재발급은 서버가 거부한다) 방문자 혼자 진행하므로 링크 보내기를 두지 않는다. */}
      {view.demo || !view.me.isOrganizer ? null : <SendLinks view={view} send={send} />}
      <div className={styles.cols}>
        <div className={styles.main}>
          <TodoSection view={view} navigate={navigate} />
          <LockSection view={view} />
          <AgendaSection view={view} send={send} adding={addingAgenda} onAddingChange={setAddingAgenda} />
          <ParticipantsSection view={view} send={send} adding={addingPerson} onAddingChange={setAddingPerson} />
          {/* 참석자의 "내 링크 안내"는 첫 화면 맨 위가 아니라 참석자 구역 아래(처음 보는 사람이 먼저 읽을 것은 탭 머리다. 같은 동작은 머리 ⋯에도 있다) */}
          {view.demo || view.me.isOrganizer ? null : <OwnLinkNotice view={view} token={token} send={send} />}
          {/* 직접 답변 수집·정렬·Slack 알림은 체험 회의에서 쓰지 않는다(체험은 입장 카드와 사례로 진행).
              자리는 어느 상태에서나 회의의 본문인 안건·참석자 아래(상태마다 순서가 바뀌지 않게, E4 4차 후속).
              다음 행동(정렬 실행·내 입장 쓰기)은 탭 머리의 주 버튼이 이끈다. */}
          {view.demo ? null : <CollectionSection view={view} />}
        </div>
        <div className={styles.side}>
          <MeetingInfo view={view} send={send} editing={editingMeeting} onEditingChange={setEditingMeeting} />
          <TimelineSection view={view} />
        </div>
      </div>
    </div>
  );
}

/**
 * "지금" 한 줄: 회의가 어디쯤이고 누구 차례인지. 수(입장 n/m, 브리프 vN, 승인 n/m)는 틀의 단계 줄이 말하므로
 * 여기서는 거듭 말하지 않는다(ui-rules 11절). 단계 이름은 머리의 주 상태가 말한다.
 */
function progressText(view: MeetingView, todos: Todo[]): string {
  const r = view.readiness;
  switch (r.phase) {
    case "setup":
    case "collecting":
      return !view.me.submitted ? "내 입장을 낼 차례입니다" : r.submitted >= r.participants ? "입장이 모두 모였습니다" : "다른 사람의 입장을 기다리는 중";
    case "comparing":
      return comparingText(view, todos);
    case "triage":
      return "갈린 지점 분류 중";
    case "briefed":
      return "회의에서 정할 것이 정리됐습니다";
    case "deciding":
      return "안건별 결정을 승인하는 중";
    case "done":
      // 회의 단계가 끝이어도 결정권자가 없어 결정하지 못한 안건이 남을 수 있다. 모든 안건의 결정이 승인됐을 때만 "모든 안건".
      return allDecided(view) ? "모든 안건을 결정했습니다" : "결정하지 않은 안건이 남았습니다";
  }
}

/**
 * 비교 단계의 큰 문장: 내 차례(게시·답하기)를 먼저, 그다음 회의가 어디까지 왔는지(수락 → 공개 → 열림 → 초안 → 사례 없음).
 * 초안 수·후보 수는 서버가 여는 사람에게만 주므로 참석자에게는 초안 문장이 나오지 않는다.
 */
function comparingText(view: MeetingView, todos: Todo[]): string {
  const sum = (key: "accepted" | "casesRevealed" | "casesOpen" | "casesDraft") => view.readiness.agendas.reduce((n, a) => n + a[key], 0);
  const has = (kind: Todo["kind"]) => todos.some((t) => t.kind === kind);
  if (has("publish-brief")) return COMPARING_TEXT.publish;
  if (has("answer-case")) return COMPARING_TEXT.answer;
  if (sum("accepted") > 0 && !view.me.isOrganizer) return COMPARING_TEXT.waitBrief; // 여는 사람은 게시 할 일(위)이 말한다
  if (sum("casesRevealed") > 0) return COMPARING_TEXT.revealed;
  if (sum("casesOpen") > 0) return COMPARING_TEXT.waitAnswers;
  if (sum("casesDraft") > 0) return COMPARING_TEXT.openDrafts;
  return COMPARING_TEXT.allIn;
}

/** 모든 안건의 결정이 승인됐는지(서버 준비도의 안건별 결정 상태). */
const allDecided = (view: MeetingView) => view.readiness.agendas.every((a) => a.decision === "approved");

/** 할 일 버튼에 보일 짧은 동사. 할 일 문장이 "동사: 대상"이면 앞부분, 아니면 종류별 문장. */
const TODO_ACTION: Record<Todo["kind"], string> = {
  "review-candidates": "후보 확인하기",
  "submit-stance": "내 입장 쓰기",
  "answer-case": "사례에 답하기",
  "respond-paraphrase": "바꿔 말하기 확인",
  triage: "분류하기",
  "publish-brief": "브리프 게시하기",
  "approve-decision": "결정 승인하기",
  "accept-action": "후속 작업 수락",
  "reflect-action": "반영 링크 남기기",
  "resolve-concern": "이의 보기",
  "assign-owner": "결정권자 정하기",
  "generate-cases": "사례 만들기",
  "run-comparison": "갈린 지점 찾기",
  "run-align": "정렬 실행",
  "write-decision": "결정문 쓰기",
};

function shortAction(t: Todo): { text: string; ariaLabel?: string } {
  const head = t.label.split(":")[0]?.trim();
  if (head && head !== t.label) return { text: head, ariaLabel: t.label }; // 보이는 글자가 이름의 앞부분(label-in-name)
  return { text: NEXT_ACTION[t.kind] ?? TODO_ACTION[t.kind] }; // 주 버튼 글자는 내 입장 탭과 같은 곳(NEXT_ACTION)에서
}

/** 할 일의 대상(안건 질문·사례 질문·후속 작업). "동사: 대상"일 때만. */
function todoTarget(t: Todo): string | null {
  const i = t.label.indexOf(":");
  return i >= 0 ? t.label.slice(i + 1).trim() || null : null;
}

/**
 * 탭 머리(StageLead): 큰 문장 = 지금 진행 정도, 한 줄 설명 = 다음 할 일 한 문장, 주 버튼 1개. 나머지 할 일은 "다른 할 일 n개"로 접는다.
 * 설명 앞에 맥락 머리글("지금 · ")을 붙이지 않는다: "지금 · 다음: 사례 만들기 · 질문"처럼 점으로 이은 세 조각이 되어 한 번에 읽히지 않는다(E4 4차 후속).
 * 체험 안내(n/5)는 작업공간 틀이 이 바로 위에 붙인다(개요의 다음 행동이 같은 탭으로 보내면 안내에는 버튼을 두지 않는다).
 */
function TodoSection({ view, navigate }: Pick<TabProps, "view" | "navigate">) {
  // 다음 행동은 내 입장 탭과 같은 거름(nextTodo.ts)을 거친다: 같은 순간 탭마다 다음 행동이 다르지 않게(E4 4차 일반 회의 비평 2번)
  const todos = view.todos.filter((t) => isCurrentNextTodo(view, t));
  const [first, ...rest] = todos;
  const progress = progressText(view, todos);
  const go = (t: Todo) => navigate(t.tab, t.targetId);
  const action = first ? shortAction(first) : null;
  // 모든 안건을 결정해 회의를 마쳤으면 큰 문장("모든 안건을 결정했습니다")만: "지금 할 일이 없습니다."는 같은 뜻을 거듭 말한다.
  const finished = view.readiness.phase === "done" && allDecided(view) && !first;
  // 큰 문장이 이미 "내 입장을 낼 차례입니다"이면 설명 "다음: 내 입장을 제출하세요"는 같은 말이다(버튼 "내 입장 쓰기"도 같은 행동). 설명 줄을 두지 않는다.
  const repeatsTitle = first?.kind === "submit-stance" && (view.readiness.phase === "setup" || view.readiness.phase === "collecting");
  return (
    <section id="overview-todos" aria-label="내 할 일" className={styles.todos}>
      <StageLead
        title={progress}
        description={repeatsTitle ? undefined
          : first && action ? nextTodoText(first.kind, action.text, todoTarget(first), first.label)
          : finished ? undefined
          : view.me.submitted && !view.demo ? "지금 할 일이 없습니다. 다른 사람이 움직이면 여기에 생깁니다." : "지금 할 일이 없습니다."}
        action={first && action ? (
          <Button variant="primary" onClick={() => go(first)} aria-label={action.ariaLabel} icon={<ArrowRight size={16} aria-hidden="true" />}>{action.text}</Button>
        ) : undefined}
      />
      {rest.length > 0 ? (
        <Collapsible title="다른 할 일" summary={`${rest.length}개`}>
          <List label="다른 할 일">
            {rest.map((t, i) => (
              <ListRow key={`${t.kind}:${t.targetId ?? i}`} title={t.label} meta={[TAB_LABEL[t.tab]]} onSelect={() => go(t)} />
            ))}
          </List>
        </Collapsible>
      ) : null}
    </section>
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
    <Section id="overview-lock" title={LOCK_TEXT.overviewTitle} description={<span className={styles.sentence}>{LOCK_TEXT.caseCondition}</span>}>
      <ul className={styles.lockList} aria-label="잠긴 사례">{first.map(row)}</ul>
      {rest.length > 0 ? (
        <Collapsible title={LOCK_TEXT.more(rest.length)}>
          <ul className={styles.lockList} aria-label="나머지 잠긴 사례">{rest.map(row)}</ul>
        </Collapsible>
      ) : null}
    </Section>
  );
}

const TIMELINE_FIRST = 10;

type Line = ReturnType<typeof timelineLines>[number];
/** 같은 사람이 같은 일을 잇달아 했으면 한 줄로 묶는다(예: "입장 후보를 포함했습니다 ×3"). 시각은 가장 최근 것. */
function groupLines(lines: Line[]): (Line & { count: number })[] {
  const out: (Line & { count: number })[] = [];
  for (const l of lines) {
    const last = out[out.length - 1];
    if (last && last.actor === l.actor && last.text === l.text && last.private === l.private) last.count += 1;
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
    <Section id="overview-timeline" title="타임라인">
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
    </Section>
  );
}

/** 입장 카드로 준비한 회의인지: 입장을 낸 사람 가운데 직접 답변을 내지 않은 사람이 있다(카드는 사례에서 비교한다). */
const byCards = (view: MeetingView) =>
  view.readiness.submitted > 0 && view.collection.agendas.some((a) => a.submitterCount < view.readiness.submitted);

/**
 * 수집 현황. 답변 제출률과 미제출자 이름을 보인다(아키텍처.md 4.1 — 미제출자 명단은 어느 모드에서나 표시).
 * 안건·참석자 아래에 둔다(OverviewTab). 정렬 실행은 정렬 탭(내 입장 탭) 한 곳에서 하고 여기에는 버튼을 두지 않는다(다음 행동은 탭 머리 주 버튼).
 * 집계 범위 문장(14/22)은 마감이 있어도 늘 그리고, 마감은 그 아래 메타 한 줄(12). 카드로 준비한 회의에서는 안건별 세부 집계를 접는다.
 * 정렬 안내(a.message)는 정렬을 돌리는 여는 사람에게만: 안건마다 같은 안내("아직 제출한 사람이 없습니다…")는 목록 아래 한 번,
 * 안건마다 다른 안내(1명뿐·n명 미제출)만 행 아래 한 줄(메타와 같은 12). 합계 문장은 행의 수와 같은 말이라 두지 않는다.
 * 모두 냈으면 끝난 단계라 접힘 한 줄("직접 답변 8/8 · 모두 제출"). Slack 수집 알림은 아직 안 낸 사람이 있을 때만.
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
  // 모든 안건에 아직 아무도 내지 않았으면 그 안내는 안건마다 같다: 목록 아래 한 번만
  const noneYet = organizer && !cardComparison && c.agendas.every((a) => a.submitterCount === 0) ? c.agendas[0]?.message ?? null : null;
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
          {organizer && !cardComparison && a.message && a.submitterCount > 0 ? <span className={styles.rowNote}>{a.message}</span> : null}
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
    <Section
      id="overview-collection"
      title="직접 답변 수집"
      // 집계 범위는 읽어야 하는 문장이라 14/22, 마감이 있어도 늘 그린다. 마감 시각은 메타라 그 아래 한 줄 12.
      description={scope}
      actions={
        organizer ? (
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
        ) : undefined
      }
    >
      {cardComparison ? (
        <Collapsible title="안건별 직접 답변" summary={`${formatRatio(totalSubmit, totalPeople)}개 제출`}>{rows}</Collapsible>
      ) : rows}
      {noneYet ? <p className={styles.muted}>{noneYet}</p> : null}
      {notifyError ? <Alert tone="error" onDismiss={clearNotifyError}>{notifyError}</Alert> : null}
      <LiveRegion>{notifyResult ? <p className={styles.muted}>{notifyResult}</p> : null}</LiveRegion>
    </Section>
  );
}
