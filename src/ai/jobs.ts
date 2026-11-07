// AI 실행 큐. 담당: AI 에이전트. 명세: docs/spec/ai.md, docs/spec/architecture.md
import { createHash } from "node:crypto";
import { emit, type Actor, type AiRunner, type Ctx } from "@/server/context";
import type { AiRun, AiStage, Id } from "@/domain/types";
import { DomainError, forbidden, invalid, notFound } from "@/domain/errors";
import type { Db } from "@/server/db";
import { transaction } from "@/server/db";
import { get, insert, list, query, update } from "@/server/repo";
import { getStageSetting } from "@/server/settings";
import { AI_LIMITS } from "@/server/limits";
import { createDefaultTransport, redact, type AiTransport, type AiUsage } from "./transport";
import { PROMPT_VERSION } from "./prompts";
import { extractPrompt, artifactPromptLength } from "./prompts/extract";
import { casesPrompt } from "./prompts/cases";
import { comparePrompt } from "./prompts/compare";
import { decisionDraftPrompt } from "./prompts/decision-draft";
import { buildExtractInput, runExtract, type ExtractInput, type ExtractedCandidate } from "./stages/extract";
import { buildCasesInput, runCases, type CasesInput, type DraftCase } from "./stages/cases";
import { buildCompareInput, runCompare, type CompareInput, type DivergenceCandidate } from "./stages/compare";
import { buildDecisionDraftInput, runDecisionDraft, type DecisionDraftInput, type DraftDecision } from "./stages/decision-draft";
import { AiStageError, addUsage, normalizeText, type SharedSnapshot, type StageOptions } from "./stages/shared";

/**
 * 비용 한도(aiRuns 행 기준, 최근 1시간). 참석자당 한도·회의당 동시 실행 수는 src/server/limits.ts AI_LIMITS.
 * 한 실행은 검증 실패 재시도까지 최대 2번 호출한다.
 */
export const AI_COST_LIMITS = {
  runsPerMeetingPerHour: 120,
  runsPerServerPerHour: 400,
} as const;

export type RunRequest =
  | { stage: "extract"; artifactIds: Id[] }
  | { stage: "cases"; agendaId: Id }
  | { stage: "compare"; agendaId: Id | null } // null = 회의 목적 비교
  | { stage: "decision-draft"; agendaId: Id };

export type StageInput =
  | { stage: "extract"; input: ExtractInput }
  | { stage: "cases"; input: CasesInput }
  | { stage: "compare"; input: CompareInput }
  | { stage: "decision-draft"; input: DecisionDraftInput };

export type StageOutput =
  | { stage: "extract"; output: ExtractedCandidate[] }
  | { stage: "cases"; output: DraftCase[] }
  | { stage: "compare"; output: DivergenceCandidate[] }
  | { stage: "decision-draft"; output: DraftDecision };

const byCreated = <T extends { createdAt: string; id: string }>(a: T, b: T) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

// ── 입력 조립 ──────────────────────────────────────────────

/**
 * 공유 단계(cases·compare·decision-draft)가 읽는 전부. shared 카드, 공개 사례·답, 거절된 바꿔 말하기,
 * accepted 갈린 지점만 읽는다. artifacts·candidates 테이블은 읽지 않는다. 필드는 하나씩 골라 담는다.
 */
