// AI 실행 큐. 담당: AI 에이전트. 명세: docs/spec/ai.md, docs/spec/architecture.md
import { createHash } from "node:crypto";
import { emit, type Actor, type AiAbortReason, type AiRunner, type Ctx } from "@/server/context";
import type { AiRun, AiStage, Id } from "@/domain/types";
import type { Command } from "@/domain/commands";
import { DomainError, forbidden, invalid, notFound } from "@/domain/errors";
import type { Db } from "@/server/db";
import { transaction } from "@/server/db";
import { get, insert, list, query, update } from "@/server/repo";
import { contentTargetIds, overlappingLive } from "@/server/decision-targets";
import { getPlan, getStageSetting } from "@/server/settings";
import { meetingChars, monthChars } from "@/server/usage";
import { judgeUsage, modelUsageWeight, weightedChars, type UsageEstimate } from "@/domain/plan";
import { AI_LIMITS } from "@/server/limits";
import { createDefaultTransport, type AiTransport, type AiUsage } from "./transport";
import { AI_BUSY_MESSAGE, AI_FAILURE_MESSAGES, describeAiFailure, failureLogTag, isRetryable } from "./failure";
import { DEMO_REPLAY_MODEL, DemoReplayTransport } from "./demo-replay";
import { DEMO_MEETING_IDS_SQL, DEMO_NOT_PREPARED_MESSAGE, DEMO_REPLAYABLE_STAGES, DEMO_UNSUPPORTED_MESSAGE, getDemoMarker, isDemoMeeting } from "@/server/demo/marker";
import { PROMPT_VERSION } from "./prompts";
import { extractPrompt, artifactPromptLength } from "./prompts/extract";
import { casesPrompt } from "./prompts/cases";
import { comparePrompt } from "./prompts/compare";
import { decisionDraftPrompt } from "./prompts/decision-draft";
import { compressPrompt } from "./prompts/compress";
import { alignPrompt } from "./prompts/align";
import { buildExtractInput, runExtract, type ExtractInput, type ExtractedCandidate } from "./stages/extract";
import { buildCasesInput, runCases, type CasesInput, type DraftCase } from "./stages/cases";
import { buildCompareInput, runCompare, type CompareInput, type DivergenceCandidate } from "./stages/compare";
import { buildDecisionDraftInput, runDecisionDraft, type DecisionDraftInput, type DraftDecision } from "./stages/decision-draft";
import { alignMode, missingSubmitters } from "@/domain/align-mode";
import { runCompress, type CompressInput, type CompressedStance } from "./stages/compress";
import { buildAlignInput, runAlign, type AlignInput, type Alignment } from "./stages/align";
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
  | { stage: "decision-draft"; agendaId: Id; divergenceIds?: Id[] }
  | { stage: "compress"; agendaId: Id }
  | { stage: "align"; agendaId: Id; force?: boolean };

export type StageInput =
  | { stage: "extract"; input: ExtractInput }
  | { stage: "cases"; input: CasesInput }
  | { stage: "compare"; input: CompareInput }
  | { stage: "decision-draft"; input: DecisionDraftInput }
  | { stage: "compress"; input: CompressInput }
  | { stage: "align"; input: AlignInput };

export type StageOutput =
  | { stage: "extract"; output: ExtractedCandidate[] }
  | { stage: "cases"; output: DraftCase[] }
  | { stage: "compare"; output: DivergenceCandidate[] }
  | { stage: "decision-draft"; output: DraftDecision }
  | { stage: "compress"; output: CompressedStance }
  | { stage: "align"; output: Alignment[] };

/**
 * 만든 순서. 한 AI 실행이 만든 행은 createdAt이 같고 id는 무작위라, 같은 시각끼리는 넣은 순서(rowid)로 정한다.
 * 그래야 같은 DB에서 단계 입력 순서가 언제나 같고, 화면(view.ts, rowid 순)과도 맞는다.
 */
const CREATED_ORDER = `ORDER BY "createdAt", rowid`;

// ── 입력 조립 ──────────────────────────────────────────────

/**
 * 공유 단계(cases·compare·decision-draft)가 읽는 전부. shared 카드, 공개 사례·답, 현재 카드 revision의 거절된 바꿔 말하기,
 * accepted 갈린 지점만 읽는다. artifacts·candidates 테이블은 읽지 않는다. 필드는 하나씩 골라 담는다.
 */
