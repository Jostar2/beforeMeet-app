import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCtx } from "./helpers";
import {
  AiCallError, AiOutputError, FixtureTransport, LabGatewayTransport, createDefaultTransport, fillTemplate, listModels, pingGateway, readSse,
  type AiCallRequest,
} from "@/ai/transport";
import { SCHEMAS } from "@/ai/schemas";
import { MODEL_PRICES, estimateCostUsd, modelFamily } from "@/ai/models";
import { DomainError } from "@/domain/errors";
import { getStageSettings, readApiKey, setStageSettings } from "@/server/settings";

const KEY = "sk-test-SECRETKEY-1234567890";

interface Captured { url: string; init: RequestInit }

function sseBody(text: string, splitEvery = 7): ReadableStream<Uint8Array> {
  // 바이트 단위로 쪼개 줄·UTF-8 문자 중간에서 끊기게 한다.
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += splitEvery) c.enqueue(bytes.slice(i, i + splitEvery));
      c.close();
    },
  });
}

function sse(events: unknown[]): string {
  return events.map((e) => `event: x\ndata: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
}

function fakeFetch(respond: (url: string) => Response): { fetch: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return respond(String(url));
  }) as typeof fetch;
  return { fetch: f, calls };
}

function req(model: string, over: Partial<AiCallRequest> = {}): AiCallRequest {
  return {
    model, effort: "high", system: "시스템", user: "사용자", schemaName: SCHEMAS.extract.name,
    jsonSchema: SCHEMAS.extract.jsonSchema, input: {}, timeoutMs: 5000, ...over,
  };
}

const OUT = { candidates: [{ agendaId: null, kind: "question", text: "질문입니다", evidence: [], needsConfirmation: true }] };

test("모델 이름으로 계열을 고른다", () => {
  assert.equal(modelFamily("gpt-6-sol"), "openai");
  assert.equal(modelFamily("codex"), "openai");
  assert.equal(modelFamily("claude-opus-5-5"), "anthropic");
  assert.equal(modelFamily("anthropic/claude-x"), "anthropic");
  assert.equal(modelFamily("gemini-3.8-flash"), "gemini");
  assert.equal(modelFamily("llama-3"), null);
});

test("JSON Schema: $schema·제약 키워드가 없고 모든 객체는 모든 키가 required, additionalProperties false", () => {
  const banned = ["$schema", "minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "pattern", "format"];
  const walk = (node: unknown, path: string) => {
    if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${path}[${i}]`));
    if (!node || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    for (const b of banned) assert.ok(!(b in o), `${path}에 ${b}`);
    if (o.type === "object") {
      assert.equal(o.additionalProperties, false, path);
      assert.deepEqual([...(o.required as string[])].sort(), Object.keys(o.properties as object).sort(), path);
    }
    for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
  };
  for (const [stage, s] of Object.entries(SCHEMAS)) walk(s.jsonSchema, stage);
});

test("gpt 계열: /v1/responses 스트림, strict json_schema, reasoning.effort, SSE 델타를 모은다", async () => {
  const text = JSON.stringify(OUT);
  const body = sse([
    { type: "response.created", response: { id: "r1" } },
    { type: "response.output_text.delta", delta: text.slice(0, 20) },
    { type: "response.output_text.delta", delta: text.slice(20) },
    { type: "response.completed", response: { model: "gpt-6-sol-2026", usage: { input_tokens: 120, output_tokens: 33 } } },
  ]);
  const { fetch, calls } = fakeFetch(() => new Response(sseBody(body), { status: 200, headers: { "content-type": "text/event-stream", "x-litellm-response-cost": "0.0014" } }));
  const t = new LabGatewayTransport({ baseUrl: "https://gw.test/", apiKey: () => KEY, fetch });
  const res = await t.callStructured(req("gpt-6-sol", { effort: "low" }));
  assert.deepEqual(res.output, OUT);
  assert.deepEqual(res.usage, { inputTokens: 120, outputTokens: 33, costUsd: 0.0014 });
  assert.equal(res.model, "gpt-6-sol-2026");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://gw.test/v1/responses");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.authorization, `Bearer ${KEY}`);
  const sent = JSON.parse(String(calls[0].init.body));
  assert.equal(sent.stream, true);
  assert.equal(sent.model, "gpt-6-sol");
  assert.deepEqual(sent.reasoning, { effort: "low" });
  assert.equal(sent.instructions, "시스템");
  assert.deepEqual(sent.input, [{ role: "user", content: "사용자" }]);
  assert.deepEqual(sent.text.format, { type: "json_schema", name: "extract", schema: SCHEMAS.extract.jsonSchema, strict: true });
  assert.ok(!("$schema" in sent.text.format.schema));
});