export function loadSharedSnapshot(db: Db, meetingId: Id): SharedSnapshot {
  const meeting = get(db, "meetings", { id: meetingId });
  if (!meeting) throw notFound("회의");
  const agenda = list(db, "agenda", { meetingId }, "position");
  const participants = list(db, "participants", { meetingId, removedAt: null }).sort(byCreated);
  const pids = new Set(participants.map((p) => p.id));
  const cards = list(db, "cards", { meetingId, status: "shared" }).filter((c) => pids.has(c.participantId)).sort(byCreated);
  const cardIds = new Set(cards.map((c) => c.id));
  const cases = list(db, "cases", { meetingId, status: "revealed" }).sort(byCreated);
  const answers = cases
    .flatMap((c) => list(db, "answers", { caseId: c.id }))
    .filter((a) => pids.has(a.participantId))
    .sort((a, b) => a.caseId.localeCompare(b.caseId) || a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id));
  const paraphrases = list(db, "paraphrases", { meetingId, status: "rejected" })
    .filter((p) => pids.has(p.authorId) && cardIds.has(p.cardId))
    .sort(byCreated);
  const divergences = list(db, "divergences", { meetingId, status: "accepted" }).sort(byCreated);
  return {
    purpose: { goal: meeting.goal, nonGoals: meeting.nonGoals, successCriteria: meeting.successCriteria },
    agenda: agenda.map((a) => ({ id: a.id, question: a.question, context: a.context, ownerId: a.ownerId })),
    participants: participants.map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel })),
    cards: cards.map((c) => ({ id: c.id, participantId: c.participantId, agendaId: c.agendaId, kind: c.kind, text: c.text, revision: c.revision })),
    cases: cases.map((c) => ({ id: c.id, agendaId: c.agendaId, scenario: c.scenario, question: c.question })),
    answers: answers.map((a) => ({ id: a.id, caseId: a.caseId, participantId: a.participantId, stance: a.stance, answer: a.answer, reason: a.reason, cardIds: a.cardIds, revision: a.revision })),
    rejectedParaphrases: paraphrases.map((p) => ({ id: p.id, cardId: p.cardId, authorId: p.authorId, text: p.text, reason: p.reason })),
    divergences: divergences.map((d) => ({
      id: d.id, agendaId: d.agendaId, category: d.category, route: d.route, summary: d.summary, participantIds: d.participantIds,
      citations: d.citations.map((r) => ({ type: r.type, id: r.id, revision: r.revision })),
      inform: d.inform ? { fromId: d.inform.fromId, toIds: d.inform.toIds, what: d.inform.what } : null,
    })),
  };
}

/** extract만 본인 작업물을 읽는다. 남의 작업물은 있는지조차 알리지 않는다. */
function buildPrivateExtractInput(db: Db, meetingId: Id, actorId: Id, artifactIds: Id[]): ExtractInput {
  const meeting = get(db, "meetings", { id: meetingId });
  if (!meeting) throw notFound("회의");
  const me = get(db, "participants", { id: actorId });
  if (!me || me.removedAt || me.meetingId !== meetingId) throw forbidden("이 링크는 더 이상 유효하지 않습니다.");
  const artifacts = artifactIds.map((id) => {
    const a = get(db, "artifacts", { id });
    if (!a || a.participantId !== actorId) throw notFound("작업물");
    return a;
  });
  const agenda = list(db, "agenda", { meetingId }, "position");
  return buildExtractInput(meeting, agenda, { participantId: me.id, roleLabel: me.roleLabel }, artifacts);
}

/** DB에서 단계 입력을 조립한다(읽기만). */
export function buildInput(db: Db, meetingId: Id, actorId: Id, request: RunRequest): StageInput {
  switch (request.stage) {
    case "extract":
      return { stage: "extract", input: buildPrivateExtractInput(db, meetingId, actorId, request.artifactIds) };
    case "cases":
      return { stage: "cases", input: buildCasesInput(loadSharedSnapshot(db, meetingId), request.agendaId) };
    case "compare":
      return { stage: "compare", input: buildCompareInput(loadSharedSnapshot(db, meetingId), request.agendaId) };
    case "decision-draft":
      return { stage: "decision-draft", input: buildDecisionDraftInput(loadSharedSnapshot(db, meetingId), request.agendaId) };
  }
}

export function hashInput(si: StageInput): string {
  return createHash("sha256").update(JSON.stringify(si.input), "utf8").digest("hex");
}

export function promptFor(si: StageInput): { system: string; user: string } {
  switch (si.stage) {
    case "extract": return extractPrompt(si.input);
    case "cases": return casesPrompt(si.input);
    case "compare": return comparePrompt(si.input);
    case "decision-draft": return decisionDraftPrompt(si.input);
  }
}

const fmt = (n: number) => n.toLocaleString("en-US");

