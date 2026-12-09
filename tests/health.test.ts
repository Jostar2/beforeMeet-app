import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const prevDataDir = process.env.BM_DATA_DIR;
const dir = mkdtempSync(join(tmpdir(), "bm-health-"));

const KEYS = [
  Symbol.for("beforemeet.runtime"),
  Symbol.for("beforemeet.adminToken"),
  Symbol.for("beforemeet.draining"),
  Symbol.for("beforemeet.drainPromise"),
] as const;

function clearRuntimeGlobals() {
  const g = globalThis as Record<symbol, { db?: { close(): void } } | unknown>;
  try {
    (g[KEYS[0]] as { db?: { close(): void } } | undefined)?.db?.close();
  } catch {
    // 이미 닫힌 경우 무시
  }
  for (const key of KEYS) delete g[key];
}

beforeEach(() => {
  clearRuntimeGlobals();
  process.env.BM_DATA_DIR = dir;
});

after(() => {
  clearRuntimeGlobals();
  if (prevDataDir === undefined) delete process.env.BM_DATA_DIR;
  else process.env.BM_DATA_DIR = prevDataDir;
  rmSync(dir, { recursive: true, force: true });
});

test("GET /api/health: 정상 상태면 200 ok와 schemaVersion, Cache-Control: no-store를 반환한다", async () => {
  const { GET } = await import("@/app/api/health/route");
  const res = await GET();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = (await res.json()) as { ok: boolean; status: string; schemaVersion: number };
  assert.equal(body.ok, true);
  assert.equal(body.status, "ok");
  assert.ok(body.schemaVersion >= 10);
});

test("GET /api/health: drainRuntime 이후 503 draining을 반환한다", async () => {
  const { drainRuntime, getRuntime, isRuntimeDraining } = await import("@/server/runtime");
  const { GET } = await import("@/app/api/health/route");
  getRuntime();
  assert.equal(isRuntimeDraining(), false);

  await drainRuntime({ timeoutMs: 200 });
  assert.equal(isRuntimeDraining(), true);

  const res = await GET();
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { ok: false, status: "draining" });
});