test("claude 계열: /v1/messages 스트림, x-api-key, tool_choice emit, output_config.effort, partial_json을 모은다", async () => {
  const json = JSON.stringify(OUT);
  const body = sse([
    { type: "message_start", message: { model: "claude-sonnet-5-5", usage: { input_tokens: 800, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "emit", input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: json.slice(0, 11) } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: json.slice(11) } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 57 } },
    { type: "message_stop" },
  ]);
  const { fetch, calls } = fakeFetch(() => new Response(sseBody(body, 5), { status: 200 }));
  const t = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch });
  const res = await t.callStructured(req("claude-sonnet-5-5", { effort: "medium" }));
  assert.deepEqual(res.output, OUT);
  assert.deepEqual(res.usage, { inputTokens: 800, outputTokens: 57, costUsd: 0.00217 });
  assert.equal(calls[0].url, "https://gw.test/v1/messages");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers["x-api-key"], KEY);
  assert.equal(headers["anthropic-version"], "2023-06-01");
  assert.ok(!("authorization" in headers));
  const sent = JSON.parse(String(calls[0].init.body));
  assert.equal(sent.stream, true);
  assert.equal(sent.max_tokens, 16000);
  assert.equal(sent.system, "시스템");
  assert.deepEqual(sent.tool_choice, { type: "tool", name: "emit" });
  assert.equal(sent.tools.length, 1);
  assert.equal(sent.tools[0].name, "emit");
  assert.equal(typeof sent.tools[0].description, "string");
  assert.deepEqual(sent.tools[0].input_schema, SCHEMAS.extract.jsonSchema);
  assert.deepEqual(sent.output_config, { effort: "medium" });
  assert.ok(!("thinking" in sent), "thinking과 tool_choice 강제를 같이 쓰지 않는다");
});

test("gemini 계열: /v1/chat/completions 비스트리밍, response_format strict, reasoning_effort", async () => {
  const { fetch, calls } = fakeFetch(() => new Response(JSON.stringify({
    model: "gemini-3.8-flash", choices: [{ message: { content: JSON.stringify(OUT) }, finish_reason: "stop" }], usage: { prompt_tokens: 94, completion_tokens: 20 },
  }), { status: 200, headers: { "x-litellm-response-cost": "0.0051" } }));
  const t = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch });
  const res = await t.callStructured(req("gemini-3.8-flash", { effort: "low" }));
  assert.deepEqual(res.output, OUT);
  assert.deepEqual(res.usage, { inputTokens: 94, outputTokens: 20, costUsd: 0.0051 });
  assert.equal(calls[0].url, "https://gw.test/v1/chat/completions");
  const sent = JSON.parse(String(calls[0].init.body));
  assert.ok(!sent.stream);
  assert.equal(sent.reasoning_effort, "low");
  assert.deepEqual(sent.response_format, { type: "json_schema", json_schema: { name: "extract", schema: SCHEMAS.extract.jsonSchema, strict: true } });
  assert.deepEqual(sent.messages, [{ role: "system", content: "시스템" }, { role: "user", content: "사용자" }]);
});

test("HTTP 오류: 상태 코드와 본문 앞 300자만, 키는 가린다", async () => {
  const long = `{"error":"bad key ${KEY} Authorization: Bearer ${KEY}"} ${"x".repeat(1000)}`;
  const { fetch } = fakeFetch(() => new Response(long, { status: 401 }));
  const t = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch });
  await assert.rejects(t.callStructured(req("gpt-6-sol")), (e: unknown) => {
    assert.ok(e instanceof DomainError);
    assert.equal(e.code, "ai_failed");
    assert.match(e.message, /HTTP 401/);
    assert.ok(!e.message.includes(KEY), "키가 오류 문장에 들어감");
    assert.ok(!e.message.includes("SECRETKEY"));
    const head = e.message.split(": ").slice(1).join(": ");
    assert.ok(head.length <= 300, `본문 ${head.length}자`);
    return true;
  });
});

test("키가 없거나 모르는 모델이면 호출하지 않고 ai_failed", async () => {
  const { fetch, calls } = fakeFetch(() => new Response("{}"));
  const noKey = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => null, fetch });
  await assert.rejects(noKey.callStructured(req("gpt-6-sol")), (e: unknown) => e instanceof DomainError && e.code === "ai_failed" && /LAB_API_KEY/.test(e.message));
  const t = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch });
  await assert.rejects(t.callStructured(req("llama-3")), (e: unknown) => e instanceof DomainError && e.code === "ai_failed");
  assert.equal(calls.length, 0);
});

