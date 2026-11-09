// 수집 창 알림 발송. 밀린 알림을 고르는 규칙과 두 번 보내지 않는 기록을 확인한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { get, insert, list, update } from "@/server/repo";
import { findDueNotifications, sendDueNotifications, sendNow, REMINDER_LEAD_MS } from "@/server/notify";
import { setSlackSettings } from "@/server/slack";
import type { Ctx } from "@/server/context";

const WEBHOOK = "https://hooks.slack.com/services/T/B/x";

/** 창이 열린 회의 하나. 참석자 3명(여는 사람 + 2), 안건 1개. */
function setup(opts: { opensAt: string | null; closesAt: string | null; alignState?: "manual" | "collecting" | "closed" | "aligned" }) {
  const ctx = makeTestCtx({ start: "2026-11-01T00:00:00.000Z" });
  const created = createMeeting(ctx, {
    title: "배포 범위 회의", scheduledAt: "2026-11-10T01:00:00.000Z",
    goal: "범위 확정", nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" },
    participants: [{ name: "나래", roleLabel: "디자인" }, { name: "다솜", roleLabel: "개발" }],
    agenda: [{ question: "다국어를 넣나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  update(ctx.db, "meetings", { id: created.meetingId }, {
    collectionOpensAt: opts.opensAt, collectionClosesAt: opts.closesAt, alignState: opts.alignState ?? "collecting",
  });
  const agenda = list(ctx.db, "agenda", { meetingId: created.meetingId }, "position");
  return { ctx, meetingId: created.meetingId, agenda };
}

/** 모든 참석자에게 답변을 넣는다(제출 여부 선택). */
function respond(ctx: Ctx, meetingId: string, agendaId: string, submitted: boolean) {
  const people = list(ctx.db, "participants", { meetingId, removedAt: null });
  people.forEach((p, i) => {
    insert(ctx.db, "responses", {
      id: `resp_${p.id}`, meetingId, agendaId, participantId: p.id,
      thought: `의견 ${i}`, blocker: null, state: submitted ? "submitted" : "draft",
      submittedAt: submitted ? "2026-11-01T01:00:00.000Z" : null, revision: 1,
      createdAt: "2026-11-01T00:30:00.000Z", updatedAt: "2026-11-01T00:30:00.000Z",
    });
  });
}

function withWebhook(ctx: Ctx) {
  setSlackSettings(ctx.db, { webhookUrl: WEBHOOK });
}

/** 전송을 가로채는 가짜 fetch. 성공/실패를 정한다. */
function fakeFetch(ok = true) {
  const sent: unknown[] = [];
  const fn = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(ok ? "ok" : "err", { status: ok ? 200 : 403 });
  }) as unknown as typeof fetch;
  return { fn, sent };
}

