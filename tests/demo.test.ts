// 혼자 체험 모드(이슈 #11 E2). 명세: docs/spec/domain.md "혼자 체험 회의", architecture.md "체험", ai.md "전송 계층".
// 성공: :memory: DB + dispatch로 체험 생성부터 판례까지 방문자 혼자 돈다(재생 AI, 합성 답 자동).
// 거부: 꺼짐 404, 한도 429(HTTP 포함), 보관 한도 밀어내기와 1시간 미만 보호, 재생 불가 AI 명령 422, 체험 행위자의 자료·참석자·
// 안건 구조·수동 사례·갈린 지점 명령과 판례·회의 가져오기·파일 해석 422, 체험이 아닌 회의의 재생 전송 미선택,
// 정리(서버 시작 포함, 깨진 표식 포함)가 일반 회의를 지우지 않음, 공개 전 합성 답 비노출, 응답에 합성 토큰 없음.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCtx } from "./helpers";
import type { Actor, Ctx } from "@/server/context";
import {
  createDemoMeeting, cleanupExpiredDemos, deleteDemoMeeting, DEMO_CREATED_LOG_KEY, DEMO_LIMITS, DEMO_RATE_LIMIT_MESSAGE, isDemoEnabled,
} from "@/server/demo/lifecycle";
import { DEMO_NOT_PREPARED_MESSAGE, DEMO_UNSUPPORTED_MESSAGE, demoMarkerKey, getDemoMarker, isDemoMeeting, listDemoMarkers } from "@/server/demo/marker";
import { PAYMENT_DELAY_SCENARIO as SCENARIO } from "@/server/demo/scenario";
import { dispatch } from "@/server/commands/dispatch";
import { createMeeting } from "@/server/commands/meeting";
import { getMeetingView } from "@/server/view";
import { issueToken, resolveActor } from "@/server/auth";
import { casebookScope, getPrecedent, listPrecedents } from "@/server/casebook";
import { exportMeetingBundle, importPrecedents } from "@/server/backup";
import { monthChars } from "@/server/usage";
import { setPlan } from "@/server/settings";
import { get, getSetting, insert, list, nextSeq, setSetting, update } from "@/server/repo";
import { findDueNotifications, sendNow } from "@/server/notify";
import { createAiRunner, estimateRun, transportForRun } from "@/ai/jobs";
import { DEMO_DECISION_NOT_PREPARED_MESSAGE, DEMO_REPLAY_MODEL, DemoReplayTransport } from "@/ai/demo-replay";
import { FixtureTransport, type AiCallRequest, type AiTransport } from "@/ai/transport";
import { DomainError } from "@/domain/errors";
import type { Command } from "@/domain/commands";

/** 체험 회의에서 불리면 안 되는 전송. 불린 횟수를 센다. */
function setup() {
  let ctxRef: Ctx | null = null;
  const calls: AiCallRequest[] = [];
  const injected: AiTransport = {
    async callStructured(req) {
      calls.push(req);
      return new FixtureTransport("e2e/fixtures/ai").callStructured(req);
    },
  };
  const ctx = makeTestCtx({ ai: createAiRunner({ getCtx: () => ctxRef!, transport: injected }) });
  ctxRef = ctx;
  return { ctx, calls, injected };
}

function expectError(fn: () => unknown, code: string, message?: string | RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof DomainError, `DomainError가 아님: ${String(e)}`);
    assert.equal(e.code, code, e.message);
    if (typeof message === "string") assert.equal(e.message, message);
    else if (message) assert.match(e.message, message);
    return true;
  });
}

const accept = (divergenceId: string): Command => ({
  type: "triage-divergence", divergenceId, action: "accept", category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null,
});

/** 행의 작성자: 카드·답 id → 참석자 id. */
function authorOf(ctx: Ctx, ref: { type: string; id: string }): string | null {
  if (ref.type === "card") return get(ctx.db, "cards", { id: ref.id })?.participantId ?? null;
  if (ref.type === "answer") return get(ctx.db, "answers", { id: ref.id })?.participantId ?? null;
  return null;
}

/** 방문자로 판례까지 빠르게 진행한다(다른 테스트의 준비용). */
async function runDemoToPrecedent(ctx: Ctx, token: string): Promise<{ visitor: Actor; code: string; precedentId: string }> {
  const visitor = resolveActor(ctx, token);
  const cmd = (c: Command) => dispatch(ctx, visitor, c).result as Record<string, unknown>;
  cmd({ type: "submit-stance" });
  const agendaId = getMeetingView(ctx, visitor).agenda[0].id;
  cmd({ type: "generate-cases", agendaId });
  await ctx.ai.drain();
  const caseId = getMeetingView(ctx, visitor).cases.find((c) => c.status === "draft")!.id;
  cmd({ type: "open-case", caseId, answerTargets: null });
  cmd({ type: "answer-case", caseId, stance: "not-mine", answer: "", reason: "체험 방문자 답", cardIds: [] });
  cmd({ type: "run-comparison", agendaId });
  await ctx.ai.drain();
  for (const d of getMeetingView(ctx, visitor).divergences.filter((x) => x.status === "candidate")) cmd(accept(d.id));
  cmd({ type: "publish-brief", organizerNote: null, expectedInputHash: getMeetingView(ctx, visitor).brief.draft!.inputHash });
  cmd({ type: "draft-decision", agendaId });
  await ctx.ai.drain();
  const dec = getMeetingView(ctx, visitor).decisions.find((d) => d.status === "draft")!;
  const out = cmd({ type: "approve-decision", decisionId: dec.id, expectedRevision: dec.revision });
  return { visitor, code: out.code as string, precedentId: out.precedentId as string };
}

