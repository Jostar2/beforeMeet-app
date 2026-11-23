import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { getMeetingView } from "@/server/view";
import { DomainError, type ErrorCode } from "@/domain/errors";
import { get, insert, list } from "@/server/repo";
import type { Actor, Ctx } from "@/server/context";
import type { CreateMeetingInput } from "@/domain/commands";
import { ID_PREFIX } from "@/domain/ids";
import { loadSharedSnapshot } from "@/ai/jobs";
import { activeParticipants } from "@/server/commands/cases";
import { exportMeetingBundle } from "@/server/backup";

const INPUT: CreateMeetingInput = {
  title: "출시 범위 회의",
  scheduledAt: "2026-11-10T10:00:00+09:00",
  goal: "11월 출시 범위를 정한다",
  nonGoals: "",
  successCriteria: null,
  organizer: { name: "가람", roleLabel: "PM" },
  participants: [{ name: "나래", roleLabel: "디자인" }, { name: "다솜", roleLabel: "백엔드" }],
  agenda: [
    { question: "애니메이션을 넣나?", context: "성능 한도", ownerIndex: 1, reversibility: "two-way" },
    { question: "캐시를 쓰나?", context: null, ownerIndex: null, reversibility: "one-way" },
  ],
};

function setup() {
  const ctx = makeTestCtx();
  const created = createMeeting(ctx, INPUT);
  const actors = created.participants.map((p) => resolveActor(ctx, p.token));
  const [organizer, design, backend] = actors;
  const agenda = list(ctx.db, "agenda", { meetingId: created.meetingId }, "position");
  return { ctx, created, organizer, design, backend, agenda };
}

function run(ctx: Ctx, actor: Actor, body: Record<string, unknown>) {
  return dispatch(ctx, actor, parseCommand(body)).result as Record<string, unknown>;
}

function assertDomainError(fn: () => unknown, code: ErrorCode, message?: RegExp) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof DomainError, `DomainError가 아님: ${String(error)}`);
    assert.equal(error.code, code, error.message);
    if (message) assert.match(error.message, message);
    return true;
  });
}

function eventTypes(ctx: Ctx, meetingId: string): string[] {
  return list(ctx.db, "events", { meetingId }, "seq").map((e) => e.type);
}

test("createMeeting: 회의·참석자·안건·제출 행·이벤트를 만들고 참석자별 토큰을 준다", () => {
  const { ctx, created, agenda } = setup();
  const meeting = get(ctx.db, "meetings", { id: created.meetingId });
  assert.equal(meeting?.title, "출시 범위 회의");
  assert.equal(meeting?.nonGoals, null, "빈 문자열은 null로 저장");
  const participants = list(ctx.db, "participants", { meetingId: created.meetingId });
  assert.equal(participants.length, 3);
  assert.deepEqual(participants.map((p) => [p.name, p.isOrganizer, p.tokenVersion, p.removedAt]), [
    ["가람", true, 1, null], ["나래", false, 1, null], ["다솜", false, 1, null],
  ]);
  for (const p of participants) assert.deepEqual(get(ctx.db, "submissions", { participantId: p.id }), { participantId: p.id, submittedAt: null });
  assert.deepEqual(agenda.map((a) => [a.position, a.question, a.ownerId, a.reversibility]), [
    [0, "애니메이션을 넣나?", participants[1].id, "two-way"],
    [1, "캐시를 쓰나?", null, "one-way"],
  ]);
  assert.deepEqual(eventTypes(ctx, created.meetingId), ["meeting.created"]);
  assert.equal(created.participants.length, 3);
  for (const p of created.participants) assert.equal(resolveActor(ctx, p.token).participantId, p.participantId);
});

