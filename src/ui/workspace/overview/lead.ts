// 개요 탭 머리(큰 문장·설명·주 버튼)를 고르는 순수 함수(E4 4차 #44 2차 검토 M1·M2·M3, 단위 테스트: tests/ui-format.test.ts).
// 내 할 일이 있으면 셋 모두 그 첫 할 일 하나(nextTodo.ts의 거름을 통과한 서버 순서 첫 것)에서 고른다: 큰 문장은 "~할 차례",
// 설명은 그 대상, 버튼은 짧은 동사. 큰 문장과 버튼이 다른 일을 가리키지 않는다.
// 할 일이 없을 때만 지금 상태 한 문장을 쓴다. 그 역할이 실제로 할 수 있는 일이 있으면(여는 사람의 초안 열기) 그 탭으로 가는 버튼 하나.
// 수(입장 n/m, 브리프 vN, 승인 n/m)는 쓰지 않는다(ui-rules 11절).
import type { MeetingView, Todo } from "@/domain/view-types";
import { COMPARING_TEXT, LEAD_ACTION, OVERVIEW_STATE_TEXT as S, TODO_TITLE, TODO_TITLE_AGAIN, nextTodoText } from "../../labels";
import { currentNextTodo, NEXT_ACTION } from "../nextTodo";

export interface OverviewLeadAction {
  text: string;
  /** 보이는 글자로 시작하는 접근 이름(label-in-name). 대상이 있을 때만 */
  ariaLabel?: string;
  tab: Todo["tab"];
  targetId: string | null;
}

export interface OverviewLead {
  title: string;
  description: string | null;
  action: OverviewLeadAction | null;
  /** 주 버튼으로 고른 할 일(다른 할 일 목록에서 뺀다). 없으면 null */
  todo: Todo | null;
}

/** 할 일 문장이 "동사: 대상"이면 대상(안건 질문·사례 질문·후속 작업). */
export function todoTarget(t: Todo): string | null {
  const i = t.label.indexOf(":");
  return i >= 0 ? t.label.slice(i + 1).trim() || null : null;
}

/** 첫 할 일의 큰 문장. 같은 종류라도 다시 게시·다시 정렬·남은 결정은 그 말로. */
function todoTitle(view: Pick<MeetingView, "brief">, t: Todo): string {
  if (t.kind === "publish-brief" && view.brief.published) return TODO_TITLE_AGAIN.republish;
  if (t.kind === "run-align" && t.label.startsWith("다시")) return TODO_TITLE_AGAIN.realign;
  if (t.kind === "write-decision" && t.label.startsWith("남은")) return TODO_TITLE_AGAIN.remainingDecision;
  return TODO_TITLE[t.kind];
}

/** 주 버튼 글자: 게시와 NEXT_ACTION에 없는 종류만 LEAD_ACTION, 나머지는 내 입장 탭과 같은 NEXT_ACTION. */
export function leadActionText(kind: Todo["kind"]): string {
  return LEAD_ACTION[kind] ?? NEXT_ACTION[kind] ?? TODO_TITLE[kind];
}

/** 모든 안건의 결정이 승인됐는지(서버 준비도의 안건별 결정 상태). */
export const allDecided = (view: Pick<MeetingView, "readiness">) => view.readiness.agendas.every((a) => a.decision === "approved");

/** 할 일이 없을 때 비교 단계의 상태: 수락 → 공개 → 열림 → 초안(여는 사람만 받는 수) → 사례 없음. */
function comparingState(view: Pick<MeetingView, "readiness" | "me">): string {
  const sum = (key: "accepted" | "casesRevealed" | "casesOpen" | "casesDraft") => view.readiness.agendas.reduce((n, a) => n + a[key], 0);
  if (sum("accepted") > 0 && !view.me.isOrganizer) return COMPARING_TEXT.waitBrief;
  if (sum("casesRevealed") > 0) return COMPARING_TEXT.revealed;
  if (sum("casesOpen") > 0) return COMPARING_TEXT.waitAnswers;
  if (sum("casesDraft") > 0) return COMPARING_TEXT.openDrafts;
  return COMPARING_TEXT.allIn;
}

