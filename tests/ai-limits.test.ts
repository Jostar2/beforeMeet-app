// 연속 클릭·동시 실행 점검(이슈 #14 E5). 명세: docs/spec/architecture.md "제한", docs/spec/ai.md "실행 제한과 비용".
// 평가자가 연속으로 누르거나 여러 회의에서 한꺼번에 눌러도 서버가 죽지 않고, 상한을 넘는 요청은 429로 거절되며, 끝나면 다시 받는다.
// 실제 AI는 부르지 않는다: 문을 열 때까지 기다리는 고정 응답 전송을 쓴다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { AI_BUSY_MESSAGE, AI_FAILURE_MESSAGES } from "@/ai/failure";
import { createAiRunner, estimateRun, serverActiveAiCalls } from "@/ai/jobs";
import { DEMO_REPLAY_MODEL } from "@/ai/demo-replay";
import { AiCallError, FixtureTransport, type AiTransport } from "@/ai/transport";
import { AI_LIMITS } from "@/server/limits";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { getMeetingView } from "@/server/view";
import { toErrorResponse } from "@/server/http";
import { closeInterruptedRuns } from "@/server/runtime";
import { createDemoMeeting } from "@/server/demo/lifecycle";
import { estimateMeetingDraft, generateMeetingDraft } from "@/server/meeting-draft";
import { insert, list } from "@/server/repo";
import type { Actor, Ctx } from "@/server/context";
import { DomainError } from "@/domain/errors";

/** 문을 열 때까지 응답을 미루는 전송. 열면 고정 응답(실제 스키마·근거 검증을 거친다)을 돌려준다. */
function gatedSetup() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const transport: AiTransport = {
    async callStructured(req) {
      calls++;
      await gate;
      return new FixtureTransport("e2e/fixtures/ai").callStructured(req);
    },
  };
  let ctxRef: Ctx | null = null;
  const ctx = makeTestCtx({ ai: createAiRunner({ getCtx: () => ctxRef!, transport }) });
  ctxRef = ctx;
  return { ctx, release: () => release(), calls: () => calls };
}