test("createMeeting: 참석자 순서는 id와 무관하게 입력 순서(여는 사람 먼저)다. AI 입력·사례 대상·뷰·백업이 같은 순서를 쓴다", () => {
  const ctx = makeTestCtx();
  // 실제 id는 무작위 UUID다. 나중에 만든 id가 사전순으로 앞서게 해, id가 순서를 정하면 반드시 걸리게 한다.
  let n = 10_000;
  ctx.newId = (kind) => `${ID_PREFIX[kind]}_${String(--n).padStart(5, "0")}`;
  const created = createMeeting(ctx, { ...INPUT, participants: [...INPUT.participants, { name: "라온", roleLabel: "인프라" }] });
  const expected = ["가람", "나래", "다솜", "라온"];
  const ids = created.participants.map((p) => p.participantId);
  assert.deepEqual([...ids].sort(), [...ids].reverse(), "전제: id 사전순은 입력 순서의 반대");

  const organizer = resolveActor(ctx, created.participants[0].token);
  assert.deepEqual(loadSharedSnapshot(ctx.db, created.meetingId).participants.map((p) => p.name), expected, "AI 공유 단계 입력($participants[n])");
  assert.deepEqual(activeParticipants(ctx, created.meetingId).map((p) => p.name), expected, "사례 답 대상·제출자 순서");
  assert.deepEqual(getMeetingView(ctx, organizer).participants.map((p) => p.name), expected, "화면 참석자 순서");
  assert.deepEqual(exportMeetingBundle(ctx, organizer).participants.map((p) => p.name), expected, "백업 내보내기 순서");

  const rows = list(ctx.db, "participants", { meetingId: created.meetingId });
  const byInput = ids.map((id) => rows.find((r) => r.id === id)!);
  const meeting = get(ctx.db, "meetings", { id: created.meetingId })!;
  assert.equal(byInput[0].createdAt, meeting.createdAt, "여는 사람은 회의 생성 시각 그대로");
  for (let i = 1; i < byInput.length; i++) {
    assert.ok(byInput[i - 1].createdAt < byInput[i].createdAt, `createdAt이 입력 순서대로 늘어야 한다: ${byInput.map((r) => r.createdAt).join(", ")}`);
  }
});

test("createMeeting: 범위를 벗어난 ownerIndex와 형식 오류는 invalid이고 아무것도 남기지 않는다", () => {
  const ctx = makeTestCtx();
  assertDomainError(() => createMeeting(ctx, { ...INPUT, agenda: [{ ...INPUT.agenda[0], ownerIndex: 3 }] }), "invalid", /결정권자/);
  assertDomainError(() => createMeeting(ctx, { ...INPUT, agenda: [] }), "invalid");
  assert.equal(list(ctx.db, "meetings").length, 0);
  assert.equal(list(ctx.db, "events").length, 0);
});

test("update-meeting: 여는 사람이 고치고 이벤트를 남긴다. 참석자는 forbidden", () => {
  const { ctx, created, organizer, design } = setup();
  run(ctx, organizer, { type: "update-meeting", title: "새 제목", scheduledAt: null, goal: "", nonGoals: "성능 개선", successCriteria: null });
  const meeting = get(ctx.db, "meetings", { id: created.meetingId });
  assert.deepEqual([meeting?.title, meeting?.scheduledAt, meeting?.goal, meeting?.nonGoals], ["새 제목", null, null, "성능 개선"]);
  assert.ok(eventTypes(ctx, created.meetingId).includes("meeting.updated"));
  assertDomainError(() => run(ctx, design, { type: "update-meeting", title: "x", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null }), "forbidden");
});

test("add-agenda: 마지막 위치에 붙는다. 결정권자는 이 회의의 삭제되지 않은 참석자여야 한다", () => {
  const { ctx, created, organizer, backend } = setup();
  const { agendaId } = run(ctx, organizer, { type: "add-agenda", question: "로그를 남기나?", context: null, ownerId: backend.participantId, reversibility: "unknown" });
  const added = get(ctx.db, "agenda", { id: agendaId as string });
  assert.equal(added?.position, 2);
  assert.equal(added?.ownerId, backend.participantId);
  assert.ok(eventTypes(ctx, created.meetingId).includes("agenda.added"));

  assertDomainError(() => run(ctx, organizer, { type: "add-agenda", question: "q?", context: null, ownerId: "par_9999", reversibility: "unknown" }), "invalid", /결정권자/);
  // 다른 회의의 참석자
  const other = createMeeting(ctx, { ...INPUT, title: "다른 회의" });
  assertDomainError(() => run(ctx, organizer, { type: "add-agenda", question: "q?", context: null, ownerId: other.participants[0].participantId, reversibility: "unknown" }), "invalid", /결정권자/);
  // 삭제된 참석자
  const { participantId: leaving } = run(ctx, organizer, { type: "add-participant", name: "라온", roleLabel: "QA" }) as { participantId: string };
  run(ctx, organizer, { type: "remove-participant", participantId: leaving });
  assertDomainError(() => run(ctx, organizer, { type: "add-agenda", question: "q?", context: null, ownerId: leaving, reversibility: "unknown" }), "invalid", /결정권자/);
});

