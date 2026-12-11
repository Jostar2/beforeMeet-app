import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCtx } from "./helpers";
import {
  AiCallError,
  AiOutputError,
  ClaudeCliTransport,
  FixtureTransport,
  OpenAiApiTransport,
  STRIPPED_SUBPROCESS_ENV_KEYS,
  buildCliArgs,
  checkClaudeAuthStatus,
  claudeSubprocessEnv,
  createDefaultTransport,
  fillTemplate,
  stripAnsi,
  toCliModel,
  toOpenAiModel,
  type AiCallRequest,
  type ClaudeSpawnFn,
} from "@/ai/transport";
import { SCHEMAS } from "@/ai/schemas";
import { MODEL_PRICES, estimateCostUsd, modelFamily } from "@/ai/models";
import { DomainError } from "@/domain/errors";
import { claudeCliPresent, getStageSettings, resolveClaudeBin, setStageSettings } from "@/server/settings";

const SECRET = "sk-ant-SECRETKEY-1234567890";

interface SpawnRecord {
  command: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv | undefined;
  stdinText: string;
  signals: (NodeJS.Signals | number | undefined)[];
}

interface FakeProcessSpec {
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  hang?: boolean;
  ignoreSigterm?: boolean;
  spawnErrorCode?: string;
}

function makeFakeSpawner(spec: FakeProcessSpec | ((callIndex: number) => FakeProcessSpec)): {
  spawn: ClaudeSpawnFn;
  calls: SpawnRecord[];
} {
  const calls: SpawnRecord[] = [];
  const spawn: ClaudeSpawnFn = (command, args, options) => {
    const s = typeof spec === "function" ? spec(calls.length) : spec;
    const record: SpawnRecord = { command, args, env: options.env, stdinText: "", signals: [] };
    calls.push(record);
    if (s.spawnErrorCode) {
      const err = Object.assign(new Error(`spawn ${command} ${s.spawnErrorCode}`), { code: s.spawnErrorCode });
      throw err;
    }

    const emitter = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let exitCode: number | null = null;
    let signalCode: NodeJS.Signals | null = null;

    stdin.on("data", (chunk: Buffer) => {
      record.stdinText += chunk.toString("utf8");
    });

    const closeWith = (code: number | null, sig: NodeJS.Signals | null = null) => {
      if (exitCode !== null || signalCode !== null) return;
      exitCode = code;
      signalCode = sig;
      stdout.end();
      stderr.end();
      queueMicrotask(() => emitter.emit("close", code, sig));
    };

    stdin.on("finish", () => {
      if (s.hang) return;
      queueMicrotask(() => {
        if (s.stdout) stdout.write(s.stdout);
        if (s.stderr) stderr.write(s.stderr);
        closeWith(s.exitCode ?? 0);
      });
    });

    const proc = Object.assign(emitter, {
      stdin,
      stdout,
      stderr,
      get exitCode() { return exitCode; },
      get signalCode() { return signalCode; },
      kill(signal?: NodeJS.Signals | number) {
        record.signals.push(signal);
        if (signal === "SIGTERM" && s.ignoreSigterm) return true;
        closeWith(null, typeof signal === "string" ? signal : "SIGKILL");
        return true;
      },
    });
    return proc as unknown as ReturnType<ClaudeSpawnFn>;
  };

  return { spawn, calls };
}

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

test("모델 계열 판정과 CLI 별칭 매핑(toCliModel)", () => {
  assert.equal(modelFamily("gpt-6-sol"), "openai");
  assert.equal(modelFamily("codex"), "openai");
  assert.equal(modelFamily("claude-opus-5-5"), "anthropic");
  assert.equal(modelFamily("claude-sonnet-5-5"), "anthropic");
  assert.equal(modelFamily("sonnet"), "anthropic");
  assert.equal(modelFamily("opus"), "anthropic");
  assert.equal(modelFamily("anthropic/claude-x"), "anthropic");
  assert.equal(modelFamily("gemini-3.8-flash"), "gemini");
  assert.equal(modelFamily("llama-3"), null);

  assert.equal(toCliModel("claude-opus-5-5"), "opus");
  assert.equal(toCliModel("anthropic/claude-opus-4-6"), "opus");
  assert.equal(toCliModel("claude-sonnet-5-5"), "sonnet");
  assert.equal(toCliModel("sonnet"), "sonnet");
  assert.throws(() => toCliModel("   "), (e: unknown) => e instanceof AiCallError && e.kind === "config");
});

