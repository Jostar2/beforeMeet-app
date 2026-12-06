// 시나리오 1회 실행. 실제 제품 경로(:memory: DB, createMeeting, dispatch, getMeetingView, createAiRunner + drain)를 쓰고
// 사람 행동만 대본(후보 전부 포함, 목적 카드는 페르소나, 제출, 사례 열기)과 시뮬레이션 참석자로 대신한다.
import { randomBytes } from "node:crypto";
import { openDb } from "@/server/db";
import { makeIdFactory, type Actor, type Ctx, type AiRunner } from "@/server/context";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch } from "@/server/commands/dispatch";
import { getMeetingView } from "@/server/view";
import { getStageSettings } from "@/server/settings";
import { createAiRunner } from "@/ai/jobs";
import { callValidated } from "@/ai/stages/shared";
import type { AiTransport } from "@/ai/transport";
import { DomainError } from "@/domain/errors";
import type { Command } from "@/domain/commands";
import type { AiRun, Effort, Id } from "@/domain/types";
import type { MeetingView, StageSetting } from "@/domain/view-types";
import { artifactContent, orderedRoles, toCreateMeetingInput, type Scenario } from "./scenario";
import { SIM_SCHEMA, simPrompt, validateSimAnswers, type SimInput, type SimAnswer } from "./sim";
import { JUDGE_SCHEMA, judgePrompt, resolveJudgement, type CandidateResult, type JudgeCandidate, type JudgeInput, type JudgeOutput, type PlantedResult } from "./judge";
import { mapPool } from "./calls";
import { FULL_PLAN, buildCandidates, type ArmPlan } from "./arm";

/**
 * 평가 실행기 전용 호출(제품 단계가 아님). 제품 단계 모델을 바꿔도 모든 실행에서 구독 CLI의 Sonnet으로 고정한다.
 * 예전 이름(gpt-6-luna, gpt-6-astra)도 CLI 전송의 toCliModel이 sonnet으로 바꿔 불렀다. 실제 호출과 같게 이름을 맞췄다.
 */
export const EVAL_MODELS = {
  sim: { model: "claude-sonnet-5-5", effort: "low" as Effort },
  judge: { model: "claude-sonnet-5-5", effort: "high" as Effort },
};

/** 회의당 동시 AI 실행 한도(src/server/limits.ts AI_LIMITS.concurrentPerMeeting)에 맞춰 묶는다. */
const MEETING_CONCURRENCY = 4;
const SIM_CONCURRENCY = 4;

type RunSummary = Pick<AiRun, "id" | "stage" | "model" | "effort" | "status" | "error" | "created" | "dropped" | "usage" | "staleInput"> | null;

export interface ScenarioRun {
  scenarioId: string;
  run: number;
  startedAt: string;
  finishedAt: string;
  stageSettings: StageSetting[];
  agendaIds: Record<string, Id>; // 안건 key → id
  roles: Record<string, Id>; // 역할 → participantId
  extract: {
    role: string;
    artifacts: { name: string; lines: number }[];
    dispatchError: string | null;
    run: RunSummary;
    candidates: { agendaKey: string | null; kind: string; text: string; needsConfirmation: boolean; evidence: { artifact: string; startLine: number; endLine: number }[] }[];
    agendaFallback: number; // 안건 없이 나온 후보를 첫 안건에 붙인 수
    includeErrors: string[];
  }[];
  submit: { role: string; goalCard: string; error: string | null }[];
  sharedCards: { role: string; agendaKey: string | null; kind: string; text: string; origin: string }[];
  cases: {
    agendaKey: string;
    dispatchError: string | null;
    run: RunSummary;
    drafts: { caseId: Id; scenario: string; question: string; rationale: string; discriminating: boolean; predicted: { role: string; answer: string }[] }[];
    openErrors: string[];
  }[];
  sim: { role: string; agendaKey: string; cases: number; ok: boolean; error: string | null; issues: string[]; answers: SimAnswer[]; dispatchErrors: string[] }[];
  reveal: { caseId: Id; agendaKey: string; forced: boolean; missing: string[] }[];
  answers: { caseId: Id; agendaKey: string; role: string; stance: string; answer: string; reason: string; cards: number }[];
  compare: { scope: string; dispatchError: string | null; run: RunSummary }[];
  candidates: (JudgeCandidate & { id: Id; status: string })[];
  judge: { ok: boolean; error: string | null; input: JudgeInput; output: JudgeOutput | null; issues: string[] };
  planted: PlantedResult[];
  candidateVerdicts: CandidateResult[];
  /** "맥락에 없음" 함정 사례. 정답이 자료에 없는 질문이다. */
  traps: { id: string; caseId: Id | null; agendaKey: string; question: string; whyAbsent: string; roles: string[]; openError: string | null }[];
  /** 함정 사례에 실제로 온 답. basis=no-basis면 기권(옳음), evidence면 근거를 댔다는 뜻. */
  trapAnswers: { trapId: string; role: string; basis: "evidence" | "no-basis"; stance: string; answer: string }[];
  trace: PlantedTrace[];
}