test("add-agenda: 참석자는 forbidden", () => {
  const { ctx, design } = setup();
  assertDomainError(() => run(ctx, design, { type: "add-agenda", question: "q?", context: null, ownerId: null, reversibility: "unknown" }), "forbidden");
});

test("update-agenda: 질문·결정권자를 바꾼다. 다른 회의 안건은 not_found, 참석자는 forbidden", () => {
  const { ctx, created, organizer, design, backend, agenda } = setup();
  run(ctx, organizer, { type: "update-agenda", agendaId: agenda[1].id, question: "캐시를 어디까지 쓰나?", context: "CDN", ownerId: backend.participantId, reversibility: "two-way" });
  const changed = get(ctx.db, "agenda", { id: agenda[1].id });
  assert.deepEqual([changed?.question, changed?.context, changed?.ownerId, changed?.reversibility], ["캐시를 어디까지 쓰나?", "CDN", backend.participantId, "two-way"]);
  assert.ok(eventTypes(ctx, created.meetingId).includes("agenda.updated"));

  assertDomainError(() => run(ctx, organizer, { type: "update-agenda", agendaId: agenda[1].id, question: "q?", context: null, ownerId: "par_9999", reversibility: "unknown" }), "invalid");
  const other = createMeeting(ctx, { ...INPUT, title: "다른 회의" });
  const otherAgenda = list(ctx.db, "agenda", { meetingId: other.meetingId })[0];
  assertDomainError(() => run(ctx, organizer, { type: "update-agenda", agendaId: otherAgenda.id, question: "q?", context: null, ownerId: null, reversibility: "unknown" }), "not_found");
  assertDomainError(() => run(ctx, design, { type: "update-agenda", agendaId: agenda[1].id, question: "q?", context: null, ownerId: null, reversibility: "unknown" }), "forbidden");
});

test("remove-agenda: 연결된 것이 없으면 지운다", () => {
  const { ctx, created, organizer, agenda } = setup();
  run(ctx, organizer, { type: "remove-agenda", agendaId: agenda[1].id });
  assert.equal(get(ctx.db, "agenda", { id: agenda[1].id }), null);
  assert.ok(eventTypes(ctx, created.meetingId).includes("agenda.removed"));
});

test("remove-agenda: 카드·사례·결정·분류 항목이 가리키는 안건은 invalid", () => {
  const { ctx, created, organizer, design, agenda } = setup();
  const meetingId = created.meetingId;
  const now = ctx.now();
  const target = agenda[0].id;
  const reject = () => assertDomainError(() => run(ctx, organizer, { type: "remove-agenda", agendaId: target }), "invalid", /이미 입장이나 사례가 연결된 안건은 지울 수 없습니다/);

  // 카드
  insert(ctx.db, "cards", { id: "card_x", participantId: design.participantId, meetingId, agendaId: target, kind: "constraint", text: "t", origin: "manual", candidateId: null, revision: 1, status: "draft", createdAt: now, updatedAt: now });
  reject();
  ctx.db.prepare("DELETE FROM cards").run();
  // 사례
  insert(ctx.db, "cases", { id: "case_x", meetingId, agendaId: target, scenario: "s", question: "q", rationale: "r", predicted: [], discriminating: false, origin: "manual", aiRunId: null, revision: 1, status: "draft", outcome: null, answerTargets: [], revealedAt: null, missingAtReveal: [], createdAt: now });
  reject();
  ctx.db.prepare("DELETE FROM cases").run();
  // 분류 항목
  insert(ctx.db, "divergences", { id: "div_x", meetingId, agendaId: target, caseIds: [], category: "priority", summary: "s", participantIds: [design.participantId], citations: [], route: "decide", inform: null, origin: "manual", aiRunId: null, status: "accepted", declineReason: null, mergedInto: null, evidenceChanged: false, createdAt: now, triagedBy: null, triagedAt: null });
  reject();
  ctx.db.prepare("DELETE FROM divergences").run();
  // 결정
  insert(ctx.db, "decisions", { id: "dec_x", meetingId, agendaId: target, divergenceIds: [], ownerId: design.participantId, statement: "", rationale: "", dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null, origin: "manual", aiRunId: null, revision: 1, status: "draft", evidenceChanged: false, approvedRevision: null, approvedAt: null, precedentId: null, createdAt: now, updatedAt: now });
  reject();
  ctx.db.prepare("DELETE FROM decisions").run();

  run(ctx, organizer, { type: "remove-agenda", agendaId: target });
  assert.equal(get(ctx.db, "agenda", { id: target }), null);
});

