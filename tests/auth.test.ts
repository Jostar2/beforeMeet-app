import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { makeTestCtx } from "./helpers";
import { issueToken, resolveActor, bearerToken } from "@/server/auth";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { DomainError } from "@/domain/errors";
import { get, update } from "@/server/repo";
import type { Ctx } from "@/server/context";

function setup(): { ctx: Ctx; organizer: { participantId: string; token: string }; member: { participantId: string; token: string }; meetingId: string } {
  const ctx = makeTestCtx();
  const created = createMeeting(ctx, {
    title: "출시 범위 회의",
    scheduledAt: null,
    goal: "출시 범위를 정한다",
    nonGoals: null,
    successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" },
    participants: [{ name: "나래", roleLabel: "프론트" }],
    agenda: [{ question: "무엇을 빼나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  return { ctx, meetingId: created.meetingId, organizer: created.participants[0], member: created.participants[1] };
}

function assertUnauthorized(fn: () => unknown) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof DomainError);
    assert.equal(error.code, "unauthorized");
    assert.equal(error.message, "링크가 올바르지 않거나 더 이상 유효하지 않습니다.");
    return true;
  });
}

test("issueToken은 <participantId>.<base64url(HMAC-SHA256(secret, id:version))> 형식이다", () => {
  const secret = Buffer.alloc(32, 7);
  const token = issueToken(secret, "par_0001", 3);
  const expected = createHmac("sha256", secret).update("par_0001:3").digest("base64url");
  assert.equal(token, `par_0001.${expected}`);
  assert.notEqual(issueToken(secret, "par_0001", 4), token);
  assert.notEqual(issueToken(Buffer.alloc(32, 8), "par_0001", 3), token);
});

test("resolveActor는 유효한 토큰으로 행위자를 돌려준다", () => {
  const { ctx, meetingId, organizer, member } = setup();
  assert.deepEqual(resolveActor(ctx, organizer.token), { participantId: organizer.participantId, meetingId, isOrganizer: true });
  assert.deepEqual(resolveActor(ctx, member.token), { participantId: member.participantId, meetingId, isOrganizer: false });
});

test("resolveActor는 형식이 틀린 토큰을 거부한다", () => {
  const { ctx, member } = setup();
  const [id, mac] = member.token.split(".");
  for (const bad of ["", "abc", id, `${id}.`, `.${mac}`, `${id}.${mac}.x`, `${id}.${mac}=`, `${id} .${mac}`, `${id}.${"A".repeat(400)}`]) {
    assertUnauthorized(() => resolveActor(ctx, bad));
  }
});

test("resolveActor는 서명이 틀리거나 길이가 다른 토큰을 거부한다", () => {
  const { ctx, member, organizer } = setup();
  const [id, mac] = member.token.split(".");
  const flipped = (mac[0] === "A" ? "B" : "A") + mac.slice(1);
  assertUnauthorized(() => resolveActor(ctx, `${id}.${flipped}`));
  assertUnauthorized(() => resolveActor(ctx, `${id}.${mac.slice(0, -1)}`));
  assertUnauthorized(() => resolveActor(ctx, `${id}.${mac}A`));
  // 다른 참석자의 서명을 붙여도 안 된다.
  assertUnauthorized(() => resolveActor(ctx, `${id}.${organizer.token.split(".")[1]}`));
  // 다른 비밀 키로 만든 토큰
  assertUnauthorized(() => resolveActor(ctx, issueToken(Buffer.alloc(32, 9), id, 1)));
});

test("resolveActor는 없는 참석자를 거부한다", () => {
  const { ctx } = setup();
  assertUnauthorized(() => resolveActor(ctx, issueToken(ctx.secret, "par_9999", 1)));
});

test("resolveActor는 삭제된 참석자를 거부한다", () => {
  const { ctx, member } = setup();
  update(ctx.db, "participants", { id: member.participantId }, { removedAt: ctx.now() });
  assertUnauthorized(() => resolveActor(ctx, member.token));
});

test("rotate-link 뒤에는 이전 링크가 바로 무효이고 새 링크가 통한다", () => {
  const { ctx, organizer, member } = setup();
  const actor = resolveActor(ctx, organizer.token);
  const { result } = dispatch(ctx, actor, parseCommand({ type: "rotate-link", participantId: member.participantId }));
  const { token } = result as { token: string };
  assertUnauthorized(() => resolveActor(ctx, member.token));
  assert.equal(resolveActor(ctx, token).participantId, member.participantId);
  assert.equal(get(ctx.db, "participants", { id: member.participantId })?.tokenVersion, 2);
});

test("bearerToken은 Authorization 헤더에서 토큰만 꺼낸다", () => {
  const req = (value?: string) => new Request("http://localhost/api/view", { headers: value ? { authorization: value } : {} });
  assert.equal(bearerToken(req("Bearer par_1.abc")), "par_1.abc");
  assert.equal(bearerToken(req("bearer par_1.abc")), "par_1.abc");
  assert.equal(bearerToken(req()), null);
  assert.equal(bearerToken(req("Basic xyz")), null);
  assert.equal(bearerToken(req("Bearer a b")), null);
});