/** 넘으면 조용히 자르지 않고 invalid. extract면 뺄 작업물을 큰 것부터 알려 준다. */
function checkSize(si: StageInput): void {
  const p = promptFor(si);
  const total = p.system.length + p.user.length;
  const limit = AI_LIMITS.extractMaxChars;
  if (total <= limit) return;
  if (si.stage === "extract") {
    const sorted = [...si.input.artifacts].map((a) => ({ a, len: artifactPromptLength(a) })).sort((x, y) => y.len - x.len);
    let over = total - limit;
    const remove: string[] = [];
    for (const { a, len } of sorted) {
      if (over <= 0) break;
      remove.push(`${a.name}(${fmt(len)}자)`);
      over -= len;
    }
    throw invalid(`AI 입력이 ${fmt(limit)}자를 넘습니다(${fmt(total)}자). 다음 작업물을 빼고 다시 시도하세요: ${remove.join(", ")}`);
  }
  throw invalid(`AI 입력이 ${fmt(limit)}자를 넘습니다(${fmt(total)}자). 이 단계에 들어갈 공유 카드·답이 너무 많습니다.`);
}

// ── 권한·조건 ──────────────────────────────────────────────

function loadAgenda(ctx: Ctx, actor: Actor, agendaId: Id) {
  const agenda = get(ctx.db, "agenda", { id: agendaId });
  if (!agenda || agenda.meetingId !== actor.meetingId) throw notFound("안건");
  return agenda;
}

function hasOpenDecision(db: Db, agendaId: Id): boolean {
  return list(db, "decisions", { agendaId }).some((d) => d.status === "draft" || d.status === "approved");
}

function authorize(ctx: Ctx, actor: Actor, request: RunRequest): void {
  switch (request.stage) {
    case "extract": {
      if (request.artifactIds.length === 0) throw invalid("입장 후보를 뽑을 작업물을 하나 이상 고르세요.");
      if (new Set(request.artifactIds).size !== request.artifactIds.length) throw invalid("같은 작업물이 두 번 들어 있습니다.");
      for (const id of request.artifactIds) {
        const a = get(ctx.db, "artifacts", { id });
        if (!a || a.participantId !== actor.participantId) throw notFound("작업물");
        // 제출 때 원문을 지운 작업물은 다시 읽을 것이 없다.
        if (a.purgedAt !== null) throw invalid(`"${a.name}"의 원문은 제출할 때 지웠습니다. 다시 뽑으려면 파일을 다시 올리세요.`);
      }
      return;
    }
    case "cases":
      if (!actor.isOrganizer) throw forbidden("회의를 연 사람만 할 수 있습니다.");
      loadAgenda(ctx, actor, request.agendaId);
      return;
    case "compare":
      if (!actor.isOrganizer) throw forbidden("회의를 연 사람만 할 수 있습니다.");
      if (request.agendaId !== null) loadAgenda(ctx, actor, request.agendaId);
      return;
    case "decision-draft": {
      const agenda = loadAgenda(ctx, actor, request.agendaId);
      if (!agenda.ownerId) throw invalid("결정권자가 없는 안건은 결정을 쓸 수 없습니다. 여는 사람이 결정권자를 정하면 풀립니다.");
      if (agenda.ownerId !== actor.participantId) throw forbidden("이 안건의 결정권자만 AI 초안을 요청할 수 있습니다.");
      if (hasOpenDecision(ctx.db, agenda.id)) throw invalid("이미 작성 중이거나 승인된 결정이 있습니다. 그 결정을 고치세요.");
      return;
    }
  }
}

function checkPreconditions(si: StageInput): void {
  switch (si.stage) {
    case "extract":
      if (si.input.artifacts.length === 0) throw invalid("입장 후보를 뽑을 작업물이 없습니다.");
      return;
    case "cases":
      if (si.input.participants.length === 0) throw invalid("이 안건에 공유된 입장 카드가 없어 사례를 만들 수 없습니다. 참석자가 입장을 제출한 뒤 다시 시도하세요.");
      return;
    case "compare":
      if (si.input.scope === "agenda" && si.input.cases.length === 0) throw invalid("이 안건에 공개된 사례가 없습니다. 사례를 공개한 뒤 비교하세요.");
      if (si.input.scope === "goal" && si.input.participants.length < 2) throw invalid("목적 이해 카드를 낸 참석자가 2명 이상이어야 목적을 비교할 수 있습니다.");
      return;
    case "decision-draft":
      if (si.input.divergences.length === 0) throw invalid("이 안건에 수락된 갈린 지점이 없어 AI 초안을 만들 수 없습니다. 결정문을 직접 쓰세요.");
      return;
  }
}