/** 할 일이 없을 때 지금 상태 한 문장(회의가 어디쯤인지). */
function stateText(view: Pick<MeetingView, "readiness" | "me">): string {
  const r = view.readiness;
  switch (r.phase) {
    case "setup":
    case "collecting":
      return !view.me.submitted ? TODO_TITLE["submit-stance"] : r.submitted >= r.participants ? COMPARING_TEXT.allIn : S.waitStances;
    case "comparing":
      return comparingState(view);
    case "triage":
      return S.triage;
    case "briefed":
      return S.briefed;
    case "deciding":
      return S.deciding;
    case "done":
      // 회의 단계가 끝이어도 결정권자가 없어 결정하지 못한 안건이 남을 수 있다. 모든 안건의 결정이 승인됐을 때만 "모든 안건".
      return allDecided(view) ? S.allDecided : S.undecidedLeft;
  }
}

/** 개요의 참석자 접기 줄 id(ParticipantsSection). 여기로 옮기면 접기 줄이 펼쳐지고 링크 보내기·독촉 문구가 보인다. */
export const OVERVIEW_PEOPLE_ID = "overview-people";

/**
 * 여는 사람이 낼 것을 다 냈고 입장 수집 단계에서 아직 안 낸 참석자가 있으면: 기다리는 사람 수와 참석자 영역으로 가는 버튼.
 * "다른 사람의 입장을 기다리는 중"만 두면 여는 사람이 할 수 있는 일(이미 보낸 링크 독촉, 잃어버린 링크 재발급)이 보이지 않는다.
 * 체험 회의는 합성 참석자라 독촉할 사람이 없어 두지 않는다.
 */
function waitingLead(view: MeetingView): OverviewLead | null {
  const phase = view.readiness.phase;
  if (!view.me.isOrganizer || !view.me.submitted || view.demo || (phase !== "setup" && phase !== "collecting")) return null;
  const waiting = view.participants.filter((p) => !p.isOrganizer && !p.submittedAt).length;
  if (waiting === 0) return null;
  return {
    todo: null,
    title: `${waiting}명이 아직 입장을 내지 않았습니다`,
    description: "초대코드를 단톡방에 공유하거나 참석자에서 독촉 문구를 복사하세요. 링크를 잃어버린 사람만 재발급합니다.",
    action: { text: "참석자 보기", tab: "overview", targetId: OVERVIEW_PEOPLE_ID },
  };
}

export function overviewLead(view: MeetingView): OverviewLead {
  const first = currentNextTodo(view) ?? null;
  if (first) {
    const target = todoTarget(first);
    const text = leadActionText(first.kind);
    return {
      todo: first,
      title: todoTitle(view, first),
      description: nextTodoText(first.kind, target),
      action: { text, ariaLabel: target ? `${text}: ${target}` : undefined, tab: first.tab, targetId: first.targetId },
    };
  }
  const waiting = waitingLead(view);
  if (waiting) return waiting;
  const title = stateText(view);
  // 여는 사람이 만든 초안을 아직 열지 않았으면 서버 할 일은 없지만 할 일은 있다: 사례 탭으로 가는 버튼 하나(설명 줄은 두지 않는다)
  if (title === COMPARING_TEXT.openDrafts) {
    return { todo: null, title, description: null, action: { text: COMPARING_TEXT.openDraftsAction, tab: "cases", targetId: null } };
  }
  // 회의를 마쳤으면 큰 문장만. 그 밖에는 할 일이 없다는 것을 설명 줄에(큰 문장은 상태라 "~할 차례"와 부딪히지 않는다)
  const finished = view.readiness.phase === "done" && allDecided(view);
  return {
    todo: null,
    title,
    description: finished ? null : view.me.submitted && !view.demo ? S.noTodoWaiting : S.noTodo,
    action: null,
  };
}