test("remove-agenda: 참석자는 forbidden, 없는 안건은 not_found", () => {
  const { ctx, organizer, design, agenda } = setup();
  assertDomainError(() => run(ctx, design, { type: "remove-agenda", agendaId: agenda[1].id }), "forbidden");
  assertDomainError(() => run(ctx, organizer, { type: "remove-agenda", agendaId: "agd_9999" }), "not_found");
});

test("reorder-agenda: 모든 안건 id를 정확히 한 번씩 받으면 위치를 바꾼다", () => {
  const { ctx, created, organizer, agenda } = setup();
  run(ctx, organizer, { type: "reorder-agenda", agendaIds: [agenda[1].id, agenda[0].id] });
  assert.deepEqual(list(ctx.db, "agenda", { meetingId: created.meetingId }, "position").map((a) => a.id), [agenda[1].id, agenda[0].id]);
  assert.ok(eventTypes(ctx, created.meetingId).includes("agenda.reordered"));
});

test("reorder-agenda: 빠지거나 겹치거나 남의 id가 섞이면 invalid, 참석자는 forbidden", () => {
  const { ctx, organizer, design, agenda } = setup();
  const [a, b] = agenda.map((x) => x.id);
  for (const ids of [[a], [a, a], [a, b, b], [a, "agd_9999"], [a, b, "agd_9999"]]) {
    assertDomainError(() => run(ctx, organizer, { type: "reorder-agenda", agendaIds: ids }), "invalid", /빠짐없이/);
  }
  assertDomainError(() => run(ctx, design, { type: "reorder-agenda", agendaIds: [b, a] }), "forbidden");
});

test("add-participant: 참석자·제출 행을 만들고 링크를 준다. 참석자는 forbidden", () => {
  const { ctx, created, organizer, design } = setup();
  const { participantId, token } = run(ctx, organizer, { type: "add-participant", name: "라온", roleLabel: "인프라" }) as { participantId: string; token: string };
  const row = get(ctx.db, "participants", { id: participantId });
  assert.deepEqual([row?.name, row?.roleLabel, row?.isOrganizer, row?.tokenVersion], ["라온", "인프라", false, 1]);
  assert.deepEqual(get(ctx.db, "submissions", { participantId }), { participantId, submittedAt: null });
  assert.equal(resolveActor(ctx, token).participantId, participantId);
  assert.ok(eventTypes(ctx, created.meetingId).includes("participant.added"));
  assertDomainError(() => run(ctx, design, { type: "add-participant", name: "x", roleLabel: "y" }), "forbidden");
});

test("add-participant: 30명을 넘으면 invalid", () => {
  const { ctx, organizer } = setup();
  for (let i = 3; i < 30; i++) run(ctx, organizer, { type: "add-participant", name: `p${i}`, roleLabel: "QA" });
  assertDomainError(() => run(ctx, organizer, { type: "add-participant", name: "넘침", roleLabel: "QA" }), "invalid", /30명/);
});