/** 여는 사람 + 1명이 목적·안건 카드를 내고 제출한 일반 회의. 사례 만들기를 바로 누를 수 있다. */
function readyMeeting(ctx: Ctx, n: number): { organizer: Actor; agendaId: string } {
  const created = createMeeting(ctx, {
    title: `평가 회의 ${n}`, scheduledAt: null, goal: "출시 범위를 정한다", nonGoals: null, successCriteria: null,
    organizer: { name: `가람${n}`, roleLabel: "PM" }, participants: [{ name: `보라${n}`, roleLabel: "백엔드" }],
    agenda: [{ question: "결제가 늦으면 무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  const actors = created.participants.map((p) => resolveActor(ctx, p.token));
  const agendaId = list(ctx.db, "agenda", { meetingId: created.meetingId })[0].id;
  for (const [i, a] of actors.entries()) {
    dispatch(ctx, a, { type: "create-card", agendaId: null, kind: "goal", text: `목적 이해 ${n}-${i}` });
    dispatch(ctx, a, { type: "create-card", agendaId, kind: "constraint", text: `안건 카드 ${n}-${i}` });
    dispatch(ctx, a, { type: "submit-stance" });
  }
  return { organizer: actors[0], agendaId };
}

function expectError(fn: () => unknown, code: string, message?: string | RegExp): DomainError {
  let caught: DomainError | null = null;
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof DomainError, String(e));
    assert.equal(e.code, code, e.message);
    if (typeof message === "string") assert.equal(e.message, message);
    else if (message) assert.match(e.message, message);
    caught = e;
    return true;
  });
  return caught!;
}

const activeRuns = (ctx: Ctx) => list(ctx.db, "aiRuns").filter((r) => r.status === "queued" || r.status === "running");

test("연속 클릭: 같은 회의·단계·안건을 5번 눌러도 실행은 1개, 나머지는 '같은 실행이 진행 중', 끝나면 다시 받는다", async () => {
  const { ctx, release, calls } = gatedSetup();
  try {
    const { organizer, agendaId } = readyMeeting(ctx, 1);
    const click = () => dispatch(ctx, organizer, { type: "generate-cases", agendaId });
    const first = click().result as { runId: string };
    for (let i = 0; i < 4; i++) expectError(click, "invalid", /같은 실행이 진행 중입니다/);
    assert.equal(list(ctx.db, "aiRuns").length, 1);
    // 다른 단계(갈린 지점 찾기)는 공개 사례가 없어 조건 검사에서 거절된다. 실행이 늘지 않는다.
    expectError(() => dispatch(ctx, organizer, { type: "run-comparison", agendaId }), "invalid");
    assert.equal(list(ctx.db, "aiRuns").length, 1);
    await new Promise((r) => setImmediate(r));
    assert.equal(calls(), 1, "전송은 한 번만 불린다");
    release();
    await ctx.ai.drain();
    const done = getMeetingView(ctx, organizer).runs.find((r) => r.id === first.runId)!;
    assert.equal(done.status, "succeeded", done.error ?? "");
    // 끝나면 다시 누를 수 있다.
    const again = click().result as { runId: string };
    assert.notEqual(again.runId, first.runId);
    await ctx.ai.drain();
  } finally {
    release();
    ctx.db.close();
  }
});

test(`동시 실행: 서로 다른 회의 20곳에서 한꺼번에 눌러도 ${AI_LIMITS.concurrentPerServer}개만 돌고 나머지는 429, 끝나면 다시 받는다`, async () => {
  assert.equal(AI_LIMITS.concurrentPerServer, 6);
  const { ctx, release, calls } = gatedSetup();
  try {
    const meetings = Array.from({ length: 20 }, (_, i) => readyMeeting(ctx, i + 1));
    const accepted: string[] = [];
    const rejected: DomainError[] = [];
    for (const m of meetings) {
      try {
        accepted.push((dispatch(ctx, m.organizer, { type: "generate-cases", agendaId: m.agendaId }).result as { runId: string }).runId);
      } catch (e) {
        assert.ok(e instanceof DomainError, String(e));
        rejected.push(e);
      }
    }
    assert.equal(accepted.length, AI_LIMITS.concurrentPerServer);
    assert.equal(rejected.length, 20 - AI_LIMITS.concurrentPerServer);
    for (const e of rejected) {
      assert.equal(e.code, "rate_limited");
      assert.equal(e.message, AI_BUSY_MESSAGE);
    }
    assert.equal(toErrorResponse(rejected[0]).status, 429);
    assert.equal(activeRuns(ctx).length, AI_LIMITS.concurrentPerServer, "거절된 요청은 실행 행을 남기지 않는다");
    assert.equal(serverActiveAiCalls(ctx), AI_LIMITS.concurrentPerServer);
    // 실행 전 예상(POST /api/estimate)도 같은 문장으로 막힌다.
    const waiting = meetings[accepted.length];
    expectError(() => estimateRun(ctx, waiting.organizer, { stage: "cases", agendaId: waiting.agendaId }), "rate_limited", AI_BUSY_MESSAGE);

    await new Promise((r) => setImmediate(r));
    assert.equal(calls(), AI_LIMITS.concurrentPerServer);
    release();
    await ctx.ai.drain();
    assert.ok(list(ctx.db, "aiRuns").every((r) => r.status === "succeeded"), JSON.stringify(list(ctx.db, "aiRuns").map((r) => r.error)));
    assert.equal(serverActiveAiCalls(ctx), 0);
    // 끝나면 거절됐던 회의도 다시 받는다.
    for (const m of meetings.slice(accepted.length, accepted.length + AI_LIMITS.concurrentPerServer)) {
      dispatch(ctx, m.organizer, { type: "generate-cases", agendaId: m.agendaId });
    }
    await ctx.ai.drain();
    assert.equal(list(ctx.db, "aiRuns").filter((r) => r.status === "succeeded").length, AI_LIMITS.concurrentPerServer * 2);
  } finally {
    release();
    ctx.db.close();
  }
});

test("동시 실행 상한: 상한+1번째는 거부, 하나가 끝나면 그 자리만큼 다시 허용. 진행 중인 회의 초안도 센다", async () => {
  const { ctx, release } = gatedSetup();
  try {
    const meetings = Array.from({ length: AI_LIMITS.concurrentPerServer + 1 }, (_, i) => readyMeeting(ctx, i + 1));
    // 진행 중인 회의 초안 1개 + 실행 5개 = 6
    ctx.db.prepare("INSERT INTO meetingDraftRuns (id,inputHash,model,effort,status,inputChars,usage,startedAt,finishedAt) VALUES ('draft_1','h','m','low','running',0,NULL,?,NULL)").run(ctx.now());
    for (const m of meetings.slice(0, AI_LIMITS.concurrentPerServer - 1)) dispatch(ctx, m.organizer, { type: "generate-cases", agendaId: m.agendaId });
    const last = meetings[AI_LIMITS.concurrentPerServer - 1];
    const press = () => dispatch(ctx, last.organizer, { type: "generate-cases", agendaId: last.agendaId });
    expectError(press, "rate_limited", AI_BUSY_MESSAGE);
    // 회의 초안이 끝나면 한 자리가 빈다.
    ctx.db.prepare("UPDATE meetingDraftRuns SET status = 'succeeded', finishedAt = ? WHERE id = 'draft_1'").run(ctx.now());
    assert.ok(press().result);
    expectError(() => dispatch(ctx, meetings[AI_LIMITS.concurrentPerServer].organizer, { type: "generate-cases", agendaId: meetings[AI_LIMITS.concurrentPerServer].agendaId }), "rate_limited", AI_BUSY_MESSAGE);

    // 회의 초안도 서버 상한에 막힌다(실제 AI를 부르기 전에).
    const input = { files: [{ name: "release.md", content: "출시는 결제 안정화부터 검토합니다." }], instruction: "" };
    const e = estimateMeetingDraft(ctx, input);
    let draftCalls = 0;
    const counting: AiTransport = { async callStructured() { draftCalls++; throw new Error("불리면 안 된다"); } };
    await assert.rejects(generateMeetingDraft(ctx, input, { expectedInputHash: e.inputHash, requestId: e.requestId }, counting), (err: unknown) =>
      err instanceof DomainError && err.code === "rate_limited" && err.message === AI_BUSY_MESSAGE);
    assert.equal(draftCalls, 0);
    release();
    await ctx.ai.drain();
  } finally {
    release();
    ctx.db.close();
  }
});

test("체험 회의의 재생 실행은 서버 동시 실행 상한에 세지도 막히지도 않는다", async () => {
  const { ctx, release } = gatedSetup();
  try {
    const meetings = Array.from({ length: AI_LIMITS.concurrentPerServer }, (_, i) => readyMeeting(ctx, i + 1));
    for (const m of meetings) dispatch(ctx, m.organizer, { type: "generate-cases", agendaId: m.agendaId });
    assert.equal(serverActiveAiCalls(ctx), AI_LIMITS.concurrentPerServer);

    const demo = createDemoMeeting(ctx);
    const visitor = resolveActor(ctx, demo.token);
    dispatch(ctx, visitor, { type: "submit-stance" });
    const agendaId = getMeetingView(ctx, visitor).agenda[0].id;
    const { runId } = dispatch(ctx, visitor, { type: "generate-cases", agendaId }).result as { runId: string };
    assert.equal(serverActiveAiCalls(ctx), AI_LIMITS.concurrentPerServer, "재생 실행은 세지 않는다");
    // 재생은 문(실제 전송)과 무관하게 끝난다.
    for (let i = 0; i < 20 && getMeetingView(ctx, visitor).runs.find((r) => r.id === runId)?.status !== "succeeded"; i++) await new Promise((r) => setImmediate(r));
    const run = getMeetingView(ctx, visitor).runs.find((r) => r.id === runId)!;
    assert.equal(run.status, "succeeded", run.error ?? "");
    assert.equal(run.model, DEMO_REPLAY_MODEL);
    // 체험이 아닌 회의는 여전히 막힌다.
    const extra = readyMeeting(ctx, 99);
    expectError(() => dispatch(ctx, extra.organizer, { type: "generate-cases", agendaId: extra.agendaId }), "rate_limited", AI_BUSY_MESSAGE);
    release();
    await ctx.ai.drain();
  } finally {
    release();
    ctx.db.close();
  }
});

test("서버 재시작: 대기·실행 중이던 실행을 '다시 시도' 문장으로 닫고, 동시 실행 자리를 돌려준다", () => {
  const ctx = makeTestCtx();
  try {
    const base = { stage: "cases" as const, targetId: "agd_x", model: "m", effort: "low" as const, error: null, privateTo: null, inputHash: "h", request: {}, staleInput: false, created: 0, dropped: 0, skipped: 0, inputChars: 0, usage: null, finishedAt: null, startedAt: ctx.now() };
    insert(ctx.db, "aiRuns", { ...base, id: "run_q", meetingId: "mtg_a", actorId: "par_a", status: "queued" });
    insert(ctx.db, "aiRuns", { ...base, id: "run_r", meetingId: "mtg_b", actorId: "par_b", status: "running" });
    insert(ctx.db, "aiRuns", { ...base, id: "run_s", meetingId: "mtg_c", actorId: "par_c", status: "succeeded" });
    ctx.db.prepare("INSERT INTO meetingDraftRuns (id,inputHash,model,effort,status,inputChars,usage,startedAt,finishedAt) VALUES ('draft_r','h','m','low','running',0,NULL,?,NULL)").run(ctx.now());
    assert.equal(serverActiveAiCalls(ctx), 3);
    closeInterruptedRuns(ctx.db, ctx.now());
    const rows = list(ctx.db, "aiRuns");
    assert.deepEqual(rows.filter((r) => r.status === "failed").map((r) => [r.id, r.error]).sort(), [["run_q", AI_FAILURE_MESSAGES.restart], ["run_r", AI_FAILURE_MESSAGES.restart]]);
    assert.match(AI_FAILURE_MESSAGES.restart, /다시 시도해 주세요/);
    assert.equal(rows.find((r) => r.id === "run_s")!.error, null);
    assert.equal(serverActiveAiCalls(ctx), 0);
  } finally {
    ctx.db.close();
  }
});

// ── 검토 H1: 실패 기록이 안 된 행이 자리를 영구히 차지하지 않는다 ─────────────────

/** 시계를 앞으로 돌릴 수 있는 ctx. */
function withClock(ctx: Ctx): { advance: (ms: number) => void } {
  const base = ctx.now.bind(ctx);
  let offset = 0;
  ctx.now = () => new Date(Date.parse(base()) + offset).toISOString();
  return { advance: (ms) => { offset += ms; } };
}

/** console.error·warn을 모은다. */
async function captureLogs<T>(fn: () => Promise<T>): Promise<{ value: T; logs: string[] }> {
  const logs: string[] = [];
  const [error, warn] = [console.error, console.warn];
  console.error = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
  console.warn = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
  try {
    return { value: await fn(), logs };
  } finally {
    console.error = error;
    console.warn = warn;
  }
}

test("H1 경로 1: 실행기가 실행 맥락을 얻지 못하면(.catch) 행을 failed로 닫아 자리를 돌려준다", async () => {
  let calls = 0;
  let ctxRef: Ctx | null = null;
  // 실행마다 첫 getCtx(실행 시작)는 던지고 두 번째(안전망)는 돌려준다. 실행을 하나씩 끝까지 돌려 순서를 고정한다.
  const getCtx = () => {
    calls++;
    if (calls % 2 === 1) throw new Error("실행 맥락 없음");
    return ctxRef!;
  };
  const transport: AiTransport = { async callStructured() { throw new Error("불리면 안 된다"); } };
  const ctx = makeTestCtx({ ai: createAiRunner({ getCtx, transport }) });
  ctxRef = ctx;
  try {
    const meetings = Array.from({ length: AI_LIMITS.concurrentPerServer + 2 }, (_, i) => readyMeeting(ctx, i + 1));
    const { logs } = await captureLogs(async () => {
      for (const m of meetings) {
        dispatch(ctx, m.organizer, { type: "generate-cases", agendaId: m.agendaId });
        await ctx.ai.drain();
      }
    });
    const rows = list(ctx.db, "aiRuns");
    assert.equal(rows.length, meetings.length, "상한에 걸리지 않고 모두 받았다");
    assert.ok(rows.every((r) => r.status === "failed" && r.error === AI_FAILURE_MESSAGES.internal), JSON.stringify(rows.map((r) => [r.status, r.error])));
    assert.equal(serverActiveAiCalls(ctx), 0);
    assert.ok(logs.some((l) => l.includes("실행기를 시작하지 못함")));
  } finally {
    ctx.db.close();
  }
});

test("H1 경로 1(닫기도 실패): 행이 남아 6건이 차면 거절하며 로그를 남기고, 20분이 지나면 세지 않아 다시 받는다", async () => {
  const transport: AiTransport = { async callStructured() { throw new Error("불리면 안 된다"); } };
  const ctx = makeTestCtx({ ai: createAiRunner({ getCtx: () => { throw new Error("실행 맥락 없음"); }, transport }) });
  const clock = withClock(ctx);
  try {
    const meetings = Array.from({ length: AI_LIMITS.concurrentPerServer + 1 }, (_, i) => readyMeeting(ctx, i + 1));
    const { logs } = await captureLogs(async () => {
      for (const m of meetings.slice(0, AI_LIMITS.concurrentPerServer)) {
        dispatch(ctx, m.organizer, { type: "generate-cases", agendaId: m.agendaId });
        await ctx.ai.drain();
      }
      const last = meetings[AI_LIMITS.concurrentPerServer];
      expectError(() => dispatch(ctx, last.organizer, { type: "generate-cases", agendaId: last.agendaId }), "rate_limited", AI_BUSY_MESSAGE);
    });
    assert.equal(activeRuns(ctx).length, AI_LIMITS.concurrentPerServer, "닫지 못한 행이 남았다");
    assert.ok(logs.some((l) => l.includes("실행 행을 실패로 닫지 못함")), "닫기 실패 로그");
    const reject = logs.find((l) => l.includes("서버 동시 실행 상한"));
    assert.ok(reject, "거절 로그");
    assert.match(reject!, new RegExp(`점유 ${AI_LIMITS.concurrentPerServer}, 가장 오래된 실행 \\d+초 전 시작`));
    assert.ok(!reject!.includes("평가 회의") && !reject!.includes("안건 카드"), "로그에 회의 내용 없음");

    // 19분 뒤에도 아직 센다.
    clock.advance(19 * 60 * 1000);
    assert.equal(serverActiveAiCalls(ctx), AI_LIMITS.concurrentPerServer);
    // 20분이 지나면 끝나지 못한 행으로 보고 세지 않는다. 같은 안건도 다시 누를 수 있다.
    clock.advance(2 * 60 * 1000);
    assert.equal(serverActiveAiCalls(ctx), 0);
    const last = meetings[AI_LIMITS.concurrentPerServer];
    const first = meetings[0];
    await captureLogs(async () => {
      assert.ok(dispatch(ctx, last.organizer, { type: "generate-cases", agendaId: last.agendaId }).result);
      assert.ok(dispatch(ctx, first.organizer, { type: "generate-cases", agendaId: first.agendaId }).result, "같은 회의·단계·안건의 남은 행도 중복으로 보지 않는다");
      await ctx.ai.drain();
    });
  } finally {
    ctx.db.close();
  }
});

test("H1 경로 2: 실패 기록 트랜잭션이 실패해도 이벤트 없이 행을 failed로 닫아 자리를 돌려준다", async () => {
  let breakEvents = false;
  let ctxRef: Ctx | null = null;
  const transport: AiTransport = {
    async callStructured() {
      breakEvents = true; // 실패 기록 중 이벤트 id 생성이 던진다.
      throw new AiCallError("OpenAI API가 HTTP 503로 응답했습니다.", "http", 503);
    },
  };
  const ctx = makeTestCtx({ ai: createAiRunner({ getCtx: () => ctxRef!, transport }) });
  ctxRef = ctx;
  const newId = ctx.newId.bind(ctx);
  ctx.newId = (kind) => {
    if (breakEvents && kind === "event") throw new Error("이벤트 id를 만들지 못함");
    return newId(kind);
  };
  try {
    const meetings = Array.from({ length: AI_LIMITS.concurrentPerServer + 2 }, (_, i) => readyMeeting(ctx, i + 1));
    const { logs } = await captureLogs(async () => {
      for (const m of meetings) {
        dispatch(ctx, m.organizer, { type: "generate-cases", agendaId: m.agendaId });
        await ctx.ai.drain();
        breakEvents = false;
      }
    });
    const rows = list(ctx.db, "aiRuns");
    assert.equal(rows.length, meetings.length, "상한에 걸리지 않고 모두 받았다");
    assert.ok(rows.every((r) => r.status === "failed" && r.error === AI_FAILURE_MESSAGES.busy(503) && r.finishedAt), JSON.stringify(rows.map((r) => [r.status, r.error])));
    assert.equal(list(ctx.db, "events").filter((e) => e.type === "ai.failed").length, 0, "실패 이벤트는 남지 못했다");
    assert.equal(serverActiveAiCalls(ctx), 0);
    assert.ok(logs.some((l) => l.includes("실패 기록을 남기지 못함")));
  } finally {
    ctx.db.close();
  }
});