test("응답이 끊기거나 JSON이 아니면 AiOutputError(재시도 대상)", async () => {
  const cases: [string, string][] = [
    ["gpt-6-sol", sse([{ type: "response.output_text.delta", delta: "{\"a\":" }, { type: "response.incomplete", response: {} }])],
    ["gpt-6-sol", sse([{ type: "response.output_text.delta", delta: "{\"a\":" }])], // 완료 신호 없음
    ["gpt-6-sol", sse([{ type: "response.output_text.delta", delta: "마크다운 답" }, { type: "response.completed", response: { usage: {} } }])],
    ["claude-opus-5-5", sse([{ type: "content_block_start", index: 0, content_block: { type: "tool_use", input: {} } }, { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{\"a\"" } }, { type: "message_delta", delta: { stop_reason: "max_tokens" }, usage: { output_tokens: 16000 } }])],
    ["claude-opus-5-5", sse([{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "그냥 글" } }, { type: "message_delta", delta: { stop_reason: "end_turn" } }])],
  ];
  for (const [model, body] of cases) {
    const { fetch } = fakeFetch(() => new Response(sseBody(body), { status: 200 }));
    const t = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch });
    await assert.rejects(t.callStructured(req(model)), (e: unknown) => e instanceof AiOutputError, model);
  }
});

test("readSse: CRLF, 주석, 여러 줄 data, 끝 빈 줄 없음", async () => {
  const text = ": ping\r\ndata: a\r\ndata: b\r\n\r\ndata: 한글\n\ndata: tail";
  const out: string[] = [];
  for await (const d of readSse(sseBody(text, 3))) out.push(d);
  assert.deepEqual(out, ["a\nb", "한글", "tail"]);
});

test("FixtureTransport: 자리표시자를 입력 값으로 바꾸고, 없는 경로는 ai_failed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-fx-"));
  writeFileSync(join(dir, "extract.json"), JSON.stringify({ a: "$agenda[1].id", list: ["$artifacts[0].lines"], keep: "가격 $5", n: 3 }));
  writeFileSync(join(dir, "compare.json"), JSON.stringify({ x: "$cases[0].id" }));
  writeFileSync(join(dir, "compare.goal.json"), JSON.stringify({ x: "$participants[0].id" }));
  const t = new FixtureTransport(dir);
  const input = { agenda: [{ id: "agd_1" }, { id: "agd_2" }], artifacts: [{ lines: ["l1", "l2"] }] };
  const res = await t.callStructured(req("gpt-6-sol", { input }));
  assert.deepEqual(res.output, { a: "agd_2", list: [["l1", "l2"]], keep: "가격 $5", n: 3 });
  assert.equal(res.usage, null);
  const goal = await t.callStructured(req("x", { schemaName: "compare", input: { scope: "goal", participants: [{ id: "par_9" }] } }));
  assert.deepEqual(goal.output, { x: "par_9" });
  await assert.rejects(t.callStructured(req("x", { schemaName: "compare", input: { scope: "agenda", cases: [] } })), (e: unknown) => e instanceof DomainError && e.code === "ai_failed" && e.message.includes("$cases[0].id"));
  await assert.rejects(t.callStructured(req("x", { schemaName: "../etc" })), (e: unknown) => e instanceof DomainError);
  assert.throws(() => fillTemplate("$nope", {}, "f.json"), DomainError);
});

test("transport 선택: BM_TEST_MODE=1 + BM_AI_TRANSPORT=fixture일 때만 고정 응답", () => {
  const saved = { mode: process.env.BM_TEST_MODE, tr: process.env.BM_AI_TRANSPORT };
  try {
    process.env.BM_TEST_MODE = "1";
    process.env.BM_AI_TRANSPORT = "fixture";
    assert.ok(createDefaultTransport() instanceof FixtureTransport);
    delete process.env.BM_AI_TRANSPORT;
    assert.ok(createDefaultTransport() instanceof LabGatewayTransport);
    process.env.BM_AI_TRANSPORT = "fixture";
    delete process.env.BM_TEST_MODE;
    assert.ok(createDefaultTransport() instanceof LabGatewayTransport);
  } finally {
    if (saved.mode === undefined) delete process.env.BM_TEST_MODE; else process.env.BM_TEST_MODE = saved.mode;
    if (saved.tr === undefined) delete process.env.BM_AI_TRANSPORT; else process.env.BM_AI_TRANSPORT = saved.tr;
  }
});