test("stripAnsi: claude CLI stdout 끝의 \\x1b(B 및 CSI 색상 시퀀스를 정확히 제거한다", () => {
  const dirty = `{\r\n"loggedIn":true,\r\n"subscriptionType":"max"\r\n}\r\n\x1b(B `;
  assert.deepEqual(JSON.parse(stripAnsi(dirty).trim()), { loggedIn: true, subscriptionType: "max" });
  assert.equal(stripAnsi("\x1b[32mok\x1b[0m\x1b(B"), "ok");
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

test("ClaudeCliTransport: 필수 플래그·stdin 전달·환경변수 격리·ANSI 제거·structured_output 및 캐시 토큰 합산", async () => {
  const cliEnvelope = JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    structured_output: OUT,
    model: "claude-opus-4-7",
    total_cost_usd: 0.0425,
    usage: {
      input_tokens: 120,
      cache_creation_input_tokens: 300,
      cache_read_input_tokens: 80,
      output_tokens: 45,
    },
  }) + "\r\n\x1b(B ";

  const { spawn, calls } = makeFakeSpawner({ stdout: cliEnvelope });
  const dirtyEnv: Record<string, string | undefined> = {
    PATH: "/usr/bin:/bin",
    HOME: "/Users/tester",
    ANTHROPIC_API_KEY: SECRET,
    ANTHROPIC_AUTH_TOKEN: "tok-123",
    ANTHROPIC_BASE_URL: "https://custom.invalid",
    OPENAI_API_KEY: "sk-openai-123456",
    CLAUDECODE: "1",
  };

  const t = new ClaudeCliTransport({ bin: "/opt/bin/claude", env: dirtyEnv, spawn });
  const r = req("claude-opus-5-5", { effort: "medium", user: "매우 긴 사용자 입력 원문" });
  const res = await t.callStructured(r);

  assert.deepEqual(res.output, OUT);
  assert.deepEqual(res.usage, { inputTokens: 500, outputTokens: 45, costUsd: 0.0425 });
  assert.equal(res.model, "claude-opus-4-7");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "/opt/bin/claude");
  assert.deepEqual(calls[0].args, buildCliArgs(r));
  assert.deepEqual(calls[0].args, [
    "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(SCHEMAS.extract.jsonSchema),
    "--system-prompt", "시스템 지시",
    "--model", "opus",
    "--effort", "medium",
    "--tools", "",
    "--no-session-persistence",
    "--safe-mode",
  ]);
  assert.equal(calls[0].stdinText, "매우 긴 사용자 입력 원문", "프롬프트는 인자가 아닌 stdin으로 전달된다");

  for (const key of STRIPPED_SUBPROCESS_ENV_KEYS) {
    assert.equal(calls[0].env?.[key], undefined, `${key}가 자식 프로세스 환경에서 제거되어야 한다`);
  }
  assert.equal(calls[0].env?.HOME, "/Users/tester");
});

test("ClaudeCliTransport: structured_output이 없으면 result JSON 문자열을 파싱하고, total_cost_usd가 없으면 단가표로 추정한다", async () => {
  const { spawn } = makeFakeSpawner({
    stdout: JSON.stringify({
      type: "result",
      is_error: false,
      result: "```json\n" + JSON.stringify(OUT) + "\n```",
      usage: { input_tokens: 1_000, output_tokens: 200 },
    }),
  });
  const t = new ClaudeCliTransport({ bin: "claude", spawn });
  const res = await t.callStructured(req("claude-sonnet-5-5"));
  assert.deepEqual(res.output, OUT);
  assert.equal(res.model, "claude-sonnet-5-5");
  assert.deepEqual(res.usage, {
    inputTokens: 1_000,
    outputTokens: 200,
    costUsd: estimateCostUsd("claude-sonnet-5-5", { inputTokens: 1_000, outputTokens: 200 }),
  });
});

