// AI 실패 분류(다시 시도 / 운영자 조치)와 OpenAI 전송 재시도(이슈 #14 E5). 명세: docs/spec/ai.md "실패 분류와 재시도".
// 실제 AI를 부르지 않는다: 가짜 fetch와 고정 전송만 쓴다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { AI_FAILURE_MESSAGES, describeAiFailure, isTransientHttp, providerErrorCode, type AiFailureFacts } from "@/ai/failure";
import { AiCallError, AiOutputError, OPENAI_RETRY, OpenAiApiTransport, createDefaultTransport, retryAfterMs, type AiCallRequest, type AiTransport } from "@/ai/transport";
import { createAiRunner, createRun } from "@/ai/jobs";
import { SCHEMAS } from "@/ai/schemas";
import { estimateMeetingDraft, generateMeetingDraft } from "@/server/meeting-draft";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { transaction } from "@/server/db";
import { get, list } from "@/server/repo";
import type { Ctx } from "@/server/context";
import { DomainError } from "@/domain/errors";

const FAKE_KEY = "sk-test-LEAKKEY-0123456789";
const FAKE_BASE = "https://internal-ai.example.invalid";
const BODY_LEAK = "PROVIDER_BODY_LEAK_7d1e";

/** 사용자 문장에 들어가면 안 되는 것: 폐기 용어, 키, 주소, 제공사 본문. */
function assertClean(message: string, where: string): void {
  assert.ok(!message.includes("게이트웨이"), `${where}: "게이트웨이"`);
  assert.ok(!/sk-[A-Za-z0-9]/.test(message), `${where}: 키 모양`);
  assert.ok(!/https?:\/\//.test(message), `${where}: 주소`);
  assert.ok(!message.includes(FAKE_KEY) && !message.includes(BODY_LEAK), `${where}: 원문`);
}

const RETRY = /다시 시도/;
const OPERATOR = /운영자에게 알려 주세요/;

test("실패 분류: 종류·상태 코드마다 사용자 문장과 다시 시도 가능 여부", () => {
  const table: [string, AiFailureFacts, "retry" | "operator", RegExp][] = [
    ["401", { kind: "http", status: 401, providerCode: "invalid_api_key" }, "operator", /AI 연결 설정에 문제가 있어 지금은 실행할 수 없습니다\(HTTP 401\)/],
    ["403", { kind: "http", status: 403 }, "operator", /\(HTTP 403\)/],
    ["404 모델 없음", { kind: "http", status: 404, providerCode: "model_not_found" }, "operator", /\(HTTP 404\)/],
    ["400", { kind: "http", status: 400 }, "operator", /\(HTTP 400\)/],
    ["429 사용 한도 소진", { kind: "http", status: 429, providerCode: "insufficient_quota" }, "operator", /\(HTTP 429\)/],
    ["429 일시 과부하", { kind: "http", status: 429, providerCode: "rate_limit_exceeded" }, "retry", /일시적으로 요청을 처리하지 못했습니다\(HTTP 429\)/],
    ["500", { kind: "http", status: 500 }, "retry", /\(HTTP 500\)/],
    ["503", { kind: "http", status: 503 }, "retry", /\(HTTP 503\)/],
    ["상태 없는 http", { kind: "http", status: null }, "retry", /일시적으로/],
    ["시간 초과", { kind: "timeout" }, "retry", /제한 시간/],
    ["연결 실패", { kind: "network" }, "retry", /연결하지 못했습니다/],
    ["형식 오류", { kind: "format" }, "retry", /형식이 맞지 않아/],
    ["응답 끊김", { kind: "stream" }, "retry", /중간에 끊겼습니다/],
    ["모델 실패", { kind: "model" }, "retry", /끝내지 못했습니다/],
    ["취소", { kind: "cancel" }, "retry", /취소되었습니다/],
    ["키·설정 없음", { kind: "config" }, "operator", /^AI 연결 설정에 문제가 있어 지금은 실행할 수 없습니다\. 운영자에게 알려 주세요\.$/],
  ];
  for (const [what, facts, action, pattern] of table) {
    const n = describeAiFailure(facts);
    assert.equal(n.action, action, what);
    assert.match(n.message, pattern, what);
    if (action === "retry") assert.match(n.message, RETRY, `${what}: 다시 시도 권유`);
    else {
      assert.match(n.message, OPERATOR, `${what}: 운영자 안내`);
      assert.doesNotMatch(n.message, RETRY, `${what}: 운영자 조치 실패에 다시 시도를 권하지 않는다`);
    }
    assertClean(n.message, what);
  }
  // 앱이 만든 문장(체험 재생 불가 등)은 그대로.
  assert.deepEqual(describeAiFailure({ kind: "app", message: "결정을 직접 써 주세요." }), { action: "notice", message: "결정을 직접 써 주세요." });
  assertClean(AI_FAILURE_MESSAGES.restart, "재시작");
  assert.match(AI_FAILURE_MESSAGES.restart, RETRY);
  assert.match(AI_FAILURE_MESSAGES.internal, OPERATOR);
});

test("isTransientHttp·providerErrorCode·retryAfterMs", () => {
  assert.equal(isTransientHttp(429), true);
  assert.equal(isTransientHttp(429, "insufficient_quota"), false);
  for (const s of [500, 502, 503, 504, 529]) assert.equal(isTransientHttp(s), true, String(s));
  for (const s of [400, 401, 403, 404, 408, 409, 422]) assert.equal(isTransientHttp(s), false, String(s));
  assert.equal(providerErrorCode(JSON.stringify({ error: { message: `Incorrect API key ${FAKE_KEY}`, type: "invalid_request_error", code: "invalid_api_key" } })), "invalid_api_key");
  assert.equal(providerErrorCode({ type: "error", error: { type: "authentication_error", message: "x" } }), "authentication_error");
  assert.equal(providerErrorCode(JSON.stringify({ error: { code: "has spaces and a very long sentence" } })), null);
  assert.equal(providerErrorCode("<html>bad gateway</html>"), null);
  const h = (init: Record<string, string>) => new Headers(init);
  assert.equal(retryAfterMs(h({ "retry-after": "7" })), 7000);
  assert.equal(retryAfterMs(h({ "retry-after-ms": "1500", "retry-after": "9" })), 1500);
  assert.equal(retryAfterMs(h({ "retry-after": new Date(10_000).toUTCString() }), 4_000), 6_000);
  assert.equal(retryAfterMs(h({ "retry-after": "tomorrow" })), null);
  assert.equal(retryAfterMs(h({})), null);
});

// ── OpenAI 전송 재시도 ─────────────────────────────────────

const OUT = { candidates: [] };
const okResponse = () => new Response(JSON.stringify({ model: "gpt-test", output_text: JSON.stringify(OUT), usage: { input_tokens: 10, output_tokens: 2 } }), { status: 200 });
const errResponse = (status: number, code: string | null = null, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { message: `${BODY_LEAK} key ${FAKE_KEY} at ${FAKE_BASE}`, type: "invalid_request_error", code } }), { status, headers });

