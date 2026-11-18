// 라우트 계층 확인: 브리프를 실제로 내려주는 요청에서만 열람이 남는다.
// 다른 테스트 파일과 프로세스가 갈리므로 런타임 싱글턴을 이 파일에서만 만든다(admin.test.ts와 같은 방식).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insert } from "@/server/repo";
import { issueToken } from "@/server/auth";
import type { Ctx } from "@/server/context";

const KEYS = ["BM_DATA_DIR", "BM_ADMIN", "BM_LAN"] as const;
const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const runtimeKey = Symbol.for("beforemeet.runtime");
const adminKey = Symbol.for("beforemeet.adminToken");
const g = globalThis as Record<symbol, unknown>;
const dir = mkdtempSync(join(tmpdir(), "bm-bvroute-"));

const BASE = "http://127.0.0.1:3010";
const MID = "mtg_r";
const SUB = "par_sub";   // 제출함 → 브리프를 본다
const NOSUB = "par_nosub"; // 제출 안 함 → 브리프가 막힌다
const BRIEF = "brf_1";

type Routes = {
  view: typeof import("@/app/api/view/route");
  brief: typeof import("@/app/api/participant/brief/route");
  runtime: typeof import("@/server/runtime");
};
let r: Routes;
let tokenSub: string;
let tokenNoSub: string;

const views = () => (g[runtimeKey] as Ctx).db.prepare("SELECT * FROM briefViews ORDER BY rowid").all() as {
  participantId: string; briefId: string; briefVersion: number;
}[];

before(async () => {
  assert.equal(g[runtimeKey], undefined, "이 프로세스에 이미 런타임이 있다");
  process.env.BM_DATA_DIR = dir;
  process.env.BM_ADMIN = "1";
  delete process.env.BM_LAN;
  r = {
    view: await import("@/app/api/view/route"),
    brief: await import("@/app/api/participant/brief/route"),
    runtime: await import("@/server/runtime"),
  };
  const ctx = r.runtime.getRuntime();
  const db = ctx.db;
  insert(db, "meetings", { id: MID, title: "계측 회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: ctx.now() });
  for (const [id, submitted] of [[SUB, true], [NOSUB, false]] as const) {
    insert(db, "participants", { id, meetingId: MID, name: id, roleLabel: "역할", isOrganizer: false, tokenVersion: 1, createdAt: ctx.now(), removedAt: null });
    insert(db, "submissions", { participantId: id, submittedAt: submitted ? ctx.now() : null });
  }
  insert(db, "briefs", {
    id: BRIEF, meetingId: MID, version: 1, publishedBy: SUB, publishedAt: ctx.now(),
    content: { version: 1, inputHash: "h", sections: {}, decisions: [], openConcerns: [] } as never,
    organizerNote: null,
  });
  tokenSub = issueToken(ctx.secret, SUB, 1);
  tokenNoSub = issueToken(ctx.secret, NOSUB, 1);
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

const get = (path: string, token: string) => new Request(`${BASE}${path}`, { headers: { authorization: `Bearer ${token}` } });

test("/api/view: 게시본이 실려 나가면 열람 한 줄", async () => {
  const res = await r.view.GET(get("/api/view", tokenSub));
  assert.equal(res.status, 200);
  assert.deepEqual(views().map((v) => [v.participantId, v.briefId, v.briefVersion]), [[SUB, BRIEF, 1]]);
});

test("같은 날 다시 열어도 늘지 않는다(/api/view + /api/participant/brief)", async () => {
  assert.equal((await r.view.GET(get("/api/view", tokenSub))).status, 200);
  assert.equal((await r.brief.GET(get("/api/participant/brief", tokenSub))).status, 200);
  assert.equal(views().length, 1);
});

test("제출 전이라 브리프가 없으면 기록하지 않는다(brief 라우트는 404)", async () => {
  const res = await r.brief.GET(get("/api/participant/brief", tokenNoSub));
  assert.equal(res.status, 404);
  assert.equal((await r.view.GET(get("/api/view", tokenNoSub))).status, 200);
  assert.equal(views().filter((v) => v.participantId === NOSUB).length, 0);
});