export function loadSharedSnapshot(db: Db, meetingId: Id): SharedSnapshot {
  const meeting = get(db, "meetings", { id: meetingId });
  if (!meeting) throw notFound("회의");
  const agenda = list(db, "agenda", { meetingId }, "position");
  const participants = query(db, "participants", `"meetingId" = ? AND "removedAt" IS NULL`, [meetingId], CREATED_ORDER);
  const pids = new Set(participants.map((p) => p.id));
  const cards = query(db, "cards", `"meetingId" = ? AND "status" = 'shared'`, [meetingId], CREATED_ORDER).filter((c) => pids.has(c.participantId));
  const cardRevision = new Map(cards.map((c) => [c.id, c.revision]));
  const cases = query(db, "cases", `"meetingId" = ? AND "status" = 'revealed'`, [meetingId], CREATED_ORDER);
  // 답은 사례 순서대로, 한 사례 안에서는 낸 시각·넣은 순서대로.
  const answers = cases
    .flatMap((c) => query(db, "answers", `"caseId" = ?`, [c.id], `ORDER BY "submittedAt", rowid`))
    .filter((a) => pids.has(a.participantId));
  // 거절은 그때의 카드 판에 묶인다. 카드가 고쳐진 뒤의 옛 판 거절은 넣지 않는다(domain.md 바꿔 말하기).
  const paraphrases = query(db, "paraphrases", `"meetingId" = ? AND "status" = 'rejected'`, [meetingId], CREATED_ORDER)
    .filter((p) => pids.has(p.authorId) && cardRevision.get(p.cardId) === p.cardRevision);
  const divergences = query(db, "divergences", `"meetingId" = ? AND "status" = 'accepted'`, [meetingId], CREATED_ORDER);
  const alignments = query(db, "alignments", `"meetingId" = ? AND "status" = 'accepted'`, [meetingId], CREATED_ORDER)
    .filter((a) => !a.evidenceChanged);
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
    alignments: alignments.map((a) => ({
      id: a.id, agendaId: a.agendaId, bucket: a.bucket, category: a.category, route: a.route, summary: a.summary, participantIds: a.participantIds,
      citations: a.citations.map((r) => ({ type: r.type, id: r.id, revision: r.revision })),
      inform: a.inform ? { fromId: a.inform.fromId, toIds: a.inform.toIds, what: a.inform.what } : null,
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
      return { stage: "decision-draft", input: buildDecisionDraftInput(loadSharedSnapshot(db, meetingId), request.agendaId, request.divergenceIds) };
    case "compress": {
      const meeting = get(db, "meetings", { id: meetingId });
      if (!meeting) throw notFound("회의");
      const me = get(db, "participants", { id: actorId });
      if (!me || me.removedAt || me.meetingId !== meetingId) throw forbidden("이 링크는 더 이상 유효하지 않습니다.");
      const agenda = get(db, "agenda", { id: request.agendaId });
      if (!agenda || agenda.meetingId !== meetingId) throw notFound("안건");
      // 재료는 그 안건에 이 참석자가 낸 답변과, 아직 파기되지 않은 붙여넣기다.
      const response = get(db, "responses", { agendaId: request.agendaId, participantId: actorId });
      const materials: { label: string; content: string }[] = [];
      if (response) {
        const content = response.blocker ? `${response.thought}\n\n막히는 점: ${response.blocker}` : response.thought;
        if (content.trim()) materials.push({ label: "내 답변", content });
      }
      const pastes = query(db, "pastes", `"agendaId" = ? AND "participantId" = ? AND "content" IS NOT NULL`, [request.agendaId, actorId], 'ORDER BY "createdAt"');
      for (const p of pastes) {
        if (p.content !== null) materials.push({ label: p.label, content: p.content });
      }
      const input: CompressInput = {
        agendaQuestion: agenda.question,
        purpose: { goal: meeting.goal, nonGoals: meeting.nonGoals, successCriteria: meeting.successCriteria },
        roleLabel: me.roleLabel,
        materials,
      };
      return { stage: "compress", input };
    }
    case "align":
      return { stage: "align", input: buildAlignInput(loadSharedSnapshot(db, meetingId), request.agendaId) };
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
    case "compress": return compressPrompt(si.input);
    case "align": return alignPrompt(si.input);
  }
}

const fmt = (n: number) => n.toLocaleString("en-US");

/** 처리량: 한 번 호출할 때 AI에 보내는 입력 글자 수(시스템 지시 + 사용자 입력). */
export function promptChars(si: StageInput): number {
  const p = promptFor(si);
  return p.system.length + p.user.length;
}

/** over자 이상을 줄이려면 뺄 작업물(큰 것부터). extract가 아니면 null. */
function removeHint(si: StageInput, over: number): string | null {
  if (si.stage !== "extract") return null;
  const sorted = [...si.input.artifacts].map((a) => ({ a, len: artifactPromptLength(a) })).sort((x, y) => y.len - x.len);
  const remove: string[] = [];
  for (const { a, len } of sorted) {
    if (over <= 0) break;
    remove.push(`${a.name}(${fmt(len)}자)`);
    over -= len;
  }
  return `다음 작업물을 빼고 다시 시도하세요: ${remove.join(", ")}`;
}

/** 넘으면 조용히 자르지 않고 invalid. extract면 뺄 작업물을 큰 것부터 알려 준다. */
function checkSize(si: StageInput, total: number): void {
  const limit = AI_LIMITS.extractMaxChars;
  if (total <= limit) return;
  const hint = removeHint(si, total - limit) ?? "이 단계에 들어갈 공유 카드·답이 너무 많습니다.";
  throw invalid(`AI 입력이 ${fmt(limit)}자를 넘습니다(${fmt(total)}자). ${hint}`);
}

/** 요금제 처리량 판정(회의당 한도, free 월 한도). 모델별 가중치(Opus 2x 등)를 반영한다. */
function judge(ctx: Ctx, meetingId: Id, si: StageInput, rawChars: number, model: string): UsageEstimate {
  const runChars = weightedChars(rawChars, model);
  const weight = modelUsageWeight(model);
  return judgeUsage(
    getPlan(ctx.db),
    { runChars, meetingChars: meetingChars(ctx.db, meetingId), monthChars: monthChars(ctx.db, ctx.now()) },
    (over) => removeHint(si, Math.ceil(over / weight)),
  );
}

// ── 권한·조건 ──────────────────────────────────────────────

function loadAgenda(ctx: Ctx, actor: Actor, agendaId: Id) {
  const agenda = get(ctx.db, "agenda", { id: agendaId });
  if (!agenda || agenda.meetingId !== actor.meetingId) throw notFound("안건");
  return agenda;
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
      // 어떤 항목을 결정할지는 draft-decision 명령이 정해 request에 담는다. 담지 않은 요청은 이 안건의 내용 결정 항목 전부로 본다.
      const targets = request.divergenceIds ?? contentTargetIds(ctx.db, actor.meetingId, agenda.id);
      if (targets.length > 0 && overlappingLive(ctx.db, actor.meetingId, agenda.id, targets, null).length > 0) throw invalid("같은 갈린 지점에 이미 작성 중이거나 승인된 결정이 있습니다. 그 결정을 고치세요.");
      return;
    }
    case "compress": {
      loadAgenda(ctx, actor, request.agendaId);
      const response = get(ctx.db, "responses", { agendaId: request.agendaId, participantId: actor.participantId });
      if (!response || response.state === "submitted") throw invalid("제출 전 저장한 답변만 압축할 수 있습니다.");
      return;
    }
    case "align":
      // 여는 사람만.
      if (!actor.isOrganizer) throw forbidden("회의를 연 사람만 할 수 있습니다.");
      loadAgenda(ctx, actor, request.agendaId);
      return;
  }
}

