// 작업공간 탭이 함께 쓰는 순수 값·함수: 제출 전 잠금 문장, 실시간 이의 수, navigate 대상 해석, 사례 답 대상이 아닌 이유.
import type { Concern, DomainEvent } from "@/domain/types";
import type { CaseView, MeetingView, Todo } from "@/domain/view-types";

/** 제출 전 잠금 안내(사례·분류함·브리프·결정 탭이 같은 문장을 쓴다). */
export const SUBMIT_LOCK_TEXT = "남의 입장을 먼저 보면 내 답이 그쪽으로 끌려갈 수 있어, 내 입장을 제출한 뒤에 보입니다.";
export const SUBMIT_LOCK_ACTION = "내 입장 탭으로 가기";

/** 지금 열린 이의 수(뷰의 concerns). 게시본 지표는 게시 시점 값이라 이의가 풀려도 줄지 않는다. */
export const liveOpenConcerns = (concerns: readonly Pick<Concern, "status">[]): number => concerns.filter((c) => c.status === "open").length;

/**
 * 할 일·링크의 targetId를 그 탭에서 실제로 id 속성을 가진 요소로 바꾼다.
 * 결정 탭은 안건마다 카드 하나(id = agendaId)라서 결정 id를 받으면 그 결정의 안건으로 옮긴다.
 */
export function resolveFocusId(view: Pick<MeetingView, "decisions">, tab: Todo["tab"], targetId: string | null): string | null {
  if (!targetId) return null;
  if (tab === "decisions") {
    const d = view.decisions.find((x) => x.id === targetId);
    if (d) return d.agendaId;
  }
  return targetId;
}

/** 사례가 열린 시각(타임라인 case.opened). 타임라인에 없으면 null. */
export function caseOpenedAt(timeline: readonly Pick<DomainEvent, "type" | "targetId" | "at">[], caseId: string): string | null {
  return timeline.find((e) => e.type === "case.opened" && e.targetId === caseId)?.at ?? null;
}

/**
 * 열린 사례의 답할 사람이 아닌 이유(내게 보일 문장).
 * - 사례가 열린 뒤에 입장을 제출함: 열 때 답할 사람이 정해져 늦게 낸 사람은 빠진다.
 * - 그 밖: 여는 사람이 답할 사람에서 뺐다.
 */
export function notTargetReason(c: Pick<CaseView, "id">, mySubmittedAt: string | null, timeline: readonly Pick<DomainEvent, "type" | "targetId" | "at">[]): string {
  const openedAt = caseOpenedAt(timeline, c.id);
  if (mySubmittedAt && openedAt && mySubmittedAt > openedAt) {
    return "이 사례는 내가 입장을 제출하기 전에 열려 답할 사람에 들어가지 않았습니다. 공개되면 답을 볼 수 있습니다.";
  }
  return "여는 사람이 이 사례의 답할 사람에서 나를 뺐습니다. 공개되면 답을 볼 수 있습니다.";
}

/** 사례를 열 때 답할 수 없는 사람(입장 미제출자). */
export const unsubmittedParticipants = <P extends { submittedAt: string | null }>(participants: readonly P[]): P[] => participants.filter((p) => !p.submittedAt);
