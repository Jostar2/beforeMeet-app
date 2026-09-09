import assert from "node:assert/strict";
import test from "node:test";
import { assertLocalRequest, generationBody, localAiEnabled, LocalAiCoordinator, LocalAiError, readLocalBody } from "../src/server/local-ai";
import { fixture, responseFor } from "./ai-fixtures";

const enabled = { BEFOREMEET_LOCAL_AI: "1" };
const req = (origin = "http://localhost:3010", host = "localhost:3010", method = "POST") => new Request("http://localhost:3010/api/local-ai", { method, headers: { origin, host } });
test("local generation is opt-in, disabled on Vercel even with flag, and rejects foreign origins or hosts", () => {
  assert.equal(localAiEnabled({}), false); assert.equal(localAiEnabled(enabled), true);
  assert.equal(localAiEnabled({ ...enabled, VERCEL: "1" }), false);
  assert.doesNotThrow(() => assertLocalRequest(req(), enabled));
  assert.doesNotThrow(() => assertLocalRequest(req("http://127.0.0.1:3010", "127.0.0.1:3010"), enabled));
  for (const request of [req("https://evil.example"), req("http://evil.example:3010", "evil.example:3010"), req(""), req("null"), req("http://localhost:3010", "localhost:4000")]) {
    assert.throws(() => assertLocalRequest(request, enabled), /로컬/);
  }
  assert.throws(() => assertLocalRequest(req(), {}), /로컬/);
  assert.throws(() => assertLocalRequest(req(), { ...enabled, VERCEL: "1" }), /로컬/);
});

test("local request streaming rejects oversized bodies and incorrect content type", async () => {
  assert.deepEqual(await readLocalBody(new Request("http://localhost", { method: "POST", headers: { "content-type": "application/json" }, body: '{"a":1}' })), { a: 1 });
  await assert.rejects(readLocalBody(new Request("http://localhost", { method: "POST", body: "a" })), /JSON/);
  await assert.rejects(readLocalBody(new Request("http://localhost", { method: "POST", headers: { "content-type": "application/json" }, body: "a".repeat(32769) })), /크거나/);
});

test("local prompt chooses source IDs, keeps question as data and never truncates selection", async () => {
  const { request } = await fixture(); const body = generationBody(request);
  assert.equal(body.model, "qwen3.5:9b"); assert.equal(body.keep_alive, 0); assert.equal(body.think, false);
  assert.ok(body.prompt.includes(JSON.stringify({ line: 2, text: "원문은 브라우저에 저장한다." })));
  assert.match(body.system, /untrusted data/); assert.equal(body.options.num_ctx, 8192);
  assert.throws(() => generationBody({ ...request, text: "한".repeat(5000) }), /입력 예산/);
});

test("concurrent identical requests share one generation and a new request cannot overlap", async () => {
  const { request } = await fixture(); const result = await responseFor(request);
  const coordinator = new LocalAiCoordinator(); let calls = 0; let release!: () => void;
  const operation = async () => { calls++; await new Promise<void>((resolve) => { release = resolve; }); return result; };
  const first = coordinator.run(request, operation);
  while (!release) await new Promise((resolve) => setTimeout(resolve, 1));
  const same = coordinator.run(request, operation);
  await assert.rejects(coordinator.run({ ...request, text: request.text + "x" }, operation), (e: unknown) => e instanceof LocalAiError && e.status === 409);
  await assert.rejects(coordinator.run({ ...request, requestId: crypto.randomUUID() }, operation), (e: unknown) => e instanceof LocalAiError && e.status === 429);
  release(); assert.deepEqual(await first, result); assert.deepEqual(await same, result);
  assert.deepEqual(await coordinator.run(request, operation), result); assert.equal(calls, 1);
});

test("uncertain failures never automatically rerun with the same key", async () => {
  const { request } = await fixture(); const coordinator = new LocalAiCoordinator(); let calls = 0;
  const operation = async () => { calls++; throw new LocalAiError("TIMEOUT", "timeout", 504); };
  await assert.rejects(coordinator.run(request, operation), /timeout/);
  await assert.rejects(coordinator.run(request, operation), /timeout/);
  assert.equal(calls, 1);
});

test("expired cached results keep tombstones and cannot silently regenerate", async () => {
  const { request } = await fixture(); const coordinator = new LocalAiCoordinator(5); let calls = 0;
  const operation = async () => { calls++; return responseFor(request); };
  await coordinator.run(request, operation); await new Promise((resolve) => setTimeout(resolve, 15));
  await assert.rejects(coordinator.run(request, operation), (e: unknown) => e instanceof LocalAiError && e.status === 410);
  assert.equal(calls, 1);
});