function checkRateLimit(ctx: Ctx, actor: Actor, now: string): void {
  const since = new Date(Date.parse(now) - 60 * 60 * 1000).toISOString();
  const recent = query(ctx.db, "aiRuns", `"actorId" = ? AND "startedAt" > ?`, [actor.participantId, since]).length;
  if (recent >= AI_LIMITS.callsPerParticipantPerHour) {
    throw new DomainError("rate_limited", `AI 실행은 한 사람당 1시간에 ${AI_LIMITS.callsPerParticipantPerHour}회까지입니다. 잠시 뒤 다시 시도하세요.`);
  }
  const meetingRecent = query(ctx.db, "aiRuns", `"meetingId" = ? AND "startedAt" > ?`, [actor.meetingId, since]).length;
  if (meetingRecent >= AI_COST_LIMITS.runsPerMeetingPerHour) {
    throw new DomainError("rate_limited", `AI 실행은 한 회의에서 1시간에 ${AI_COST_LIMITS.runsPerMeetingPerHour}회까지입니다. 잠시 뒤 다시 시도하세요.`);
  }
  const serverRecent = query(ctx.db, "aiRuns", `"startedAt" > ?`, [since]).length;
  if (serverRecent >= AI_COST_LIMITS.runsPerServerPerHour) {
    throw new DomainError("rate_limited", `이 서버의 AI 실행은 1시간에 ${AI_COST_LIMITS.runsPerServerPerHour}회까지입니다. 잠시 뒤 다시 시도하세요.`);
  }
  const active = query(ctx.db, "aiRuns", `"meetingId" = ? AND "status" IN ('queued', 'running')`, [actor.meetingId]).length;
  if (active >= AI_LIMITS.concurrentPerMeeting) {
    throw new DomainError("rate_limited", `이 회의에서 동시에 돌릴 수 있는 AI 실행은 ${AI_LIMITS.concurrentPerMeeting}개입니다. 진행 중인 실행이 끝난 뒤 다시 시도하세요.`);
  }
}

/**
 * 트랜잭션 안에서 부른다. 권한·입력 크기·호출 한도를 검사하고, 설정에서 모델·강도를 골라
 * aiRuns 행(status "queued", inputHash)을 만든 뒤 runId를 돌려준다. 실패하면 DomainError를 던진다.
 * 처리기는 { result: { runId }, afterCommit: [() => ctx.ai.start(runId)] }를 돌려준다.
 */
/** 같은 회의·단계·대상(extract는 행위자)의 queued/running 실행이 있으면 새로 만들지 않는다. */
function checkDuplicate(ctx: Ctx, actor: Actor, request: RunRequest): void {
  const same = request.stage === "extract"
    ? query(ctx.db, "aiRuns", `"meetingId" = ? AND "stage" = ? AND "actorId" = ? AND "status" IN ('queued', 'running')`, [actor.meetingId, request.stage, actor.participantId])
    : query(ctx.db, "aiRuns", `"meetingId" = ? AND "stage" = ? AND "targetId" IS ? AND "status" IN ('queued', 'running')`, [actor.meetingId, request.stage, request.agendaId]);
  if (same.length > 0) throw invalid("같은 실행이 진행 중입니다. 끝난 뒤 다시 시도하세요.");
}

export function createRun(ctx: Ctx, actor: Actor, request: RunRequest): Id {
  authorize(ctx, actor, request);
  checkDuplicate(ctx, actor, request);
  const now = ctx.now();
  checkRateLimit(ctx, actor, now);
  const si = buildInput(ctx.db, actor.meetingId, actor.participantId, request);
  checkPreconditions(si);
  checkSize(si);
  const setting = getStageSetting(ctx.db, request.stage);
  const runId = ctx.newId("run");
  const privateTo = request.stage === "extract" ? actor.participantId : null;
  insert(ctx.db, "aiRuns", {
    id: runId, meetingId: actor.meetingId, stage: request.stage,
    targetId: request.stage === "extract" ? null : request.agendaId,
    model: setting.model, effort: setting.effort, status: "queued", error: null,
    actorId: actor.participantId, privateTo, inputHash: hashInput(si), request: { ...request }, staleInput: false,
    created: 0, dropped: 0, skipped: 0, usage: null, startedAt: now, finishedAt: null,
  });
  emit(ctx, {
    meetingId: actor.meetingId, actorId: actor.participantId, type: "ai.queued", targetType: "aiRun", targetId: runId,
    payload: { stage: request.stage }, privateTo,
  });
  return runId;
}

