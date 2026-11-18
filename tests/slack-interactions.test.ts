import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { makeTestCtx } from "./helpers";
import { POST } from "@/app/api/slack/interactions/route";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { get, list, update } from "@/server/repo";
import { getMeetingView } from "@/server/view";
import { setSlackSettings } from "@/server/slack";
import type { Ctx } from "@/server/context";

const SIGNING_SECRET = "0123456789abcdef0123456789abcdef";

function setup(t: TestContext) {
  const ctx = makeTestCtx();
  const runtimeKey = Symbol.for("beforemeet.runtime");
  const runtime = globalThis as unknown as Record<symbol, Ctx | undefined>;
  const previous = runtime[runtimeKey];
  runtime[runtimeKey] = ctx;
  t.after(() => { runtime[runtimeKey] = previous; ctx.db.close(); });
  setSlackSettings(ctx.db, { signingSecret: SIGNING_SECRET });
  const meeting = createMeeting(ctx, {
    title: "Slack 안건 제출", scheduledAt: null, goal: "범위 결정", nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "개발" }],
    agenda: [
      { question: "결제를 넣을까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
      { question: "다국어를 넣을까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
    ],
  });
  const actor = resolveActor(ctx, meeting.participants[1].token);
  update(ctx.db, "participants", { id: actor.participantId }, { slackUserId: "U_REVIEW" });
  const agendas = list(ctx.db, "agenda", { meetingId: meeting.meetingId }, "position");
  const run = (command: Record<string, unknown>) => dispatch(ctx, actor, parseCommand(command));
  t.mock.method(globalThis, "fetch", async () => { throw new Error("이 테스트는 외부 호출을 허용하지 않습니다."); });
  return { ctx, actor, agendas, run, meetingId: meeting.meetingId };
}

