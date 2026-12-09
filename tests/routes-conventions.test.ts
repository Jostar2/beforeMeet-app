// Next.js 16 Route Handler 규약(runtime/dynamic) 및 GET /api/meetings/export HTTP 경로 검증.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { issueToken } from "@/server/auth";
import { demoMarkerKey } from "@/server/demo/marker";
import { insert } from "@/server/repo";

function collectRouteFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) collectRouteFiles(abs, acc);
    else if (entry.name === "route.ts") acc.push(abs);
  }
  return acc.sort();
}

test("Next.js 16 규약: 모든 src/app/api/**/route.ts는 runtime=\"nodejs\"와 dynamic=\"force-dynamic\"을 선언한다", () => {
  const root = process.cwd();
  const routes = collectRouteFiles(resolve(root, "src/app/api"));
  assert.ok(routes.length >= 20, `예상보다 적은 API 라우트 수: ${routes.length}`);
  for (const file of routes) {
    const rel = relative(root, file);
    const src = readFileSync(file, "utf8");
    assert.match(src, /export\s+const\s+runtime\s*=\s*["']nodejs["']\s*;/, `${rel}에 runtime = "nodejs" 선언이 없습니다`);
    assert.match(src, /export\s+const\s+dynamic\s*=\s*["']force-dynamic["']\s*;/, `${rel}에 dynamic = "force-dynamic" 선언이 없습니다`);
  }
});

// ── GET /api/meetings/export HTTP 경로 테스트 ──────────────

const KEYS = ["BM_DATA_DIR", "BM_ADMIN", "BM_LAN"] as const;
const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const runtimeKey = Symbol.for("beforemeet.runtime");
const adminKey = Symbol.for("beforemeet.adminToken");
const g = globalThis as Record<symbol, unknown>;
const dir = mkdtempSync(join(tmpdir(), "bm-export-route-"));

const BASE = "http://127.0.0.1:3010";
const ORG = "par_exp_org";
const PAR = "par_exp_mem";
const DEMO_ORG = "par_exp_demo_org";
const PRIVATE_ARTIFACT_SECRET = "SECRET_PRIVATE_ARTIFACT_LINE_SHOULD_NOT_EXPORT";
const PRIVATE_PASTE_SECRET = "SECRET_PRIVATE_PASTE_LINE_SHOULD_NOT_EXPORT";

let exportRoute: typeof import("@/app/api/meetings/export/route");
let orgToken = "";
let parToken = "";
let demoOrgToken = "";

before(async () => {
  assert.equal(g[runtimeKey], undefined, "이 프로세스에 이미 런타임이 있다");
  process.env.BM_DATA_DIR = dir;
  process.env.BM_ADMIN = "1";
  delete process.env.BM_LAN;

  exportRoute = await import("@/app/api/meetings/export/route");
  const { getRuntime } = await import("@/server/runtime");
  const ctx = getRuntime();
  const db = ctx.db;
  const now = ctx.now();

  // 일반 회의 + 여는 사람 / 일반 참석자 + 비공개 작업물·붙여넣기 원문
  insert(db, "meetings", {
    id: "mtg_exp", title: "내보내기 검증 회의", scheduledAt: null,
    goal: "보안 경계 확인", nonGoals: null, successCriteria: null, createdAt: now,
  });
  insert(db, "participants", {
    id: ORG, meetingId: "mtg_exp", name: "가람", roleLabel: "PM",
    isOrganizer: true, tokenVersion: 1, createdAt: now, removedAt: null,
  });
  insert(db, "participants", {
    id: PAR, meetingId: "mtg_exp", name: "나래", roleLabel: "디자인",
    isOrganizer: false, tokenVersion: 1, createdAt: now, removedAt: null,
  });
  insert(db, "agenda", {
    id: "agd_exp_1", meetingId: "mtg_exp", position: 1,
    question: "내보내기 검증 안건", context: null, ownerId: ORG, reversibility: "two-way",
  });
  insert(db, "submissions", { participantId: ORG, submittedAt: now });
  insert(db, "submissions", { participantId: PAR, submittedAt: null });
  insert(db, "artifacts", {
    id: "art_exp_1", participantId: PAR, kind: "doc", name: "secret.md",
    content: PRIVATE_ARTIFACT_SECRET, sha256: "abc", lineCount: 1, purgedAt: null, createdAt: now,
  });
  insert(db, "pastes", {
    id: "pst_exp_1", participantId: PAR, meetingId: "mtg_exp", agendaId: "agd_exp_1",
    label: "비공개 메모", content: PRIVATE_PASTE_SECRET, charCount: PRIVATE_PASTE_SECRET.length,
    purgedAt: null, createdAt: now,
  });

  // 혼자 체험 회의
  insert(db, "meetings", {
    id: "mtg_exp_demo", title: "체험 회의", scheduledAt: null,
    goal: null, nonGoals: null, successCriteria: null, createdAt: now,
  });
  insert(db, "participants", {
    id: DEMO_ORG, meetingId: "mtg_exp_demo", name: "방문자", roleLabel: "기획",
    isOrganizer: true, tokenVersion: 1, createdAt: now, removedAt: null,
  });
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
    demoMarkerKey("mtg_exp_demo"),
    JSON.stringify({ v: 1, scenarioId: "s1", visitorId: DEMO_ORG, syntheticIds: [], agendaIds: [], createdAt: now, expiresAt: now }),
  );

  orgToken = issueToken(ctx.secret, ORG, 1);
  parToken = issueToken(ctx.secret, PAR, 1);
  demoOrgToken = issueToken(ctx.secret, DEMO_ORG, 1);
});

after(() => {
  (g[runtimeKey] as { db: { close(): void } } | undefined)?.db.close();
  delete g[runtimeKey];
  delete g[adminKey];
  for (const k of KEYS) {
    if (prev[k] === undefined) delete process.env[k];
    else process.env[k] = prev[k];
  }
  rmSync(dir, { recursive: true, force: true });
});

test("GET /api/meetings/export: 미인증(401)·일반 참석자(403)·체험 회의(422) 거부", async () => {
  const unauth = await exportRoute.GET(new Request(`${BASE}/api/meetings/export`));
  assert.equal(unauth.status, 401);

  const forbidden = await exportRoute.GET(new Request(`${BASE}/api/meetings/export`, {
    headers: { authorization: `Bearer ${parToken}` },
  }));
  assert.equal(forbidden.status, 403);

  const demoDenied = await exportRoute.GET(new Request(`${BASE}/api/meetings/export`, {
    headers: { authorization: `Bearer ${demoOrgToken}` },
  }));
  assert.equal(demoDenied.status, 422);
});

test("GET /api/meetings/export: 여는 사람은 정상 내보내기(200)하며 비공개 작업물·붙여넣기 원문이 포함되지 않는다", async () => {
  const res = await exportRoute.GET(new Request(`${BASE}/api/meetings/export`, {
    headers: { authorization: `Bearer ${orgToken}` },
  }));
  assert.equal(res.status, 200);
  const body = await res.json() as { ok: boolean; bundle: { meeting: { title: string } } };
  assert.equal(body.ok, true);
  assert.equal(body.bundle.meeting.title, "내보내기 검증 회의");

  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes(PRIVATE_ARTIFACT_SECRET), false);
  assert.equal(serialized.includes(PRIVATE_PASTE_SECRET), false);
});