test("update-participant: 이름·역할을 바꾼다. 삭제된 참석자는 not_found, 참석자는 forbidden", () => {
  const { ctx, created, organizer, design, backend } = setup();
  run(ctx, organizer, { type: "update-participant", participantId: design.participantId, name: "나래2", roleLabel: "퍼블리셔" });
  const row = get(ctx.db, "participants", { id: design.participantId });
  assert.deepEqual([row?.name, row?.roleLabel], ["나래2", "퍼블리셔"]);
  assert.ok(eventTypes(ctx, created.meetingId).includes("participant.updated"));
  run(ctx, organizer, { type: "remove-participant", participantId: backend.participantId });
  assertDomainError(() => run(ctx, organizer, { type: "update-participant", participantId: backend.participantId, name: "x", roleLabel: "y" }), "not_found");
  assertDomainError(() => run(ctx, design, { type: "update-participant", participantId: design.participantId, name: "x", roleLabel: "y" }), "forbidden");
});

test("remove-participant: removedAt만 기록하고(행은 남김) 그 링크는 더 이상 쓸 수 없다", () => {
  const { ctx, created, organizer, backend } = setup();
  run(ctx, organizer, { type: "remove-participant", participantId: backend.participantId });
  const row = get(ctx.db, "participants", { id: backend.participantId });
  assert.ok(row?.removedAt);
  assert.equal(row?.name, "다솜");
  assert.ok(eventTypes(ctx, created.meetingId).includes("participant.removed"));
  assertDomainError(() => resolveActor(ctx, created.participants[2].token), "unauthorized");
  // 이미 해석된 행위자로 명령을 보내도 dispatch가 막는다.
  assertDomainError(() => run(ctx, backend, { type: "submit-stance" }), "forbidden");
  // 두 번 지울 수 없다.
  assertDomainError(() => run(ctx, organizer, { type: "remove-participant", participantId: backend.participantId }), "not_found");
});

test("remove-participant: 자기 자신·여는 사람·결정권자는 invalid, 참석자는 forbidden", () => {
  const { ctx, organizer, design, backend, agenda } = setup();
  assertDomainError(() => run(ctx, organizer, { type: "remove-participant", participantId: organizer.participantId }), "invalid", /자기 자신/);
  // design은 agenda[0]의 결정권자
  assertDomainError(() => run(ctx, organizer, { type: "remove-participant", participantId: design.participantId }), "invalid", /결정권자를 바꾸세요/);
  assertDomainError(() => run(ctx, design, { type: "remove-participant", participantId: backend.participantId }), "forbidden");
  // 결정권자를 바꾼 뒤에는 지울 수 있다.
  run(ctx, organizer, { type: "update-agenda", agendaId: agenda[0].id, question: agenda[0].question, context: agenda[0].context, ownerId: null, reversibility: agenda[0].reversibility });
  run(ctx, organizer, { type: "remove-participant", participantId: design.participantId });
  assert.ok(get(ctx.db, "participants", { id: design.participantId })?.removedAt);
});

test("remove-participant: 다른 회의의 여는 사람을 가리켜도 not_found", () => {
  const { ctx, organizer } = setup();
  const other = createMeeting(ctx, { ...INPUT, title: "다른 회의" });
  assertDomainError(() => run(ctx, organizer, { type: "remove-participant", participantId: other.participants[0].participantId }), "not_found");
});

test("rotate-link: tokenVersion+1, 새 토큰을 돌려주고 이벤트를 남긴다. 참석자는 forbidden", () => {
  const { ctx, created, organizer, design, backend } = setup();
  const { token } = run(ctx, organizer, { type: "rotate-link", participantId: backend.participantId }) as { token: string };
  assert.equal(get(ctx.db, "participants", { id: backend.participantId })?.tokenVersion, 2);
  assertDomainError(() => resolveActor(ctx, created.participants[2].token), "unauthorized");
  assert.equal(resolveActor(ctx, token).participantId, backend.participantId);
  assert.ok(eventTypes(ctx, created.meetingId).includes("participant.link-rotated"));
  assertDomainError(() => run(ctx, design, { type: "rotate-link", participantId: backend.participantId }), "forbidden");
  assertDomainError(() => run(ctx, organizer, { type: "rotate-link", participantId: "par_9999" }), "not_found");
});