// ── 실행 ──────────────────────────────────────────────────

export async function runStage(transport: AiTransport, setting: { model: string; effort: AiRun["effort"] }, si: StageInput, options: StageOptions = {}): Promise<{ result: StageOutput; dropped: number; usage: AiUsage | null; model: string; calls: number }> {
  const meta = (r: { dropped: number; usage: AiUsage | null; model: string; calls: number }) => ({ dropped: r.dropped, usage: r.usage, model: r.model, calls: r.calls });
  switch (si.stage) {
    case "extract": {
      const r = await runExtract(transport, setting, si.input, options);
      return { result: { stage: "extract", output: r.output }, ...meta(r) };
    }
    case "cases": {
      const r = await runCases(transport, setting, si.input, options);
      return { result: { stage: "cases", output: r.output }, ...meta(r) };
    }
    case "compare": {
      const r = await runCompare(transport, setting, si.input, options);
      return { result: { stage: "compare", output: r.output }, ...meta(r) };
    }
    case "decision-draft": {
      const r = await runDecisionDraft(transport, setting, si.input, options);
      return { result: { stage: "decision-draft", output: r.output }, ...meta(r) };
    }
  }
}

function loadRequest(db: Db, run: AiRun): RunRequest {
  const request = get(db, "aiRuns", { id: run.id })?.request as RunRequest | undefined;
  if (!request || request.stage !== run.stage) throw new DomainError("internal", "AI 실행 요청 기록을 찾지 못했습니다.");
  return request;
}

/**
 * 인용이 지금 DB에서도 그대로인지. 실행 중에 카드가 고쳐지거나 철회되고, 답이 바뀌면 false.
 * 카드 수정 연쇄는 커밋된 분류 항목만 표시하므로, 실행 중에 바뀐 근거는 저장할 때 여기서 잡는다.
 */
function citationCurrent(db: Db, meetingId: Id, ref: { type: string; id: Id; revision: number }): boolean {
  if (ref.type === "card") {
    const card = get(db, "cards", { id: ref.id });
    return Boolean(card && card.meetingId === meetingId && card.status === "shared" && card.revision === ref.revision);
  }
  if (ref.type === "answer") {
    const answer = get(db, "answers", { id: ref.id });
    const c = answer ? get(db, "cases", { id: answer.caseId }) : null;
    return Boolean(answer && c && c.meetingId === meetingId && c.status === "revealed" && answer.revision === ref.revision);
  }
  const para = get(db, "paraphrases", { id: ref.id });
  return Boolean(para && para.meetingId === meetingId && ref.revision === 1 && (para.status === "confirmed" || para.status === "rejected"));
}