test("listModels·pingGateway: 정렬된 목록, 누적 사용액 헤더, 실패는 ok:false", async () => {
  const { fetch, calls } = fakeFetch(() => new Response(JSON.stringify({ data: [{ id: "gpt-6-sol" }, { id: "claude-opus-5-5" }] }), { status: 200, headers: { "x-litellm-key-spend": "21.0495" } }));
  assert.deepEqual(await listModels({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch }), ["claude-opus-5-5", "gpt-6-sol"]);
  assert.equal(calls[0].url, "https://gw.test/v1/models");
  const ping = await pingGateway({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch });
  assert.equal(ping.ok, true);
  assert.equal(ping.spendUsd, 21.0495);
  assert.deepEqual(ping.models, ["claude-opus-5-5", "gpt-6-sol"]);
  const bad = fakeFetch(() => new Response(`denied ${KEY}`, { status: 403 }));
  const failed = await pingGateway({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch: bad.fetch });
  assert.equal(failed.ok, false);
  assert.match(failed.error ?? "", /HTTP 403/);
  assert.ok(!(failed.error ?? "").includes(KEY));
  const none = await pingGateway({ apiKey: () => null, fetch: bad.fetch });
  assert.equal(none.ok, false);
  assert.match(none.error ?? "", /키가 없습니다/);
});

test("단계 설정: 기본값, 부분 저장, 형식 검사", () => {
  const ctx = makeTestCtx();
  assert.deepEqual(getStageSettings(ctx.db), [
    { stage: "extract", model: "claude-sonnet-5-5", effort: "low" },
    { stage: "cases", model: "claude-sonnet-5-5", effort: "medium" },
    { stage: "compare", model: "claude-sonnet-5-5", effort: "high" },
    { stage: "decision-draft", model: "claude-sonnet-5-5", effort: "medium" },
    { stage: "compress", model: "claude-sonnet-5-5", effort: "low" },
    { stage: "align", model: "claude-sonnet-5-5", effort: "high" },
  ]);
  setStageSettings(ctx.db, [{ stage: "compare", model: "claude-opus-5-5", effort: "xhigh" }]);
  const after = getStageSettings(ctx.db);
  assert.deepEqual(after[2], { stage: "compare", model: "claude-opus-5-5", effort: "xhigh" });
  assert.deepEqual(after[0], { stage: "extract", model: "claude-sonnet-5-5", effort: "low" });
  const bad = (s: unknown) => assert.throws(() => setStageSettings(ctx.db, [s as never]), (e: unknown) => e instanceof DomainError && e.code === "invalid");
  bad({ stage: "cases", model: "gpt 6; rm -rf", effort: "low" });
  bad({ stage: "cases", model: "x".repeat(81), effort: "low" });
  bad({ stage: "cases", model: "llama-3", effort: "low" });
  bad({ stage: "cases", model: "gpt-6-sol", effort: "low" }); // Sonnet 5.5 미만·다른 계열은 고를 수 없다
  bad({ stage: "cases", model: "claude-haiku-4-5", effort: "low" });
  bad({ stage: "cases", model: "claude-sonnet-5-5", effort: "max" });
  bad({ stage: "nope", model: "claude-sonnet-5-5", effort: "low" });
  assert.throws(() => setStageSettings(ctx.db, [{ stage: "cases", model: "claude-sonnet-5-5", effort: "low" }, { stage: "cases", model: "claude-sonnet-5-5", effort: "low" }]), DomainError);
  assert.deepEqual(getStageSettings(ctx.db), after, "실패한 저장은 아무것도 바꾸지 않는다");
});

test("readApiKey: LAB_API_KEY가 있으면 그 값", () => {
  const saved = process.env.LAB_API_KEY;
  try {
    process.env.LAB_API_KEY = "  env-key-value  ";
    assert.equal(readApiKey(), "env-key-value");
  } finally {
    if (saved === undefined) delete process.env.LAB_API_KEY; else process.env.LAB_API_KEY = saved;
  }
});

test("readApiKey: 게이트웨이 단일이므로 OPENAI_API_KEY·ANTHROPIC_API_KEY는 집지 않는다", () => {
  const saved = { lab: process.env.LAB_API_KEY, openai: process.env.OPENAI_API_KEY, anthropic: process.env.ANTHROPIC_API_KEY };
  try {
    delete process.env.LAB_API_KEY;
    process.env.OPENAI_API_KEY = "sk-openai-personal";
    process.env.ANTHROPIC_API_KEY = "sk-ant-personal";
    const key = readApiKey();
    // 키체인에 팀 키가 있으면 그것, 없으면 null. 어느 쪽이든 개인 키가 나오면 안 된다.
    assert.notEqual(key, "sk-openai-personal");
    assert.notEqual(key, "sk-ant-personal");
  } finally {
    const restore = (name: string, value: string | undefined) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
    restore("LAB_API_KEY", saved.lab);
    restore("OPENAI_API_KEY", saved.openai);
    restore("ANTHROPIC_API_KEY", saved.anthropic);
  }
});