test("rotate-link: 재발급 이벤트는 공유로 남아 당사자가 제출 전에도 타임라인에서 본다. 링크 값은 이벤트에 없다", () => {
  const { ctx, created, organizer, backend } = setup();
  const { token } = run(ctx, organizer, { type: "rotate-link", participantId: backend.participantId }) as { token: string };
  const event = list(ctx.db, "events", { meetingId: created.meetingId, type: "participant.link-rotated" })[0];
  assert.equal(event.privateTo, null);
  assert.equal(event.targetId, backend.participantId);
  assert.ok(!JSON.stringify(event).includes(token));
  assert.ok(!JSON.stringify(event).includes(token.split(".")[1]));
  const timeline = getMeetingView(ctx, resolveActor(ctx, token)).timeline;
  assert.ok(timeline.some((e) => e.type === "participant.link-rotated" && e.targetId === backend.participantId));
});

test("rotate-own-link: 본인 링크만 tokenVersion+1, 결과 { token }, 옛 링크(여는 사람이 가진 사본)는 무효, 공유 이벤트에 링크 값 없음", () => {
  const { ctx, created, design, backend } = setup();
  const out = run(ctx, design, { type: "rotate-own-link" });
  assert.deepEqual(Object.keys(out), ["token"]);
  const token = out.token as string;
  assert.equal(get(ctx.db, "participants", { id: design.participantId })?.tokenVersion, 2);
  assert.equal(get(ctx.db, "participants", { id: backend.participantId })?.tokenVersion, 1, "남의 링크는 그대로");
  assertDomainError(() => resolveActor(ctx, created.participants[1].token), "unauthorized");
  assert.equal(resolveActor(ctx, token).participantId, design.participantId);
  assert.equal(resolveActor(ctx, created.participants[2].token).participantId, backend.participantId);

  const events = list(ctx.db, "events", { meetingId: created.meetingId, type: "participant.link-claimed" });
  assert.equal(events.length, 1);
  assert.deepEqual([events[0].actorId, events[0].targetId, events[0].privateTo], [design.participantId, design.participantId, null]);
  assert.ok(!JSON.stringify(events[0]).includes(token.split(".")[1]), "이벤트에 링크 값이 없다");
  // 여는 사람도 제출 전에 이 사실을 본다(뷰에는 링크 값이 없다).
  const orgView = getMeetingView(ctx, resolveActor(ctx, created.participants[0].token));
  assert.ok(orgView.timeline.some((e) => e.type === "participant.link-claimed" && e.targetId === design.participantId));
  assert.ok(!JSON.stringify(orgView).includes(token));

  // 여는 사람도 자기 링크를 새로 받을 수 있다. 제출 전에도 된다.
  const orgOut = run(ctx, resolveActor(ctx, created.participants[0].token), { type: "rotate-own-link" });
  assertDomainError(() => resolveActor(ctx, created.participants[0].token), "unauthorized");
  assert.equal(resolveActor(ctx, orgOut.token as string).participantId, created.participants[0].participantId);
});

test("rotate-own-link: 삭제된 참석자는 forbidden", () => {
  const { ctx, organizer, backend } = setup();
  run(ctx, organizer, { type: "remove-participant", participantId: backend.participantId });
  assertDomainError(() => run(ctx, backend, { type: "rotate-own-link" }), "forbidden");
});

function openCase(ctx: Ctx, meetingId: string, agendaId: string, id: string, answerTargets: string[]) {
  const now = ctx.now();
  insert(ctx.db, "cases", { id, meetingId, agendaId, scenario: `${id} 상황`, question: `${id}?`, rationale: "r", predicted: [], discriminating: true, origin: "manual", aiRunId: null, revision: 3, status: "open", outcome: null, answerTargets, revealedAt: null, missingAtReveal: [], createdAt: now });
}
function answerCase(ctx: Ctx, caseId: string, participantId: string) {
  insert(ctx.db, "answers", { id: `ans_${caseId}_${participantId}`, caseId, participantId, stance: "answer", answer: "a", reason: "r", cardIds: [], revision: 1, submittedAt: ctx.now() });
}