/**
 * 안건 하나의 참여율을 세어 정렬 모드를 정한다. 아키텍처.md 4.1.
 * 제출자: 그 안건 답변을 제출(responses state "submitted")했거나, 일괄 제출(submissions.submittedAt)을 마치고
 * 그 안건에 shared 카드가 있는 참석자. 카드 경로(submit-stance)는 responses를 만들지 않지만 그 카드는 정렬 입력에 들어간다.
 * 삭제된 참석자는 분모에서 뺀다.
 */
function agendaAlignMode(ctx: Ctx, meetingId: Id, agendaId: Id, forced = false) {
  const participants = list(ctx.db, "participants", { meetingId, removedAt: null });
  const active = new Set(participants.map((p) => p.id));
  const responded = list(ctx.db, "responses", { agendaId, state: "submitted" }).map((r) => r.participantId);
  const carded = list(ctx.db, "cards", { agendaId, status: "shared" }).map((c) => c.participantId)
    .filter((pid) => Boolean(get(ctx.db, "submissions", { participantId: pid })?.submittedAt));
  const submitterIds = [...new Set([...responded, ...carded])].filter((id) => active.has(id));
  const result = alignMode({ participantCount: participants.length, submitterCount: submitterIds.length, forced });
  return { ...result, missing: missingSubmitters(participants.map((p) => ({ id: p.id, name: p.name })), submitterIds) };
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
      if (si.input.divergences.length === 0) throw invalid("이 안건에 결정할 내용 항목이 없어 AI 초안을 만들 수 없습니다. 결정문을 직접 쓰세요.");
      return;
    case "compress":
      if (si.input.materials.length === 0) throw invalid("이 안건에 쓴 답변이나 붙여넣은 자료가 없어 압축할 수 없습니다.");
      return;
    case "align":
      if (si.input.participants.length === 0) throw invalid("이 안건에 제출된 답변이 없어 정렬할 수 없습니다.");
      return;
  }
}

/**
 * demo: 체험 회의. 재생은 실제 AI를 부르지 않으므로 서버 전체 한도(시간당 수·동시 실행 수)에 세지 않고 그 한도에 막히지도 않는다.
 * 참석자·회의 단위 한도(시간당 수, 회의당 동시 4개)는 체험 회의에도 그대로 건다.
 */
function checkRateLimit(ctx: Ctx, actor: Actor, now: string, demo = false): void {
  const since = new Date(Date.parse(now) - 60 * 60 * 1000).toISOString();
  const recent = query(ctx.db, "aiRuns", `"actorId" = ? AND "startedAt" > ?`, [actor.participantId, since]).length;
  if (recent >= AI_LIMITS.callsPerParticipantPerHour) {
    throw new DomainError("rate_limited", `AI 실행은 한 사람당 1시간에 ${AI_LIMITS.callsPerParticipantPerHour}회까지입니다. 잠시 뒤 다시 시도하세요.`);
  }
  const meetingRecent = query(ctx.db, "aiRuns", `"meetingId" = ? AND "startedAt" > ?`, [actor.meetingId, since]).length;
  if (meetingRecent >= AI_COST_LIMITS.runsPerMeetingPerHour) {
    throw new DomainError("rate_limited", `AI 실행은 한 회의에서 1시간에 ${AI_COST_LIMITS.runsPerMeetingPerHour}회까지입니다. 잠시 뒤 다시 시도하세요.`);
  }
  if (!demo) {
    const draftRecent = (ctx.db.prepare("SELECT COUNT(*) AS n FROM meetingDraftRuns WHERE startedAt > ?").get(since) as { n: number }).n;
    // 체험 회의의 재생 실행은 실제 AI 호출이 아니므로 서버 전체 비용 한도에 세지 않는다.
    const serverRecent = query(ctx.db, "aiRuns", `"startedAt" > ? AND "meetingId" NOT IN (${DEMO_MEETING_IDS_SQL})`, [since]).length + draftRecent;
    if (serverRecent >= AI_COST_LIMITS.runsPerServerPerHour) {
      throw new DomainError("rate_limited", `이 서버의 AI 실행은 1시간에 ${AI_COST_LIMITS.runsPerServerPerHour}회까지입니다. 잠시 뒤 다시 시도하세요.`);
    }
  }
  const active = query(ctx.db, "aiRuns", `"meetingId" = ? AND "status" IN ('queued', 'running') AND "startedAt" > ?`, [actor.meetingId, activeSince(now)]).length;
  if (active >= AI_LIMITS.concurrentPerMeeting) {
    throw new DomainError("rate_limited", `이 회의에서 동시에 돌릴 수 있는 AI 실행은 ${AI_LIMITS.concurrentPerMeeting}개입니다. 진행 중인 실행이 끝난 뒤 다시 시도하세요.`);
  }
  if (!demo) assertServerCapacity(ctx, now);
}

/**
 * 동시 실행으로 세는 행의 시작 시각 하한. 이보다 오래 queued/running으로 남은 행은 끝나지 못하고 남은 행으로 보고 세지 않는다
 * (실행 하나는 형식 재시도까지 길어야 2 × 호출 제한 시간이다. AI_LIMITS.activeRunMaxAgeMs).
 */
export function activeSince(now: string): string {
  return new Date(Date.parse(now) - AI_LIMITS.activeRunMaxAgeMs).toISOString();
}

/**
 * 서버 전체에서 지금 실제 AI를 부르고 있거나 부를 실행: 체험이 아닌 회의의 queued/running 실행 + 진행 중인 회의 초안.
 * 시작한 지 AI_LIMITS.activeRunMaxAgeMs가 넘은 행은 세지 않는다. 같은 프로세스의 동기 트랜잭션 안에서 세고 바로 행을 넣으므로
 * 동시에 몰린 요청도 상한을 넘지 않는다.
 */