/** 결과 행 저장. 저장한 수와 건너뛴 수(같은 문장 후보)를 돌려준다. */
function saveRows(ctx: Ctx, run: AiRun, result: StageOutput, staleInput: boolean): { created: number; skipped: number } {
  const at = ctx.now();
  switch (result.stage) {
    case "extract": {
      // 이미 있는 후보(제외한 것 포함)와 같은 문장, 같은 배치 안의 같은 문장은 다시 만들지 않는다.
      const seen = new Set(list(ctx.db, "candidates", { participantId: run.actorId }).map((c) => normalizeText(c.text)));
      let created = 0;
      let skipped = 0;
      for (const c of result.output) {
        const key = normalizeText(c.text);
        if (seen.has(key)) {
          skipped++;
          continue;
        }
        seen.add(key);
        insert(ctx.db, "candidates", {
          id: ctx.newId("candidate"), participantId: run.actorId, agendaId: c.agendaId, kind: c.kind, text: c.text,
          evidence: c.evidence, needsConfirmation: c.needsConfirmation, status: "pending", aiRunId: run.id, createdAt: at,
        });
        created++;
      }
      return { created, skipped };
    }
    case "cases":
      for (const c of result.output) {
        insert(ctx.db, "cases", {
          id: ctx.newId("case"), meetingId: run.meetingId, agendaId: c.agendaId, scenario: c.scenario, question: c.question,
          rationale: c.rationale, predicted: c.predicted, discriminating: c.discriminating, origin: "ai", aiRunId: run.id,
          revision: 1, status: "draft", outcome: null, answerTargets: [], revealedAt: null, missingAtReveal: [], createdAt: at,
        });
      }
      return { created: result.output.length, skipped: 0 };
    case "compare":
      for (const d of result.output) {
        const evidenceChanged = d.citations.some((ref) => !citationCurrent(ctx.db, run.meetingId, ref));
        insert(ctx.db, "divergences", {
          id: ctx.newId("divergence"), meetingId: run.meetingId, agendaId: d.agendaId, caseIds: d.caseIds, category: d.category,
          summary: d.summary, participantIds: d.participantIds, citations: d.citations, route: d.route, inform: d.inform,
          origin: "ai", aiRunId: run.id, status: "candidate", declineReason: null, mergedInto: null, evidenceChanged,
          createdAt: at, triagedBy: null, triagedAt: null,
        });
      }
      return { created: result.output.length, skipped: 0 };
    case "decision-draft": {
      const d = result.output;
      const agenda = get(ctx.db, "agenda", { id: d.agendaId });
      if (!agenda || agenda.ownerId !== run.actorId) throw invalid("실행 중 결정권자가 바뀌어 초안을 저장하지 않았습니다.");
      if (hasOpenDecision(ctx.db, d.agendaId)) throw invalid("이미 작성 중인 결정이 있습니다");
      // 실행 중 입력이 바뀌었거나 연결한 갈린 지점의 근거가 바뀌었으면 승인 전에 다시 확인하게 한다.
      const evidenceChanged = staleInput || d.divergenceIds.some((id) => get(ctx.db, "divergences", { id })?.evidenceChanged === true);
      insert(ctx.db, "decisions", {
        id: ctx.newId("decision"), meetingId: run.meetingId, agendaId: d.agendaId, divergenceIds: d.divergenceIds,
        ownerId: run.actorId, statement: d.statement, rationale: d.rationale, dissent: d.dissent,
        consequences: d.consequences, confirmation: d.confirmation, reviewAt: null, appliesWhen: null, supersedes: null,
        origin: "ai-draft", aiRunId: run.id, revision: 1, status: "draft", evidenceChanged,
        approvedRevision: null, approvedAt: null, precedentId: null, createdAt: at, updatedAt: at,
      });
      return { created: 1, skipped: 0 };
    }
  }
}

/**
 * aiRuns.error와 ai.failed 이벤트에 남길 문장. 공유 실행(privateTo null)은 모델 원응답·게이트웨이 본문이 섞일 수 있는
 * 자세한 문장 대신 분류 문장만 쓴다. 본인 전용(extract)은 자세한 문장을 그대로 둔다.
 */
function failureMessage(run: AiRun, error: unknown): string {
  if (!(error instanceof DomainError)) return "AI 실행 중 내부 오류가 났습니다.";
  if (!(error instanceof AiStageError) || run.privateTo !== null) return error.message;
  switch (error.kind) {
    case "format": return `모델 응답 형식 오류: 두 번 모두 검증을 통과하지 못했습니다(${run.model}).`;
    case "http": return `게이트웨이 HTTP ${error.status ?? "오류"}: 게이트웨이가 요청을 처리하지 못했습니다.`;
    case "timeout": return "시간 초과: 모델 응답이 제한 시간 안에 끝나지 않았습니다.";
    case "stream": return "스트림 끊김: 모델 응답이 두 번 모두 중간에 끊겼습니다.";
    case "model": return "모델 호출 실패: 게이트웨이가 모델 실패를 알렸습니다.";
    case "network": return "게이트웨이 연결 실패: 네트워크와 게이트웨이 주소를 확인하세요.";
    case "cancel": return "모델 호출이 취소되었습니다.";
    case "config": return error.message; // 키 없음·모르는 모델: 우리가 만든 문장이라 원응답이 없다
  }
}