function req(over: Partial<AiCallRequest> = {}): AiCallRequest {
  return {
    model: "gpt-test", effort: "low", system: "시스템", user: "입력", schemaName: SCHEMAS.extract.name,
    jsonSchema: SCHEMAS.extract.jsonSchema, input: {}, timeoutMs: 5_000, ...over,
  };
}

/** 응답을 차례로 돌려주는 가짜 fetch. 함수면 부를 때 실행한다. 대기는 기록만 하고 바로 넘어간다. */
function scripted(replies: (Response | Error | ((signal: AbortSignal) => Promise<Response>))[], options: { maxRetries?: number; realSleep?: boolean; retryDelaysMs?: number[] } = {}) {
  let calls = 0;
  const waits: number[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const reply = replies[Math.min(calls, replies.length - 1)];
    calls++;
    if (reply instanceof Error) throw reply;
    if (typeof reply === "function") return reply(init!.signal!);
    return reply.clone();
  }) as typeof fetch;
  const t = new OpenAiApiTransport({
    apiKey: () => FAKE_KEY, baseUrl: FAKE_BASE, fetch: fetchImpl,
    maxRetries: options.maxRetries ?? OPENAI_RETRY.maxRetries,
    ...(options.retryDelaysMs ? { retryDelaysMs: options.retryDelaysMs } : {}),
    ...(options.realSleep ? {} : { sleep: async (ms: number) => { waits.push(ms); } }),
  });
  return { t, calls: () => calls, waits };
}

