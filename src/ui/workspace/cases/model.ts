// 사례·분류함 탭이 함께 쓰는 순수 도우미. 뷰(MeetingView)에서 화면에 필요한 값을 꺼낸다.
import { refKey } from "@/domain/ids";
import type { CaseAnswer, Divergence, Ref, StanceCard } from "@/domain/types";
import type { CaseView, MeetingView, RefView } from "@/domain/view-types";
import { latestRun, roleInitial } from "../../format";
import { roleTone, type RoleTone } from "../../role";

export interface Person {
  id: string;
  name: string;
  roleLabel: string;
}

/** 참석자 id → 이름·역할. 회의에서 빠진 사람은 "알 수 없음". */
export function personOf(view: Pick<MeetingView, "participants">, id: string): Person {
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

// ── 공개 전 상태판(LockBoard)의 값 ──

export interface LockEntry {
  id: string;
  name: string;
  roleLabel: string;
  done: boolean;
  /** 체험 회의의 합성 참석자(이름 옆에 "합성 예시"). 없으면 false. */
  synthetic?: boolean;
  /** 역할 톤(role.ts roleTone, 회의 참석자 순서). 없으면 6. */
  tone?: RoleTone;
}

/** 머리글자: 역할 이름의 첫 한글 글자(이름은 성이 겹치기 쉽다). 규칙은 format.ts roleInitial 한 곳. */
export const initialOf = (e: Pick<LockEntry, "name" | "roleLabel">) => roleInitial(e.roleLabel, e.name);

/**
 * 잠긴 사례의 답할 사람과 낸 사람(답 내용 없음). 분모는 답할 사람(answerTargets)만이다(일부만 답하는 사례도 맞게).
 * "내 소관 아님"도 낸 답이라 answeredIds에 들어 있고 낸 사람으로 센다(서버의 자동 공개 조건과 같다).
 * 순서는 낸 사람 먼저, 그다음 아직(각각 답할 사람 순서).
 */
export function caseLockEntries(view: Pick<MeetingView, "participants"> & Partial<Pick<MeetingView, "demo">>, c: Pick<CaseView, "answerTargets" | "answeredIds">): LockEntry[] {
  const synthetic = new Set(view.demo?.syntheticParticipantIds ?? []);
  const all = c.answerTargets.map((id) => ({ ...personOf(view, id), done: c.answeredIds.includes(id), tone: roleTone(view.participants, id), ...(synthetic.has(id) ? { synthetic: true } : {}) }));
  return [...all.filter((e) => e.done), ...all.filter((e) => !e.done)];
}

/**
 * 역할 카드 줄의 자리 순서: 회의 참석자 순서, 나는 맨 뒤. 공개 전(답할 사람)과 공개 뒤(답 칸)가 같은 순서라
 * 공개되는 순간 카드가 제자리에서 바뀐다. 목록에 없는 id(회의에서 빠진 사람)는 원래 순서대로 그 뒤에 둔다.
 */
export function roleOrder(view: Pick<MeetingView, "participants">, ids: readonly string[], me: string): string[] {
  const rank = (id: string) => { const i = view.participants.findIndex((p) => p.id === id); return i < 0 ? view.participants.length + ids.indexOf(id) : i; };
  return [...ids].sort((a, b) => (a === me ? 1 : 0) - (b === me ? 1 : 0) || rank(a) - rank(b));
}

/**
 * 이 사례에 걸린 갈린 지점(서버·AI가 준 값만). 참석자의 뷰에는 수락된 것만 있고, 여는 사람의 뷰에는 후보·보류도 있다.
 * 기각·병합된 것은 갈림으로 보이지 않는다. 화면이 갈림을 지어내지 않는다.
 */
export function caseSplits(view: Pick<MeetingView, "divergences">, caseId: string): Divergence[] {
  return view.divergences.filter((d) => d.caseIds.includes(caseId) && (d.status === "accepted" || d.status === "candidate" || d.status === "snoozed"));
}

/** 갈린 지점 라벨: 수락됐으면 "갈림", 아직 분류 전(후보·보류)이면 "갈림 후보". 출처(AI·직접)는 origin으로 따로 쓴다. */
export const splitLabel = (d: Pick<Divergence, "status">) => (d.status === "accepted" ? "갈림" : "갈림 후보");

/**
 * 답 칸의 "갈림" 표시: 그 답이 갈린 지점의 근거로 실제 인용됐을 때만(서버가 준 citations). 관련 참석자라는 것만으로는 칠하지 않는다.
 * 카드만 인용한 갈린 지점, 답이 없는 칸(미제출)에는 붙지 않는다. "내 소관 아님" 답도 인용됐을 때만 붙는다.
 * 수락된 것이 하나라도 인용했으면 "갈림", 분류 전 후보만 인용했으면 "갈림 후보".
 */
export function answerSplitMark(splits: readonly Pick<Divergence, "status" | "citations">[], answer: Pick<CaseAnswer, "id"> | null): string | null {
  if (!answer) return null;
  const citing = splits.filter((d) => d.citations.some((r) => r.type === "answer" && r.id === answer.id));
  if (citing.length === 0) return null;
  return citing.some((d) => d.status === "accepted") ? "갈림" : "갈림 후보";
}

/** 접힌 사례 행의 갈린 지점 한 줄: "갈린 지점 2 · 첫 요지"(수락된 것 우선). 분류 전 후보만 있으면 "갈림 후보 n · 요지". 없으면 null. */
export function splitSummaryLine(splits: readonly Pick<Divergence, "status" | "summary">[], max = 72): string | null {
  const parts = splitSummaryParts(splits, max);
  return parts ? `${parts.count} · ${parts.summary}` : null;
}

/** splitSummaryLine의 조각: 수("갈린 지점 2"·"갈림 후보 3")와 첫 요지. 접힌 행의 코랄 줄은 수만 쓴다(E4 3차 진단 4번). */
export function splitSummaryParts(splits: readonly Pick<Divergence, "status" | "summary">[], max = 72): { count: string; summary: string } | null {
  if (splits.length === 0) return null;
  const accepted = splits.filter((d) => d.status === "accepted");
  const first = accepted[0] ?? splits[0];
  return { count: accepted.length > 0 ? `갈린 지점 ${accepted.length}` : `갈림 후보 ${splits.length}`, summary: clip(first.summary, max) };
}

/** 내가 답해야 하는데 아직 안 낸 열린 사례 */
export const needsMyAnswer = (c: Pick<CaseView, "status" | "answerTargets" | "myAnswer">, me: string) =>
  c.status === "open" && c.answerTargets.includes(me) && !c.myAnswer;

/** 탭 머리 "답하기"가 가리키는 사례: 안건 순서로 내 답이 필요한 첫 사례. 그 행의 답 양식이 펼쳐져 있으면 "답 제출"이 주 버튼이다. */
export const firstCaseNeedingMe = (view: Pick<MeetingView, "agenda" | "cases">, me: string): CaseView | undefined =>
  view.agenda.flatMap((a) => view.cases.filter((x) => x.agendaId === a.id)).find((x) => needsMyAnswer(x, me));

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
  /**
   * 공개된 사례가 있으면 남은 초안 열기보다 갈린 지점 찾기·분류를 먼저(혼자 체험: 사례 하나로 흐름 끝까지 가게).
   * 일반 회의는 false(초안을 먼저 열어 답을 더 모은다).
   */
  preferCompare?: boolean;
}): AgendaStep {
  const { cases, me, organizer, compared, candidates } = input;
  const toAnswer = cases.filter((c) => needsMyAnswer(c, me)).length;
  if (toAnswer > 0) return { kind: "answer", count: toAnswer };
  const drafts = cases.filter((c) => c.status === "draft");
  const open = cases.filter((c) => c.status === "open").length;
  const revealed = cases.filter((c) => c.status === "revealed").length;
  if (organizer && input.preferCompare && revealed > 0) {
    if (candidates > 0) return { kind: "triage", candidates };
    if (!compared) return { kind: "compare", revealed };
    // 비교·분류까지 끝났으면 사례 탭의 할 일은 없다(남은 초안은 행에서 열 수 있고, 다음 단계는 브리프·결정).
    if (open === 0) return { kind: "done", revealed, compared };
  }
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

/** 이 안건의 갈린 지점 찾기가 끝났는지: 최신 실행이 성공했거나 그 안건의 갈린 지점이 있다(참석자 뷰에도 실행 기록은 온다). */
export function agendaCompared(view: Pick<MeetingView, "runs" | "divergences">, agendaId: string): boolean {
  return latestRun(view.runs, "compare", agendaId)?.status === "succeeded" || view.divergences.some((d) => d.agendaId === agendaId);
}

/**
 * 사례 행을 사람이 누르기 전 펼쳐 둘지(E4 4차, 일반 회의 비평 3·10번).
 * - 할 일·안내가 보낸 사례.
 * - 잠긴 사례: 내 답이 필요한 것은 안건 순서로 첫 하나만(답 양식이 여럿 한꺼번에 펼쳐지지 않게), 이미 답한 것은 펼친다(내 답과 기다림).
 * - 공개된 사례: 그 안건의 갈린 지점을 찾기 전이고 내가 답할 사례가 남지 않았으면 여는 사람·참석자 모두 펼친다(공개 순간).
 *   내가 답할 사례가 남았으면 펼치지 않는다(위에서 펼쳐진 공개 행이 답 칸을 밀어내지 않게. #47 검토 M1).
 *   찾은 뒤에는 이 값이 false지만, 이 탭에서 한 번 펼쳐 보인 행은 사람이 접기 전까지 펼친 채 둔다(CasesTab의 고정, 검토 H1).
 */
export function caseAutoOpen(
  c: Pick<CaseView, "id" | "status" | "answerTargets" | "myAnswer">,
  ctx: { focusId: string | null; me: string; firstAnswerId: string | null; compared: boolean },
): boolean {
  if (c.id === ctx.focusId) return true;
  if (c.status === "open") return c.answerTargets.includes(ctx.me) && (!!c.myAnswer || c.id === ctx.firstAnswerId);
  if (c.status === "revealed") return !ctx.compared && ctx.firstAnswerId === null;
  return false;
}

/** 뷰에서 안건 하나의 단계를 고른다. 갈린 지점 찾기가 끝났는지는 실행 기록이나 그 안건의 갈린 지점으로 안다. */
export function agendaStepOf(view: MeetingView, agendaId: string): AgendaStep {
  const compared = agendaCompared(view, agendaId);
  const candidates = view.divergences.filter((d) => d.agendaId === agendaId && (d.status === "candidate" || d.status === "snoozed")).length;
  return agendaStep({ cases: casesOfAgenda(view, agendaId), me: view.me.participantId, organizer: view.me.isOrganizer, compared, candidates, preferCompare: !!view.demo });
}

/**
 * 탭 맨 위 한 줄(ui-rules 1절): 안건들 중 지금 할 일 하나. 내가 답할 사례가 있으면 그 수를 모아 첫 사례로,
 * 아니면 할 일이 있는 첫 안건(할 일에서 온 안건을 먼저). 할 일이 없으면 agendaId null과 요약 단계.
 * 안건 순서보다 이미 진행 중인 안건의 할 일(초안 열기·갈린 지점 찾기·분류)과 잠긴 사례의 기다림이 다른 안건의
 * "AI로 사례 만들기"보다 앞이다(E4 4차, 일반 회의 비평 2번): 사례가 있는 안건을 먼저 끝까지 가져가고, 잠긴 사례가 있는데 머리가
 * "안건 2 · 아직 사례가 없습니다"를 말하면 지금 상태와 어긋난다. 기다림이 머리면 그 사례 만들기는 머리의 보조 행동(also)으로
 * 첫 화면에 남긴다(#47 검토 M2). 할 일에서 그 안건으로 왔으면(preferAgendaId) 그 안건의 사례 만들기가 머리다.
 */
export function tabStep(steps: { agendaId: string; step: AgendaStep }[], preferAgendaId: string | null): {
  agendaId: string | null; step: AgendaStep;
  /** 머리가 기다림일 때 머리 옆에 보조 버튼으로 둘 다른 안건의 사례 만들기 */
  also?: { agendaId: string; step: AgendaStep };
} {
  const answers = steps.filter((s) => s.step.kind === "answer");
  if (answers.length > 0) {
    const count = answers.reduce((n, s) => n + (s.step.kind === "answer" ? s.step.count : 0), 0);
    return { agendaId: answers[0].agendaId, step: { kind: "answer", count } };
  }
  const actionable = steps.filter((s) => stepHasAction(s.step));
  const pick = actionable.find((s) => s.agendaId === preferAgendaId) ?? actionable.find((s) => s.step.kind !== "generate");
  if (pick) return pick;
  const open = steps.reduce((n, s) => n + (s.step.kind === "wait" ? s.step.open : 0), 0);
  // 여기까지 왔으면 남은 할 일은 사례 만들기뿐이다.
  if (open > 0) return { agendaId: null, step: { kind: "wait", open }, ...(actionable[0] ? { also: actionable[0] } : {}) };
  if (actionable[0]) return actionable[0];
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