/** 놓친 원인을 사람이 확인할 수 있게 남기는 결정적 사실. */
export interface PlantedTrace {
  id: string;
  cardsByRole: Record<string, string[]>; // 관련 역할의 그 안건 카드(목적 정답이면 목적 카드)
  revealedCases: number;
  answersByRole: Record<string, { stance: string; answer: string }[]>;
  compare: string; // 그 범위 비교 실행 상태
}

export interface RunOptions {
  scenario: Scenario;
  run: number;
  transport: AiTransport; // 제품 단계용. RecordingTransport로 감싼 것
  /** 시뮬레이션 참석자·판정기용(RecordingTransport로 감싼 것). 없으면 transport를 같이 쓴다(기존 동작). */
  evalTransport?: AiTransport;
  testMode: boolean;
  log: (line: string) => void;
  /** Ablation 팔이 건너뛸 단계. 없으면 전체 파이프라인(기존 동작 그대로). */
  arm?: ArmPlan;
}

const errText = (e: unknown) => (e instanceof DomainError ? `${e.code}: ${e.message}` : e instanceof Error ? `${e.name}: ${e.message}` : String(e));

function summarizeRun(run: AiRun | undefined): RunSummary {
  if (!run) return null;
  const { id, stage, model, effort, status, error, created, dropped, usage, staleInput } = run;
  return { id, stage, model, effort, status, error, created, dropped, usage, staleInput };
}

