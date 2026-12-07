// 혼자 체험(product.md "혼자 체험")의 화면 판단. 순수 함수만 둔다(tests/ui-demo.test.ts).
// 단계·진행은 서버가 준 뷰(MeetingView)의 실제 상태로만 정한다. 화면이 진행을 지어내지 않는다.
import type { CaseView, MeetingView } from "@/domain/view-types";
import type { WorkspaceTab } from "../format";

// ── 합성 참석자 ──────────────────────────────────────────

/** 이 참석자가 체험 회의의 합성 참석자인지(뷰 demo.syntheticParticipantIds). 체험이 아니면 언제나 false. */
export const isSynthetic = (view: Pick<MeetingView, "demo">, participantId: string | null | undefined): boolean =>
  !!participantId && !!view.demo && view.demo.syntheticParticipantIds.includes(participantId);

/** 재생한 AI 실행인지(체험 회의의 미리 준비한 결과). 모델명 대신 "합성 예시"로 보인다. */
export const isReplayedRun = (run: { model: string }): boolean => run.model === "demo-replay";

// ── 저장된 체험 링크 ─────────────────────────────────────

export type SavedDemoState = "not-demo" | "valid" | "expired";

/** 저장된 링크가 체험 회의면 보관 기한이 남았는지. 기한을 읽지 못하면 만료로 본다. */
export function savedDemoState(link: { demoExpiresAt?: string }, now: number): SavedDemoState {
  if (!link.demoExpiresAt) return "not-demo";
  const at = Date.parse(link.demoExpiresAt);
  return Number.isFinite(at) && at > now ? "valid" : "expired";
}

/** 이어서 할 체험 링크: 보관 기한이 남은 체험 링크 중 가장 최근에 저장한 것(목록은 최근 저장 순). 없으면 null. */
export function resumableDemo<L extends { token: string; demoExpiresAt?: string }>(links: readonly L[], now: number, gone: ReadonlySet<string> = new Set()): L | null {
  return links.find((l) => savedDemoState(l, now) === "valid" && !gone.has(l.token)) ?? null;
}

export type HomeDemoAction = "start" | "resume" | null;

/**
 * 홈의 체험 주 행동. 서버가 꺼졌다고 답했으면(off) 그리지 않는다. 묻지 못했으면(unknown) 버튼을 두고 누를 때 서버 답을 보인다.
 * 유효한 체험 링크가 있으면 새로 만들지 않고 이어서 하기(생성 한도가 서버 전체 공용이라 불필요한 생성을 줄인다).
 */
export function homeDemoAction(availability: "loading" | "on" | "off" | "unknown", hasResumable: boolean): HomeDemoAction {
  if (availability === "off" || availability === "loading") return null;
  return hasResumable ? "resume" : "start";
}

// ── 체험 안내(다음 할 일) ────────────────────────────────

export type DemoStepKey =
  | "submit"
  | "generate" | "open" | "answer" | "wait"
  | "compare"
  | "triage" | "accept-needed" | "publish"
  | "draft" | "approve";

export interface DemoProgress {
  /** 1~5. done이면 5 */
  step: 1 | 2 | 3 | 4 | 5;
  total: 5;
  done: boolean;
  /** done이면 null */
  key: DemoStepKey | null;
  /** 다음 행동이 있는 탭 */
  tab: WorkspaceTab;
  /** 그 탭에서 보일 대상(id). 없으면 null */
  targetId: string | null;
  /** 문구에 넣을 수(모두 뷰에서 센 값) */
  counts: { cards: number; answered: number; targets: number; candidates: number };
  /** 승인된 결정의 판례 코드(마친 뒤 링크) */
  precedentCodes: string[];
}

const openNeedingMe = (c: CaseView, me: string) => c.status === "open" && c.answerTargets.includes(me) && !c.myAnswer;

/**
 * 체험 회의의 진행 단계. 체험이 아니거나 여는 사람이 아니면 null(방문자만 여는 사람이다).
 * ① 내 입장 제출 ② 사례 열고 답을 비공개로 내기 ③ 한꺼번에 공개 확인과 갈린 지점 찾기 ④ 갈린 지점 분류와 브리프 게시 ⑤ 결정 승인과 판례.
 */
export function demoProgress(view: MeetingView): DemoProgress | null {
  if (!view.demo || !view.me.isOrganizer) return null;
  const me = view.me.participantId;
  const counts = { cards: view.myCards.filter((c) => c.status !== "withdrawn").length, answered: 0, targets: 0, candidates: 0 };
  const precedentCodes = view.decisions.filter((d) => d.status === "approved" && d.precedentCode).map((d) => d.precedentCode as string);
  const at = (step: DemoProgress["step"], key: DemoStepKey, tab: WorkspaceTab, targetId: string | null = null): DemoProgress =>
    ({ step, total: 5, done: false, key, tab, targetId, counts, precedentCodes });

  if (!view.me.submitted) return at(1, "submit", "stance", "stance-share");

  const agendaIds = new Set(view.agenda.map((a) => a.id));
  const allApproved = view.agenda.length > 0 && view.readiness.agendas.filter((a) => agendaIds.has(a.agendaId)).every((a) => a.decision === "approved");
  if (allApproved && precedentCodes.length > 0) {
    return { step: 5, total: 5, done: true, key: null, tab: "decisions", targetId: null, counts, precedentCodes };
  }

  const cases = view.cases.filter((c) => agendaIds.has(c.agendaId));
  const revealed = cases.filter((c) => c.status === "revealed");
  if (revealed.length === 0) {
    const mine = cases.find((c) => openNeedingMe(c, me));
    const open = mine ?? cases.find((c) => c.status === "open");
    if (open) {
      counts.answered = open.answeredIds.filter((id) => open.answerTargets.includes(id)).length;
      counts.targets = open.answerTargets.length;
      return at(2, mine ? "answer" : "wait", "cases", open.id);
    }
    const draft = cases.find((c) => c.status === "draft");
    if (draft) return at(2, "open", "cases", draft.id);
    return at(2, "generate", "cases", view.agenda[0]?.id ?? null);
  }

  const revealedAgendas = new Set(revealed.map((c) => c.agendaId));
  const compared = (agendaId: string) => view.divergences.some((d) => d.agendaId === agendaId)
    || view.runs.some((r) => r.stage === "compare" && r.targetId === agendaId && r.status === "succeeded");
  const toCompare = [...revealedAgendas].find((id) => !compared(id));
  if (toCompare) return at(3, "compare", "cases", toCompare);

  if (!view.brief.published) {
    counts.candidates = view.divergences.filter((d) => d.status === "candidate" || d.status === "snoozed").length;
    if (view.divergences.some((d) => d.status === "candidate")) return at(4, "triage", "triage");
    if (!view.divergences.some((d) => d.status === "accepted")) return at(4, counts.candidates > 0 ? "triage" : "accept-needed", "triage");
    return at(4, "publish", "brief");
  }

  const draft = view.decisions.find((d) => d.status === "draft" && agendaIds.has(d.agendaId));
  if (draft) return at(5, "approve", "decisions", draft.id);
  const undecided = view.readiness.agendas.find((a) => agendaIds.has(a.agendaId) && a.decision !== "approved");
  return at(5, "draft", "decisions", undecided?.agendaId ?? view.agenda[0]?.id ?? null);
}