async function execute(ctx: Ctx, runId: Id, transport: AiTransport): Promise<void> {
  const run = transaction(ctx.db, () => {
    const row = get(ctx.db, "aiRuns", { id: runId });
    if (!row || row.status !== "queued") return null;
    update(ctx.db, "aiRuns", { id: runId }, { status: "running" });
    return row;
  });
  if (!run) return;
  let usage: AiUsage | null = null;
  try {
    const request = loadRequest(ctx.db, run);
    const si = buildInput(ctx.db, run.meetingId, run.actorId, request);
    const staleAtStart = hashInput(si) !== run.inputHash;
    const out = await runStage(transport, { model: run.model, effort: run.effort }, si);
    usage = out.usage;
    transaction(ctx.db, () => {
      const me = get(ctx.db, "participants", { id: run.actorId });
      if (!me || me.removedAt) throw invalid("요청한 참석자가 회의에서 빠져 결과를 저장하지 않았습니다.");
      let latest: StageInput;
      try {
        latest = buildInput(ctx.db, run.meetingId, run.actorId, request);
      } catch (error) {
        const why = error instanceof DomainError ? error.message : "입력을 다시 읽지 못했습니다.";
        throw invalid(`실행 중 입력이 바뀌어 결과를 저장하지 못했습니다: ${why}`);
      }
      const staleInput = staleAtStart || hashInput(latest) !== run.inputHash;
      const { created, skipped } = saveRows(ctx, run, out.result, staleInput);
      update(ctx.db, "aiRuns", { id: run.id }, { status: "succeeded", error: null, staleInput, created, dropped: out.dropped, skipped, usage, finishedAt: ctx.now() });
      emit(ctx, {
        meetingId: run.meetingId, actorId: null, type: "ai.succeeded", targetType: "aiRun", targetId: run.id,
        payload: { stage: run.stage, created, dropped: out.dropped, skipped, staleInput, model: out.model, calls: out.calls, promptVersion: PROMPT_VERSION[run.stage as AiStage] },
        privateTo: run.privateTo,
      });
    });
  } catch (error) {
    if (error instanceof AiStageError) usage = addUsage(usage, error.usage);
    const message = failureMessage(run, error);
    if (!(error instanceof DomainError)) console.error(`[ai] ${run.id} 내부 오류: ${error instanceof Error ? error.name : typeof error}`);
    else if (error instanceof AiStageError && run.privateTo === null) {
      // 공유 실행 화면에는 분류 문장만 보인다. 자세한 문장은 서버 콘솔에만(키 가림).
      console.error(`[ai] ${run.id} ${run.stage} 실패(${error.kind}): ${redact(error.message).slice(0, 500)}`);
    }
    const calls = error instanceof AiStageError ? error.calls : null;
    try {
      transaction(ctx.db, () => {
        update(ctx.db, "aiRuns", { id: run.id }, { status: "failed", error: message, usage, finishedAt: ctx.now() });
        emit(ctx, {
          meetingId: run.meetingId, actorId: null, type: "ai.failed", targetType: "aiRun", targetId: run.id,
          payload: { stage: run.stage, error: message, calls }, privateTo: run.privateTo,
        });
      });
    } catch {
      console.error(`[ai] ${run.id} 실패 기록을 남기지 못함`);
    }
  }
}

/** 실제 실행기를 만든다. getCtx는 실행 시점의 Ctx(같은 DB)를 준다. transport는 테스트가 주입한다. */
export function createAiRunner(deps: { getCtx: () => Ctx; transport?: AiTransport }): AiRunner {
  const pending = new Set<Promise<void>>();
  return {
    start(runId: Id) {
      // 호출자의 트랜잭션·스택 밖에서 시작한다.
      const p: Promise<void> = Promise.resolve()
        .then(() => execute(deps.getCtx(), runId, deps.transport ?? createDefaultTransport()))
        .catch(() => console.error(`[ai] ${runId} 실행기를 시작하지 못함`))
        .finally(() => pending.delete(p));
      pending.add(p);
    },
    async drain() {
      while (pending.size) await Promise.all([...pending]);
    },
  };
}