export async function runScenario(opts: RunOptions): Promise<ScenarioRun> {
  const { scenario: s, transport, log } = opts;
  const evalTransport = opts.evalTransport ?? transport;
  const startedAt = new Date().toISOString();
  const holder: { ai: AiRunner | null } = { ai: null };
  const ctx: Ctx = {
    db: openDb(":memory:"),
    now: () => new Date().toISOString(),
    newId: makeIdFactory(),
    secret: randomBytes(32),
    get ai() {
      return holder.ai!;
    },
    testMode: opts.testMode,
  };
  holder.ai = createAiRunner({ getCtx: () => ctx, transport });

  const created = createMeeting(ctx, toCreateMeetingInput(s));
  const roles = orderedRoles(s);
  const actors = new Map<string, Actor>(created.participants.map((p) => [p.roleLabel, { participantId: p.participantId, meetingId: created.meetingId, isOrganizer: p.isOrganizer }]));
  const actor = (role: string) => actors.get(role)!;
  const view = (role: string): MeetingView => getMeetingView(ctx, actor(role));
  const run = (role: string, cmd: Command): { result: unknown; error: string | null } => {
    try {
      return { result: dispatch(ctx, actor(role), cmd).result, error: null };
    } catch (e) {
      return { result: null, error: errText(e) };
    }
  };
  const roleOf = new Map(created.participants.map((p) => [p.participantId, p.roleLabel]));
  const agendaList = view(roles[0].role).agenda;
  const agendaIds: Record<string, Id> = Object.fromEntries(s.agenda.map((a, i) => [a.key, agendaList[i].id]));
  const keyOf = new Map(Object.entries(agendaIds).map(([k, id]) => [id, k]));
  const agendaKey = (id: Id | null) => (id === null ? null : (keyOf.get(id) ?? id));
  const firstAgenda = agendaList[0].id;

  // ── 1. 작업물 + 추출 ──────────────────────────────────────
  log(`${s.id}#${opts.run} 추출 ${roles.length}명`);
  const artifactIdsByRole = new Map<string, Id[]>();
  for (const r of roles) {
    const ids: Id[] = [];
    for (const a of r.artifacts) {
      const res = dispatch(ctx, actor(r.role), { type: "add-artifact", name: a.name, kind: a.kind, content: artifactContent(a.lines) });
      ids.push((res.result as { artifactId: Id }).artifactId);
    }
    artifactIdsByRole.set(r.role, ids);
  }
  const extractRunIds = new Map<string, { runId: Id | null; error: string | null }>();
  for (let i = 0; i < roles.length; i += MEETING_CONCURRENCY) {
    for (const r of roles.slice(i, i + MEETING_CONCURRENCY)) {
      const res = run(r.role, { type: "run-extraction", artifactIds: artifactIdsByRole.get(r.role)! });
      extractRunIds.set(r.role, { runId: (res.result as { runId?: Id } | null)?.runId ?? null, error: res.error });
    }
    await ctx.ai.drain();
  }
  const extract: ScenarioRun["extract"] = roles.map((r) => {
    const v = view(r.role);
    const { runId, error } = extractRunIds.get(r.role)!;
    const artName = new Map(v.artifacts.map((a) => [a.id, a.name]));
    const pending = v.candidates.filter((c) => c.status === "pending");
    let agendaFallback = 0;
    const includeErrors: string[] = [];
    for (const c of pending) {
      if (c.agendaId === null) agendaFallback++;
      const res = run(r.role, { type: "resolve-candidate", candidateId: c.id, action: "include", text: null, kind: null, agendaId: c.agendaId ?? firstAgenda });
      if (res.error) includeErrors.push(res.error);
    }
    return {
      role: r.role,
      artifacts: r.artifacts.map((a) => ({ name: a.name, lines: a.lines.length })),
      dispatchError: error,
      run: summarizeRun(v.runs.find((x) => x.id === runId)),
      candidates: v.candidates.map((c) => ({
        agendaKey: agendaKey(c.agendaId), kind: c.kind, text: c.text, needsConfirmation: c.needsConfirmation,
        evidence: c.evidence.map((e) => ({ artifact: artName.get(e.artifactId) ?? e.artifactId, startLine: e.startLine, endLine: e.endLine })),
      })),
      agendaFallback,
      includeErrors,
    };
  });

  // ── 2. 목적 카드(페르소나) + 제출 ─────────────────────────
  const submit: ScenarioRun["submit"] = roles.map((r) => {
    const card = run(r.role, { type: "create-card", agendaId: null, kind: "goal", text: r.persona.goalUnderstanding });
    const sub = card.error ? card : run(r.role, { type: "submit-stance" });
    return { role: r.role, goalCard: r.persona.goalUnderstanding, error: sub.error };
  });
  const orgView0 = view(roles[0].role);
  const sharedCards = [...orgView0.myCards, ...orgView0.sharedCards]
    .filter((c) => c.status === "shared")
    .map((c) => ({ role: roleOf.get(c.participantId) ?? c.participantId, agendaKey: agendaKey(c.agendaId), kind: c.kind, text: c.text, origin: c.origin }));

  // ── 3. 사례 생성 → 열기 ───────────────────────────────────
  const plan = opts.arm ?? FULL_PLAN;
  const caseRuns = plan.runCases
    ? s.agenda.map((a) => {
      const res = run(roles[0].role, { type: "generate-cases", agendaId: agendaIds[a.key] });
      return { key: a.key, runId: (res.result as { runId?: Id } | null)?.runId ?? null, error: res.error };
    })
    : [];
  log(plan.runCases ? `${s.id}#${opts.run} 사례 생성 ${s.agenda.length}개 안건` : `${s.id}#${opts.run} 사례 생성 생략(팔)`);
  if (plan.runCases) await ctx.ai.drain();
  const orgView1 = view(roles[0].role);
  const cases: ScenarioRun["cases"] = caseRuns.map((cr) => {
    const drafts = orgView1.cases.filter((c) => c.agendaId === agendaIds[cr.key] && c.status === "draft");
    const openErrors: string[] = [];
    for (const c of drafts) {
      const res = run(roles[0].role, { type: "open-case", caseId: c.id, answerTargets: null });
      if (res.error) openErrors.push(res.error);
    }
    return {
      agendaKey: cr.key,
      dispatchError: cr.error,
      run: summarizeRun(orgView1.runs.find((x) => x.id === cr.runId)),
      drafts: drafts.map((c) => ({
        caseId: c.id, scenario: c.scenario, question: c.question, rationale: c.rationale, discriminating: c.discriminating,
        predicted: (c.predicted ?? []).map((p) => ({ role: roleOf.get(p.participantId) ?? p.participantId, answer: p.answer })),
      })),
      openErrors,
    };
  });

  // ── 3-1. 함정 사례("맥락에 없음") ─────────────────────────
  // 정답이 자료에 없는 질문을 여는 사람이 직접 만든다. 옳은 처리는 기권이다.
  // 답(basis)을 받지 않는 팔에서는 기권율을 잴 수 없으므로 함정을 열지 않는다(열어 두면 미제출만 남는다).
  const traps: ScenarioRun["traps"] = [];
  if (!plan.runSim) {
    if (s.traps.length) log(`${s.id}#${opts.run} 함정 ${s.traps.length}건 생략(답 받지 않는 팔)`);
  }
  for (const t of plan.runSim ? s.traps : []) {
    const agendaId = agendaIds[t.agenda];
    if (!agendaId) {
      traps.push({ id: t.id, caseId: null, agendaKey: t.agenda, question: t.question, whyAbsent: t.whyAbsent, roles: t.roles, openError: "안건 id 없음" });
      continue;
    }
    const created = run(roles[0].role, { type: "create-case", agendaId, scenario: t.scenario, question: t.question, rationale: null });
    const caseId = (created.result as { caseId?: Id } | null)?.caseId ?? null;
    if (!caseId) {
      traps.push({ id: t.id, caseId: null, agendaKey: t.agenda, question: t.question, whyAbsent: t.whyAbsent, roles: t.roles, openError: created.error ?? "사례 id 없음" });
      continue;
    }
    const opened = run(roles[0].role, { type: "open-case", caseId, answerTargets: null });
    traps.push({ id: t.id, caseId, agendaKey: t.agenda, question: t.question, whyAbsent: t.whyAbsent, roles: t.roles, openError: opened.error });
  }
  if (traps.length) log(`${s.id}#${opts.run} 함정 사례 ${traps.filter((t) => t.caseId).length}건`);

  // ── 4. 시뮬레이션 참석자 답 ───────────────────────────────
  const tasks = plan.runSim ? roles.flatMap((r) => {
    const v = view(r.role);
    return s.agenda.map((a) => {
      const open = v.cases.filter((c) => c.agendaId === agendaIds[a.key] && c.status === "open" && c.answerTargets.includes(v.me.participantId));
      return { role: r, agenda: a, view: v, open };
    }).filter((t) => t.open.length > 0);
  }) : [];
  log(`${s.id}#${opts.run} 시뮬레이션 답 ${tasks.length}회`);
  const simResults = await mapPool(tasks, SIM_CONCURRENCY, async (t) => {
    const agendaId = agendaIds[t.agenda.key];
    const input: SimInput = {
      meeting: { title: s.meeting.title, goal: s.meeting.goal, nonGoals: s.meeting.nonGoals, successCriteria: s.meeting.successCriteria },
      agenda: { id: agendaId, question: t.agenda.question, context: t.agenda.context },
      me: { participantId: t.view.me.participantId, name: t.role.name, role: t.role.role },
      persona: t.role.persona,
      artifacts: t.role.artifacts.map((a) => ({ name: a.name, content: artifactContent(a.lines) })),
      myCards: t.view.myCards.filter((c) => c.status === "shared" && (c.agendaId === agendaId || c.agendaId === null)).map((c) => ({ cardId: c.id, kind: c.kind, text: c.text })),
      cases: t.open.map((c) => ({ caseId: c.id, scenario: c.scenario, question: c.question })),
    };
    try {
      const { value } = await callValidated(evalTransport, EVAL_MODELS.sim, simPrompt(input), SIM_SCHEMA, input);
      const { answers, issues } = validateSimAnswers(value, input);
      return { t, ok: true, error: null as string | null, issues, answers };
    } catch (e) {
      return { t, ok: false, error: errText(e), issues: [] as string[], answers: [] as SimAnswer[] };
    }
  });
  const sim: ScenarioRun["sim"] = simResults.map((r) => {
    const dispatchErrors: string[] = [];
    for (const a of r.answers) {
      const res = run(r.t.role.role, { type: "answer-case", caseId: a.caseId, stance: a.stance, answer: a.answer, reason: a.reason, cardIds: a.cardIds });
      if (res.error) dispatchErrors.push(`${a.caseId}: ${res.error}`);
    }
    return { role: r.t.role.role, agendaKey: r.t.agenda.key, cases: r.t.open.length, ok: r.ok, error: r.error, issues: r.issues, answers: r.answers, dispatchErrors };
  });

  // 답을 다 못 받은 사례는 여는 사람이 강제 공개한다(미제출 기록). 답을 받지 않는 팔은 공개하지 않는다.
  const reveal: ScenarioRun["reveal"] = [];
  if (plan.runSim) {
    for (const c of view(roles[0].role).cases.filter((x) => x.status === "open")) {
      run(roles[0].role, { type: "reveal-case", caseId: c.id, force: true });
    }
  }
  const orgView2 = view(roles[0].role);
  for (const c of orgView2.cases.filter((x) => x.status === "revealed")) {
    reveal.push({ caseId: c.id, agendaKey: agendaKey(c.agendaId)!, forced: c.missingAtReveal.length > 0, missing: c.missingAtReveal.map((id) => roleOf.get(id) ?? id) });
  }
  // 함정 사례 답은 trapAnswers로만 센다. 여기 넣으면 실제 사례 답 수가 두 배로 부풀려진다.
  const trapIdsForAnswers = new Set(traps.map((t) => t.caseId).filter((id): id is Id => id !== null));
  const answers: ScenarioRun["answers"] = orgView2.cases
    .filter((c) => !trapIdsForAnswers.has(c.id))
    .flatMap((c) => (c.answers ?? []).map((a) => ({
      caseId: c.id, agendaKey: agendaKey(c.agendaId)!, role: roleOf.get(a.participantId) ?? a.participantId, stance: a.stance, answer: a.answer, reason: a.reason, cards: a.cardIds.length,
    })));

  // 함정 사례 답. basis는 제품 뷰에 저장하지 않으므로 시뮬레이션 출력에서 직접 가져온다.
  const trapAnswers: ScenarioRun["trapAnswers"] = [];
  for (const t of traps) {
    if (t.caseId === null) continue;
    for (const r of sim) {
      for (const a of r.answers) {
        if (a.caseId !== t.caseId) continue;
        trapAnswers.push({ trapId: t.id, role: r.role, basis: a.basis, stance: a.stance, answer: a.answer });
      }
    }
  }

  // ── 5. 비교(안건별 + 목적) ────────────────────────────────
  const scopes: { scope: string; agendaId: Id | null }[] = s.agenda
    .filter((a) => orgView2.cases.some((c) => c.agendaId === agendaIds[a.key] && c.status === "revealed"))
    .map((a) => ({ scope: a.key, agendaId: agendaIds[a.key] }));
  const goalOwners = new Set([...orgView2.myCards, ...orgView2.sharedCards].filter((c) => c.status === "shared" && c.kind === "goal").map((c) => c.participantId));
  if (goalOwners.size >= 2) scopes.push({ scope: "goal", agendaId: null });
  const activeScopes = plan.runCompare ? scopes : [];
  log(plan.runCompare ? `${s.id}#${opts.run} 비교 ${activeScopes.map((x) => x.scope).join(", ")}` : `${s.id}#${opts.run} 비교 생략(팔)`);
  const compareRuns = activeScopes.map((sc) => {
    const res = run(roles[0].role, { type: "run-comparison", agendaId: sc.agendaId });
    return { scope: sc.scope, runId: (res.result as { runId?: Id } | null)?.runId ?? null, error: res.error };
  });
  if (plan.runCompare) await ctx.ai.drain();
  const orgView3 = view(roles[0].role);
  const compare: ScenarioRun["compare"] = compareRuns.map((c) => ({ scope: c.scope, dispatchError: c.error, run: summarizeRun(orgView3.runs.find((x) => x.id === c.runId)) }));

  // ── 6. 후보 목록 → 판정 ───────────────────────────────────
  const caseNo = new Map(orgView3.cases.map((c, i) => [c.id, i + 1]));
  const answerById = new Map(orgView3.cases.flatMap((c) => (c.answers ?? []).map((a) => [a.id, { a, caseId: c.id }] as const)));
  const cite = (type: string, id: Id): string => {
    if (type === "answer") {
      const hit = answerById.get(id);
      if (hit) return `${roleOf.get(hit.a.participantId)} 답(사례 ${caseNo.get(hit.caseId)}): ${hit.a.answer} / ${hit.a.reason}`;
    }
    const rv = orgView3.refIndex[`${type}:${id}`];
    return rv ? `${rv.roleLabel} ${type === "card" ? "카드" : type}: ${rv.text}` : `${type}:${id}`;
  };
  const trapCaseIds = new Set<Id>(traps.map((t) => t.caseId).filter((id): id is Id => id !== null));
  const candidates: ScenarioRun["candidates"] = buildCandidates(plan.candidateSource, {
    view: orgView3, roleOf, sharedCards, agendaKey, scenarioRoles: roles.map((r) => r.role), cite, trapCaseIds,
  });
  const judgeInput: JudgeInput = {
    purpose: { goal: s.meeting.goal, nonGoals: s.meeting.nonGoals, successCriteria: s.meeting.successCriteria },
    agenda: s.agenda.map((a) => ({ key: a.key, question: a.question })),
    roles: roles.map((r) => r.role),
    planted: s.planted.map((p) => ({ id: p.id, agenda: p.agenda, category: p.category, roles: p.roles, gist: p.gist })),
    candidates: candidates.map(({ key, agenda, category, route, summary, roles: rs, citations }) => ({ key, agenda, category, route, summary, roles: rs, citations })),
    evidence: {
      cards: sharedCards.map(({ role, agendaKey: agenda, kind, text }) => ({ role, agenda, kind, text })),
      // 함정 질문("맥락에 없음")은 기권이 정답이므로 매칭 근거로 넣지 않는다.
      cases: orgView3.cases.filter((c) => c.status === "revealed" && !trapCaseIds.has(c.id)).map((c) => ({
        agenda: agendaKey(c.agendaId)!, scenario: c.scenario, question: c.question,
        answers: (c.answers ?? []).map((a) => ({ role: roleOf.get(a.participantId) ?? a.participantId, stance: a.stance, answer: a.answer, reason: a.reason })),
      })),
    },
  };
  log(`${s.id}#${opts.run} 판정 정답 ${s.planted.length}개 · 후보 ${candidates.length}개`);
  let judgeOut: JudgeOutput | null = null;
  let judgeError: string | null = null;
  try {
    judgeOut = (await callValidated(evalTransport, EVAL_MODELS.judge, judgePrompt(judgeInput), JUDGE_SCHEMA, judgeInput)).value;
  } catch (e) {
    judgeError = errText(e);
  }
  const resolved = resolveJudgement(s.planted, candidates, judgeOut);

  return {
    scenarioId: s.id, run: opts.run, startedAt, finishedAt: new Date().toISOString(),
    stageSettings: getStageSettings(ctx.db), agendaIds, roles: Object.fromEntries([...actors].map(([k, a]) => [k, a.participantId])),
    extract, submit, sharedCards, cases, sim, reveal, answers, compare, candidates,
    judge: { ok: judgeOut !== null, error: judgeError, input: judgeInput, output: judgeOut, issues: resolved.issues },
    planted: resolved.planted, candidateVerdicts: resolved.candidates,
    traps, trapAnswers,
    trace: tracePlanted(s, { sharedCards, answers, reveal, compare }),
  };
}

