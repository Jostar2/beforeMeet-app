// 첫 그림의 틀(src/server/frame.ts): 작업공간 페이지가 주소의 링크로 체험 띠를 미리 정한다. 읽기만 하고, 체험 링크일 때만 띠 값 둘(보관 기한, 합성 참석자 수)을 낸다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { resolveActor } from "@/server/auth";
import { dispatch } from "@/server/commands/dispatch";
import { createMeeting } from "@/server/commands/meeting";
import { createDemoMeeting, deleteDemoMeeting } from "@/server/demo/lifecycle";
import { getDemoMarker } from "@/server/demo/marker";
import { demoFrameOf } from "@/server/frame";

test("체험 띠 판정: 체험 링크만 띠 값(보관 기한·합성 참석자 수), 일반·잘못된·위조·재발급 전·지운 체험의 링크는 띠 없음, DB를 바꾸지 않는다", () => {
  const ctx = makeTestCtx();
  const demo = createDemoMeeting(ctx);
  const marker = getDemoMarker(ctx.db, demo.meetingId)!;
  const rows = () => ctx.db.prepare("select count(*) as n from events").get() as { n: number };
  const before = rows().n;

  const frame = demoFrameOf(ctx, demo.token);
  assert.deepEqual(frame, { expiresAt: marker.expiresAt, syntheticCount: 3 });
  assert.deepEqual(Object.keys(frame!).sort(), ["expiresAt", "syntheticCount"], "띠 값 말고는 내지 않는다");
  assert.equal(rows().n, before, "판정은 기록을 남기지 않는다");

  // 일반 회의 링크
  const normal = createMeeting(ctx, {
    title: "일반 회의", scheduledAt: null, goal: "출시 범위를 정한다", nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "보라", roleLabel: "디자인" }],
    agenda: [{ question: "결제 응답이 늦으면 무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  for (const p of normal.participants) assert.equal(demoFrameOf(ctx, p.token), null);

  // 잘못된·위조 링크(서명이 다름, 형식이 다름)
  const [pid, mac] = demo.token.split(".");
  const forged = `${pid}.${mac.slice(0, -1)}${mac.endsWith("A") ? "B" : "A"}`;
  for (const bad of ["", "abc", ".", `${pid}.`, forged, `${demo.token}x`, "par_9999.deadbeef", "%E0%A4%A"]) {
    assert.equal(demoFrameOf(ctx, bad), null, `잘못된 링크 ${JSON.stringify(bad)}`);
  }

  // 재발급 전 링크(본인이 새로 받음) → 옛 링크는 띠 없음, 새 링크는 띠
  const visitor = resolveActor(ctx, demo.token);
  const rotated = dispatch(ctx, visitor, { type: "rotate-own-link" }).result as { token: string };
  assert.equal(demoFrameOf(ctx, demo.token), null);
  assert.deepEqual(demoFrameOf(ctx, rotated.token), { expiresAt: marker.expiresAt, syntheticCount: 3 });

  // 지운(보관 기한이 지나 정리된) 체험의 링크
  deleteDemoMeeting(ctx.db, demo.meetingId);
  assert.equal(demoFrameOf(ctx, rotated.token), null);
});
