// 사례·분류함 탭이 함께 쓰는 순수 도우미. 뷰(MeetingView)에서 화면에 필요한 값을 꺼낸다.
import { refKey } from "@/domain/ids";
import type { CaseAnswer, Divergence, Ref, StanceCard } from "@/domain/types";
import type { CaseView, MeetingView, RefView } from "@/domain/view-types";
import { latestRun } from "../../format";

export interface Person {
  id: string;
  name: string;
  roleLabel: string;
}

/** 참석자 id → 이름·역할. 회의에서 빠진 사람은 "알 수 없음". */
export function personOf(view: MeetingView, id: string): Person {
  const p = view.participants.find((x) => x.id === id);
  return p ? { id, name: p.name, roleLabel: p.roleLabel } : { id, name: "알 수 없음", roleLabel: "" };
}

/** "역할 · 이름" (역할이 없으면 이름만) */
export const personLabel = (p: Person) => (p.roleLabel ? `${p.roleLabel} · ${p.name}` : p.name);

export const namesOf = (view: MeetingView, ids: readonly string[]) => ids.map((id) => personOf(view, id).name).join(", ");

/** 내가 볼 수 있는 shared 카드(내 카드 + 남의 카드). agendaId가 undefined면 전부, null이면 목적 이해 카드. */
export function visibleSharedCards(view: MeetingView, agendaId?: string | null): StanceCard[] {
  const all = [...view.myCards.filter((c) => c.status === "shared"), ...view.sharedCards];
  return agendaId === undefined ? all : all.filter((c) => c.agendaId === agendaId);
}

/** 카드 → 지금 revision의 Ref. 인용 칩과 인용 고르기에 쓴다. */
export const cardRef = (card: Pick<StanceCard, "id" | "revision">): Ref => ({ type: "card", id: card.id, revision: card.revision });
export const answerRef = (a: Pick<CaseAnswer, "id" | "revision">): Ref => ({ type: "answer", id: a.id, revision: a.revision });

/** 인용 해석. 서버가 refIndex에 넣지 않은 대상(볼 수 없음·지워짐)은 undefined. */
export const refViewOf = (view: MeetingView, ref: Pick<Ref, "type" | "id">): RefView | undefined => view.refIndex[refKey(ref)];

/** 답의 근거 카드 id → 인용(refIndex에 있는 currentRevision). */
export function answerCardCitation(view: MeetingView, cardId: string): RefView | undefined {
  return refViewOf(view, { type: "card", id: cardId });
}

/** 카드 라벨("#3"). 서버가 refIndex에 그 카드를 넣었을 때만 안다. */
export const cardLabel = (view: MeetingView, cardId: string): string | null => refViewOf(view, { type: "card", id: cardId })?.label ?? null;

/** 공개된 사례의 답 열: 답 대상 순서, 그 뒤에 대상이 아닌데 낸 답. */
export function answerColumns(c: CaseView): { participantId: string; answer: CaseAnswer | null; missing: boolean }[] {
  const answers = c.answers ?? [];
  const ids = [...c.answerTargets, ...answers.map((a) => a.participantId).filter((id) => !c.answerTargets.includes(id))];
  return ids.map((participantId) => ({
    participantId,
    answer: answers.find((a) => a.participantId === participantId) ?? null,
    missing: c.missingAtReveal.includes(participantId),
  }));
}

export const casesOfAgenda = (view: MeetingView, agendaId: string) => view.cases.filter((c) => c.agendaId === agendaId);

/** 글자를 max자에서 자르고 "…"를 붙인다(목록 메타 한 줄). */
export const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** 열린 사례의 제출 수(답할 사람 중 낸 사람). */
export function submittedCount(c: Pick<CaseView, "answerTargets" | "answeredIds">): { done: number; total: number } {
  return { done: c.answeredIds.filter((id) => c.answerTargets.includes(id)).length, total: c.answerTargets.length };
}

/** 열린(공개 전) 사례의 공개 조건(서버: 답할 사람이 모두 내면 자동 공개, 그 전에는 누구의 뷰에도 답 내용이 없다). */
export const CASE_SEAL_CONDITION = "답할 사람이 모두 내면 한꺼번에 열려요. 그 전에는 여는 사람도 답 내용을 볼 수 없어요.";
/** 여는 사람에게만 덧붙이는 강제 공개 안내(공개 대화상자와 같은 사실). */
export const CASE_SEAL_FORCE_NOTE = "여는 사람이 ⋯ 메뉴에서 먼저 공개하면 그때까지 안 낸 사람이 기록돼요.";
/** 입장의 공개 조건(서버: 내가 제출하기 전에는 남의 카드가 뷰에 없다. 여는 사람도 같다). */
export const STANCE_SEAL_CONDITION = "자기 입장을 제출한 사람에게만 다른 사람이 낸 입장이 보여요. 여는 사람도 같아요.";

/**
 * 이 사례에 걸린 갈린 지점(서버·AI가 준 값만). 참석자의 뷰에는 수락된 것만 있고, 여는 사람의 뷰에는 후보·보류도 있다.
 * 기각·병합된 것은 갈림으로 보이지 않는다. 화면이 갈림을 지어내지 않는다.
 */
export function caseSplits(view: Pick<MeetingView, "divergences">, caseId: string): Divergence[] {
  return view.divergences.filter((d) => d.caseIds.includes(caseId) && (d.status === "accepted" || d.status === "candidate" || d.status === "snoozed"));
}