export function serverActiveSnapshot(ctx: Ctx, now: string = ctx.now()): { count: number; oldestStartedAt: string | null } {
  const since = activeSince(now);
  const runs = ctx.db.prepare(`SELECT COUNT(*) AS n, MIN(startedAt) AS oldest FROM aiRuns WHERE status IN ('queued', 'running') AND startedAt > ? AND meetingId NOT IN (${DEMO_MEETING_IDS_SQL})`)
    .get(since) as { n: number; oldest: string | null };
  const drafts = ctx.db.prepare("SELECT COUNT(*) AS n, MIN(startedAt) AS oldest FROM meetingDraftRuns WHERE status = 'running' AND startedAt > ?")
    .get(since) as { n: number; oldest: string | null };
  const oldest = [runs.oldest, drafts.oldest].filter((v): v is string => typeof v === "string").sort()[0] ?? null;
  return { count: runs.n + drafts.n, oldestStartedAt: oldest };
}

export function serverActiveAiCalls(ctx: Ctx, now: string = ctx.now()): number {
  return serverActiveSnapshot(ctx, now).count;
}

/**
 * 서버 전체 동시 실행 상한(AI_LIMITS.concurrentPerServer) 검사. 거절할 때 서버 로그 한 줄을 남긴다:
 * 점유 수와 가장 오래된 실행의 나이만(회의 내용·키 없음). 운영자가 남은 행 때문인지 알 수 있게 한다.
 */
export function assertServerCapacity(ctx: Ctx, now: string = ctx.now()): void {
  const { count, oldestStartedAt } = serverActiveSnapshot(ctx, now);
  if (count < AI_LIMITS.concurrentPerServer) return;
  const ageSec = oldestStartedAt ? Math.max(0, Math.round((Date.parse(now) - Date.parse(oldestStartedAt)) / 1000)) : null;
  console.warn(`[ai] 서버 동시 실행 상한 ${AI_LIMITS.concurrentPerServer}에 걸려 거절: 점유 ${count}, 가장 오래된 실행 ${ageSec === null ? "알 수 없음" : `${ageSec}초 전 시작`}`);
  throw new DomainError("rate_limited", AI_BUSY_MESSAGE);
}

/**
 * 이벤트 없이 실행 행만 failed로 닫는다(queued/running일 때만). 실행기 시작 실패·실패 기록 실패의 안전망이다.
 * 닫지도 못하면 로그만 남긴다. 그 행은 AI_LIMITS.activeRunMaxAgeMs 뒤 동시 실행 수에서 빠진다.
 */
function closeAsFailed(getCtx: () => Ctx, runId: Id, message: string): void {
  try {
    const ctx = getCtx();
    ctx.db.prepare("UPDATE aiRuns SET status = 'failed', error = ?, finishedAt = ? WHERE id = ? AND status IN ('queued', 'running')").run(message, ctx.now(), runId);
  } catch {
    console.error(`[ai] ${runId} 실행 행을 실패로 닫지 못함(${Math.round(AI_LIMITS.activeRunMaxAgeMs / 60000)}분 뒤 동시 실행 수에서 빠진다)`);
  }
}

/**
 * 트랜잭션 안에서 부른다. 권한·입력 크기·호출 한도를 검사하고, 설정에서 모델·강도를 골라
 * aiRuns 행(status "queued", inputHash)을 만든 뒤 runId를 돌려준다. 실패하면 DomainError를 던진다.
 * 처리기는 { result: { runId }, afterCommit: [() => ctx.ai.start(runId)] }를 돌려준다.
 */
/**
 * 같은 회의·단계·대상(extract·compress는 행위자)의 queued/running 실행이 있으면 새로 만들지 않는다.
 * 시작한 지 AI_LIMITS.activeRunMaxAgeMs가 넘은 행은 끝나지 못하고 남은 행이라 보지 않는다.
 */
function checkDuplicate(ctx: Ctx, actor: Actor, request: RunRequest): void {
  const live = `"status" IN ('queued', 'running') AND "startedAt" > ?`;
  const since = activeSince(ctx.now());
  let same: AiRun[];
  switch (request.stage) {
    case "extract":
      same = query(ctx.db, "aiRuns", `"meetingId" = ? AND "stage" = ? AND "actorId" = ? AND ${live}`, [actor.meetingId, request.stage, actor.participantId, since]);
      break;
    case "compress":
      // 본인 전용이면서 안건 하나씩이므로 행위자와 안건을 함께 본다.
      same = query(ctx.db, "aiRuns", `"meetingId" = ? AND "stage" = ? AND "actorId" = ? AND "targetId" IS ? AND ${live}`, [actor.meetingId, request.stage, actor.participantId, request.agendaId, since]);
      break;
    default:
      same = query(ctx.db, "aiRuns", `"meetingId" = ? AND "stage" = ? AND "targetId" IS ? AND ${live}`, [actor.meetingId, request.stage, request.agendaId, since]);
      break;
  }
  if (same.length > 0) throw invalid("같은 실행이 진행 중입니다. 끝난 뒤 다시 시도하세요.");
}