function post(payload: Record<string, unknown>) {
  const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${createHmac("sha256", SIGNING_SECRET).update(`v0:${timestamp}:${body}`).digest("hex")}`;
  return POST(new Request("http://localhost/api/slack/interactions", {
    method: "POST", body,
    headers: { "content-type": "application/x-www-form-urlencoded", "x-slack-request-timestamp": timestamp, "x-slack-signature": signature },
  }));
}

function submit(privateMetadata: string, thought: string) {
  return post({ type: "view_submission", user: { id: "U_REVIEW" }, view: {
    id: "V_REVIEW", callback_id: "submit_response", private_metadata: privateMetadata,
    state: { values: { thought: { value: { value: thought } }, blocker: { value: { value: "" } } } },
  } });
}

test("Slack: 각 안건을 공유하고 모두 제출해야 열람이 열리며 모달에 없는 압축문은 공유하지 않는다", async (t) => {
  const { ctx, actor, agendas, meetingId, run } = setup(t);
  run({ type: "save-response", agendaId: agendas[1].id, thought: "웹 임시 답변", blocker: null, expectedRevision: null });
  const response = get(ctx.db, "responses", { participantId: actor.participantId, agendaId: agendas[1].id })!;
  run({ type: "update-summary", responseId: response.id, text: "PRIVATE_UNREVIEWED_SUMMARY", expectedRevision: 0 });

  const first = await submit(JSON.stringify({ meetingId, agendaId: agendas[0].id, expectedRevision: null }), "결제 안정화가 먼저입니다");
  const next = await first.json() as { response_action: string; view: { private_metadata: string } };
  assert.equal(next.response_action, "update");
  assert.equal(get(ctx.db, "responses", { participantId: actor.participantId, agendaId: agendas[0].id })?.state, "submitted");
  assert.equal(getMeetingView(ctx, actor).me.submitted, false);
  assert.equal(JSON.parse(next.view.private_metadata).agendaId, agendas[1].id);
  assert.equal(JSON.parse(next.view.private_metadata).expectedRevision, 1);

  const second = await submit(next.view.private_metadata, "다국어는 다음 배포로 미룹니다");
  assert.equal(await second.text(), "");
  assert.equal(getMeetingView(ctx, actor).me.submitted, true);
  assert.equal(list(ctx.db, "responses", { participantId: actor.participantId, state: "submitted" }).length, 2);
  assert.deepEqual(list(ctx.db, "cards", { participantId: actor.participantId, status: "shared" }).map((c) => c.text), ["결제 안정화가 먼저입니다", "다국어는 다음 배포로 미룹니다"]);
  assert.equal(get(ctx.db, "summaries", { responseId: response.id })?.confirmedAt, null);
});

test("Slack: 모달을 연 뒤 웹에서 답변을 고쳤으면 덮어쓰기와 공유를 거부한다", async (t) => {
  const { ctx, actor, agendas, meetingId, run } = setup(t);
  run({ type: "save-response", agendaId: agendas[0].id, thought: "처음 내용", blocker: null, expectedRevision: null });
  const metadata = JSON.stringify({ meetingId, agendaId: agendas[0].id, expectedRevision: 1 });
  run({ type: "save-response", agendaId: agendas[0].id, thought: "웹에서 수정한 내용", blocker: null, expectedRevision: 1 });

  const result = await (await submit(metadata, "오래된 모달에서 입력한 내용")).json();
  assert.equal(result.response_action, "errors");
  assert.ok(result.errors.thought, "현재 모달에 실제 존재하는 입력칸에 오류를 연결한다");
  const response = get(ctx.db, "responses", { participantId: actor.participantId, agendaId: agendas[0].id })!;
  assert.equal(response.thought, "웹에서 수정한 내용");
  assert.equal(response.state, "draft");
  assert.equal(list(ctx.db, "cards", { participantId: actor.participantId }).length, 0);
});

test("Slack 보안: signingSecret 미설정 시 401 거부, 연결된 참석자 탈취 차단, 초기 연결 시 기존 thought 비노출 및 /m/ 제거", async (t) => {
  const { ctx, actor, agendas, meetingId } = setup(t);

  // 1) signingSecret이 비어 있으면 서명 없는 요청을 즉시 401로 거부한다.
  setSlackSettings(ctx.db, { signingSecret: null }, ctx.secret);
  const unauth = await POST(new Request("http://localhost/api/slack/interactions", {
    method: "POST",
    body: new URLSearchParams({ payload: JSON.stringify({ type: "block_actions" }) }).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded" },
  }));
  assert.equal(unauth.status, 401);

  // 다시 signingSecret 설정
  setSlackSettings(ctx.db, { signingSecret: SIGNING_SECRET, botToken: "xoxb-test-token" }, ctx.secret);

  // 2) 이미 U_REVIEW로 연결된 참석자(actor)를 다른 Slack 사용자(U_ATTACKER)가 select_identity로 가로채려 하면 거부한다.
  const hijackRes = await post({
    type: "view_submission",
    user: { id: "U_ATTACKER" },
    view: {
      id: "V_HIJACK",
      callback_id: "select_identity",
      private_metadata: JSON.stringify({ meetingId }),
      state: { values: { participant: { value: { selected_option: { value: actor.participantId } } } } },
    },
  });
  const hijackJson = await hijackRes.json() as { response_action: string; errors: Record<string, string> };
  assert.equal(hijackJson.response_action, "errors");
  assert.match(hijackJson.errors.participant, /이미 다른 Slack 계정/);
  assert.equal(get(ctx.db, "participants", { id: actor.participantId })?.slackUserId, "U_REVIEW");

  // 3) 아직 미연결인 여는 사람(organizer)이 웹에 초안을 적어 뒀더라도, select_identity 직후 모달에 thought 초기값이나 깨진 /m/ 링크를 노출하지 않는다.
  const orgRow = list(ctx.db, "participants", { meetingId }).find((p) => p.isOrganizer)!;
  dispatch(ctx, { participantId: orgRow.id, meetingId, isOrganizer: true }, parseCommand({
    type: "save-response", agendaId: agendas[0].id, thought: "PRIVATE_WEB_ORGANIZER_THOUGHT", blocker: "PRIVATE_WEB_BLOCKER", expectedRevision: null,
  }));

  let capturedModalBody = "";
  t.mock.method(globalThis, "fetch", async (_url: string | URL | Request, init?: RequestInit) => {
    capturedModalBody = String(init?.body ?? "");
    return Response.json({ ok: true });
  });

  const claimRes = await post({
    type: "view_submission",
    user: { id: "U_ORG" },
    view: {
      id: "V_CLAIM",
      callback_id: "select_identity",
      private_metadata: JSON.stringify({ meetingId }),
      state: { values: { participant: { value: { selected_option: { value: orgRow.id } } } } },
    },
  });
  assert.equal(claimRes.status, 200);
  assert.equal(capturedModalBody.includes("PRIVATE_WEB_ORGANIZER_THOUGHT"), false, "초기 신원 연결 시 웹 초안 thought를 모달에 노출하면 안 된다");
  assert.equal(capturedModalBody.includes("PRIVATE_WEB_BLOCKER"), false, "초기 신원 연결 시 웹 초안 blocker를 모달에 노출하면 안 된다");
  assert.equal(capturedModalBody.includes("/m/"), false, "존재하지 않는 /m/<participantId> 링크를 만들지 않는다");
});