/** 체험이 아닌 일반 회의(여는 사람 + 2명, 모두 제출). */
function normalMeeting(ctx: Ctx) {
  const created = createMeeting(ctx, {
    title: "일반 회의", scheduledAt: null, goal: "출시 범위를 정한다", nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" },
    participants: [{ name: "보라", roleLabel: "디자인" }, { name: "새봄", roleLabel: "백엔드" }],
    agenda: [{ question: "결제 응답이 늦으면 무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  const actors = created.participants.map((p) => resolveActor(ctx, p.token));
  const agendaId = getMeetingView(ctx, actors[0]).agenda[0].id;
  for (const [i, a] of actors.entries()) {
    dispatch(ctx, a, { type: "create-card", agendaId: null, kind: "goal", text: `일반 목적 이해 ${i}` });
    dispatch(ctx, a, { type: "create-card", agendaId, kind: "constraint", text: `일반 안건 카드 ${i}` });
    dispatch(ctx, a, { type: "submit-stance" });
  }
  return { meetingId: created.meetingId, actors, agendaId, tokens: created.participants.map((p) => p.token) };
}

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** 회의 범위 테이블 전부(정리가 지우는 24개). meetingDraftRuns·settings는 회의에 묶이지 않는다. */
const MEETING_TABLES = [
  "meetings", "participants", "agenda", "cards", "submissions", "artifacts", "candidates", "paraphrases",
  "cases", "answers", "divergences", "concerns", "briefs", "briefViews", "decisions", "actions",
  "precedents", "precedentLinks", "aiRuns", "events", "responses", "pastes", "summaries", "alignments",
] as const;

/** 이 회의를 가리키는 행 수(정리 전후 비교용). 24개 테이블 전부. */
function rowCounts(ctx: Ctx, meetingId: string): Record<string, number> {
  const n = (sql: string) => (ctx.db.prepare(sql).get(meetingId) as { n: number }).n;
  const pids = "SELECT id FROM participants WHERE meetingId = ?";
  const where: Partial<Record<(typeof MEETING_TABLES)[number], string>> = {
    meetings: "id = ?",
    submissions: `participantId IN (${pids})`,
    artifacts: `participantId IN (${pids})`,
    candidates: `participantId IN (${pids})`,
    answers: "caseId IN (SELECT id FROM cases WHERE meetingId = ?)",
    summaries: "responseId IN (SELECT id FROM responses WHERE meetingId = ?)",
  };
  return Object.fromEntries(MEETING_TABLES.map((t) => [t, n(`SELECT COUNT(*) AS n FROM ${t} WHERE ${where[t] ?? "meetingId = ?"}`)]));
}

/** 표에 행 하나를 직접 넣는다. 주지 않은 NOT NULL 열은 정수 1 또는 "[]"로 채운다(정리 검사용: 뷰로 읽지 않는다). */
function seedRow(ctx: Ctx, table: string, values: Record<string, string | number | null>): void {
  const cols = ctx.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string; notnull: number; pk: number }[];
  const row = Object.fromEntries(cols.map((c) => [c.name, c.name in values ? values[c.name] : c.notnull || c.pk ? (c.type === "INTEGER" ? 1 : "[]") : null]));
  const names = Object.keys(row);
  ctx.db.prepare(`INSERT INTO ${table} (${names.map((x) => `"${x}"`).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...names.map((x) => row[x]));
}

/**
 * 체험 흐름이 만들지 않는 테이블까지 회의 범위 테이블 전부에 행을 하나씩 채운다(tag로 id를 구분).
 * 외래키를 지키도록 참석자·안건·카드·판례는 그 회의의 것을 쓴다.
 */
function seedAllTables(ctx: Ctx, tag: string, ref: { meetingId: string; participantId: string; agendaId: string; cardId: string; precedentId: string }): string[] {
  const { meetingId, participantId, agendaId, cardId, precedentId } = ref;
  const id = (p: string) => `${p}_seed${tag}`;
  seedRow(ctx, "artifacts", { id: id("art"), participantId, content: "seed 작업물" });
  seedRow(ctx, "candidates", { id: id("cand"), participantId, aiRunId: id("run") });
  seedRow(ctx, "paraphrases", { id: id("para"), meetingId, cardId, authorId: participantId });
  seedRow(ctx, "cases", { id: id("case"), meetingId, agendaId });
  seedRow(ctx, "answers", { id: id("ans"), caseId: id("case"), participantId });
  seedRow(ctx, "divergences", { id: id("div"), meetingId, agendaId });
  seedRow(ctx, "concerns", { id: id("con"), meetingId, raiserId: participantId, targetId: id("div") });
  seedRow(ctx, "briefs", { id: id("brf"), meetingId, version: 99, publishedBy: participantId });
  seedRow(ctx, "briefViews", { id: id("bv"), meetingId, participantId, briefId: id("brf") });
  seedRow(ctx, "decisions", { id: id("dec"), meetingId, agendaId, ownerId: participantId });
  seedRow(ctx, "actions", { id: id("act"), meetingId, decisionId: id("dec"), assigneeId: participantId });
  seedRow(ctx, "precedentLinks", { meetingId, precedentId, linkedBy: participantId });
  seedRow(ctx, "aiRuns", { id: id("run"), meetingId, actorId: participantId });
  seedRow(ctx, "responses", { id: id("rsp"), meetingId, agendaId, participantId });
  seedRow(ctx, "summaries", { id: id("sum"), responseId: id("rsp") });
  seedRow(ctx, "pastes", { id: id("pst"), meetingId, agendaId, participantId, content: "seed 붙여넣기" });
  seedRow(ctx, "alignments", { id: id("aln"), meetingId, agendaId });
  return ["art", "cand", "para", "case", "ans", "div", "con", "brf", "bv", "dec", "act", "run", "rsp", "sum", "pst", "aln"].map(id);
}

test("체험 회의 하나를 방문자 혼자 끝까지 돈다: 제출 → 사례(재생) → 열기 → 합성 답 자동 → 공개 → 비교(재생) → 분류 → 게시 → 결정 초안(재생) → 승인 → 판례", async () => {
  const { ctx, calls } = setup();
  const created = createDemoMeeting(ctx);
  assert.equal(created.path, `/p/${created.token}`);
  const visitor = resolveActor(ctx, created.token);
  assert.equal(visitor.meetingId, created.meetingId);
  assert.equal(visitor.isOrganizer, true);
  const marker = getDemoMarker(ctx.db, created.meetingId)!;
  const synth = new Set(marker.syntheticParticipantIds);
  assert.equal(synth.size, 3);
  assert.ok(!synth.has(visitor.participantId));
  const cmd = (c: Command) => dispatch(ctx, visitor, c).result as Record<string, unknown>;
  const view = () => getMeetingView(ctx, visitor);

  // 만든 직후: 4명, 안건 1개(결정권자 = 방문자), 합성 3명은 제출, 방문자는 카드 초안만, 사례·갈린 지점·브리프·결정 없음.
  let v = view();
  assert.equal(v.participants.length, 4);
  assert.deepEqual(v.demo, { syntheticParticipantIds: marker.syntheticParticipantIds, aiReplayed: true, expiresAt: marker.expiresAt });
  assert.equal(Date.parse(marker.expiresAt) - Date.parse(marker.createdAt), 7 * 24 * 60 * 60 * 1000);
  assert.equal(v.meeting.title.includes("체험 예시"), true);
  assert.equal(v.meeting.title, "[체험 예시] 결제 지연과 실패 화면 사전 조율", "가운뎃점 없는 제목(390px에서 줄이 문장부호로 시작하지 않게)");
  assert.equal(v.agenda.length, 1);
  assert.equal(v.agenda[0].ownerId, visitor.participantId);
  for (const p of v.participants) assert.equal(Boolean(p.submittedAt), synth.has(p.id), `${p.name} 제출 여부`);
  assert.equal(v.me.submitted, false);
  assert.equal(v.myCards.length, SCENARIO.visitor.cards.length);
  assert.ok(v.myCards.every((c) => c.status === "draft"));
  assert.deepEqual(v.sharedCards, []);
  assert.equal(v.sharedCardsHidden, true);
  assert.deepEqual([v.cases, v.divergences, v.decisions], [[], [], []]);
  assert.equal(v.brief.published, null);
  const before = JSON.stringify(v);
  for (const persona of SCENARIO.synthetic) for (const c of persona.cards) assert.ok(!before.includes(c.text), `제출 전인데 합성 카드: ${c.text}`);

  // 1. 제출 → 남의 카드가 보인다.
  cmd({ type: "submit-stance" });
  v = view();
  assert.equal(v.sharedCards.length, SCENARIO.synthetic.reduce((n, p) => n + p.cards.length, 0));
  const agendaId = v.agenda[0].id;

  // 2. 사례 만들기(재생)
  const gen = cmd({ type: "generate-cases", agendaId });
  await ctx.ai.drain();
  v = view();
  const genRun = v.runs.find((r) => r.id === gen.runId)!;
  assert.equal(genRun.status, "succeeded", genRun.error ?? "");
  assert.equal(genRun.model, DEMO_REPLAY_MODEL);
  assert.equal(genRun.inputChars, 0);
  const drafts = v.cases.filter((c) => c.status === "draft");
  assert.deepEqual(drafts.map((c) => c.question), SCENARIO.agenda[0].cases.map((c) => c.question));
  assert.deepEqual(drafts.map((c) => c.discriminating), [true, false]);
  for (const c of drafts) {
    assert.equal(c.origin, "ai");
    assert.ok(c.predicted!.length > 0 && c.predicted!.every((p) => synth.has(p.participantId)), "예상 답은 합성 참석자만");
  }

  // 3. 열기 → 서버가 합성 3명의 답을 넣는다. 방문자에게는 누가 냈는지만 보인다.
  const caseId = drafts[0].id;
  cmd({ type: "open-case", caseId, answerTargets: null });
  v = view();
  let opened = v.cases.find((c) => c.id === caseId)!;
  assert.equal(opened.status, "open");
  assert.deepEqual(new Set(opened.answeredIds), synth);
  assert.equal(opened.answers, null);
  assert.equal(opened.myAnswer, null);
  const scripted = SCENARIO.agenda[0].cases[0].answers;
  let json = JSON.stringify(v);
  for (const a of scripted) {
    assert.ok(!json.includes(a.answer), `공개 전인데 합성 답: ${a.answer}`);
    assert.ok(!json.includes(a.reason), `공개 전인데 합성 이유: ${a.reason}`);
  }
  assert.equal(list(ctx.db, "answers", { caseId }).length, 3);
  assert.ok(v.timeline.filter((e) => e.type === "case.answered").every((e) => Object.keys(e.payload).length === 0));

  // 4. 방문자 답 → 마지막 답이라 같은 트랜잭션에서 공개.
  const myCard = v.myCards.find((c) => c.agendaId === agendaId && c.status === "shared")!;
  const answered = cmd({ type: "answer-case", caseId, stance: "answer", answer: "체험자 답", reason: "체험자 이유", cardIds: [myCard.id] });
  assert.equal(answered.revealed, true);
  v = view();
  opened = v.cases.find((c) => c.id === caseId)!;
  assert.equal(opened.status, "revealed");
  assert.equal(opened.answers!.length, 4);
  json = JSON.stringify(v);
  for (const a of scripted) assert.ok(json.includes(a.answer) && json.includes(a.reason), "공개 뒤에는 합성 답이 보인다");

  // 5. 비교(재생) → 후보 3개. 인용·관련 참석자·알림 대상은 합성 참석자뿐이다.
  const cmp = cmd({ type: "run-comparison", agendaId });
  await ctx.ai.drain();
  v = view();
  assert.equal(v.runs.find((r) => r.id === cmp.runId)?.status, "succeeded");
  const candidates = v.divergences.filter((d) => d.status === "candidate");
  assert.deepEqual(candidates.map((d) => d.category), SCENARIO.agenda[0].divergences.map((d) => d.category));
  for (const d of candidates) {
    assert.ok(d.citations.length > 0);
    for (const ref of d.citations) assert.ok(synth.has(authorOf(ctx, ref) ?? ""), `합성 참석자가 아닌 인용: ${ref.type}:${ref.id}`);
    assert.ok(d.participantIds.every((id) => synth.has(id)));
    if (d.inform) assert.ok([d.inform.fromId, ...d.inform.toIds].every((id) => synth.has(id)));
    assert.equal(d.evidenceChanged, false);
  }
  assert.deepEqual(candidates.find((d) => d.category === "priority")?.caseIds, [caseId]);

  // 6. 분류(방문자) → 게시(방문자)
  for (const d of candidates) cmd(accept(d.id));
  v = view();
  const published = cmd({ type: "publish-brief", organizerNote: null, expectedInputHash: v.brief.draft!.inputHash });
  assert.equal(published.version, 1);

  // 7. 결정 초안(재생) → 승인(방문자) → 판례
  const dd = cmd({ type: "draft-decision", agendaId });
  await ctx.ai.drain();
  v = view();
  assert.equal(v.runs.find((r) => r.id === dd.runId)?.status, "succeeded");
  const decision = v.decisions.find((d) => d.agendaId === agendaId)!;
  assert.equal(decision.origin, "ai-draft");
  assert.equal(decision.status, "draft");
  assert.equal(decision.statement, SCENARIO.agenda[0].decision.statement);
  const approved = cmd({ type: "approve-decision", decisionId: decision.id, expectedRevision: decision.revision });
  v = view();
  assert.equal(v.readiness.phase, "done");
  assert.equal(v.decisions[0].precedentCode, approved.code);
  assert.ok(listPrecedents(ctx.db, {}, casebookScope(ctx.db, visitor)).some((p) => p.code === approved.code));

  // 실제 AI 전송은 한 번도 불리지 않았고, 처리량도 세지 않았다.
  assert.equal(calls.length, 0, "체험 회의에서 주입된(실제) 전송이 불렸다");
  const runs = list(ctx.db, "aiRuns", { meetingId: created.meetingId });
  assert.equal(runs.length, 3);
  assert.ok(runs.every((r) => r.model === DEMO_REPLAY_MODEL && r.inputChars === 0 && r.usage === null));
  assert.equal(monthChars(ctx.db, ctx.now()), 0);
  assert.equal(v.plan.meetingChars, 0);
  // 외부 알림 대상도 아니다(수집 창이 열려 있어도).
  update(ctx.db, "meetings", { id: created.meetingId }, { collectionOpensAt: "2026-10-01T00:00:00.000Z" });
  assert.ok(!findDueNotifications(ctx.db, ctx.now()).some((n) => n.meetingId === created.meetingId));
  let fetched = 0;
  const sent = await sendNow(ctx, created.meetingId, (async () => { fetched++; return new Response("ok"); }) as typeof fetch);
  assert.equal(sent.ok, false);
  assert.equal(fetched, 0);
  // 합성 참석자의 링크는 어떤 뷰에도 없다.
  for (const id of synth) assert.ok(!JSON.stringify(v).includes(issueToken(ctx.secret, id, 1)));
});

test("방문자가 자기 카드를 고치거나 철회해도 재생은 합성 참석자 근거로 그대로 돈다", async () => {
  const { ctx } = setup();
  const created = createDemoMeeting(ctx);
  const visitor = resolveActor(ctx, created.token);
  const cmd = (c: Command) => dispatch(ctx, visitor, c).result as Record<string, unknown>;
  const synth = new Set(getDemoMarker(ctx.db, created.meetingId)!.syntheticParticipantIds);
  let v = getMeetingView(ctx, visitor);
  const agendaId = v.agenda[0].id;
  const goal = v.myCards.find((c) => c.kind === "goal")!;
  const agendaCard = v.myCards.find((c) => c.agendaId === agendaId)!;
  cmd({ type: "update-card", cardId: goal.id, kind: "goal", text: "방문자가 고친 목적 문장", expectedRevision: goal.revision });
  cmd({ type: "withdraw-card", cardId: agendaCard.id });
  cmd({ type: "create-card", agendaId, kind: "question", text: "방문자가 새로 쓴 질문 카드" });
  cmd({ type: "submit-stance" });
  // 제출 뒤에도 고친다(공유 카드 수정 연쇄).
  v = getMeetingView(ctx, visitor);
  const shared = v.myCards.find((c) => c.agendaId === agendaId && c.status === "shared")!;
  cmd({ type: "update-card", cardId: shared.id, kind: "question", text: "방문자가 두 번 고친 질문 카드", expectedRevision: shared.revision });

  cmd({ type: "generate-cases", agendaId });
  await ctx.ai.drain();
  v = getMeetingView(ctx, visitor);
  assert.equal(v.cases.filter((c) => c.status === "draft").length, 2, JSON.stringify(v.runs.map((r) => r.error)));
  // 방문자가 사례 문장을 고쳐도 합성 참석자는 자기 입장 카드로 답한다.
  const c = v.cases[0];
  cmd({ type: "update-case", caseId: c.id, scenario: "방문자가 고친 상황", question: "방문자가 고친 질문?", rationale: null, expectedRevision: c.revision });
  cmd({ type: "open-case", caseId: c.id, answerTargets: null });
  const synthAnswers = list(ctx.db, "answers", { caseId: c.id });
  assert.equal(synthAnswers.length, 3);
  assert.ok(synthAnswers.every((a) => synth.has(a.participantId) && a.stance === "answer" && a.cardIds.length > 0));
  cmd({ type: "answer-case", caseId: c.id, stance: "not-mine", answer: "", reason: "내 소관 아님", cardIds: [] });
  cmd({ type: "run-comparison", agendaId });
  await ctx.ai.drain();
  v = getMeetingView(ctx, visitor);
  const candidates = v.divergences.filter((d) => d.status === "candidate");
  assert.equal(candidates.length, 3, JSON.stringify(v.runs.map((r) => r.error)));
  for (const d of candidates) for (const ref of d.citations) assert.ok(synth.has(authorOf(ctx, ref) ?? ""));
  // 열기 전에 사례 문장을 바꿔 합성 참석자가 카드 문장으로 대신 답했다: 재생은 그 답을 대본 답처럼 인용하지 않고 카드만 인용한다.
  for (const d of candidates) {
    assert.ok(d.citations.every((ref) => ref.type === "card"), `대본이 아닌 답을 인용: ${JSON.stringify(d.citations)}`);
    assert.deepEqual(d.caseIds, []);
  }
});

test("재생 내용: 대본 사례를 공개하지 않았으면 답을 인용하지 않고, 대본 결정 항목을 기각하고 다른 항목을 결정 항목으로 바꾸면 결정 초안을 재생하지 않는다", async () => {
  const { ctx } = setup();
  const created = createDemoMeeting(ctx);
  const visitor = resolveActor(ctx, created.token);
  const cmd = (c: Command) => dispatch(ctx, visitor, c).result as Record<string, unknown>;
  cmd({ type: "submit-stance" });
  const agendaId = getMeetingView(ctx, visitor).agenda[0].id;
  cmd({ type: "generate-cases", agendaId });
  await ctx.ai.drain();
  // 판별력이 낮은 둘째 사례만 열고 공개한다(갈린 지점 대본이 인용하는 첫째 사례는 열지 않는다).
  const second = getMeetingView(ctx, visitor).cases.find((c) => c.question === SCENARIO.agenda[0].cases[1].question)!;
  cmd({ type: "open-case", caseId: second.id, answerTargets: null });
  cmd({ type: "answer-case", caseId: second.id, stance: "not-mine", answer: "", reason: "체험 방문자 답", cardIds: [] });
  cmd({ type: "run-comparison", agendaId });
  await ctx.ai.drain();
  let v = getMeetingView(ctx, visitor);
  const candidates = v.divergences.filter((d) => d.status === "candidate");
  assert.equal(candidates.length, 3, JSON.stringify(v.runs.map((r) => r.error)));
  for (const d of candidates) {
    assert.ok(d.citations.every((ref) => ref.type === "card"), "열지 않은 대본 사례의 답 대신 다른 사례의 답을 인용했다");
    assert.deepEqual(d.caseIds, []);
  }

  // 대본의 결정 항목(우선순위)을 기각하고, 알림 항목을 방문자가 쓴 요지로 결정 항목으로 바꿔 수락한다.
  const priority = candidates.find((d) => d.category === "priority")!;
  const constraint = candidates.find((d) => d.category === "constraint")!;
  cmd({ type: "triage-divergence", divergenceId: priority.id, action: "decline", category: null, route: null, summary: null, inform: null, reason: "방문자 기각", mergeInto: null });
  cmd({
    type: "triage-divergence", divergenceId: constraint.id, action: "accept", category: null, route: "decide",
    summary: "출시일을 2주 미룰지 정한다", inform: null, reason: null, mergeInto: null,
  });
  v = getMeetingView(ctx, visitor);
  cmd({ type: "publish-brief", organizerNote: null, expectedInputHash: v.brief.draft!.inputHash });
  const dd = cmd({ type: "draft-decision", agendaId });
  await ctx.ai.drain();
  const run = get(ctx.db, "aiRuns", { id: dd.runId as string })!;
  assert.equal(run.status, "failed");
  assert.equal(run.error, DEMO_DECISION_NOT_PREPARED_MESSAGE);
  assert.equal(list(ctx.db, "decisions", { meetingId: created.meetingId }).length, 0, "대본 결정이 방문자가 바꾼 항목에 붙었다");
  // 결정은 방문자가 직접 쓸 수 있다.
  cmd({
    type: "save-decision", agendaId, decisionId: null, expectedRevision: null, divergenceIds: [constraint.id], statement: "방문자가 쓴 결정", rationale: "방문자가 쓴 이유",
    dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null,
  });
  assert.equal(list(ctx.db, "decisions", { meetingId: created.meetingId }).length, 1);
});

test("거부: 체험 회의에서 자료 올리기·붙여넣기, 참석자 추가, 안건 구조 바꾸기, 수동 사례·갈린 지점은 422이고 아무것도 쓰지 않는다", async () => {
  const { ctx } = setup();
  const created = createDemoMeeting(ctx);
  const visitor = resolveActor(ctx, created.token);
  dispatch(ctx, visitor, { type: "submit-stance" });
  let v = getMeetingView(ctx, visitor);
  const agendaId = v.agenda[0].id;
  dispatch(ctx, visitor, { type: "generate-cases", agendaId });
  await ctx.ai.drain();
  v = getMeetingView(ctx, visitor);
  const caseId = v.cases[0].id;
  const [s0] = getDemoMarker(ctx.db, created.meetingId)!.syntheticParticipantIds;
  const synthCard = v.sharedCards.find((c) => c.participantId === s0)!;
  const rejected: Command[] = [
    { type: "add-artifact", name: "notes.md", kind: "doc", content: "체험 방문자가 올린 자료" },
    { type: "add-artifacts", items: [{ name: "a.md", kind: "doc", content: "묶음 자료" }] },
    { type: "add-paste", agendaId, label: "메모", content: "붙여넣은 메모" },
    { type: "add-participant", name: "추가 참석자", roleLabel: "QA" },
    { type: "add-agenda", question: "방문자가 더한 안건?", context: null, ownerId: visitor.participantId, reversibility: "two-way" },
    { type: "update-agenda", agendaId, question: "다음 분기 워크숍 장소는 어디로 하나?", context: null, ownerId: visitor.participantId, reversibility: "two-way" },
    { type: "remove-agenda", agendaId },
    { type: "reorder-agenda", agendaIds: [agendaId] },
    { type: "create-case", agendaId, scenario: "점심시간이다.", question: "점심은 무엇을 먹나?", rationale: null },
    {
      type: "create-divergence", agendaId, caseIds: [], category: "priority", route: "decide", summary: "출시일을 2주 미룰지",
      participantIds: [s0], citations: [{ type: "card", id: synthCard.id, revision: synthCard.revision }], inform: null,
    },
  ];
  const tables = ["artifacts", "pastes", "participants", "agenda", "cases", "divergences", "events"] as const;
  const snapshot = () => Object.fromEntries(tables.map((t) => [t, (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]));
  const before = snapshot();
  const agendaBefore = JSON.stringify(list(ctx.db, "agenda", { meetingId: created.meetingId }));
  for (const c of rejected) expectError(() => dispatch(ctx, visitor, c), "invalid", DEMO_UNSUPPORTED_MESSAGE);
  assert.deepEqual(snapshot(), before);
  assert.equal(JSON.stringify(list(ctx.db, "agenda", { meetingId: created.meetingId })), agendaBefore);

  // 방문자는 사례 문구를 계속 다듬을 수 있다.
  const c = get(ctx.db, "cases", { id: caseId })!;
  dispatch(ctx, visitor, { type: "update-case", caseId, scenario: c.scenario, question: `${c.question} (다듬음)`, rationale: null, expectedRevision: c.revision });
  assert.equal(get(ctx.db, "cases", { id: caseId })!.question, `${c.question} (다듬음)`);

  // 체험이 아닌 회의의 여는 사람은 그대로 할 수 있다.
  const normal = normalMeeting(ctx);
  const [org] = normal.actors;
  dispatch(ctx, org, { type: "add-participant", name: "추가 참석자", roleLabel: "QA" });
  dispatch(ctx, org, { type: "add-agenda", question: "일반 회의 둘째 안건?", context: null, ownerId: null, reversibility: "two-way" });
});

test("거부: 체험 회의에서 재생할 수 없는 AI 명령(추출·압축·정렬)은 실행도 예상도 422", () => {
  const { ctx } = setup();
  const created = createDemoMeeting(ctx);
  const visitor = resolveActor(ctx, created.token);
  const agendaId = getMeetingView(ctx, visitor).agenda[0].id;
  dispatch(ctx, visitor, { type: "submit-stance" });
  for (const c of [
    { type: "run-extraction", artifactIds: ["art_none"] },
    { type: "run-compress", agendaId },
    { type: "run-align", agendaId },
  ] as Command[]) {
    expectError(() => dispatch(ctx, visitor, c), "invalid", DEMO_UNSUPPORTED_MESSAGE);
  }
  expectError(() => estimateRun(ctx, visitor, { stage: "extract", artifactIds: ["art_none"] }), "invalid", DEMO_UNSUPPORTED_MESSAGE);
  expectError(() => estimateRun(ctx, visitor, { stage: "compress", agendaId }), "invalid", DEMO_UNSUPPORTED_MESSAGE);
  expectError(() => estimateRun(ctx, visitor, { stage: "align", agendaId }), "invalid", DEMO_UNSUPPORTED_MESSAGE);
  // 만들 때 준비한 안건이 아니면 재생할 결과가 없다: 실행 전에 422(안건 추가는 체험에서 막혀 있어 다른 id로 확인한다).
  expectError(() => estimateRun(ctx, visitor, { stage: "cases", agendaId: "agd_not_prepared" }), "invalid", DEMO_NOT_PREPARED_MESSAGE);
  assert.equal(list(ctx.db, "aiRuns", { meetingId: created.meetingId }).length, 0);
  // 체험 회의는 내보내기도 막는다(재생 결과가 가져오기로 일반 회의에 들어가지 않게).
  expectError(() => exportMeetingBundle(ctx, visitor), "invalid", DEMO_UNSUPPORTED_MESSAGE);
});

test("체험 회의는 요금제 참석자·월 처리량 한도와 무관하다(free에서도 4명, 월 한도를 넘어도 재생)", async () => {
  const { ctx } = setup();
  setPlan(ctx.db, "free");
  // 다른 회의가 이번 달 free 한도(100,000자)를 이미 넘겼다.
  insert(ctx.db, "aiRuns", {
    id: "run_other", meetingId: "mtg_other", stage: "cases", targetId: null, model: "claude-sonnet-5-5", effort: "low", status: "succeeded", error: null,
    actorId: "par_other", privateTo: null, inputHash: "h", request: {}, staleInput: false, created: 0, dropped: 0, skipped: 0, inputChars: 150_000,
    usage: null, startedAt: ctx.now(), finishedAt: ctx.now(),
  });
  const created = createDemoMeeting(ctx);
  const visitor = resolveActor(ctx, created.token);
  assert.equal(getMeetingView(ctx, visitor).participants.length, 4);
  dispatch(ctx, visitor, { type: "submit-stance" });
  const agendaId = getMeetingView(ctx, visitor).agenda[0].id;
  const estimate = estimateRun(ctx, visitor, { stage: "cases", agendaId });
  assert.equal(estimate.runChars, 0);
  assert.equal(estimate.blocked, null);
  dispatch(ctx, visitor, { type: "generate-cases", agendaId });
  await ctx.ai.drain();
  assert.equal(getMeetingView(ctx, visitor).cases.length, 2);
  assert.equal(monthChars(ctx.db, ctx.now()), 150_000, "체험 실행은 월 처리량에 더해지지 않는다");
});

test("거부: 체험이 아닌 회의에는 재생 전송이 선택되지 않고, 합성 답도 넣지 않으며 demo는 null이다", async () => {
  const { ctx, calls, injected } = setup();
  const normal = normalMeeting(ctx);
  const demo = createDemoMeeting(ctx);
  const [org] = normal.actors;
  assert.equal(getMeetingView(ctx, org).demo, null);
  assert.equal(isDemoMeeting(ctx.db, normal.meetingId), false);

  const gen = dispatch(ctx, org, { type: "generate-cases", agendaId: normal.agendaId }).result as { runId: string };
  // 일반 회의 실행: 주입된 전송 그대로(없으면 기본 전송), 재생 전송이 아니다.
  assert.equal(transportForRun(ctx, gen.runId, injected), injected);
  assert.ok(!(transportForRun(ctx, gen.runId) instanceof DemoReplayTransport));
  await ctx.ai.drain();
  assert.ok(calls.length > 0, "일반 회의는 주입된 전송을 부른다");
  const run = get(ctx.db, "aiRuns", { id: gen.runId })!;
  assert.equal(run.status, "succeeded", run.error ?? "");
  assert.notEqual(run.model, DEMO_REPLAY_MODEL);
  assert.ok(run.inputChars > 0, "일반 회의 실행은 처리량을 센다");

  // 체험 회의 실행은 주입된 전송이 있어도 재생 전송이다.
  const visitor = resolveActor(ctx, demo.token);
  dispatch(ctx, visitor, { type: "submit-stance" });
  const demoRun = dispatch(ctx, visitor, { type: "generate-cases", agendaId: getMeetingView(ctx, visitor).agenda[0].id }).result as { runId: string };
  assert.ok(transportForRun(ctx, demoRun.runId, injected) instanceof DemoReplayTransport);
  await ctx.ai.drain();

  // 일반 회의에서 사례를 열어도 서버가 답을 넣지 않는다.
  const caseId = getMeetingView(ctx, org).cases.find((c) => c.status === "draft")!.id;
  dispatch(ctx, org, { type: "open-case", caseId, answerTargets: null });
  assert.equal(list(ctx.db, "answers", { caseId }).length, 0);
});

test("거부: 체험 생성 한도(시간당·하루·보관 수)를 넘으면 429이고 회의를 만들지 않는다", () => {
  // 계약 개정 1 B의 값
  assert.deepEqual(DEMO_LIMITS, { perHour: 60, perDay: 600, stored: 300, evictMinAgeMs: HOUR, retentionMs: 7 * DAY });
  const { ctx } = setup();
  const count = () => (ctx.db.prepare("SELECT COUNT(*) AS n FROM meetings").get() as { n: number }).n;
  createDemoMeeting(ctx, { limits: { perHour: 2 } });
  createDemoMeeting(ctx, { limits: { perHour: 2 } });
  expectError(() => createDemoMeeting(ctx, { limits: { perHour: 2 } }), "rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  expectError(() => createDemoMeeting(ctx, { limits: { perDay: 2 } }), "rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  // 보관 한도: 둘 다 만든 지 1시간이 안 돼 밀어낼 것이 없다.
  expectError(() => createDemoMeeting(ctx, { limits: { stored: 2 } }), "rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  assert.equal(count(), 2);
  createDemoMeeting(ctx, { limits: { perHour: 3, perDay: 3, stored: 3 } });
  assert.equal(count(), 3);
});

test("보관 한도: 차면 만든 지 1시간이 지난 가장 오래된 체험부터 밀어내고, 1시간 미만은 지우지 않는다(지울 것이 없으면 429). 일반 회의는 그대로", () => {
  const { ctx } = setup();
  const normal = normalMeeting(ctx);
  const normalBefore = rowCounts(ctx, normal.meetingId);
  const t0 = Date.parse("2026-12-06T00:00:00.000Z");
  const at = (ms: number): Ctx => ({ ...ctx, now: () => new Date(t0 + ms).toISOString() });
  const limits = { stored: 2, perHour: 100, perDay: 100 };
  const meetings = () => (ctx.db.prepare("SELECT COUNT(*) AS n FROM meetings").get() as { n: number }).n;

  const a = createDemoMeeting(at(0), { limits });
  const b = createDemoMeeting(at(10 * MIN), { limits });
  const n = meetings();
  // 30분 뒤: 둘 다 1시간 미만이라 지우지 않고 429.
  expectError(() => createDemoMeeting(at(30 * MIN), { limits }), "rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  assert.equal(meetings(), n);
  assert.ok(isDemoMeeting(ctx.db, a.meetingId) && isDemoMeeting(ctx.db, b.meetingId));

  // 65분 뒤: a(65분)만 1시간이 지났다 → a를 밀어내고 c를 만든다. b(55분)는 남는다.
  const c = createDemoMeeting(at(65 * MIN), { limits });
  assert.equal(isDemoMeeting(ctx.db, a.meetingId), false);
  assert.ok(Object.values(rowCounts(ctx, a.meetingId)).every((x) => x === 0), JSON.stringify(rowCounts(ctx, a.meetingId)));
  expectError(() => resolveActor(ctx, a.token), "unauthorized");
  assert.ok(isDemoMeeting(ctx.db, b.meetingId) && isDemoMeeting(ctx.db, c.meetingId));
  assert.equal(meetings(), n);

  // 66분 뒤: b(56분)·c(1분) 모두 1시간 미만 → 429.
  expectError(() => createDemoMeeting(at(66 * MIN), { limits }), "rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  assert.ok(isDemoMeeting(ctx.db, b.meetingId) && isDemoMeeting(ctx.db, c.meetingId));
  assert.deepEqual(rowCounts(ctx, normal.meetingId), normalBefore, "일반 회의 행이 바뀌었다");
  assert.equal(isDemoMeeting(ctx.db, normal.meetingId), false);
});

test("시간당·하루 한도는 밀어내기·정리로 표식이 지워져도 줄지 않는다(생성 기록으로 센다)", () => {
  const { ctx } = setup();
  const t0 = Date.parse("2026-12-06T00:00:00.000Z");
  const at = (ms: number): Ctx => ({ ...ctx, now: () => new Date(t0 + ms).toISOString() });
  const limits = { stored: 1, perHour: 100, perDay: 2 };
  createDemoMeeting(at(0), { limits });
  const b = createDemoMeeting(at(2 * HOUR), { limits }); // 첫째를 밀어낸다
  assert.equal(listDemoMarkers(ctx.db).length, 1);
  // 표식은 1개뿐이지만 최근 24시간에 2개를 만들었다 → 429(b는 밀어낼 수 있는 나이지만 지우지 않는다).
  expectError(() => createDemoMeeting(at(4 * HOUR), { limits }), "rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  assert.equal(isDemoMeeting(ctx.db, b.meetingId), true);
  // 24시간이 지나면 다시 만든다.
  createDemoMeeting(at(DAY + 1), { limits });
  assert.equal(isDemoMeeting(ctx.db, b.meetingId), false);
  assert.equal((JSON.parse(getSetting(ctx.db, DEMO_CREATED_LOG_KEY)!) as string[]).length, 2, "24시간이 지난 기록은 버린다");
});

test("깨진 표식: 보관 자리를 차지하지 않고, 회의 createdAt + 보관 기간이 지나면 표식 키가 가리키는 회의만 지운다", () => {
  const { ctx } = setup();
  const normal = normalMeeting(ctx);
  const normalBefore = rowCounts(ctx, normal.meetingId);
  const t0 = Date.parse("2026-12-06T00:00:00.000Z");
  const at = (ms: number): Ctx => ({ ...ctx, now: () => new Date(t0 + ms).toISOString() });
  const broken = createDemoMeeting(at(0), { limits: { stored: 1 } });
  setSetting(ctx.db, demoMarkerKey(broken.meetingId), "{깨짐");
  assert.equal(getDemoMarker(ctx.db, broken.meetingId), null);
  // 여전히 체험 회의다(재생만, 실제 AI로 넘어가지 않음). 뷰의 정리 예정 시각은 회의 createdAt + 7일.
  const visitor = resolveActor(ctx, broken.token);
  const view = getMeetingView(ctx, visitor).demo!;
  assert.equal(view.expiresAt, new Date(t0 + 7 * DAY).toISOString());
  assert.deepEqual(view.syntheticParticipantIds, []);

  // 보관 한도 1이어도 깨진 표식은 자리를 차지하지 않는다.
  const fresh = createDemoMeeting(at(10 * MIN), { limits: { stored: 1 } });
  // 회의 행 없이 표식 줄만 남은 경우는 바로 지운다.
  setSetting(ctx.db, demoMarkerKey("mtg_orphan"), "null");
  assert.deepEqual(cleanupExpiredDemos(at(6 * DAY)), ["mtg_orphan"]);
  assert.equal(isDemoMeeting(ctx.db, broken.meetingId), true);

  // 7일 5분 뒤: 깨진 표식의 회의(0분에 만듦)만 지우고, 10분에 만든 체험과 일반 회의는 남는다.
  assert.deepEqual(cleanupExpiredDemos(at(7 * DAY + 5 * MIN)), [broken.meetingId]);
  assert.ok(Object.values(rowCounts(ctx, broken.meetingId)).every((x) => x === 0));
  assert.equal(isDemoMeeting(ctx.db, fresh.meetingId), true);
  assert.deepEqual(rowCounts(ctx, normal.meetingId), normalBefore, "일반 회의 행이 바뀌었다");
});

test("정리: 보관 기간이 지난 체험 회의만 모든 행과 함께 지우고, 일반 회의는 절대 지우지 않는다. 판례 번호는 다시 쓰지 않는다", async () => {
  const { ctx } = setup();
  const normal = normalMeeting(ctx);
  // 일반 회의에도 판례 하나(직접 넣는다)
  const normalPrecedent = { id: "prc_normal", seq: nextSeq(ctx.db, "precedents") };
  insert(ctx.db, "precedents", {
    id: normalPrecedent.id, seq: normalPrecedent.seq, code: `BM-${String(normalPrecedent.seq).padStart(4, "0")}`, decisionId: "dec_normal",
    meetingId: normal.meetingId, status: "active", supersededBy: null, supersedes: null, evidenceChanged: false, createdAt: ctx.now(),
    snapshot: {
      meetingTitle: "일반 회의", goal: null, agendaQuestion: "결제 응답이 늦으면 무엇을 보여 주나?", owner: { name: "가람", roleLabel: "PM" },
      cases: [], divergences: [], actions: [], approvedAt: ctx.now(),
      decision: { statement: "일반 결정", rationale: "일반 이유", dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, origin: "manual" },
    },
  });
  const demo = createDemoMeeting(ctx);
  const { visitor, code, precedentId } = await runDemoToPrecedent(ctx, demo.token);
  const demoSeq = get(ctx.db, "precedents", { id: precedentId })!.seq;
  assert.ok(demoSeq > normalPrecedent.seq);

  // 체험 판례는 그 체험 회의 안에서만 보인다(관리자 전체 열람, 다른 회의의 연결 후보에도 없다).
  const [org] = normal.actors;
  const adminAll = { allMeetings: true, hiddenMeetingId: null };
  assert.ok(!listPrecedents(ctx.db, { status: "all" }, adminAll).some((p) => p.code === code));
  assert.ok(!listPrecedents(ctx.db, { status: "all" }, casebookScope(ctx.db, org, { isAdmin: true })).some((p) => p.code === code));
  assert.ok(listPrecedents(ctx.db, { status: "all" }, adminAll).some((p) => p.id === normalPrecedent.id), "일반 판례는 그대로 보인다");
  expectError(() => getPrecedent(ctx.db, code, adminAll), "not_found");
  assert.equal(getPrecedent(ctx.db, code, casebookScope(ctx.db, visitor)).code, code);
  expectError(() => dispatch(ctx, org, { type: "link-precedent", precedentId, linked: true }), "invalid", /체험 회의의 결정 노트/);
  expectError(() => dispatch(ctx, visitor, { type: "link-precedent", precedentId: normalPrecedent.id, linked: true }), "invalid", /체험 회의의 결정 노트/);

  // 회의 범위 테이블 전부에 실제 행을 채운다(체험 흐름이 만들지 않는 자료·붙여넣기·답변·정렬·브리프 열람·실행 항목·이의·
  // 바꿔 말하기·후보·판례 연결 포함). 일반 회의에도 같은 테이블에 행을 채워 정리 뒤 그대로인지 본다.
  const demoAgendaId = list(ctx.db, "agenda", { meetingId: demo.meetingId })[0].id;
  const demoCardId = list(ctx.db, "cards", { participantId: visitor.participantId })[0].id;
  const seededDemo = seedAllTables(ctx, "demo", {
    meetingId: demo.meetingId, participantId: visitor.participantId, agendaId: demoAgendaId, cardId: demoCardId, precedentId: normalPrecedent.id,
  });
  seedAllTables(ctx, "normal", {
    meetingId: normal.meetingId, participantId: org.participantId, agendaId: normal.agendaId,
    cardId: list(ctx.db, "cards", { participantId: org.participantId })[0].id, precedentId: normalPrecedent.id,
  });
  const demoCounts = rowCounts(ctx, demo.meetingId);
  const empty = Object.entries(demoCounts).filter(([, n]) => n === 0).map(([t]) => t);
  assert.deepEqual(empty, [], `체험 회의에 행이 없는 테이블: ${empty.join(", ")}`);
  const normalBefore = rowCounts(ctx, normal.meetingId);
  assert.ok(Object.values(normalBefore).every((n) => n > 0), JSON.stringify(normalBefore));

  // 지운 뒤 어떤 테이블에도 남으면 안 되는 체험 회의의 id.
  const ids = (table: string, where: string) => (ctx.db.prepare(`SELECT id FROM ${table} WHERE ${where}`).all(demo.meetingId) as { id: string }[]).map((r) => r.id);
  const demoIds = [
    demo.meetingId, ...seededDemo,
    ...ids("participants", "meetingId = ?"), ...ids("agenda", "meetingId = ?"), ...ids("cards", "meetingId = ?"), ...ids("cases", "meetingId = ?"),
    ...ids("answers", "caseId IN (SELECT id FROM cases WHERE meetingId = ?)"), ...ids("divergences", "meetingId = ?"), ...ids("briefs", "meetingId = ?"),
    ...ids("decisions", "meetingId = ?"), ...ids("precedents", "meetingId = ?"), ...ids("aiRuns", "meetingId = ?"), ...ids("events", "meetingId = ?"),
  ];

  // 표식 없는 회의는 지우기를 거부하고 아무것도 지우지 않는다.
  expectError(() => deleteDemoMeeting(ctx.db, normal.meetingId), "invalid");
  assert.deepEqual(rowCounts(ctx, normal.meetingId), normalBefore);

  // 아직 만료 전: 정리해도 그대로.
  assert.deepEqual(cleanupExpiredDemos(ctx), []);
  assert.equal(isDemoMeeting(ctx.db, demo.meetingId), true);
  assert.deepEqual(rowCounts(ctx, demo.meetingId), demoCounts);

  // 8일 뒤: 체험 회의만 지운다.
  const later: Ctx = { ...ctx, now: () => new Date(Date.parse(ctx.now()) + 8 * DAY).toISOString() };
  assert.deepEqual(cleanupExpiredDemos(later), [demo.meetingId]);
  assert.deepEqual(rowCounts(ctx, normal.meetingId), normalBefore, "일반 회의 행이 바뀌었다");
  assert.ok(Object.values(rowCounts(ctx, demo.meetingId)).every((n) => n === 0), JSON.stringify(rowCounts(ctx, demo.meetingId)));
  const tables = (ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
  for (const table of tables) {
    const dump = JSON.stringify(ctx.db.prepare(`SELECT * FROM ${table}`).all());
    for (const id of demoIds) assert.ok(!dump.includes(`"${id}"`) && !dump.includes(`\\"${id}\\"`), `${table}에 체험 회의 id ${id}가 남았다`);
  }
  assert.deepEqual(ctx.db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(get(ctx.db, "precedents", { id: normalPrecedent.id })?.status, "active", "일반 판례가 바뀌었다");
  assert.equal(isDemoMeeting(ctx.db, demo.meetingId), false);
  // 지운 체험 판례의 번호는 다시 나오지 않는다.
  assert.equal(nextSeq(ctx.db, "precedents"), demoSeq + 1);
  // 방문자 링크는 더 이상 열리지 않는다.
  expectError(() => resolveActor(ctx, demo.token), "unauthorized");
});

test("거부: 체험 방문자는 판례 가져오기를 할 수 없고(자기 체험 판례 JSON 포함), 거부 뒤 회의·판례·연결 수가 그대로다", async () => {
  const { ctx } = setup();
  normalMeeting(ctx);
  const demo = createDemoMeeting(ctx);
  const { visitor, code } = await runDemoToPrecedent(ctx, demo.token);
  const detail = JSON.parse(JSON.stringify(getPrecedent(ctx.db, code, casebookScope(ctx.db, visitor)))) as unknown;
  const totals = () => Object.fromEntries(["meetings", "participants", "precedents", "precedentLinks", "decisions"].map((t) => [t, (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]));
  const before = totals();
  expectError(() => importPrecedents(ctx, detail, visitor), "invalid", DEMO_UNSUPPORTED_MESSAGE);
  expectError(() => importPrecedents(ctx, { precedents: [detail] }, visitor), "invalid", DEMO_UNSUPPORTED_MESSAGE);
  assert.deepEqual(totals(), before);
  // 관리자 전체 판례집에도 새 판례가 없다(체험 판례는 원래 보이지 않는다).
  assert.equal(listPrecedents(ctx.db, { status: "all" }, { allMeetings: true, hiddenMeetingId: null }).length, 0);
});

test("거부: 체험 회의의 합성 참석자는 링크 발급·정보 변경·제외가 안 된다", () => {
  const { ctx } = setup();
  const created = createDemoMeeting(ctx);
  const visitor = resolveActor(ctx, created.token);
  const [s0] = getDemoMarker(ctx.db, created.meetingId)!.syntheticParticipantIds;
  for (const c of [
    { type: "rotate-link", participantId: s0 },
    { type: "update-participant", participantId: s0, name: "실명", roleLabel: "역할" },
    { type: "remove-participant", participantId: s0 },
  ] as Command[]) {
    expectError(() => dispatch(ctx, visitor, c), "invalid", /예시 참석자/);
  }
  assert.equal(get(ctx.db, "participants", { id: s0 })!.tokenVersion, 1);
  // 방문자 자신의 링크는 새로 받을 수 있다.
  const rotated = dispatch(ctx, visitor, { type: "rotate-own-link" }).result as { token: string };
  assert.equal(resolveActor(ctx, rotated.token).participantId, visitor.participantId);
});

test("BM_DEMO: 기본 켜짐, 0이면 꺼짐(BM_ADMIN과 무관)", () => {
  assert.equal(isDemoEnabled({}), true);
  assert.equal(isDemoEnabled({ BM_DEMO: "1", BM_ADMIN: "0" }), true);
  assert.equal(isDemoEnabled({ BM_DEMO: "0", BM_ADMIN: "1" }), false);
});

test("HTTP: BM_ADMIN=0에서 GET·POST /api/demo가 동작하고 응답·뷰·명령 응답에 합성 참석자 토큰이 없다. 꺼지면 404", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-demo-"));
  const keys = ["BM_DATA_DIR", "BM_ADMIN", "BM_DEMO", "BM_LAN", "BM_TEST_MODE", "BM_AI_TRANSPORT"] as const;
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.BM_DATA_DIR = dir;
  process.env.BM_ADMIN = "0";
  process.env.BM_LAN = "1";
  delete process.env.BM_DEMO;
  delete process.env.BM_TEST_MODE;
  delete process.env.BM_AI_TRANSPORT;
  try {
    const { getAdminToken, getRuntime } = await import("@/server/runtime");
    const demoRoute = await import("@/app/api/demo/route");
    const meetingsRoute = await import("@/app/api/meetings/route");
    const viewRoute = await import("@/app/api/view/route");
    const commandRoute = await import("@/app/api/command/route");
    const origin = { origin: "http://127.0.0.1:3010", host: "127.0.0.1:3010" };

    const status = await demoRoute.GET();
    assert.equal(status.status, 200);
    assert.equal(status.headers.get("cache-control"), "no-store");
    assert.deepEqual(await status.json(), { ok: true, enabled: true });

    // 관리자 검사는 그대로: 관리자 토큰 없이 회의 만들기는 403.
    const meetingRes = await meetingsRoute.POST(new Request("http://127.0.0.1:3010/api/meetings", {
      method: "POST", headers: { ...origin, "content-type": "application/json" }, body: JSON.stringify({}),
    }));
    assert.equal(meetingRes.status, 403);

    const res = await demoRoute.POST(new Request("http://127.0.0.1:3010/api/demo", { method: "POST", headers: { ...origin, "content-type": "application/json" }, body: "{}" }));
    assert.equal(res.status, 201);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const text = await res.text();
    const body = JSON.parse(text) as { ok: boolean; meetingId: string; token: string; path: string };
    assert.deepEqual(Object.keys(body).sort(), ["meetingId", "ok", "path", "token"]);
    assert.equal(body.ok, true);
    assert.equal(body.path, `/p/${body.token}`);
    const ctx = getRuntime();
    const marker = getDemoMarker(ctx.db, body.meetingId)!;
    assert.equal(resolveActor(ctx, body.token).participantId, marker.visitorId);
    const synthTokens = marker.syntheticParticipantIds.map((id) => issueToken(ctx.secret, id, 1));
    const noSynth = (s: string, where: string) => {
      for (const t of synthTokens) assert.ok(!s.includes(t), `${where}에 합성 참석자 토큰`);
    };
    noSynth(text, "생성 응답");
    for (const id of marker.syntheticParticipantIds) assert.ok(!text.includes(id), "생성 응답에 합성 참석자 id");

    const auth = { authorization: `Bearer ${body.token}`, "content-type": "application/json" };
    const viewRes = await viewRoute.GET(new Request("http://127.0.0.1:3010/api/view", { headers: auth }));
    assert.equal(viewRes.status, 200);
    const viewText = await viewRes.text();
    noSynth(viewText, "뷰");
    const view = (JSON.parse(viewText) as { view: { demo: unknown } }).view;
    assert.deepEqual(view.demo, { syntheticParticipantIds: marker.syntheticParticipantIds, aiReplayed: true, expiresAt: marker.expiresAt });

    const post = (command: unknown) => commandRoute.POST(new Request("http://127.0.0.1:3010/api/command", { method: "POST", headers: auth, body: JSON.stringify(command) }));
    const submit = await post({ type: "submit-stance" });
    assert.equal(submit.status, 200);
    noSynth(await submit.text(), "명령 응답");
    const rotate = await post({ type: "rotate-link", participantId: marker.syntheticParticipantIds[0] });
    assert.equal(rotate.status, 422);
    noSynth(await rotate.text(), "거부 응답");
    const extraction = await post({ type: "run-extraction", artifactIds: ["art_none"] });
    assert.equal(extraction.status, 422);
    assert.equal(((await extraction.json()) as { error: { message: string } }).error.message, DEMO_UNSUPPORTED_MESSAGE);
    const artifact = await post({ type: "add-artifact", name: "big.md", kind: "doc", content: "x".repeat(1024) });
    assert.equal(artifact.status, 422);

    // 체험 링크(Bearer 또는 세션 쿠키)로는 판례·회의 가져오기, 파일 해석을 못 한다. 본문을 읽기 전에 422, 아무것도 쓰지 않는다.
    const casebookImport = await import("@/app/api/casebook/import/route");
    const meetingsImport = await import("@/app/api/meetings/import/route");
    const parseRoute = await import("@/app/api/parse/route");
    const totals = () => Object.fromEntries(["meetings", "participants", "precedents", "precedentLinks"].map((t) => [t, (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]));
    const before = totals();
    const rejectedDemo = async (res: Response, req: Request, where: string) => {
      assert.equal(res.status, 422, where);
      assert.deepEqual(await res.json(), { ok: false, error: { code: "invalid", message: DEMO_UNSUPPORTED_MESSAGE } }, where);
      assert.equal(req.bodyUsed, false, `${where}: 본문을 읽었다`);
    };
    const jsonReq = (path: string, headers: Record<string, string>) =>
      new Request(`http://127.0.0.1:3010${path}`, { method: "POST", headers: { ...origin, "content-type": "application/json", ...headers }, body: JSON.stringify({ precedents: [] }) });
    const bearer = { authorization: `Bearer ${body.token}` };
    const cookie = { cookie: `bm_session=${encodeURIComponent(body.token)}` };
    for (const [path, route] of [["/api/casebook/import", casebookImport], ["/api/meetings/import", meetingsImport]] as const) {
      for (const [how, headers] of [["Bearer", bearer], ["쿠키", cookie], ["Bearer + 관리자 토큰", { ...bearer, "x-admin-token": getAdminToken() }]] as const) {
        const req = jsonReq(path, headers);
        await rejectedDemo(await route.POST(req), req, `${path} ${how}`);
      }
    }
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1, 2, 3])], "memo.docx"));
    const parseReq = new Request("http://127.0.0.1:3010/api/parse", { method: "POST", headers: { ...origin, ...bearer }, body: form });
    await rejectedDemo(await parseRoute.POST(parseReq), parseReq, "/api/parse");
    assert.deepEqual(totals(), before, "가져오기 거부 뒤 회의·판례 수가 바뀌었다");
    // 관리자 검사는 그대로: 링크 없이 회의 가져오기는 403.
    assert.equal((await meetingsImport.POST(jsonReq("/api/meetings/import", {}))).status, 403);

    // 429(HTTP): 최근 1시간에 60개를 만들었으면 더 만들지 않는다.
    for (let i = 1; i < DEMO_LIMITS.perHour; i++) createDemoMeeting(ctx);
    const meetingsBefore = totals().meetings;
    const limited = await demoRoute.POST(new Request("http://127.0.0.1:3010/api/demo", { method: "POST", headers: origin }));
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { ok: false, error: { code: "rate_limited", message: DEMO_RATE_LIMIT_MESSAGE } });
    assert.equal(totals().meetings, meetingsBefore);

    // 다른 사이트에서 보낸 요청은 403.
    const cross = await demoRoute.POST(new Request("http://127.0.0.1:3010/api/demo", { method: "POST", headers: { origin: "https://evil.example", host: "127.0.0.1:3010" } }));
    assert.equal(cross.status, 403);

    // 꺼짐: GET enabled false, POST 404 not_found.
    process.env.BM_DEMO = "0";
    assert.deepEqual(await (await demoRoute.GET()).json(), { ok: true, enabled: false });
    const off = await demoRoute.POST(new Request("http://127.0.0.1:3010/api/demo", { method: "POST", headers: origin }));
    assert.equal(off.status, 404);
    assert.equal(((await off.json()) as { error: { code: string } }).error.code, "not_found");
    ctx.db.close();
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("서버 시작 때 보관 기간이 지난 체험 회의를 지우고, 기간이 남은 체험과 일반 회의는 남긴다", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-demo-start-"));
  const runtimeKey = Symbol.for("beforemeet.runtime");
  const g = globalThis as Record<symbol, unknown>;
  const prevRuntime = g[runtimeKey];
  const prevDir = process.env.BM_DATA_DIR;
  try {
    // 지난 프로세스가 8일 전에 만든 체험 회의와 일반 회의, 방금 만든 체험 회의가 있는 DB 파일.
    const old = makeTestCtx({ path: join(dir, "beforemeet.sqlite"), start: new Date(Date.now() - 8 * DAY).toISOString() });
    const normal = normalMeeting(old);
    // 먼저 방금 것을 만든다(만들기는 지난 체험을 정리하므로, 8일 전 것을 나중에 그 시각으로 만든다).
    const recent = createDemoMeeting({ ...old, now: () => new Date().toISOString() });
    const expired = createDemoMeeting(old);
    assert.equal(isDemoMeeting(old.db, expired.meetingId), true);
    const normalBefore = rowCounts(old, normal.meetingId);
    old.db.close();

    // 새 프로세스의 시작(런타임 생성)을 흉내 낸다.
    process.env.BM_DATA_DIR = dir;
    delete g[runtimeKey];
    const { getRuntime } = await import("@/server/runtime");
    const ctx = getRuntime();
    assert.equal(isDemoMeeting(ctx.db, expired.meetingId), false);
    assert.ok(Object.values(rowCounts(ctx, expired.meetingId)).every((n) => n === 0), JSON.stringify(rowCounts(ctx, expired.meetingId)));
    assert.equal(isDemoMeeting(ctx.db, recent.meetingId), true);
    assert.equal(rowCounts(ctx, recent.meetingId).meetings, 1);
    assert.deepEqual(rowCounts(ctx, normal.meetingId), normalBefore, "일반 회의 행이 바뀌었다");
    ctx.db.close();
  } finally {
    if (prevRuntime === undefined) delete g[runtimeKey];
    else g[runtimeKey] = prevRuntime;
    if (prevDir === undefined) delete process.env.BM_DATA_DIR;
    else process.env.BM_DATA_DIR = prevDir;
    rmSync(dir, { recursive: true, force: true });
  }
});
