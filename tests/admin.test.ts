// 관리자 판정(docs/spec/architecture.md "실행", "관리자"): BM_ADMIN=1 실행 또는 x-admin-token 헤더. Host 헤더는 보지 않는다.
// 회의 만들기, 설정 쓰기, 연결 시험이 관리자 전용이다.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { CreateMeetingInput } from "@/domain/commands";
import type { SettingsView } from "@/domain/view-types";

const KEYS = ["BM_DATA_DIR", "BM_ADMIN", "BM_LAN"] as const;
const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const runtimeKey = Symbol.for("beforemeet.runtime");
const adminKey = Symbol.for("beforemeet.adminToken");
const g = globalThis as Record<symbol, unknown>;
const dir = mkdtempSync(join(tmpdir(), "bm-admin-"));
const logs: string[] = [];
const realLog = console.log;

const INPUT: CreateMeetingInput = {
  title: "관리자 회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null,
  organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "디자인" }],
  agenda: [{ question: "무엇을 정하나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
};
const BASE = "http://127.0.0.1:3010";

type Routes = {
  meetings: typeof import("@/app/api/meetings/route");
  settings: typeof import("@/app/api/settings/route");
  settingsTest: typeof import("@/app/api/settings/test/route");
  runtime: typeof import("@/server/runtime");
};
let r: Routes;
let token: string;

before(async () => {
  assert.equal(g[runtimeKey], undefined, "이 프로세스에 이미 런타임이 있다");
  process.env.BM_DATA_DIR = dir;
  process.env.BM_LAN = "1";
  delete process.env.BM_ADMIN;
  console.log = (...args: unknown[]) => { logs.push(args.map(String).join(" ")); };
  r = {
    meetings: await import("@/app/api/meetings/route"),
    settings: await import("@/app/api/settings/route"),
    settingsTest: await import("@/app/api/settings/test/route"),
    runtime: await import("@/server/runtime"),
  };
  r.runtime.getRuntime();
  r.runtime.getRuntime();
  console.log = realLog;
  token = readFileSync(join(dir, "admin-token"), "utf8").trim();
});

after(() => {
  console.log = realLog;
  (g[runtimeKey] as { db: { close(): void } } | undefined)?.db.close();
  delete g[runtimeKey];
  delete g[adminKey];
  for (const k of KEYS) {
    if (prev[k] === undefined) delete process.env[k];
    else process.env[k] = prev[k];
  }
  rmSync(dir, { recursive: true, force: true });
});

const createReq = (headers: Record<string, string> = {}) =>
  new Request(`${BASE}/api/meetings`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(INPUT) });
const putReq = (headers: Record<string, string> = {}) =>
  new Request(`${BASE}/api/settings`, { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ stages: [{ stage: "extract", model: "claude-opus-5-5", effort: "low" }] }) });
const getSettings = async (headers: Record<string, string> = {}) =>
  ((await (await r.settings.GET(new Request(`${BASE}/api/settings`, { headers }))).json()) as { settings: SettingsView }).settings;
const codeOf = async (res: Response) => ((await res.json()) as { error?: { code: string } }).error?.code;

test("토큰 파일: runtime 시작 때 데이터 폴더에 admin-token을 권한 600으로 만든다", () => {
  const path = join(dir, "admin-token");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.match(token, /^[A-Za-z0-9_-]{43,}$/);
});

test("LAN 실행: 서버 콘솔에 토큰 파일 경로를 한 번 남기고 토큰 값은 남기지 않는다", () => {
  const lines = logs.filter((l) => l.startsWith("관리자 토큰 파일: "));
  assert.equal(lines.length, 1, logs.join("\n"));
  assert.equal(lines[0], `관리자 토큰 파일: ${resolve(dir, "admin-token")}`);
  assert.ok(!logs.join("\n").includes(token), "토큰 값이 콘솔에 나왔다");
});

test("loadOrCreateAdminToken: 있는 토큰을 덮어쓰지 않고, 권한이 넓으면 600으로 줄이고, 손상된 파일은 거부한다", () => {
  const sub = mkdtempSync(join(tmpdir(), "bm-admin-file-"));
  try {
    const path = join(sub, "admin-token");
    const first = r.runtime.loadOrCreateAdminToken(path);
    assert.equal(r.runtime.loadOrCreateAdminToken(path), first);
    chmodSync(path, 0o644);
    assert.equal(r.runtime.loadOrCreateAdminToken(path), first);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    writeFileSync(path, "short\n");
    assert.throws(() => r.runtime.loadOrCreateAdminToken(path), /손상/);
  } finally {
    rmSync(sub, { recursive: true, force: true });
  }
});