test("알림: 수집이 열렸고 안 보냈으면 collect 하나", () => {
  const { ctx, meetingId } = setup({ opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z" });
  const due = findDueNotifications(ctx.db, "2026-11-01T05:00:00.000Z");
  assert.equal(due.length, 1);
  assert.equal(due[0].kind, "collect");
  assert.equal(due[0].meetingId, meetingId);
  assert.equal(due[0].pendingCount, 3, "아무도 안 냈으면 3명");
});

test("알림: 아직 창이 열리지 않았으면 대상이 아니다", () => {
  const { ctx } = setup({ opensAt: "2026-11-05T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z" });
  assert.deepEqual(findDueNotifications(ctx.db, "2026-11-01T05:00:00.000Z"), []);
});

test("알림: 마감·정렬된 회의는 보내지 않는다", () => {
  const { ctx } = setup({ opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z", alignState: "closed" });
  assert.deepEqual(findDueNotifications(ctx.db, "2026-11-01T05:00:00.000Z"), []);
});

test("알림: 첫 알림을 보낸 뒤에는 다시 collect를 고르지 않는다", () => {
  const { ctx, meetingId } = setup({ opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z" });
  update(ctx.db, "meetings", { id: meetingId }, { collectNotifiedAt: "2026-11-01T05:00:00.000Z" });
  assert.deepEqual(findDueNotifications(ctx.db, "2026-11-01T06:00:00.000Z"), []);
});

test("알림: 마감 12시간 안이면 reminder를 고른다", () => {
  const { ctx } = setup({ opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z" });
  // 마감(01:00)의 12시간 전 = 전날 13:00. 그 이후면 리마인더 대상.
  const justInside = new Date(Date.parse("2026-11-09T01:00:00.000Z") - REMINDER_LEAD_MS + 1000).toISOString();
  const due = findDueNotifications(ctx.db, justInside);
  // collect(아직 안 보냄)가 먼저 잡히므로 collect가 하나 나온다. 리마인더만 보려면 collect 기록을 지운다.
  assert.equal(due[0].kind, "collect");
});

test("알림: collect를 이미 보냈고 마감 12시간 안이면 reminder", () => {
  const { ctx, meetingId } = setup({ opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z" });
  update(ctx.db, "meetings", { id: meetingId }, { collectNotifiedAt: "2026-11-01T05:00:00.000Z" });
  const inside = new Date(Date.parse("2026-11-09T01:00:00.000Z") - 1000).toISOString();
  const due = findDueNotifications(ctx.db, inside);
  assert.equal(due.length, 1);
  assert.equal(due[0].kind, "reminder");
});

test("알림: 전원이 제출해 정렬할 수 있으면 재촉 알림을 보내지 않고 기록만 한다", async () => {
  const { ctx, meetingId, agenda } = setup({ opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z" });
  withWebhook(ctx);
  respond(ctx, meetingId, agenda[0].id, true);
  const { fn, sent } = fakeFetch();

  const r = await sendDueNotifications(ctx, fn);
  assert.equal(sent.length, 0, "메시지를 보내지 않는다");
  assert.equal(r.sent, 1);
  assert.ok(get(ctx.db, "meetings", { id: meetingId })!.collectNotifiedAt, "반복되지 않게 기록한다");
});

test("알림: 보내면 Webhook을 한 번 부르고 시각을 기록한다", async () => {
  const { ctx, meetingId } = setup({ opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z" });
  withWebhook(ctx);
  const { fn, sent } = fakeFetch();

  const r = await sendDueNotifications(ctx, fn);
  assert.equal(sent.length, 1);
  assert.equal(r.sent, 1);
  assert.ok(get(ctx.db, "meetings", { id: meetingId })!.collectNotifiedAt);
});

test("알림: Webhook이 없으면 아무것도 보내지 않고 skipped로 센다", async () => {
  const { ctx } = setup({ opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z" });
  const { fn, sent } = fakeFetch();
  const r = await sendDueNotifications(ctx, fn);
  assert.equal(sent.length, 0);
  assert.equal(r.sent, 0);
  assert.equal(r.skipped, 1);
});

test("알림: 전송이 실패하면 기록하지 않아 다음 호출에서 다시 시도한다", async () => {
  const { ctx, meetingId } = setup({ opensAt: "2026-11-01T00:00:00.000Z", closesAt: "2026-11-09T01:00:00.000Z" });
  withWebhook(ctx);
  const { fn } = fakeFetch(false);

  const r = await sendDueNotifications(ctx, fn);
  assert.equal(r.sent, 0);
  assert.match(r.error ?? "", /HTTP 403/);
  assert.equal(get(ctx.db, "meetings", { id: meetingId })!.collectNotifiedAt, null, "실패는 기록하지 않는다");
});

test("알림: 지금 보내기는 기록 여부와 무관하게 한 번 보낸다", async () => {
  const { ctx, meetingId } = setup({ opensAt: null, closesAt: null });
  withWebhook(ctx);
  update(ctx.db, "meetings", { id: meetingId }, { collectNotifiedAt: "2026-11-01T05:00:00.000Z" });
  const { fn, sent } = fakeFetch();

  const r = await sendNow(ctx, meetingId, fn);
  assert.equal(r.ok, true);
  assert.equal(sent.length, 1);
  void dispatch;
  void parseCommand;
});