async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const warn = console.warn;
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.warn = warn;
  }
}

const rejectsWith = async (p: Promise<unknown>, kind: string, status: number | null = null) =>
  assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof AiCallError, String(e));
    assert.equal(e.kind, kind, e.message);
    assert.equal(e.status, status);
    return true;
  });

test("OpenAI 재시도: 429 → 성공(1초 대기), 500 → 500 → 성공(1초·3초), 연결 실패 → 성공", async () => {
  const a = scripted([errResponse(429, "rate_limit_exceeded"), okResponse()]);
  const res = await quiet(() => a.t.callStructured(req()));
  assert.deepEqual(res.output, OUT);
  assert.equal(a.calls(), 2);
  assert.deepEqual(a.waits, [1_000]);

  const b = scripted([errResponse(500), errResponse(500), okResponse()]);
  assert.deepEqual((await quiet(() => b.t.callStructured(req()))).output, OUT);
  assert.equal(b.calls(), 3);
  assert.deepEqual(b.waits, [1_000, 3_000]);

  const c = scripted([new TypeError("fetch failed"), okResponse()]);
  assert.deepEqual((await quiet(() => c.t.callStructured(req()))).output, OUT);
  assert.equal(c.calls(), 2);
});

test("OpenAI 재시도: 500×3은 2회 재시도 뒤 http 실패, 연결 실패×3은 network 실패", async () => {
  const a = scripted([errResponse(500), errResponse(503), errResponse(500)]);
  await rejectsWith(quiet(() => a.t.callStructured(req())), "http", 500);
  assert.equal(a.calls(), 3);
  assert.deepEqual(a.waits, [1_000, 3_000]);

  const b = scripted([new TypeError("fetch failed")]);
  await rejectsWith(quiet(() => b.t.callStructured(req())), "network");
  assert.equal(b.calls(), 3);
});

test("OpenAI 재시도: 401·403·404·400·사용 한도 소진 429는 즉시 실패(재시도 0), 제공사 코드는 분류에만", async () => {
  for (const [status, code] of [[401, "invalid_api_key"], [403, null], [404, "model_not_found"], [400, null], [429, "insufficient_quota"]] as const) {
    const a = scripted([errResponse(status, code), okResponse()]);
    await assert.rejects(quiet(() => a.t.callStructured(req())), (e: unknown) => {
      assert.ok(e instanceof AiCallError);
      assert.equal(e.status, status);
      assert.equal(e.providerCode, code ?? "invalid_request_error");
      const notice = describeAiFailure(e);
      assert.equal(notice.action, "operator", String(status));
      assertClean(notice.message, String(status));
      return true;
    });
    assert.equal(a.calls(), 1, `${status}: 재시도하지 않는다`);
    assert.deepEqual(a.waits, []);
  }
});

test("OpenAI 재시도: Retry-After는 10초 상한 안에서 따른다", async () => {
  const a = scripted([errResponse(429, null, { "retry-after": "7" }), errResponse(503, null, { "retry-after": "60" }), okResponse()]);
  await quiet(() => a.t.callStructured(req({ timeoutMs: 60_000 })));
  assert.deepEqual(a.waits, [7_000, OPENAI_RETRY.retryAfterCapMs]);
});

test("OpenAI 재시도: 기다리면 호출 제한 시간을 넘길 때는 다시 보내지 않고, 전체가 제한 시간 안에 끝난다", async () => {
  // 1초 대기가 남은 시간(300ms)을 넘으므로 첫 실패를 그대로 돌려준다.
  const a = scripted([errResponse(503), okResponse()], { realSleep: true });
  const t0 = Date.now();
  await rejectsWith(quiet(() => a.t.callStructured(req({ timeoutMs: 300 }))), "http", 503);
  assert.equal(a.calls(), 1);
  assert.ok(Date.now() - t0 < 300, `${Date.now() - t0}ms`);

  // 응답이 오지 않으면 재시도 없이 제한 시간에 시간 초과로 끝난다.
  const hang = (signal: AbortSignal) => new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  const b = scripted([hang], { realSleep: true });
  const t1 = Date.now();
  await rejectsWith(quiet(() => b.t.callStructured(req({ timeoutMs: 150 }))), "timeout");
  const took = Date.now() - t1;
  assert.equal(b.calls(), 1);
  assert.ok(took >= 140 && took < 1_000, `${took}ms`);

  // 짧은 대기로 여러 번 다시 보내도 전체는 제한 시간 안이다.
  const c = scripted([errResponse(503), errResponse(503), errResponse(503)], { realSleep: true, retryDelaysMs: [40, 40] });
  const t2 = Date.now();
  await rejectsWith(quiet(() => c.t.callStructured(req({ timeoutMs: 400 }))), "http", 503);
  assert.equal(c.calls(), 3);
  assert.ok(Date.now() - t2 < 400);
});