/** 실행 전 검사 공통(createRun·estimateRun). 입력과 처리량 판정을 돌려준다. */
function prepare(ctx: Ctx, actor: Actor, request: RunRequest): { si: StageInput; chars: number; setting: ReturnType<typeof getStageSetting>; estimate: UsageEstimate } {
  // 체험 회의: 재생할 결과가 있는 단계만 받는다. 실제 AI를 부르지 않으므로 처리량을 세지 않고 요금제 한도에 막히지 않는다.
  const demo = isDemoMeeting(ctx.db, actor.meetingId);
  if (demo) {
    if (!DEMO_REPLAYABLE_STAGES.has(request.stage)) throw invalid(DEMO_UNSUPPORTED_MESSAGE);
    // 재생할 결과는 체험 회의를 만들 때 준비한 안건에만 있다(방문자가 더한 안건은 없다). 목적 비교(agendaId null)는 된다.
    const agendaId = "agendaId" in request ? request.agendaId : null;
    if (agendaId !== null && !getDemoMarker(ctx.db, actor.meetingId)?.agendaIds.includes(agendaId)) throw invalid(DEMO_NOT_PREPARED_MESSAGE);
  }
  authorize(ctx, actor, request);
  checkDuplicate(ctx, actor, request);
  checkRateLimit(ctx, actor, ctx.now(), demo);
  // 정렬은 참여율이 모자라면 실행하지 않는다(아키텍처.md 4.1). 강제 실행은 여는 사람이 force: true로 넘긴다.
  if (request.stage === "align") {
    const mode = agendaAlignMode(ctx, actor.meetingId, request.agendaId, Boolean(request.force));
    if (!mode.canRun) throw invalid(mode.message ?? "지금은 정렬할 수 없습니다.");
  }
  const si = buildInput(ctx.db, actor.meetingId, actor.participantId, request);
  checkPreconditions(si);
  const chars = promptChars(si);
  checkSize(si, chars);
  if (demo) {
    const stage = getStageSetting(ctx.db, request.stage);
    const estimate = judgeUsage(getPlan(ctx.db), { runChars: 0, meetingChars: 0, monthChars: monthChars(ctx.db, ctx.now()) });
    return { si, chars: 0, setting: { ...stage, model: DEMO_REPLAY_MODEL }, estimate: { ...estimate, blocked: null } };
  }
  const setting = getStageSetting(ctx.db, request.stage);
  return { si, chars, setting, estimate: judge(ctx, actor.meetingId, si, chars, setting.model) };
}

/**
 * 실행 전 예상(POST /api/estimate). 실행하지 않고 처리량·남은 월 처리량·초과 요금을 계산한다.
 * 한도에 막히면 blocked에 실행 명령과 같은 문장을 담아 돌려준다(던지지 않는다). 다른 검사 실패는 던진다.
 * 재시도(형식 오류 때 1회)는 처리량을 더 쓸 수 있으므로 예상은 첫 호출 기준이다.
 */
export function estimateRun(ctx: Ctx, actor: Actor, request: RunRequest): UsageEstimate {
  return prepare(ctx, actor, request).estimate;
}

export function createRun(ctx: Ctx, actor: Actor, request: RunRequest): Id {
  const now = ctx.now();
  const { si, chars, setting, estimate } = prepare(ctx, actor, request);
  if (estimate.blocked) throw new DomainError(estimate.blocked.code, estimate.blocked.message);
  const runId = ctx.newId("run");
  const privateTo = request.stage === "extract" || request.stage === "compress" ? actor.participantId : null;
  insert(ctx.db, "aiRuns", {
    id: runId, meetingId: actor.meetingId, stage: request.stage,
    targetId: request.stage === "extract" ? null : request.agendaId,
    model: setting.model, effort: setting.effort, status: "queued", error: null,
    actorId: actor.participantId, privateTo, inputHash: hashInput(si), request: { ...request }, staleInput: false,
    created: 0, dropped: 0, skipped: 0, inputChars: chars, usage: null, startedAt: now, finishedAt: null,
  });
  emit(ctx, {
    meetingId: actor.meetingId, actorId: actor.participantId, type: "ai.queued", targetType: "aiRun", targetId: runId,
    payload: { stage: request.stage }, privateTo,
  });
  return runId;
}

// ── 실행 ──────────────────────────────────────────────────

export async function runStage(transport: AiTransport, setting: { model: string; effort: AiRun["effort"] }, si: StageInput, options: StageOptions = {}): Promise<{ result: StageOutput; dropped: number; usage: AiUsage | null; model: string; calls: number; note?: string | null }> {
  const meta = (r: { dropped: number; usage: AiUsage | null; model: string; calls: number; note?: string | null }) => ({ dropped: r.dropped, usage: r.usage, model: r.model, calls: r.calls, note: r.note });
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
    case "compress": {
      const r = await runCompress(transport, setting, si.input, options);
      return { result: { stage: "compress", output: r.output }, ...meta(r) };
    }
    case "align": {
      const r = await runAlign(transport, setting, si.input, options);
      return { result: { stage: "align", output: r.output }, ...meta(r) };
    }
  }
}

function loadRequest(db: Db, run: AiRun): RunRequest {
  const request = get(db, "aiRuns", { id: run.id })?.request as RunRequest | undefined;
  if (!request || request.stage !== run.stage) throw new DomainError("internal", "AI 실행 요청 기록을 찾지 못했습니다.");
  return request;
}