test("ClaudeCliTransport: 스키마 재시도 초과(error_max_structured_output_retries)는 AiOutputError, is_error=true는 민감정보 마스킹된 AiCallError", async () => {
  const retryFail = makeFakeSpawner({
    stdout: JSON.stringify({
      type: "result",
      subtype: "error_max_structured_output_retries",
      is_error: true,
      usage: { input_tokens: 200, output_tokens: 50 },
    }),
  });
  const t1 = new ClaudeCliTransport({ bin: "claude", spawn: retryFail.spawn });
  await assert.rejects(t1.callStructured(req("claude-sonnet-5-5")), (e: unknown) => {
    assert.ok(e instanceof AiOutputError);
    assert.equal(e.kind, "format");
    assert.equal(e.usage?.inputTokens, 200);
    return true;
  });

  const apiFail = makeFakeSpawner({
    stdout: JSON.stringify({
      type: "result",
      is_error: true,
      result: `Authentication failed: not logged in (${SECRET})`,
    }),
  });
  const t2 = new ClaudeCliTransport({ bin: "claude", spawn: apiFail.spawn });
  await assert.rejects(t2.callStructured(req("claude-sonnet-5-5")), (e: unknown) => {
    assert.ok(e instanceof AiCallError);
    assert.equal(e.kind, "config");
    assert.ok(!e.message.includes(SECRET));
    assert.ok(!e.message.includes("SECRETKEY"));
    return true;
  });
});