test("OpenAI 재시도: 대기 중 취소하면 바로 cancel로 끝나고 다시 보내지 않는다", async () => {
  const a = scripted([errResponse(503), okResponse()], { realSleep: true, retryDelaysMs: [5_000] });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 30);
  const t0 = Date.now();
  await rejectsWith(quiet(() => a.t.callStructured(req({ timeoutMs: 60_000, signal: controller.signal }))), "cancel");
  assert.equal(a.calls(), 1);
  assert.ok(Date.now() - t0 < 1_000);
});

test("OpenAI 재시도: 생성자 기본은 0회(평가 실행기 경로 그대로), 서버 기본 전송은 2회", async () => {
  const a = scripted([errResponse(503), okResponse()], { maxRetries: 0 });
  await rejectsWith(a.t.callStructured(req()), "http", 503);
  assert.equal(a.calls(), 1);
  assert.equal((new OpenAiApiTransport({ apiKey: () => FAKE_KEY }) as unknown as { maxRetries: number }).maxRetries, 0);

  const saved = { provider: process.env.BM_AI_PROVIDER, mode: process.env.BM_TEST_MODE };
  try {
    delete process.env.BM_TEST_MODE;
    process.env.BM_AI_PROVIDER = "openai";
    const t = createDefaultTransport();
    assert.ok(t instanceof OpenAiApiTransport);
    assert.equal((t as unknown as { maxRetries: number }).maxRetries, OPENAI_RETRY.maxRetries);
  } finally {
    if (saved.provider === undefined) delete process.env.BM_AI_PROVIDER; else process.env.BM_AI_PROVIDER = saved.provider;
    if (saved.mode === undefined) delete process.env.BM_TEST_MODE; else process.env.BM_TEST_MODE = saved.mode;
  }
});

// ── 실행·회의 초안에 보이는 문장 ──────────────────────────────