/**
 * 인용이 지금 DB에서도 그대로인지. 실행 중에 카드(바꿔 말하기면 그 대상 카드)가 고쳐지거나 철회되고, 답이 바뀌면 false.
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
  const target = para ? get(db, "cards", { id: para.cardId }) : null;
  return Boolean(para && target && para.meetingId === meetingId && ref.revision === 1 && (para.status === "confirmed" || para.status === "rejected")
    && target.status === "shared" && target.revision === para.cardRevision);
}

/** 결과 행 저장. 저장한 수와 건너뛴 수(같은 문장 후보·파기 후 역저장 방지)를 돌려준다. */
function saveRows(ctx: Ctx, run: AiRun, result: StageOutput, staleInput: boolean, note?: string | null, dropped = 0): { created: number; skipped: number } {
  const at = ctx.now();
  switch (result.stage) {
    case "extract": {
      // 실행 시작 이후에 제출(원문 파기)이 일어났거나 대상 작업물이 파기(purgedAt !== null)된 뒤 늦게 끝난 extract는 DB에 역저장하지 않고 건너뛴다.
      // (이미 제출한 참석자가 새 작업물을 다시 올려 뽑는 정상 흐름은 submittedAt <= run.startedAt 이고 purgedAt === null 이므로 허용한다.)
      const submission = get(ctx.db, "submissions", { participantId: run.actorId });
      const submittedDuringRun = Boolean(submission?.submittedAt && submission.submittedAt > run.startedAt);
      const req = get(ctx.db, "aiRuns", { id: run.id })?.request as RunRequest | undefined;
      const reqArtifactPurged = req?.stage === "extract" && req.artifactIds.some((id) => {
        const art = get(ctx.db, "artifacts", { id });
        return !art || art.purgedAt !== null;
      });
      if (submittedDuringRun || reqArtifactPurged) {
        return { created: 0, skipped: result.output.length };
      }
      // 이미 있는 후보(제외한 것 포함)와 같은 문장, 같은 배치 안의 같은 문장은 다시 만들지 않는다.
      const seen = new Set(list(ctx.db, "candidates", { participantId: run.actorId }).map((c) => normalizeText(c.text)));
      let created = 0;
      let skipped = 0;
      for (const c of result.output) {
        if (c.evidence.some((ev) => {
          const art = get(ctx.db, "artifacts", { id: ev.artifactId });
          return !art || art.purgedAt !== null;
        })) {
          skipped++;
          continue;
        }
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
      if (overlappingLive(ctx.db, run.meetingId, d.agendaId, d.divergenceIds, null).length > 0) throw invalid("그 사이 같은 갈린 지점에 작성 중이거나 승인된 결정이 생겨 초안을 저장하지 않았습니다.");
      // 실행 중 입력이 바뀌었거나 연결한 갈린 지점·정렬 항목의 근거가 바뀌었으면 승인 전에 다시 확인하게 한다.
      const evidenceChanged = staleInput || d.divergenceIds.some((id) =>
        get(ctx.db, "divergences", { id })?.evidenceChanged === true
        || get(ctx.db, "alignments", { id })?.evidenceChanged === true);
      insert(ctx.db, "decisions", {
        id: ctx.newId("decision"), meetingId: run.meetingId, agendaId: d.agendaId, divergenceIds: d.divergenceIds,
        ownerId: run.actorId, statement: d.statement, rationale: d.rationale, dissent: d.dissent,
        consequences: d.consequences, confirmation: d.confirmation, reviewAt: null, appliesWhen: null, supersedes: null,
        origin: "ai-draft", aiRunId: run.id, revision: 1, status: "draft", evidenceChanged,
        approvedRevision: null, approvedAt: null, precedentId: null, createdAt: at, updatedAt: at,
      });
      return { created: 1, skipped: 0 };
    }
    case "compress": {
      // 압축 결과를 summaries 테이블에 저장한다. 본인의 해당 안건 response가 있어야 한다.
      const agendaId = run.targetId;
      if (!agendaId) throw invalid("compress 실행에 안건 id가 없습니다.");
      const submission = get(ctx.db, "submissions", { participantId: run.actorId });
      const submittedDuringRun = Boolean(submission?.submittedAt && submission.submittedAt > run.startedAt);
      const pastePurged = query(ctx.db, "pastes", `"agendaId" = ? AND "participantId" = ? AND "purgedAt" IS NOT NULL`, [agendaId, run.actorId]).length > 0;
      if (submittedDuringRun || pastePurged) return { created: 0, skipped: 1 };
      const response = get(ctx.db, "responses", { agendaId, participantId: run.actorId });
      if (!response) throw invalid("답변을 먼저 저장하세요. 답변이 없으면 압축 결과를 저장할 곳이 없습니다.");
      if (response.state === "submitted" || staleInput) return { created: 0, skipped: 1 };
      // 기존 AI 요약이 있으면 갱신, 없으면 삽입. 사람이 직접 고친 요약(origin "manual")은 덮어쓰지 않는다.
      const existing = list(ctx.db, "summaries", { responseId: response.id })[0];
      if (existing && existing.origin === "manual") return { created: 0, skipped: 1 };
      const text = result.output.summary;
      if (existing) {
        update(ctx.db, "summaries", { id: existing.id }, {
          text, origin: "ai", revision: existing.revision + 1, aiRunId: run.id, updatedAt: at,
        });
      } else {
        insert(ctx.db, "summaries", {
          id: ctx.newId("summary"), responseId: response.id, text, origin: "ai",
          confirmedAt: null, revision: 1, aiRunId: run.id, createdAt: at, updatedAt: at,
        });
      }
      return { created: existing ? 0 : 1, skipped: existing ? 1 : 0 };
    }
    case "align": {
      // 정렬 결과를 alignments 테이블에 저장한다. agreed 포함 모든 bucket을 저장한다.
      const agendaId = run.targetId;
      if (!agendaId) throw invalid("align 실행에 안건 id가 없습니다.");
      // 유효 항목이 0개이고 탈락만 있었던 경우 기존 정렬 결과를 dismissed로 덮어쓰지 않고 보존한다.
      if (result.output.length === 0 && dropped > 0) {
        return { created: 0, skipped: 0 };
      }
      const req = loadRequest(ctx.db, run);
      const mode = agendaAlignMode(ctx, run.meetingId, agendaId, req.stage === "align" && Boolean(req.force));
      const effectiveNote = note ?? mode.message ?? null;
      // 새 결과가 저장될 때만 이전 판을 이력으로 돌린다. 실패하면 기존 결과를 보존한다.
      for (const previous of list(ctx.db, "alignments", { meetingId: run.meetingId, agendaId })) {
        if (previous.status !== "dismissed") update(ctx.db, "alignments", { id: previous.id }, { status: "dismissed", declineReason: "다시 정렬한 새 결과로 대체됨" });
      }
      let created = 0;
      for (const a of result.output) {
        const evidenceChanged = a.citations.some((ref) => !citationCurrent(ctx.db, run.meetingId, ref));
        insert(ctx.db, "alignments", {
          id: ctx.newId("alignment"), meetingId: run.meetingId, agendaId: a.agendaId,
          bucket: a.bucket, category: a.category, summary: a.summary,
          participantIds: a.participantIds, citations: a.citations, route: a.route, inform: a.inform,
          origin: "ai", aiRunId: run.id, status: "proposed", confidence: staleInput || mode.confidence === "low" ? "low" : "normal",
          note: created === 0 ? effectiveNote : null, // note는 첫 항목에만 붙인다(한 번만)
          declineReason: null, evidenceChanged,
          createdAt: at, acceptedBy: null, acceptedAt: null,
        });
        created++;
      }
      return { created, skipped: 0 };
    }
  }
}

/**
 * aiRuns.error와 ai.failed 이벤트에 남길 문장. AI 단계 실패는 본인 전용·공유 실행 모두 분류 문장만 쓴다
 * (src/ai/failure.ts: 다시 시도할 실패와 운영자 조치가 필요한 실패를 나눈다. 원응답·제공사 본문·키·주소를 넣지 않는다).
 * 그 밖의 DomainError(실행 중 입력 변경 등)는 앱이 만든 문장이라 그대로 둔다.
 * retryable은 ai.failed 이벤트에 남겨 뷰의 실행 기록이 "다시 시도"를 숨길지 정한다(운영자 조치 실패만 false).
 */
function failureNotice(error: unknown): { message: string; retryable: boolean } {
  if (!(error instanceof DomainError)) return { message: AI_FAILURE_MESSAGES.internal, retryable: true };
  if (!(error instanceof AiStageError)) return { message: error.message, retryable: true };
  const notice = describeAiFailure(error);
  return { message: notice.message, retryable: isRetryable(notice.action) };
}

const SHUTDOWN_REASON: AiAbortReason = "shutdown";
const CANCEL_REASON: AiAbortReason = "cancel";

/**
 * 실행기가 결과·실패를 적기 직전에 행이 아직 running인지 본다. 아니면(cancel-run이 먼저 닫음) 사람이 남긴 기록은 두고
 * 실제로 보낸 처리량·사용량만 고쳐 적는다. 트랜잭션 안에서 부른다. 계속 적어도 되면 true.
 */
function stillRunning(ctx: Ctx, runId: Id, usage: AiUsage | null, sentChars: number): boolean {
  const current = get(ctx.db, "aiRuns", { id: runId });
  if (current?.status === "running") return true;
  if (current?.status === "failed") update(ctx.db, "aiRuns", { id: runId }, { usage, inputChars: sentChars });
  return false;
}

async function execute(ctx: Ctx, runId: Id, transport: AiTransport, signal?: AbortSignal): Promise<void> {
  const run = transaction(ctx.db, () => {
    const row = get(ctx.db, "aiRuns", { id: runId });
    if (!row || row.status !== "queued") return null;
    update(ctx.db, "aiRuns", { id: runId }, { status: "running" });
    return row;
  });
  if (!run) return;
  let usage: AiUsage | null = null;
  // 처리량은 실제로 보낸 입력(재시도 포함)으로 고쳐 적는다. 보내기 전에 실패하면 0.
  let sentChars = 0;
  const metered = transport.unmetered !== true;
  const counted: AiTransport = {
    callStructured(req) {
      if (metered) sentChars += req.system.length + req.user.length;
      return transport.callStructured(req);
    },
  };
  try {
    const request = loadRequest(ctx.db, run);
    const si = buildInput(ctx.db, run.meetingId, run.actorId, request);
    const staleAtStart = hashInput(si) !== run.inputHash;
    const out = await runStage(counted, { model: run.model, effort: run.effort }, si, { signal });
    usage = out.usage;
    transaction(ctx.db, () => {
      // 신호를 보지 않는 전송(고정 응답·재생)은 취소 뒤에도 결과를 돌려준다. 이미 닫힌 실행의 결과는 저장하지 않는다.
      if (!stillRunning(ctx, run.id, usage, sentChars)) return;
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
      const { created, skipped } = saveRows(ctx, run, out.result, staleInput, out.note, out.dropped);
      update(ctx.db, "aiRuns", { id: run.id }, { status: "succeeded", error: null, staleInput, created, dropped: out.dropped, skipped, usage, inputChars: sentChars, finishedAt: ctx.now() });
      emit(ctx, {
        meetingId: run.meetingId, actorId: null, type: "ai.succeeded", targetType: "aiRun", targetId: run.id,
        payload: { stage: run.stage, created, dropped: out.dropped, skipped, staleInput, model: out.model, calls: out.calls, inputChars: sentChars, note: out.note ?? null, promptVersion: PROMPT_VERSION[run.stage as AiStage] },
        privateTo: run.privateTo,
      });
    });
  } catch (error) {
    if (error instanceof AiStageError) usage = addUsage(usage, error.usage);
    // 서버 종료로 끊긴 실행은 취소가 아니라 재시작 문장으로 닫는다(closeInterruptedRuns와 같은 문장).
    const shutdown = signal?.aborted === true && signal.reason === SHUTDOWN_REASON;
    const { message, retryable } = shutdown ? { message: AI_FAILURE_MESSAGES.restart, retryable: true } : failureNotice(error);
    if (!(error instanceof DomainError)) console.error(`[ai] ${run.id} 내부 오류: ${error instanceof Error ? error.name : typeof error}`);
    else if (error instanceof AiStageError) {
      // 서버 로그에는 종류·상태 코드·제공사 오류 코드만 남긴다(본문·키·주소·원응답 없음).
      console.error(`[ai] ${run.id} ${run.stage} 실패(${failureLogTag(error)}), 호출 ${error.calls}회`);
    }
    const calls = error instanceof AiStageError ? error.calls : null;
    try {
      transaction(ctx.db, () => {
        // cancel-run이 먼저 닫았으면 그 기록(취소 문장·ai.failed)을 두고 처리량만 고친다. ai.failed를 두 번 남기지 않는다.
        if (!stillRunning(ctx, run.id, usage, sentChars)) return;
        update(ctx.db, "aiRuns", { id: run.id }, { status: "failed", error: message, usage, inputChars: sentChars, finishedAt: ctx.now() });
        emit(ctx, {
          meetingId: run.meetingId, actorId: null, type: "ai.failed", targetType: "aiRun", targetId: run.id,
          payload: { stage: run.stage, error: message, calls, retryable }, privateTo: run.privateTo,
        });
      });
    } catch {
      // 이벤트 없이 행만 닫는다. 안 닫히면 그 자리가 남아 동시 실행 상한을 계속 차지한다.
      console.error(`[ai] ${run.id} 실패 기록을 남기지 못함`);
      closeAsFailed(() => ctx, run.id, message);
    }
  }
}

/**
 * 실행 하나의 전송을 고르는 유일한 곳.
 * - 체험 표식이 있는 회의의 실행 → DemoReplayTransport(주입된 전송이 있어도 재생만 쓴다: 체험 회의는 실제 AI를 부르지 않는다).
 * - 그 밖의 회의 → 주입된 전송(테스트) 또는 createDefaultTransport(). 재생 전송은 이 경로에서 만들지 않는다.
 */
export function transportForRun(ctx: Ctx, runId: Id, injected?: AiTransport): AiTransport {
  const run = get(ctx.db, "aiRuns", { id: runId });
  if (run && isDemoMeeting(ctx.db, run.meetingId)) return new DemoReplayTransport(getDemoMarker(ctx.db, run.meetingId));
  return injected ?? createDefaultTransport();
}

/**
 * 실제 실행기를 만든다. getCtx는 실행 시점의 Ctx(같은 DB)를 준다. transport는 테스트가 주입한다.
 * 실행마다 AbortController를 두고 그 신호를 단계·전송까지 넘긴다(ClaudeCliTransport는 끊기면 자식 프로세스에 SIGTERM→SIGKILL).
 */
export function createAiRunner(deps: { getCtx: () => Ctx; transport?: AiTransport }): AiRunner {
  const pending = new Set<Promise<void>>();
  const controllers = new Map<Id, AbortController>();
  return {
    start(runId: Id) {
      const controller = new AbortController();
      controllers.set(runId, controller);
      // 호출자의 트랜잭션·스택 밖에서 시작한다.
      const p: Promise<void> = Promise.resolve()
        .then(() => {
          const ctx = deps.getCtx();
          return execute(ctx, runId, transportForRun(ctx, runId, deps.transport), controller.signal);
        })
        .catch(() => {
          // execute 바깥에서 던졌다(실행 맥락·전송을 얻지 못함, 시작 기록 실패). 행이 queued/running으로 남지 않게 닫는다.
          console.error(`[ai] ${runId} 실행기를 시작하지 못함`);
          closeAsFailed(deps.getCtx, runId, AI_FAILURE_MESSAGES.internal);
        })
        .finally(() => {
          if (controllers.get(runId) === controller) controllers.delete(runId);
          pending.delete(p);
        });
      pending.add(p);
    },
    async drain() {
      while (pending.size) await Promise.all([...pending]);
    },
    cancel(runId: Id) {
      const controller = controllers.get(runId);
      if (!controller || controller.signal.aborted) return false;
      controller.abort(CANCEL_REASON);
      return true;
    },
    abortAll(reason: AiAbortReason) {
      let aborted = 0;
      for (const controller of controllers.values()) {
        if (controller.signal.aborted) continue;
        controller.abort(reason);
        aborted++;
      }
      return aborted;
    },
  };
}

/**
 * cancel-run 처리기 본체(트랜잭션 안에서 부른다). 실제 호출은 커밋 뒤 ctx.ai.cancel(runId)이 끊는다.
 * - 요청한 사람 또는 여는 사람만 취소한다. 본인 전용 실행(extract·compress)은 요청자만 보므로, 남의 본인 전용 실행은
 *   여는 사람에게도 있는지조차 알리지 않는다(notFound).
 * - queued/running 행만 failed(취소 문장)로 닫고 ai.failed(retryable true, 실행과 같은 privateTo)를 남긴다.
 *   대기 중이던 실행은 아직 보낸 것이 없으므로 처리량(inputChars)을 0으로 고친다. 실행 중이던 실행은 실행기가 끝날 때
 *   실제로 보낸 글자 수로 고쳐 적는다(stillRunning).
 */
export function cancelRun(ctx: Ctx, actor: Actor, runId: Id): void {
  const run = get(ctx.db, "aiRuns", { id: runId });
  if (!run || run.meetingId !== actor.meetingId) throw notFound("AI 실행");
  if (run.privateTo !== null && run.privateTo !== actor.participantId) throw notFound("AI 실행");
  if (run.actorId !== actor.participantId && !actor.isOrganizer) throw forbidden("AI 실행은 요청한 사람이나 회의를 연 사람만 취소할 수 있습니다.");
  if (run.status !== "queued" && run.status !== "running") throw invalid("이미 끝난 AI 실행입니다.");
  const message = AI_FAILURE_MESSAGES.cancel;
  update(ctx.db, "aiRuns", { id: run.id }, {
    status: "failed", error: message, finishedAt: ctx.now(),
    ...(run.status === "queued" ? { inputChars: 0 } : {}),
  });
  emit(ctx, {
    meetingId: run.meetingId, actorId: actor.participantId, type: "ai.failed", targetType: "aiRun", targetId: run.id,
    payload: { stage: run.stage, error: message, calls: null, retryable: true, cancelled: true }, privateTo: run.privateTo,
  });
}

/** AI 명령 → 실행 요청(예상 계산용). AI 명령이 아니면 null. */
export function runRequestOf(command: Command): RunRequest | null {
  switch (command.type) {
    case "run-extraction": return { stage: "extract", artifactIds: [...new Set(command.artifactIds)] };
    case "run-compress": return { stage: "compress", agendaId: command.agendaId };
    case "run-align": return { stage: "align", agendaId: command.agendaId, ...(command.force ? { force: true } : {}) };
    case "generate-cases": return { stage: "cases", agendaId: command.agendaId };
    case "run-comparison": return { stage: "compare", agendaId: command.agendaId };
    case "draft-decision": return { stage: "decision-draft", agendaId: command.agendaId, ...(command.divergenceIds ? { divergenceIds: [...new Set(command.divergenceIds)] } : {}) };
    default: return null;
  }
}
