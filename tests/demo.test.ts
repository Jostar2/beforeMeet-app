// 혼자 체험 모드(이슈 #11 E2). 명세: docs/spec/domain.md "혼자 체험 회의", architecture.md "체험", ai.md "전송 계층".
// 성공: :memory: DB + dispatch로 체험 생성부터 판례까지 방문자 혼자 돈다(재생 AI, 합성 답 자동).
// 거부: 꺼짐 404, 한도 429, 재생 불가 AI 명령 422, 체험이 아닌 회의의 재생 전송 미선택, 정리가 일반 회의를 지우지 않음,
// 공개 전 합성 답 비노출, 응답에 합성 토큰 없음.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCtx } from "./helpers";
import type { Actor, Ctx } from "@/server/context";
import { createDemoMeeting, cleanupExpiredDemos, deleteDemoMeeting, DEMO_RATE_LIMIT_MESSAGE, isDemoEnabled } from "@/server/demo/lifecycle";
import { DEMO_NOT_PREPARED_MESSAGE, DEMO_UNSUPPORTED_MESSAGE, getDemoMarker, isDemoMeeting } from "@/server/demo/marker";
import { PAYMENT_DELAY_SCENARIO as SCENARIO } from "@/server/demo/scenario";
import { dispatch } from "@/server/commands/dispatch";
import { createMeeting } from "@/server/commands/meeting";
import { getMeetingView } from "@/server/view";
import { issueToken, resolveActor } from "@/server/auth";
import { casebookScope, getPrecedent, listPrecedents } from "@/server/casebook";
import { exportMeetingBundle } from "@/server/backup";
import { monthChars } from "@/server/usage";
import { setPlan } from "@/server/settings";
import { get, insert, list, nextSeq, update } from "@/server/repo";
import { findDueNotifications, sendNow } from "@/server/notify";
import { createAiRunner, estimateRun, transportForRun } from "@/ai/jobs";
import { DEMO_REPLAY_MODEL, DemoReplayTransport } from "@/ai/demo-replay";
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

/** 이 회의를 가리키는 행 수(정리 전후 비교용). */
function rowCounts(ctx: Ctx, meetingId: string): Record<string, number> {
  const n = (sql: string) => (ctx.db.prepare(sql).get(meetingId) as { n: number }).n;
  const pids = "SELECT id FROM participants WHERE meetingId = ?";
  return {
    meetings: n("SELECT COUNT(*) AS n FROM meetings WHERE id = ?"),
    participants: n("SELECT COUNT(*) AS n FROM participants WHERE meetingId = ?"),
    agenda: n("SELECT COUNT(*) AS n FROM agenda WHERE meetingId = ?"),
    cards: n("SELECT COUNT(*) AS n FROM cards WHERE meetingId = ?"),
    submissions: n(`SELECT COUNT(*) AS n FROM submissions WHERE participantId IN (${pids})`),
    cases: n("SELECT COUNT(*) AS n FROM cases WHERE meetingId = ?"),
    answers: n("SELECT COUNT(*) AS n FROM answers WHERE caseId IN (SELECT id FROM cases WHERE meetingId = ?)"),
    divergences: n("SELECT COUNT(*) AS n FROM divergences WHERE meetingId = ?"),
    briefs: n("SELECT COUNT(*) AS n FROM briefs WHERE meetingId = ?"),
    decisions: n("SELECT COUNT(*) AS n FROM decisions WHERE meetingId = ?"),
    precedents: n("SELECT COUNT(*) AS n FROM precedents WHERE meetingId = ?"),
    aiRuns: n("SELECT COUNT(*) AS n FROM aiRuns WHERE meetingId = ?"),
    events: n("SELECT COUNT(*) AS n FROM events WHERE meetingId = ?"),
  };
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
  assert.equal(v.meeting.title.includes("합성"), true);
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
  // 방문자가 더한 안건에는 재생할 결과가 없다: 실행 전에 422.
  const added = dispatch(ctx, visitor, { type: "add-agenda", question: "방문자가 더한 안건?", context: null, ownerId: visitor.participantId, reversibility: "two-way" }).result as { agendaId: string };
  dispatch(ctx, visitor, { type: "create-card", agendaId: added.agendaId, kind: "question", text: "방문자 카드" });
  expectError(() => estimateRun(ctx, visitor, { stage: "cases", agendaId: added.agendaId }), "invalid", DEMO_NOT_PREPARED_MESSAGE);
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
  const { ctx } = setup();
  const count = () => (ctx.db.prepare("SELECT COUNT(*) AS n FROM meetings").get() as { n: number }).n;
  createDemoMeeting(ctx, { limits: { perHour: 2 } });
  createDemoMeeting(ctx, { limits: { perHour: 2 } });
  expectError(() => createDemoMeeting(ctx, { limits: { perHour: 2 } }), "rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  expectError(() => createDemoMeeting(ctx, { limits: { perDay: 2 } }), "rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  expectError(() => createDemoMeeting(ctx, { limits: { stored: 2 } }), "rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  assert.equal(count(), 2);
  createDemoMeeting(ctx, { limits: { perHour: 3, perDay: 3, stored: 3 } });
  assert.equal(count(), 3);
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
  expectError(() => dispatch(ctx, org, { type: "link-precedent", precedentId, linked: true }), "invalid", /체험 회의의 판례/);
  expectError(() => dispatch(ctx, visitor, { type: "link-precedent", precedentId: normalPrecedent.id, linked: true }), "invalid", /체험 회의의 판례/);

  // 표식 없는 회의는 지우기를 거부하고 아무것도 지우지 않는다.
  const normalBefore = rowCounts(ctx, normal.meetingId);
  expectError(() => deleteDemoMeeting(ctx.db, normal.meetingId), "invalid");
  assert.deepEqual(rowCounts(ctx, normal.meetingId), normalBefore);

  // 아직 만료 전: 정리해도 그대로.
  assert.deepEqual(cleanupExpiredDemos(ctx), []);
  assert.equal(isDemoMeeting(ctx.db, demo.meetingId), true);

  // 8일 뒤: 체험 회의만 지운다.
  const later: Ctx = { ...ctx, now: () => new Date(Date.parse(ctx.now()) + 8 * 24 * 60 * 60 * 1000).toISOString() };
  const demoPids = list(ctx.db, "participants", { meetingId: demo.meetingId }).map((p) => p.id);
  assert.deepEqual(cleanupExpiredDemos(later), [demo.meetingId]);
  assert.deepEqual(rowCounts(ctx, normal.meetingId), normalBefore, "일반 회의 행이 바뀌었다");
  assert.ok(Object.values(rowCounts(ctx, demo.meetingId)).every((n) => n === 0), JSON.stringify(rowCounts(ctx, demo.meetingId)));
  for (const pid of demoPids) {
    for (const table of ["artifacts", "candidates", "submissions"] as const) {
      assert.equal((ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE participantId = ?`).get(pid) as { n: number }).n, 0);
    }
  }
  assert.equal(isDemoMeeting(ctx.db, demo.meetingId), false);
  assert.equal(getMeetingView(ctx, org).meeting.id, normal.meetingId);
  // 지운 체험 판례의 번호는 다시 나오지 않는다.
  assert.equal(nextSeq(ctx.db, "precedents"), demoSeq + 1);
  // 방문자 링크는 더 이상 열리지 않는다.
  expectError(() => resolveActor(ctx, demo.token), "unauthorized");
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
    expectError(() => dispatch(ctx, visitor, c), "invalid", /합성 참석자/);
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
    const { getRuntime } = await import("@/server/runtime");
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