/** 여는 사람 + 1명, 둘 다 안건 카드를 내고 제출한 회의. */
function meeting(ctx: Ctx) {
  const created = createMeeting(ctx, {
    title: "실패 문구 회의", scheduledAt: null, goal: "출시 범위", nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "보라", roleLabel: "디자인" }],
    agenda: [{ question: "늦으면 무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  const actors = created.participants.map((p) => resolveActor(ctx, p.token));
  const agendaId = list(ctx.db, "agenda", { meetingId: created.meetingId })[0].id;
  for (const [i, a] of actors.entries()) {
    dispatch(ctx, a, { type: "create-card", agendaId: null, kind: "goal", text: `목적 이해 ${i}` });
    dispatch(ctx, a, { type: "create-card", agendaId, kind: "constraint", text: `안건 카드 ${i}` });
    dispatch(ctx, a, { type: "submit-stance" });
  }
  return { organizer: actors[0], agendaId };
}

test("실행 실패 화면 문장: OpenAI 401은 운영자 안내, 503×3은 다시 시도 안내. 키·주소·본문·게이트웨이 없음, 로그는 종류·상태만", async () => {
  for (const [status, code, action] of [[401, "invalid_api_key", "operator"], [503, null, "retry"]] as const) {
    const a = scripted([errResponse(status, code)], { retryDelaysMs: [1, 1] });
    let ctxRef: Ctx | null = null;
    const ctx = makeTestCtx({ ai: createAiRunner({ getCtx: () => ctxRef!, transport: a.t }) });
    ctxRef = ctx;
    const { organizer, agendaId } = meeting(ctx);
    const logged: string[] = [];
    const [error, warn] = [console.error, console.warn];
    console.error = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
    console.warn = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
    let runId: string;
    try {
      runId = transaction(ctx.db, () => createRun(ctx, organizer, { stage: "cases", agendaId }));
      ctx.ai.start(runId);
      await ctx.ai.drain();
    } finally {
      console.error = error;
      console.warn = warn;
    }
    const r = get(ctx.db, "aiRuns", { id: runId })!;
    assert.equal(r.status, "failed");
    assert.equal(r.error, describeAiFailure({ kind: "http", status, providerCode: code }).message);
    assert.match(r.error ?? "", action === "operator" ? OPERATOR : RETRY);
    assertClean(r.error ?? "", `run ${status}`);
    const ev = list(ctx.db, "events", { targetId: runId, type: "ai.failed" })[0];
    assertClean(JSON.stringify(ev.payload), `event ${status}`);
    assert.equal(a.calls(), action === "retry" ? 3 : 1);
    assert.ok(logged.some((l) => l.includes(`HTTP ${status}`)), "로그에 상태 코드");
    if (code) assert.ok(logged.some((l) => l.includes(code)), "로그에 제공사 오류 코드");
    for (const l of logged) assertClean(l, `log ${status}`);
    ctx.db.close();
  }
});

test("본인 전용 실행·체험 안내 문장: 운영자 조치 실패는 같은 분류 문장, 앱 문장(kind app)은 그대로", async () => {
  const replies: Error[] = [new AiCallError(`Claude CLI 실행 파일을 찾지 못했습니다(/opt/secret/bin/claude)`, "config"), new AiCallError("체험 예시를 재생하지 못했습니다. 결정을 직접 써 주세요.", "app")];
  for (const reply of replies) {
    let ctxRef: Ctx | null = null;
    const transport: AiTransport = { async callStructured() { throw reply; } };
    const ctx = makeTestCtx({ ai: createAiRunner({ getCtx: () => ctxRef!, transport }) });
    ctxRef = ctx;
    const { organizer, agendaId } = meeting(ctx);
    dispatch(ctx, organizer, { type: "save-response", agendaId, thought: "내 생각", blocker: null, expectedRevision: null });
    const error = console.error;
    console.error = () => {};
    let runId: string;
    try {
      runId = transaction(ctx.db, () => createRun(ctx, organizer, { stage: "compress", agendaId }));
      ctx.ai.start(runId);
      await ctx.ai.drain();
    } finally {
      console.error = error;
    }
    const r = get(ctx.db, "aiRuns", { id: runId })!;
    assert.equal(r.privateTo, organizer.participantId);
    if ((reply as AiCallError).kind === "config") {
      assert.equal(r.error, AI_FAILURE_MESSAGES.operator(null));
      assert.ok(!(r.error ?? "").includes("/opt/secret"), "내부 경로");
    } else {
      assert.equal(r.error, reply.message);
    }
    ctx.db.close();
  }
});

test("회의 초안 실패도 같은 분류 문장: 401은 운영자 안내, 503은 다시 시도, 형식 오류는 다시 시도. 본문 없음", async () => {
  const input = { files: [{ name: "release.md", content: "출시는 결제 안정화부터 검토합니다.\n다국어 일정은 미정입니다." }], instruction: "범위" };
  const cases: [string, AiTransport, RegExp][] = [
    ["401", { async callStructured() { throw new AiCallError(`OpenAI API가 HTTP 401로 응답했습니다: ${BODY_LEAK} ${FAKE_KEY}`, "http", 401, null, "invalid_api_key"); } }, OPERATOR],
    ["503", { async callStructured() { throw new AiCallError(`HTTP 503 ${BODY_LEAK}`, "http", 503); } }, RETRY],
    ["형식", { async callStructured() { throw new AiOutputError(`JSON 아님: ${BODY_LEAK}`); } }, RETRY],
  ];
  for (const [what, transport, pattern] of cases) {
    const ctx = makeTestCtx();
    const e = estimateMeetingDraft(ctx, input);
    const error = console.error;
    console.error = () => {};
    try {
      await assert.rejects(generateMeetingDraft(ctx, input, { expectedInputHash: e.inputHash, requestId: e.requestId }, transport), (err: unknown) => {
        assert.ok(err instanceof DomainError);
        assert.equal(err.code, "ai_failed");
        assert.match(err.message, /^회의 초안을 만들지 못했습니다\. /);
        assert.match(err.message, pattern, what);
        assertClean(err.message, what);
        return true;
      });
    } finally {
      console.error = error;
      ctx.db.close();
    }
  }
});