test("ClaudeCliTransport: 타임아웃 및 AbortSignal 취소 시 SIGTERM 후 미종료 프로세스에 SIGKILL까지 보낸다", async () => {
  const hungTimeout = makeFakeSpawner({ hang: true, ignoreSigterm: true });
  const tTimeout = new ClaudeCliTransport({ bin: "claude", spawn: hungTimeout.spawn, killGraceMs: 15 });
  await assert.rejects(tTimeout.callStructured(req("claude-sonnet-5-5", { timeoutMs: 20 })), (e: unknown) => {
    return e instanceof AiCallError && e.kind === "timeout";
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(hungTimeout.calls[0].signals, ["SIGTERM", "SIGKILL"]);

  const hungCancel = makeFakeSpawner({ hang: true, ignoreSigterm: true });
  const ac = new AbortController();
  const tCancel = new ClaudeCliTransport({ bin: "claude", spawn: hungCancel.spawn, killGraceMs: 15 });
  const pending = tCancel.callStructured(req("claude-sonnet-5-5", { timeoutMs: 10_000, signal: ac.signal }));
  setTimeout(() => ac.abort(), 10);
  await assert.rejects(pending, (e: unknown) => e instanceof AiCallError && e.kind === "cancel");
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(hungCancel.calls[0].signals, ["SIGTERM", "SIGKILL"]);
});

test("ClaudeCliTransport: 실행 파일 미설치(ENOENT)는 config 분류 AiCallError", async () => {
  const missing = makeFakeSpawner({ spawnErrorCode: "ENOENT" });
  const t = new ClaudeCliTransport({ bin: "/missing/claude", spawn: missing.spawn });
  await assert.rejects(t.callStructured(req("claude-sonnet-5-5")), (e: unknown) => {
    return e instanceof AiCallError && e.kind === "config" && e.message.includes("/missing/claude");
  });
});

test("checkClaudeAuthStatus: ANSI 시퀀스가 섞인 구독 상태 JSON을 파싱하고 미로그인·미설치도 안전하게 반환한다", async () => {
  const okSpawn = makeFakeSpawner({
    stdout: `{\r\n"loggedIn":true,\r\n"authMethod":"claude.ai",\r\n"subscriptionType":"max",\r\n"planTier":"max_20x",\r\n"email":"user@example.com"\r\n}\r\n\x1b(B `,
  });
  const okRes = await checkClaudeAuthStatus({ bin: "/opt/bin/claude", spawn: okSpawn.spawn });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.loggedIn, true);
  assert.equal(okRes.authMethod, "claude.ai");
  assert.equal(okRes.subscriptionType, "max");
  assert.equal(okRes.planTier, "max_20x");
  assert.equal(okRes.email, "user@example.com");
  assert.equal(okRes.error, null);
  assert.deepEqual(okSpawn.calls[0].args, ["auth", "status"]);

  const loggedOut = makeFakeSpawner({
    stdout: JSON.stringify({ loggedIn: false, authMethod: "none" }),
  });
  const outRes = await checkClaudeAuthStatus({ bin: "claude", spawn: loggedOut.spawn });
  assert.equal(outRes.ok, false);
  assert.equal(outRes.loggedIn, false);
  assert.match(outRes.error ?? "", /claude auth login/);

  const missing = makeFakeSpawner({ spawnErrorCode: "ENOENT" });
  const missRes = await checkClaudeAuthStatus({ bin: "/missing/claude", spawn: missing.spawn });
  assert.equal(missRes.ok, false);
  assert.match(missRes.error ?? "", /찾지 못했습니다/);
});

test("resolveClaudeBin · claudeCliPresent · claudeSubprocessEnv 동작 확인", () => {
  const saved = process.env.BM_CLAUDE_BIN;
  try {
    process.env.BM_CLAUDE_BIN = "/custom/claude";
    assert.equal(resolveClaudeBin(() => false), "/custom/claude");
    assert.equal(claudeCliPresent((p) => p === "/custom/claude"), true);
    assert.equal(claudeCliPresent(() => false), false);
    delete process.env.BM_CLAUDE_BIN;
    const localBin = join(homedir(), ".local", "bin", "claude");
    assert.equal(resolveClaudeBin((p) => p === localBin), localBin);
    assert.equal(resolveClaudeBin(() => false), "claude");
    assert.equal(claudeCliPresent((p) => p === "/usr/local/bin/claude", "/bin:/usr/local/bin"), true);
  } finally {
    if (saved === undefined) delete process.env.BM_CLAUDE_BIN; else process.env.BM_CLAUDE_BIN = saved;
  }

  const cleaned = claudeSubprocessEnv({ ANTHROPIC_API_KEY: "x", CLAUDECODE: "1", KEEP_ME: "yes" });
  assert.equal(cleaned.ANTHROPIC_API_KEY, undefined);
  assert.equal(cleaned.CLAUDECODE, undefined);
  assert.equal(cleaned.KEEP_ME, "yes");
});

test("FixtureTransport: 자리표시자를 입력 값으로 바꾸고, 없는 경로는 ai_failed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-fx-"));
  writeFileSync(join(dir, "extract.json"), JSON.stringify({ a: "$agenda[1].id", list: ["$artifacts[0].lines"], keep: "가격 $5", n: 3 }));
  writeFileSync(join(dir, "compare.json"), JSON.stringify({ x: "$cases[0].id" }));
  writeFileSync(join(dir, "compare.goal.json"), JSON.stringify({ x: "$participants[0].id" }));
  const t = new FixtureTransport(dir);
  const input = { agenda: [{ id: "agd_1" }, { id: "agd_2" }], artifacts: [{ lines: ["l1", "l2"] }] };
  const res = await t.callStructured(req("claude-sonnet-5-5", { input }));
  assert.deepEqual(res.output, { a: "agd_2", list: [["l1", "l2"]], keep: "가격 $5", n: 3 });
  assert.equal(res.usage, null);
  const goal = await t.callStructured(req("claude-sonnet-5-5", { schemaName: "compare", input: { scope: "goal", participants: [{ id: "par_9" }] } }));
  assert.deepEqual(goal.output, { x: "par_9" });
  await assert.rejects(t.callStructured(req("claude-sonnet-5-5", { schemaName: "compare", input: { scope: "agenda", cases: [] } })), (e: unknown) => e instanceof DomainError && e.code === "ai_failed" && e.message.includes("$cases[0].id"));
  await assert.rejects(t.callStructured(req("claude-sonnet-5-5", { schemaName: "../etc" })), (e: unknown) => e instanceof DomainError);
  assert.throws(() => fillTemplate("$nope", {}, "f.json"), DomainError);
});