// ── 검토 발견 회귀 ─────────────────────────────────────────

test("#26 응답 헤더를 받은 뒤 본문 스트림이 끊기면 경과 초를 넣은 AiOutputError(stream, 재시도 대상)", async () => {
  const head = new TextEncoder().encode(sse([{ type: "response.output_text.delta", delta: "{\"candidates\":" }]));
  const { fetch } = fakeFetch(() => new Response(new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(head);
      c.error(new TypeError("terminated"));
    },
  }), { status: 200 }));
  const t = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch });
  await assert.rejects(t.callStructured(req("gpt-6-sol")), (e: unknown) => {
    assert.ok(e instanceof AiOutputError, `AiOutputError가 아님: ${String(e)}`);
    assert.equal(e.kind, "stream");
    assert.match(e.message, /^모델 응답 스트림이 \d+초 뒤 끊겼습니다\.$/);
    return true;
  });
  // 연결 자체가 안 되면 재시도하지 않는 전송 오류(network)
  const down = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
  await assert.rejects(down.callStructured(req("gpt-6-sol")), (e: unknown) => e instanceof AiCallError && e.kind === "network");
});

test("#6 전송 오류는 분류(kind)와 상태 코드를 들고 있다", async () => {
  const { fetch } = fakeFetch(() => new Response("upstream body", { status: 503 }));
  const t = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch });
  await assert.rejects(t.callStructured(req("gpt-6-sol")), (e: unknown) => e instanceof AiCallError && e.kind === "http" && e.status === 503);
});

test("#20 비용 헤더가 없으면 토큰 × 단가로 costUsd를 채우고, 모르는 모델은 null", async () => {
  assert.deepEqual(MODEL_PRICES["gpt-6-luna"], { input: 0.1, output: 0.5 });
  assert.deepEqual(MODEL_PRICES["gpt-6-sol"], { input: 2, output: 10 });
  assert.deepEqual(MODEL_PRICES["gpt-6-astra"], { input: 10, output: 50 });
  assert.equal(estimateCostUsd("gpt-6-astra", { inputTokens: 1_000_000, outputTokens: 0 }), 10);
  assert.deepEqual(MODEL_PRICES["claude-sonnet-5-5"], { input: 2, output: 10 });
  assert.deepEqual(MODEL_PRICES["claude-opus-5-5"], { input: 4, output: 20 });
  assert.equal(estimateCostUsd("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }), 24);
  assert.equal(estimateCostUsd("claude-fable-5-1", { inputTokens: 10, outputTokens: 10 }), null);
  assert.equal(estimateCostUsd("gpt-6-sol", { inputTokens: null, outputTokens: 10 }), null);
  const body = (model: string) => sse([
    { type: "response.output_text.delta", delta: JSON.stringify(OUT) },
    { type: "response.completed", response: { model, usage: { input_tokens: 1000, output_tokens: 200 } } },
  ]);
  const noHeader = fakeFetch(() => new Response(sseBody(body("gpt-6-sol-2026")), { status: 200 }));
  const t = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch: noHeader.fetch });
  const res = await t.callStructured(req("gpt-6-sol"));
  assert.ok(res.usage);
  assert.ok(Math.abs((res.usage.costUsd ?? -1) - (1000 * 2 + 200 * 10) / 1_000_000) < 1e-12, String(res.usage.costUsd));
  // 헤더 비용이 있으면 그 값
  const withHeader = fakeFetch(() => new Response(sseBody(body("gpt-6-sol")), { status: 200, headers: { "x-litellm-response-cost": "0.5" } }));
  const t2 = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch: withHeader.fetch });
  assert.equal((await t2.callStructured(req("gpt-6-sol"))).usage?.costUsd, 0.5);
  // 모르는 모델(단가표에 없음)은 null
  const unknown = fakeFetch(() => new Response(sseBody(body("gpt-x")), { status: 200 }));
  const t3 = new LabGatewayTransport({ baseUrl: "https://gw.test", apiKey: () => KEY, fetch: unknown.fetch });
  assert.equal((await t3.callStructured(req("gpt-x"))).usage?.costUsd, null);
});