test("회의 만들기: BM_ADMIN 없음 → 403(Host가 127.0.0.1이어도), 틀린 토큰 → 403, 맞는 토큰 → 200", async () => {
  for (const lan of ["1", undefined]) {
    if (lan) process.env.BM_LAN = lan; else delete process.env.BM_LAN;
    const none = await r.meetings.POST(createReq({ host: "127.0.0.1:3010" }));
    assert.equal(none.status, 403, `BM_LAN=${lan}`);
    assert.equal(await codeOf(none), "forbidden");
    const wrong = await r.meetings.POST(createReq({ "x-admin-token": `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}` }));
    assert.equal(wrong.status, 403);
    assert.equal((await r.meetings.POST(createReq({ "x-admin-token": token.slice(0, -1) }))).status, 403, "길이가 다른 토큰");
    assert.equal((await r.meetings.POST(createReq({ "x-admin-token": "x".repeat(5000) }))).status, 403, "아주 긴 토큰");
  }
  process.env.BM_LAN = "1";
  const okRes = await r.meetings.POST(createReq({ "x-admin-token": token }));
  assert.equal(okRes.status, 200, await okRes.clone().text());
  const body = (await okRes.json()) as { participants: { token: string }[] };
  assert.equal(body.participants.length, 2, "발급 응답에 참석자 링크 토큰");
  assert.ok(!JSON.stringify(body).includes(token), "관리자 토큰은 응답에 없다");
});

test("회의 만들기: BM_ADMIN=1 실행이면 헤더 없이 된다(LAN 실행이면 안 됨). Origin 검사는 그대로", async () => {
  process.env.BM_ADMIN = "1";
  try {
    process.env.BM_LAN = "1";
    assert.equal((await r.meetings.POST(createReq())).status, 403, "BM_LAN과 함께면 관리자 아님");
    delete process.env.BM_LAN;
    assert.equal((await r.meetings.POST(createReq())).status, 200);
    const cross = await r.meetings.POST(createReq({ origin: "https://evil.example", host: "127.0.0.1:3010" }));
    assert.equal(cross.status, 403);
  } finally {
    delete process.env.BM_ADMIN;
    process.env.BM_LAN = "1";
  }
  const crossWithToken = await r.meetings.POST(createReq({ origin: "https://evil.example", host: "127.0.0.1:3010", "x-admin-token": token }));
  assert.equal(crossWithToken.status, 403, "토큰이 맞아도 다른 출처는 거부");
});

test("연결 시험: BM_AI_PROVIDER=anthropic이면 키 설정 여부만 돌려주고 키 값은 응답에 없다", async () => {
  const saved = { provider: process.env.BM_AI_PROVIDER, key: process.env.ANTHROPIC_API_KEY };
  const secret = "sk-ant-api03-ROUTE-TEST-0123456789";
  const post = () => r.settingsTest.POST(new Request(`${BASE}/api/settings/test`, { method: "POST", headers: { "x-admin-token": token } }));
  try {
    process.env.BM_AI_PROVIDER = "anthropic";
    process.env.ANTHROPIC_API_KEY = secret;
    const res = await post();
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(text.includes(secret), false, "키 값을 응답에 넣지 않는다");
    const status = (JSON.parse(text) as { status: { ok: boolean; provider?: string; authMethod: string | null } }).status;
    assert.deepEqual([status.ok, status.provider, status.authMethod], [true, "anthropic", "ANTHROPIC_API_KEY"]);

    delete process.env.ANTHROPIC_API_KEY;
    const missing = (await (await post()).json()) as { status: { ok: boolean; provider?: string } };
    assert.deepEqual([missing.status.ok, missing.status.provider], [false, "anthropic"]);
  } finally {
    if (saved.provider === undefined) delete process.env.BM_AI_PROVIDER; else process.env.BM_AI_PROVIDER = saved.provider;
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.key;
  }
});

test("설정: PUT·연결 시험은 관리자만. GET은 요청 기준 admin·adminVia·lan", async () => {
  process.env.BM_LAN = "1";
  assert.equal((await r.settings.PUT(putReq({ host: "localhost:3010" }))).status, 403);
  assert.equal((await r.settings.PUT(putReq({ "x-admin-token": "nope" }))).status, 403);
  assert.equal((await r.settingsTest.POST(new Request(`${BASE}/api/settings/test`, { method: "POST", headers: { host: "127.0.0.1:3010" } }))).status, 403);
  assert.equal((await r.settingsTest.POST(new Request(`${BASE}/api/settings/test`, { method: "POST", headers: { "x-admin-token": "nope" } }))).status, 403);

  const put = await r.settings.PUT(putReq({ "x-admin-token": token }));
  assert.equal(put.status, 200, await put.clone().text());
  const saved = ((await put.json()) as { settings: SettingsView }).settings;
  assert.equal(saved.stages.find((s) => s.stage === "extract")?.model, "claude-opus-5-5");
  assert.deepEqual([saved.admin, saved.adminVia, saved.lan], [true, "token", true]);

  const anon = await getSettings({ host: "127.0.0.1:3010" });
  assert.deepEqual([anon.admin, anon.adminVia, anon.lan], [false, null, true]);
  const withToken = await getSettings({ "x-admin-token": token });
  assert.deepEqual([withToken.admin, withToken.adminVia, withToken.lan], [true, "token", true]);
  assert.ok(!JSON.stringify(withToken).includes(token));

  delete process.env.BM_LAN;
  process.env.BM_ADMIN = "1";
  try {
    const local = await getSettings();
    assert.deepEqual([local.admin, local.adminVia, local.lan], [true, "local", false]);
  } finally {
    delete process.env.BM_ADMIN;
  }
});