test("transport 선택: BM_TEST_MODE=1 + BM_AI_TRANSPORT=fixture일 때만 고정 응답, 그 외는 ClaudeCliTransport", () => {
  const saved = { mode: process.env.BM_TEST_MODE, tr: process.env.BM_AI_TRANSPORT };
  try {
    process.env.BM_TEST_MODE = "1";
    process.env.BM_AI_TRANSPORT = "fixture";
    assert.ok(createDefaultTransport() instanceof FixtureTransport);
    delete process.env.BM_AI_TRANSPORT;
    assert.ok(createDefaultTransport() instanceof ClaudeCliTransport);
    process.env.BM_AI_TRANSPORT = "fixture";
    delete process.env.BM_TEST_MODE;
    assert.ok(createDefaultTransport() instanceof ClaudeCliTransport);
  } finally {
    if (saved.mode === undefined) delete process.env.BM_TEST_MODE; else process.env.BM_TEST_MODE = saved.mode;
    if (saved.tr === undefined) delete process.env.BM_AI_TRANSPORT; else process.env.BM_AI_TRANSPORT = saved.tr;
  }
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
  bad({ stage: "cases", model: "gpt-6-sol", effort: "low" });
  bad({ stage: "cases", model: "claude-haiku-4-5", effort: "low" });
  bad({ stage: "cases", model: "claude-sonnet-5-5", effort: "max" });
  bad({ stage: "nope", model: "claude-sonnet-5-5", effort: "low" });
  assert.throws(() => setStageSettings(ctx.db, [{ stage: "cases", model: "claude-sonnet-5-5", effort: "low" }, { stage: "cases", model: "claude-sonnet-5-5", effort: "low" }]), DomainError);
  assert.deepEqual(getStageSettings(ctx.db), after, "실패한 저장은 아무것도 바꾸지 않는다");
});

test("단가표 추정: MODEL_PRICES가 있는 모델은 토큰 × 단가로 계산하고 모르는 모델은 null", () => {
  assert.deepEqual(MODEL_PRICES["claude-sonnet-5-5"], { input: 2, output: 10 });
  assert.deepEqual(MODEL_PRICES["claude-opus-5-5"], { input: 4, output: 20 });
  assert.deepEqual(MODEL_PRICES.sonnet, MODEL_PRICES["claude-sonnet-5-5"], "CLI 별칭은 5.5 단가와 같다");
  assert.deepEqual(MODEL_PRICES.opus, MODEL_PRICES["claude-opus-5-5"]);
  assert.equal(estimateCostUsd("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }), 24);
  assert.equal(estimateCostUsd("claude-sonnet-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }), 12);
  assert.equal(estimateCostUsd("claude-fable-5-1", { inputTokens: 10, outputTokens: 10 }), null);
  assert.equal(estimateCostUsd("claude-sonnet-5-5", { inputTokens: null, outputTokens: 10 }), null);
});

test("OpenAiApiTransport: 향후 BM_AI_PROVIDER=openai 전환 시 단계 모델 자동 매핑 및 구조화 응답 파싱", async () => {
  assert.equal(toOpenAiModel("claude-sonnet-5-5", "gpt-5-mini"), "gpt-5-mini");
  assert.equal(toOpenAiModel("gpt-5.4", "gpt-5-mini"), "gpt-5.4");

  const savedProvider = process.env.BM_AI_PROVIDER;
  const savedMode = process.env.BM_TEST_MODE;
  try {
    delete process.env.BM_TEST_MODE;
    process.env.BM_AI_PROVIDER = "openai";
    assert.ok(createDefaultTransport() instanceof OpenAiApiTransport);
  } finally {
    if (savedProvider === undefined) delete process.env.BM_AI_PROVIDER; else process.env.BM_AI_PROVIDER = savedProvider;
    if (savedMode === undefined) delete process.env.BM_TEST_MODE; else process.env.BM_TEST_MODE = savedMode;
  }

  let capturedUrl = "";
  let capturedAuth = "";
  const t = new OpenAiApiTransport({
    apiKey: () => "sk-test-openai-key",
    defaultModel: "gpt-5-mini",
    fetch: async (url, init) => {
      capturedUrl = String(url);
      capturedAuth = String((init?.headers as Record<string, string>)?.authorization ?? "");
      return new Response(JSON.stringify({
        model: "gpt-5-mini",
        output_text: JSON.stringify(OUT),
        usage: { input_tokens: 120, output_tokens: 30 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  const res = await t.callStructured(req("claude-sonnet-5-5"));
  assert.equal(capturedUrl, "https://api.openai.com/v1/responses");
  assert.equal(capturedAuth, "Bearer sk-test-openai-key");
  assert.deepEqual(res.output, OUT);
  assert.equal(res.model, "gpt-5-mini");
});