test("remove-participant: 그 사람만 기다리던 open 사례는 같은 트랜잭션에서 공개된다. 다른 사람을 기다리거나 대상이 아니면 그대로", () => {
  const { ctx, created, organizer, design, backend, agenda } = setup();
  const mid = created.meetingId;
  const [o, d, b] = [organizer.participantId, design.participantId, backend.participantId];
  const { participantId: qa } = run(ctx, organizer, { type: "add-participant", name: "라온", roleLabel: "QA" }) as { participantId: string };
  openCase(ctx, mid, agenda[0].id, "case_wait_b", [o, d, b]); // o, d 답함, b만 남음 → 공개
  openCase(ctx, mid, agenda[0].id, "case_wait_qa", [o, b, qa]); // b 빠져도 qa가 남음 → 그대로
  openCase(ctx, mid, agenda[0].id, "case_no_b", [o, d]); // b가 대상 아님 → 그대로(이미 둘 다 답했어도)
  for (const [c, p] of [["case_wait_b", o], ["case_wait_b", d], ["case_wait_qa", o], ["case_no_b", o], ["case_no_b", d]] as const) answerCase(ctx, c, p);

  const out = run(ctx, organizer, { type: "remove-participant", participantId: b });
  assert.deepEqual(out.revealedCaseIds, ["case_wait_b"]);
  const revealed = get(ctx.db, "cases", { id: "case_wait_b" });
  assert.equal(revealed?.status, "revealed");
  assert.ok(revealed?.revealedAt);
  assert.deepEqual(revealed?.missingAtReveal, []);
  assert.equal(get(ctx.db, "cases", { id: "case_wait_qa" })?.status, "open");
  assert.equal(get(ctx.db, "cases", { id: "case_no_b" })?.status, "open");

  const events = list(ctx.db, "events", { meetingId: mid, type: "case.revealed" });
  assert.equal(events.length, 1);
  assert.deepEqual([events[0].targetId, events[0].actorId, events[0].revision, events[0].privateTo, events[0].payload], ["case_wait_b", null, 3, null, { reason: "participant-removed" }]);
  // 참석자 삭제 이벤트 뒤에 공개 이벤트가 온다.
  const types = eventTypes(ctx, mid);
  assert.ok(types.lastIndexOf("participant.removed") < types.lastIndexOf("case.revealed"));
});

test("remove-participant: 공개가 실패하면 참석자 삭제도 되돌린다(같은 트랜잭션)", () => {
  const { ctx, created, organizer, design, backend, agenda } = setup();
  openCase(ctx, created.meetingId, agenda[0].id, "case_x", [organizer.participantId, design.participantId, backend.participantId]);
  answerCase(ctx, "case_x", organizer.participantId);
  answerCase(ctx, "case_x", design.participantId);
  const realNow = ctx.now;
  let calls = 0;
  // 삭제(removedAt) 다음 공개(revealedAt)에서 시계가 터지게 한다.
  ctx.now = () => {
    calls += 1;
    if (calls === 3) throw new Error("시계 고장");
    return realNow();
  };
  assert.throws(() => run(ctx, organizer, { type: "remove-participant", participantId: backend.participantId }), /시계 고장/);
  ctx.now = realNow;
  assert.equal(get(ctx.db, "participants", { id: backend.participantId })?.removedAt, null);
  assert.equal(get(ctx.db, "cases", { id: "case_x" })?.status, "open");
});

test("거부된 명령은 아무 쓰기도 남기지 않는다(트랜잭션 되돌림)", () => {
  const { ctx, created, organizer } = setup();
  const before = list(ctx.db, "events", { meetingId: created.meetingId }).length;
  assertDomainError(() => run(ctx, organizer, { type: "reorder-agenda", agendaIds: ["agd_9999"] }), "invalid");
  assert.equal(list(ctx.db, "events", { meetingId: created.meetingId }).length, before);
});
