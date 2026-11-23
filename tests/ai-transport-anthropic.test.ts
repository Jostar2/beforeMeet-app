// AnthropicApiTransport(BM_AI_PROVIDER=anthropic) 단위 테스트. fetch를 가짜로 바꿔 SDK 경로 전체(SSE 파싱·재시도·오류 분류)를 돌린다.
// 실제 API는 부르지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ANTHROPIC_FALLBACK_BETA,
  ANTHROPIC_MAX_TOKENS,
  AiCallError,
  AiOutputError,
  AnthropicApiTransport,
  ClaudeCliTransport,
  checkAiConnection,
  createDefaultTransport,
  toAnthropicModel,
  type AiCallRequest,
  type ClaudeAuthStatus,
} from "@/ai/transport";
import { SCHEMAS } from "@/ai/schemas";
import { AiStageError, callValidated } from "@/ai/stages/shared";

const KEY = "sk-ant-api03-TESTKEY-abcdefghijklmnop";

function req(model: string, over: Partial<AiCallRequest> = {}): AiCallRequest {
  return {
    model,
    effort: "high",
    system: "시스템 지시",
    user: "사용자 프롬프트 본문",
    schemaName: SCHEMAS.extract.name,
    jsonSchema: SCHEMAS.extract.jsonSchema,
    input: {},
    timeoutMs: 5_000,
    ...over,
  };
}

const OUT = { candidates: [{ agendaId: null, kind: "question", text: "질문입니다", evidence: [], needsConfirmation: true }] };

type Block = { type: "thinking" } | { type: "text"; chunks: string[] } | { type: "fallback"; from: string; to: string; category: string | null };

interface StreamSpec {
  model?: string;
  blocks: Block[];
  stopReason?: string | null;
  stopDetails?: unknown;
  usage?: Record<string, unknown>;
  /** false면 message_delta·message_stop 없이 스트림이 끝난다. */
  finish?: boolean;
}

