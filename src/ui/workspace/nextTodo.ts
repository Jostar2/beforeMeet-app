// 작업공간 탭 머리들이 함께 쓰는 "지금 다음 할 일" 거름(E4 4차, 일반 회의 비평 2번: 같은 순간 탭마다 다음 행동이 달랐다).
// 서버 할 일(view.todos) 순서를 그대로 두고, 화면에서 지금 실행할 수 없는 중복·완료 안내만 뺀다. 내 입장 탭과 개요가 같은 것을 쓴다.
import type { MeetingView, Todo } from "@/domain/view-types";

/** 할 일 종류 → 탭 머리 주 버튼 글자(서버 문장이 길 때 짧은 동사). */
export const NEXT_ACTION: Partial<Record<Todo["kind"], string>> = {
  "answer-case": "사례에 답하기",
  triage: "분류하기",
  "publish-brief": "브리프 검토하기",
  "approve-decision": "결정 검토하기",
  "accept-action": "후속 작업 수락",
  "reflect-action": "반영 링크 남기기",
  "resolve-concern": "이의 보기",
  "assign-owner": "결정권자 정하기",
  "generate-cases": "사례 만들기",
  "run-comparison": "갈린 지점 찾기",
  "run-align": "정렬 실행",
  "write-decision": "결정문 쓰기",
};

/** 서버 할 일을 우선하고, 비교 화면에서 실행할 수 없는 중복·완료 안내만 제외한다. */
export function isCurrentNextTodo(view: MeetingView, todo: Todo): boolean {
  const target = todo.targetId;
  const mine = view.me.participantId;
  switch (todo.kind) {
    case "answer-case":
      return view.cases.some((c) => c.id === target && c.status === "open" && c.answerTargets.includes(mine) && !c.myAnswer && !c.answeredIds.includes(mine));
    case "generate-cases":
      return view.collection.agendas.some((a) => a.agendaId === target && a.submitterCount < view.readiness.submitted)
        && !view.cases.some((c) => c.agendaId === target)
        && !view.decisions.some((d) => d.agendaId === target && d.status === "approved");
    case "run-align": {
      const results = view.alignments.filter((a) => a.agendaId === target && a.status !== "dismissed");
      return view.collection.agendas.some((a) => a.agendaId === target && (a.canRunAlign || (a.mode === "insufficient" && a.submitterCount >= 2 && results.some((r) => r.evidenceChanged))))
        && (results.length === 0 || results.some((a) => a.evidenceChanged))
        && !view.decisions.some((d) => d.agendaId === target && d.status === "approved");
    }
    default:
      return true;
  }
}

/** 지금 다음 할 일 하나(서버 순서에서 거름을 통과한 첫 것). 없으면 undefined. */
export const currentNextTodo = (view: MeetingView): Todo | undefined => view.todos.find((todo) => isCurrentNextTodo(view, todo));