/** 갈린 지점 라벨: 수락됐으면 "갈림", 아직 후보(AI 제안)면 "갈림 후보". */
export const splitLabel = (d: Pick<Divergence, "status">) => (d.status === "accepted" ? "갈림" : "갈림 후보");

/** 내가 답해야 하는데 아직 안 낸 열린 사례 */
export const needsMyAnswer = (c: Pick<CaseView, "status" | "answerTargets" | "myAnswer">, me: string) =>
  c.status === "open" && c.answerTargets.includes(me) && !c.myAnswer;

/**
 * 안건 하나의 "지금 상태 한 줄 + 다음 행동"(ui-rules 1절). 순서: 내 답 → (여는 사람) 사례 만들기·열기 → 답 기다림 → 갈린 지점 찾기·분류.
 * action은 화면이 버튼·링크로 그린다. none이면 할 일이 없다.
 */
export type AgendaStep =
  | { kind: "answer"; count: number }
  | { kind: "generate" }
  | { kind: "open"; drafts: number; firstDraftId: string }
  | { kind: "wait"; open: number }
  | { kind: "compare"; revealed: number }
  | { kind: "triage"; candidates: number }
  | { kind: "done"; revealed: number; compared: boolean }
  | { kind: "empty" };

export function agendaStep(input: {
  cases: Pick<CaseView, "id" | "status" | "answerTargets" | "myAnswer">[];
  me: string;
  organizer: boolean;
  /** 이 안건의 갈린 지점 찾기가 한 번이라도 끝났는지 */
  compared: boolean;
  /** 이 안건의 분류할 후보 수(후보·보류) */
  candidates: number;
}): AgendaStep {
  const { cases, me, organizer, compared, candidates } = input;
  const toAnswer = cases.filter((c) => needsMyAnswer(c, me)).length;
  if (toAnswer > 0) return { kind: "answer", count: toAnswer };
  const drafts = cases.filter((c) => c.status === "draft");
  const open = cases.filter((c) => c.status === "open").length;
  const revealed = cases.filter((c) => c.status === "revealed").length;
  if (organizer) {
    if (cases.length === 0) return { kind: "generate" };
    if (drafts.length > 0) return { kind: "open", drafts: drafts.length, firstDraftId: drafts[0].id };
  }
  if (open > 0) return { kind: "wait", open };
  if (organizer && revealed > 0) {
    if (candidates > 0) return { kind: "triage", candidates };
    if (!compared) return { kind: "compare", revealed };
  }
  if (revealed > 0) return { kind: "done", revealed, compared };
  return { kind: "empty" };
}

/** 뷰에서 안건 하나의 단계를 고른다. 갈린 지점 찾기가 끝났는지는 실행 기록이나 그 안건의 갈린 지점으로 안다. */
export function agendaStepOf(view: MeetingView, agendaId: string): AgendaStep {
  const cmp = latestRun(view.runs, "compare", agendaId);
  const compared = cmp?.status === "succeeded" || view.divergences.some((d) => d.agendaId === agendaId);
  const candidates = view.divergences.filter((d) => d.agendaId === agendaId && (d.status === "candidate" || d.status === "snoozed")).length;
  return agendaStep({ cases: casesOfAgenda(view, agendaId), me: view.me.participantId, organizer: view.me.isOrganizer, compared, candidates });
}

/**
 * 탭 맨 위 한 줄(ui-rules 1절): 안건들 중 지금 할 일 하나. 내가 답할 사례가 있으면 그 수를 모아 첫 사례로,
 * 아니면 할 일이 있는 첫 안건(할 일에서 온 안건을 먼저). 할 일이 없으면 agendaId null과 요약 단계.
 */
export function tabStep(steps: { agendaId: string; step: AgendaStep }[], preferAgendaId: string | null): { agendaId: string | null; step: AgendaStep } {
  const answers = steps.filter((s) => s.step.kind === "answer");
  if (answers.length > 0) {
    const count = answers.reduce((n, s) => n + (s.step.kind === "answer" ? s.step.count : 0), 0);
    return { agendaId: answers[0].agendaId, step: { kind: "answer", count } };
  }
  const actionable = steps.filter((s) => stepHasAction(s.step));
  const pick = actionable.find((s) => s.agendaId === preferAgendaId) ?? actionable[0];
  if (pick) return pick;
  const open = steps.reduce((n, s) => n + (s.step.kind === "wait" ? s.step.open : 0), 0);
  if (open > 0) return { agendaId: null, step: { kind: "wait", open } };
  const revealed = steps.reduce((n, s) => n + (s.step.kind === "done" ? s.step.revealed : 0), 0);
  if (revealed > 0) return { agendaId: null, step: { kind: "done", revealed, compared: steps.every((s) => s.step.kind !== "done" || s.step.compared) } };
  return { agendaId: null, step: { kind: "empty" } };
}

/** 이 단계에 화면이 그릴 버튼·링크가 있는지(주 버튼을 화면에 하나만 두려고 CasesTab이 고른다). */
export const stepHasAction = (s: AgendaStep) => s.kind === "generate" || s.kind === "open" || s.kind === "compare" || s.kind === "triage";

export function agendaLabel(view: MeetingView, agendaId: string | null): string {
  if (agendaId === null) return "회의 목적";
  const i = view.agenda.findIndex((a) => a.id === agendaId);
  return i < 0 ? "지워진 안건" : `안건 ${i + 1}`;
}