function sseBody(spec: StreamSpec): string {
  const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  let out = ev("message_start", {
    message: {
      id: "msg_test", type: "message", role: "assistant", model: spec.model ?? "claude-sonnet-5-5", content: [],
      stop_reason: null, stop_sequence: null, stop_details: null,
      usage: { input_tokens: 1200, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  });
  spec.blocks.forEach((b, index) => {
    if (b.type === "thinking") {
      out += ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
      out += ev("content_block_delta", { index, delta: { type: "signature_delta", signature: "sig" } });
    } else if (b.type === "text") {
      out += ev("content_block_start", { index, content_block: { type: "text", text: "" } });
      for (const t of b.chunks) out += ev("content_block_delta", { index, delta: { type: "text_delta", text: t } });
    } else {
      out += ev("content_block_start", {
        index,
        content_block: { type: "fallback", from: { model: b.from }, to: { model: b.to }, trigger: { type: "refusal", category: b.category } },
      });
    }
    out += ev("content_block_stop", { index });
  });
  if (spec.finish === false) return out;
  out += ev("message_delta", {
    delta: { stop_reason: spec.stopReason === undefined ? "end_turn" : spec.stopReason, stop_sequence: null, stop_details: spec.stopDetails ?? null },
    usage: { output_tokens: 300, ...spec.usage },
  });
  out += ev("message_stop", {});
  return out;
}

function sseResponse(spec: StreamSpec): Response {
  return new Response(sseBody(spec), { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_ok" } });
}

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function fakeFetch(responses: (() => Response)[], captured: Captured[] = []): typeof fetch {
  let i = 0;
  return (async (url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    const make = responses[Math.min(i, responses.length - 1)];
    i++;
    return make();
  }) as typeof fetch;
}

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  return fn().finally(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
}

test("Anthropic: 모델 매핑(단계 설정 ID 그대로, CLI 별칭은 5.5)과 provider 선택", async () => {
  assert.equal(toAnthropicModel("claude-sonnet-5-5"), "claude-sonnet-5-5");
  assert.equal(toAnthropicModel(" claude-opus-5-5 "), "claude-opus-5-5");
  assert.equal(toAnthropicModel("anthropic/claude-opus-5-5"), "claude-opus-5-5");
  assert.equal(toAnthropicModel("sonnet"), "claude-sonnet-5-5");
  assert.equal(toAnthropicModel("opus"), "claude-opus-5-5");
  assert.throws(() => toAnthropicModel(""), (e: unknown) => e instanceof AiCallError && e.kind === "config");
  assert.throws(() => toAnthropicModel("gpt-6-sol"), (e: unknown) => e instanceof AiCallError && e.kind === "config");

  await withEnv({ BM_TEST_MODE: undefined, BM_AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: undefined }, async () => {
    // 만들 때는 키를 읽지 않는다(호출할 때 읽음). 키가 없어도 선택은 된다.
    assert.ok(createDefaultTransport() instanceof AnthropicApiTransport);
  });
  await withEnv({ BM_TEST_MODE: undefined, BM_AI_PROVIDER: " Anthropic " }, async () => {
    assert.ok(createDefaultTransport() instanceof AnthropicApiTransport);
  });
  await withEnv({ BM_TEST_MODE: undefined, BM_AI_PROVIDER: "claude-cli" }, async () => {
    assert.ok(createDefaultTransport() instanceof ClaudeCliTransport);
  });
});

test("Anthropic 성공: 요청 형태(스트리밍·JSON 스키마·effort·adaptive·fallback), 키 격리, 결과·usage", async () => {
  const captured: Captured[] = [];
  const t = new AnthropicApiTransport({
    fetch: fakeFetch([() => sseResponse({
      blocks: [{ type: "thinking" }, { type: "text", chunks: [JSON.stringify(OUT).slice(0, 20), JSON.stringify(OUT).slice(20)] }],
      usage: { input_tokens: 1200, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 },
    })], captured),
  });
  // 키는 ANTHROPIC_API_KEY에서만 읽는다. 다른 인증·주소 변수가 있어도 쓰지 않는다.
  const res = await withEnv({
    ANTHROPIC_API_KEY: KEY,
    ANTHROPIC_AUTH_TOKEN: "oauth-token-should-not-be-used",
    ANTHROPIC_BASE_URL: "https://proxy.invalid",
  }, () => t.callStructured(req("claude-sonnet-5-5")));

  assert.deepEqual(res.output, OUT);
  assert.equal(res.model, "claude-sonnet-5-5");
  // 입력 = 1200 + 캐시 읽기 100, 출력 300. 비용은 MODEL_PRICES(claude-sonnet-5-5: 2/10 USD per 1M).
  assert.equal(res.usage?.inputTokens, 1300);
  assert.equal(res.usage?.outputTokens, 300);
  assert.ok(Math.abs((res.usage?.costUsd ?? 0) - (1300 * 2 + 300 * 10) / 1_000_000) < 1e-12);

  assert.equal(captured.length, 1);
  const c = captured[0];
  assert.equal(c.url, "https://api.anthropic.com/v1/messages", "ANTHROPIC_BASE_URL을 따르지 않는다");
  assert.equal(c.headers.get("authorization"), `Bearer ${KEY}`);
  assert.equal(c.headers.get("x-api-key"), null);
  assert.ok(c.headers.get("anthropic-version"), "SDK가 API 버전 헤더를 보낸다");
  assert.equal(c.headers.get("anthropic-beta"), ANTHROPIC_FALLBACK_BETA);
  assert.equal(c.body.model, "claude-sonnet-5-5");
  assert.equal(c.body.stream, true);
  assert.equal(c.body.max_tokens, ANTHROPIC_MAX_TOKENS);
  assert.equal(c.body.system, "시스템 지시");
  assert.deepEqual(c.body.messages, [{ role: "user", content: "사용자 프롬프트 본문" }]);
  assert.deepEqual(c.body.thinking, { type: "adaptive" });
  assert.deepEqual(c.body.output_config, { effort: "high", format: { type: "json_schema", schema: SCHEMAS.extract.jsonSchema } });
  assert.equal(c.body.fallbacks, "default");
  assert.equal("temperature" in c.body, false);
});

test("Anthropic fallback: 스트림 중 거절 뒤 이어 쓴 출력을 합치고, 시도별 usage를 모두 계량한다", async () => {
  const json = JSON.stringify(OUT);
  const t = new AnthropicApiTransport({
    apiKey: () => KEY,
    fetch: fakeFetch([() => sseResponse({
      blocks: [
        { type: "text", chunks: [json.slice(0, 15)] },
        { type: "fallback", from: "claude-sonnet-5-5", to: "claude-sonnet-5", category: "cyber" },
        { type: "text", chunks: [json.slice(15)] },
      ],
      usage: {
        iterations: [
          { type: "message", model: "claude-sonnet-5-5", input_tokens: 1000, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
          { type: "fallback_message", model: "claude-sonnet-5", input_tokens: 1030, output_tokens: 280, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        ],
      },
    })]),
  });
  const res = await t.callStructured(req("claude-sonnet-5-5"));
  assert.deepEqual(res.output, OUT);
  assert.equal(res.model, "claude-sonnet-5", "실제로 답한 모델을 남긴다");
  assert.equal(res.usage?.inputTokens, 2030);
  assert.equal(res.usage?.outputTokens, 300);
  assert.equal(res.usage?.costUsd, null, "단가표에 없는 fallback 모델이 섞이면 비용 추정은 비운다(토큰은 남긴다)");

  // 끄면 베타 헤더·fallbacks를 보내지 않는다.
  const captured: Captured[] = [];
  const off = new AnthropicApiTransport({ apiKey: () => KEY, fallbacks: false, fetch: fakeFetch([() => sseResponse({ blocks: [{ type: "text", chunks: [json] }] })], captured) });
  await off.callStructured(req("claude-opus-5-5", { effort: "xhigh" }));
  assert.equal(captured[0].headers.get("anthropic-beta"), null);
  assert.equal("fallbacks" in captured[0].body, false);
  assert.equal(captured[0].body.model, "claude-opus-5-5");
  assert.deepEqual((captured[0].body.output_config as Record<string, unknown>).effort, "xhigh");
});

test("Anthropic 키 누락: config 실패, 네트워크 호출 없음", async () => {
  const captured: Captured[] = [];
  const t = new AnthropicApiTransport({ fetch: fakeFetch([() => sseResponse({ blocks: [] })], captured) });
  await withEnv({ ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: "oauth-token-should-not-be-used" }, async () => {
    await assert.rejects(t.callStructured(req("claude-sonnet-5-5")), (e: unknown) =>
      e instanceof AiCallError && e.kind === "config" && /ANTHROPIC_API_KEY/.test(e.message));
  });
  await withEnv({ ANTHROPIC_API_KEY: "   " }, async () => {
    await assert.rejects(t.callStructured(req("claude-sonnet-5-5")), (e: unknown) => e instanceof AiCallError && e.kind === "config");
  });
  assert.equal(captured.length, 0);
});

test("Anthropic HTTP 오류: 4xx는 재시도 없이 http 분류(키 가림), 529는 SDK가 retry-after를 지켜 재시도", async () => {
  const captured: Captured[] = [];
  const bad = new AnthropicApiTransport({
    apiKey: () => KEY,
    fetch: fakeFetch([() => new Response(JSON.stringify({
      type: "error", error: { type: "invalid_request_error", message: `output_config.format.schema: invalid (${KEY})` }, request_id: "req_bad",
    }), { status: 400, headers: { "content-type": "application/json", "request-id": "req_bad" } })], captured),
  });
  await assert.rejects(bad.callStructured(req("claude-sonnet-5-5")), (e: unknown) => {
    assert.ok(e instanceof AiCallError);
    assert.equal(e.kind, "http");
    assert.equal(e.status, 400);
    assert.match(e.message, /HTTP 400/);
    assert.match(e.message, /req_bad/);
    assert.equal(e.message.includes(KEY), false, "오류 문장에 키를 남기지 않는다");
    return true;
  });
  assert.equal(captured.length, 1, "400은 재시도하지 않는다");

  const overloaded = () => new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), {
    status: 529, headers: { "content-type": "application/json", "retry-after-ms": "1" },
  });
  const retried: Captured[] = [];
  const flaky = new AnthropicApiTransport({
    apiKey: () => KEY, maxRetries: 2,
    fetch: fakeFetch([overloaded, () => sseResponse({ blocks: [{ type: "text", chunks: [JSON.stringify(OUT)] }] })], retried),
  });
  const res = await flaky.callStructured(req("claude-sonnet-5-5"));
  assert.deepEqual(res.output, OUT);
  assert.equal(retried.length, 2);

  const down = new AnthropicApiTransport({ apiKey: () => KEY, maxRetries: 0, fetch: fakeFetch([overloaded]) });
  await assert.rejects(down.callStructured(req("claude-sonnet-5-5")), (e: unknown) => e instanceof AiCallError && e.kind === "http" && e.status === 529);
});

test("Anthropic 시간 초과·취소: 헤더 대기·스트림 수신 중 모두 전체 마감으로 끊고 timeout/cancel로 분류", async () => {
  // 실제 fetch처럼 signal이 abort되면 요청(또는 본문 스트림)을 AbortError로 끝낸다.
  const hangBeforeHeaders = (async (_url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    })) as typeof fetch;
  const hangMidStream = (async (_url: string | URL | Request, init?: RequestInit) => {
    const head = sseBody({ blocks: [{ type: "text", chunks: ['{"candidates":['] }], finish: false });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(head));
        init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")), { once: true });
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;

  for (const fetchImpl of [hangBeforeHeaders, hangMidStream]) {
    const t = new AnthropicApiTransport({ apiKey: () => KEY, fetch: fetchImpl });
    const started = Date.now();
    await assert.rejects(t.callStructured(req("claude-sonnet-5-5", { timeoutMs: 40 })), (e: unknown) =>
      e instanceof AiCallError && e.kind === "timeout" && /초 안에 끝나지 않았습니다/.test(e.message));
    assert.ok(Date.now() - started < 2_000, "SDK 재시도로 마감을 넘기지 않는다");
  }

  const t = new AnthropicApiTransport({ apiKey: () => KEY, fetch: hangMidStream });
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(t.callStructured(req("claude-sonnet-5-5", { timeoutMs: 5_000, signal: ac.signal })), (e: unknown) =>
    e instanceof AiCallError && e.kind === "cancel");
  await assert.rejects(t.callStructured(req("claude-sonnet-5-5", { signal: AbortSignal.abort() })), (e: unknown) =>
    e instanceof AiCallError && e.kind === "cancel");
});

test("Anthropic 형식 위반: JSON 아님·잘림·끊김은 AiOutputError, 스키마 위반은 1회 재시도 뒤 실패하고 두 호출 usage를 합산", async () => {
  const one = (spec: StreamSpec) => new AnthropicApiTransport({ apiKey: () => KEY, fetch: fakeFetch([() => sseResponse(spec)]) });

  await assert.rejects(one({ blocks: [{ type: "text", chunks: ["이건 JSON이 아닙니다"] }] }).callStructured(req("claude-sonnet-5-5")), (e: unknown) =>
    e instanceof AiOutputError && e.kind === "format" && e.usage?.outputTokens === 300);
  await assert.rejects(one({ blocks: [{ type: "text", chunks: ['{"candidates":['] }], stopReason: "max_tokens" }).callStructured(req("claude-sonnet-5-5")), (e: unknown) =>
    e instanceof AiOutputError && e.kind === "stream" && e.usage?.inputTokens === 1200);
  await assert.rejects(one({ blocks: [{ type: "text", chunks: ['{"candidates":['] }], finish: false }).callStructured(req("claude-sonnet-5-5")), (e: unknown) =>
    e instanceof AiOutputError && e.kind === "stream");

  // 스키마에 맞지 않는 JSON → callValidated가 zod로 거르고 1회 재시도 → 두 번 다 실패하면 AiStageError(format), usage는 두 호출 합계.
  const captured: Captured[] = [];
  const wrong = new AnthropicApiTransport({
    apiKey: () => KEY,
    fetch: fakeFetch([() => sseResponse({ blocks: [{ type: "text", chunks: ['{"candidates":"아님"}'] }] })], captured),
  });
  await assert.rejects(
    callValidated(wrong, { model: "claude-sonnet-5-5", effort: "low" }, { system: "s", user: "u" }, SCHEMAS.extract, {}, { timeoutMs: 5_000 }),
    (e: unknown) => {
      assert.ok(e instanceof AiStageError);
      assert.equal(e.kind, "format");
      assert.equal(e.calls, 2);
      assert.equal(e.usage?.inputTokens, 2400);
      assert.equal(e.usage?.outputTokens, 600);
      return true;
    },
  );
  assert.equal(captured.length, 2);
  assert.match(String((captured[1].body.messages as { content: string }[])[0].content), /이전 응답 오류/);
});

test("Anthropic 거절: stop_reason=refusal은 재시도하지 않는 model 실패이고, 과금된 usage는 단계 실패 기록까지 간다", async () => {
  const captured: Captured[] = [];
  const t = new AnthropicApiTransport({
    apiKey: () => KEY,
    fetch: fakeFetch([() => sseResponse({ blocks: [], stopReason: "refusal", stopDetails: { type: "refusal", category: "bio", explanation: null }, usage: { output_tokens: 0 } })], captured),
  });
  await assert.rejects(t.callStructured(req("claude-sonnet-5-5")), (e: unknown) =>
    e instanceof AiCallError && e.kind === "model" && /refusal/.test(e.message) && /bio/.test(e.message) && e.usage?.inputTokens === 1200);
  await assert.rejects(
    callValidated(t, { model: "claude-sonnet-5-5", effort: "low" }, { system: "s", user: "u" }, SCHEMAS.extract, {}, { timeoutMs: 5_000 }),
    (e: unknown) => e instanceof AiStageError && e.kind === "model" && e.calls === 1 && e.usage?.inputTokens === 1200 && e.usage.outputTokens === 0,
  );
  assert.equal(captured.length, 2);
});

test("연결 점검: anthropic·openai는 키 설정 여부만(값 비노출·호출 없음), 기본은 claude auth status 그대로", async () => {
  const cliStatus: ClaudeAuthStatus = { ok: true, loggedIn: true, authMethod: "claude.ai", subscriptionType: "max", planTier: null, email: null, latencyMs: 5, error: null };
  let cliCalls = 0;
  const cli = async () => { cliCalls++; return cliStatus; };

  const okA = await checkAiConnection({ BM_AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: KEY }, cli);
  assert.deepEqual(okA, { ok: true, loggedIn: true, authMethod: "ANTHROPIC_API_KEY", subscriptionType: null, planTier: null, email: null, latencyMs: null, error: null, provider: "anthropic" });
  assert.equal(JSON.stringify(okA).includes(KEY), false, "키 값을 돌려주지 않는다");

  const missingA = await checkAiConnection({ BM_AI_PROVIDER: " Anthropic ", ANTHROPIC_API_KEY: "  ", OPENAI_API_KEY: "sk-openai-xyz" }, cli);
  assert.equal(missingA.ok, false);
  assert.equal(missingA.provider, "anthropic");
  assert.match(missingA.error ?? "", /ANTHROPIC_API_KEY 환경변수가 필요합니다/);

  const okO = await checkAiConnection({ BM_AI_PROVIDER: "openai", OPENAI_API_KEY: "sk-openai-xyz" }, cli);
  assert.deepEqual([okO.ok, okO.provider, okO.authMethod, okO.error], [true, "openai", "OPENAI_API_KEY", null]);
  assert.equal(JSON.stringify(okO).includes("sk-openai-xyz"), false);
  const missingO = await checkAiConnection({ BM_AI_PROVIDER: "openai", ANTHROPIC_API_KEY: KEY }, cli);
  assert.deepEqual([missingO.ok, missingO.provider], [false, "openai"]);
  assert.equal(cliCalls, 0, "API 모드에서는 CLI를 부르지 않는다");

  // 기본(미지정·claude-cli·모르는 값)은 CLI 점검 결과를 그대로 돌려준다. 키가 있어도 보지 않는다.
  for (const env of [{}, { BM_AI_PROVIDER: "claude-cli", ANTHROPIC_API_KEY: KEY }, { BM_AI_PROVIDER: "gemini" }]) {
    assert.equal(await checkAiConnection(env, cli), cliStatus);
  }
  assert.equal(cliCalls, 3);
});