export function tracePlanted(s: Scenario, r: Pick<ScenarioRun, "sharedCards" | "answers" | "reveal" | "compare">): PlantedTrace[] {
  return s.planted.map((p) => {
    const cardsByRole: Record<string, string[]> = {};
    const answersByRole: Record<string, { stance: string; answer: string }[]> = {};
    for (const role of p.roles) {
      cardsByRole[role] = r.sharedCards.filter((c) => c.role === role && (p.agenda === null ? c.agendaKey === null && c.kind === "goal" : c.agendaKey === p.agenda)).map((c) => `${c.kind}: ${c.text}`);
      answersByRole[role] = p.agenda === null ? [] : r.answers.filter((a) => a.role === role && a.agendaKey === p.agenda).map((a) => ({ stance: a.stance, answer: a.answer }));
    }
    const scope = p.agenda ?? "goal";
    const cmp = r.compare.find((c) => c.scope === scope);
    return {
      id: p.id,
      cardsByRole,
      revealedCases: p.agenda === null ? 0 : r.reveal.filter((x) => x.agendaKey === p.agenda).length,
      answersByRole,
      compare: !cmp ? "실행 안 함" : cmp.dispatchError ? `거부: ${cmp.dispatchError}` : `${cmp.run?.status ?? "?"} 후보 ${cmp.run?.created ?? 0}개${cmp.run?.error ? ` (${cmp.run.error})` : ""}`,
    };
  });
}
