// 브리프 열람 계측: 어떤 조회가 기록되고, 어떤 조회가 기록되지 않는지, 중복 제한이 어떻게 걸리는지.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { insert } from "@/server/repo";
import type { Ctx } from "@/server/context";
import { recordBriefView } from "@/server/brief-view";

const MID = "mtg_v";
const P = "par_p";
const ACTOR = { participantId: P, meetingId: MID, isOrganizer: false };

function setup(): Ctx {
  const ctx = makeTestCtx();
  insert(ctx.db, "meetings", { id: MID, title: "회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: ctx.now() });
  insert(ctx.db, "participants", { id: P, meetingId: MID, name: "피", roleLabel: "역할", isOrganizer: false, tokenVersion: 1, createdAt: ctx.now(), removedAt: null });
  return ctx;
}

const rows = (ctx: Ctx) => ctx.db.prepare("SELECT * FROM briefViews ORDER BY viewedAt, rowid").all() as {
  id: string; meetingId: string; participantId: string; briefId: string; briefVersion: number; viewedAt: string;
}[];

test("브리프 열람: 게시본을 처음 열면 (회의, 참석자, 게시본, 시각) 한 줄", () => {
  const ctx = setup();
  recordBriefView(ctx, ACTOR, { id: "brf_1", version: 1 });
  const [row] = rows(ctx);
  assert.equal(rows(ctx).length, 1);
  assert.equal(row.meetingId, MID);
  assert.equal(row.participantId, P);
  assert.equal(row.briefId, "brf_1");
  assert.equal(row.briefVersion, 1);
  assert.match(row.viewedAt, /^2026-11-01T\d{2}:\d{2}:\d{2}\.000Z$/);
});

test("같은 날 같은 게시본을 여러 번 열어도 한 줄", () => {
  const ctx = setup();
  for (let i = 0; i < 5; i++) recordBriefView(ctx, ACTOR, { id: "brf_1", version: 1 });
  assert.equal(rows(ctx).length, 1);
});

test("게시본이 바뀌면 같은 날에도 새로 남는다", () => {
  const ctx = setup();
  recordBriefView(ctx, ACTOR, { id: "brf_v2", version: 2 });
  recordBriefView(ctx, ACTOR, { id: "brf_v3", version: 3 });
  assert.deepEqual(rows(ctx).map((r) => r.briefVersion), [2, 3]);
});

test("다음 날 다시 열면 새 줄. 참석자가 다르면 따로 센다", () => {
  const ctx = setup();
  insert(ctx.db, "participants", { id: "par_q", meetingId: MID, name: "큐", roleLabel: "역할", isOrganizer: false, tokenVersion: 1, createdAt: ctx.now(), removedAt: null });
  let now = "2026-11-01T23:59:00.000Z";
  const withClock = Object.create(ctx) as Ctx;
  withClock.now = () => now;
  recordBriefView(withClock, ACTOR, { id: "brf_1", version: 1 });
  recordBriefView(withClock, { participantId: "par_q", meetingId: MID, isOrganizer: false }, { id: "brf_1", version: 1 });
  now = "2026-11-02T00:00:30.000Z";
  recordBriefView(withClock, ACTOR, { id: "brf_1", version: 1 });
  assert.deepEqual(rows(ctx).map((r) => [r.participantId, r.viewedAt]), [
    [P, "2026-11-01T23:59:00.000Z"],
    ["par_q", "2026-11-01T23:59:00.000Z"],
    [P, "2026-11-02T00:00:30.000Z"],
  ]);
});

test("열람 기록은 events 테이블(타임라인)을 건드리지 않는다", () => {
  const ctx = setup();
  const before = (ctx.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
  recordBriefView(ctx, ACTOR, { id: "brf_1", version: 1 });
  const after = (ctx.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
  assert.equal(before, after);
});
