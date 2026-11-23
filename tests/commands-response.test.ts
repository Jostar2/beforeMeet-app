// 답변·자료·압축문·정렬 명령. 권한 경계와 수집 마감 차단, 제출 시 자료 파기가 핵심.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { DomainError, type ErrorCode } from "@/domain/errors";
import { get, list } from "@/server/repo";
import type { Actor, Ctx } from "@/server/context";

function setup() {
  const ctx = makeTestCtx();
  const created = createMeeting(ctx, {
    title: "배포 범위 회의",
    scheduledAt: "2026-11-10T01:00:00.000Z",
    goal: "3분기 배포 범위 확정",
    nonGoals: null,
    successCriteria: null,
    organizer: { name: "김민준", roleLabel: "PM" },
    participants: [{ name: "이지수", roleLabel: "개발" }, { name: "박지영", roleLabel: "디자인" }],
    agenda: [
      { question: "다국어를 포함하는가?", context: null, ownerIndex: 0, reversibility: "two-way" },
      { question: "결제 UI를 바꾸는가?", context: null, ownerIndex: 0, reversibility: "one-way" },
    ],
  });
  const [organizer, dev, design] = created.participants.map((p) => resolveActor(ctx, p.token));
  const agenda = list(ctx.db, "agenda", { meetingId: created.meetingId }, "position");
  return { ctx, meetingId: created.meetingId, organizer, dev, design, agenda };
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

test("save-response: 없으면 만들고, expectedRevision이 있으면 거부한다", () => {
  const { ctx, dev, agenda } = setup();
  const created = run(ctx, dev, {
    type: "save-response", agendaId: agenda[0].id, thought: "이번엔 빼는 게 맞습니다", blocker: null, expectedRevision: null,
  });
  assert.ok(created.responseId);
  assert.equal(created.revision, 1);

  assertDomainError(() => run(ctx, dev, {
    type: "save-response", agendaId: agenda[0].id, thought: "고침", blocker: null, expectedRevision: null,
  }), "conflict");
});

test("save-response: revision이 맞으면 고치고 2가 된다", () => {
  const { ctx, dev, agenda } = setup();
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "처음", blocker: null, expectedRevision: null });
  const updated = run(ctx, dev, {
    type: "save-response", agendaId: agenda[0].id, thought: "고쳤습니다", blocker: "일정 확인 필요", expectedRevision: 1,
  });
  assert.equal(updated.revision, 2);

  assertDomainError(() => run(ctx, dev, {
    type: "save-response", agendaId: agenda[0].id, thought: "또 고침", blocker: null, expectedRevision: 1,
  }), "conflict");
});

test("save-response: 안건별로 따로 저장된다", () => {
  const { ctx, dev, agenda } = setup();
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "첫 안건", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "save-response", agendaId: agenda[1].id, thought: "둘째 안건", blocker: null, expectedRevision: null });
  const mine = list(ctx.db, "responses", { participantId: dev.participantId });
  assert.equal(mine.length, 2);
});

test("save-response: 남의 안건에는 쓸 수 없다", () => {
  const { ctx, dev } = setup();
  assertDomainError(() => run(ctx, dev, {
    type: "save-response", agendaId: "agd_없음", thought: "x", blocker: null, expectedRevision: null,
  }), "invalid");
});

test("submit-response: thought가 비면 거부한다", () => {
  const { ctx, dev, agenda } = setup();
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "  ", blocker: null, expectedRevision: null });
  assertDomainError(() => run(ctx, dev, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null }), "invalid");
});

test("submit-response: 제출하면 state가 submitted가 되고 그 안건의 붙여넣은 자료 원문을 파기한다", () => {
  const { ctx, dev, agenda } = setup();
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "포함 반대", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "add-paste", agendaId: agenda[0].id, label: "Claude 대화", content: "가".repeat(500) });

  const before = list(ctx.db, "pastes", { participantId: dev.participantId });
  assert.equal(before.length, 1);
  assert.ok(before[0].content && before[0].content.length > 0);

  run(ctx, dev, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null });

  const after = list(ctx.db, "pastes", { participantId: dev.participantId });
  assert.equal(after[0].content, null, "제출하면 원문을 지운다");
  assert.ok(after[0].purgedAt, "파기 시각을 남긴다");
  assert.equal(after[0].charCount, 500, "길이는 남긴다");

  const response = get(ctx.db, "responses", { agendaId: agenda[0].id, participantId: dev.participantId });
  assert.equal(response?.state, "submitted");
  assert.ok(response?.submittedAt);
});

test("submit-response: 모든 안건을 제출하면 남의 입장 열람 게이트(submissions)가 열린다", () => {
  const { ctx, dev, agenda } = setup();
  // 회의를 만들 때 submittedAt null인 행을 미리 넣는다. 게이트는 그 값의 유무를 본다.
  assert.equal(get(ctx.db, "submissions", { participantId: dev.participantId })?.submittedAt, null, "제출 전에는 비어 있다");
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "제출할 답", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null });
  assert.equal(get(ctx.db, "submissions", { participantId: dev.participantId })?.submittedAt, null, "한 안건만 제출해서는 남은 안건의 다른 사람 답을 볼 수 없다");
  run(ctx, dev, { type: "save-response", agendaId: agenda[1].id, thought: "두 번째 답", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "submit-response", agendaId: agenda[1].id, expectedRevision: 1, expectedSummaryRevision: null });
  const submission = get(ctx.db, "submissions", { participantId: dev.participantId });
  assert.ok(submission?.submittedAt, "답변 제출도 게이트를 연다");
});

test("submit-response: 제출 뒤에는 답변을 고칠 수 없다", () => {
  const { ctx, dev, agenda } = setup();
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "제출할 답", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null });
  assertDomainError(() => run(ctx, dev, {
    type: "save-response", agendaId: agenda[0].id, thought: "고침", blocker: null, expectedRevision: 1,
  }), "invalid");
});

test("submit-response: 다른 안건의 자료는 파기하지 않는다", () => {
  const { ctx, dev, agenda } = setup();
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "첫 안건", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "save-response", agendaId: agenda[1].id, thought: "둘째 안건", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "add-paste", agendaId: agenda[0].id, label: "첫 안건 자료", content: "내용1" });
  run(ctx, dev, { type: "add-paste", agendaId: agenda[1].id, label: "둘째 안건 자료", content: "내용2" });

  run(ctx, dev, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null });

  const pastes = list(ctx.db, "pastes", { participantId: dev.participantId });
  const byLabel = new Map(pastes.map((p) => [p.label, p]));
  assert.equal(byLabel.get("첫 안건 자료")?.content, null, "제출한 안건만 파기");
  assert.equal(byLabel.get("둘째 안건 자료")?.content, "내용2", "다른 안건은 남는다");
});

test("add-paste: 20,000자를 넘으면 거부한다", () => {
  const { ctx, dev, agenda } = setup();
  assertDomainError(() => run(ctx, dev, {
    type: "add-paste", agendaId: agenda[0].id, label: "너무 큼", content: "가".repeat(20001),
  }), "invalid");
});

test("add-paste: 제출한 뒤에는 자료를 붙일 수 없다", () => {
  const { ctx, dev, agenda } = setup();
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "답", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null });
  assertDomainError(() => run(ctx, dev, {
    type: "add-paste", agendaId: agenda[0].id, label: "늦은 자료", content: "내용",
  }), "invalid");
});

test("add-paste: 입장을 일괄 제출(submit-stance)한 뒤에는 어느 안건에도 자료를 붙일 수 없다(파기되지 않은 원문이 남지 않게)", () => {
  const { ctx, dev, agenda } = setup();
  // 제출 전에 임시 저장만 한 안건(response draft)과 답변이 없는 안건 둘 다 막혀야 한다.
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "임시 생각", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "create-card", agendaId: null, kind: "goal", text: "배포 범위를 정하는 회의" });
  run(ctx, dev, { type: "submit-stance" });
  assert.ok(get(ctx.db, "submissions", { participantId: dev.participantId })?.submittedAt);

  for (const a of agenda) {
    assertDomainError(() => run(ctx, dev, {
      type: "add-paste", agendaId: a.id, label: "늦은 자료", content: "제출 뒤에 붙인 원문",
    }), "invalid", /제출한 뒤에는 자료를 붙여넣을 수 없습니다/);
  }
  assert.deepEqual(list(ctx.db, "pastes", { participantId: dev.participantId }), [], "제출 뒤 원문이 저장되지 않는다");
});

test("add-paste: 모든 안건을 제출해 열람이 열린 뒤 새로 생긴 안건에도 붙일 수 없다. 직접 답변은 그대로 된다", () => {
  const { ctx, organizer, dev, agenda } = setup();
  for (const a of agenda) {
    run(ctx, dev, { type: "save-response", agendaId: a.id, thought: `${a.question} 생각`, blocker: null, expectedRevision: null });
    run(ctx, dev, { type: "submit-response", agendaId: a.id, expectedRevision: 1, expectedSummaryRevision: null });
  }
  assert.ok(get(ctx.db, "submissions", { participantId: dev.participantId })?.submittedAt);
  const added = run(ctx, organizer, {
    type: "add-agenda", question: "새 안건?", context: null, ownerId: null, reversibility: "unknown",
  }).agendaId as string;

  assertDomainError(() => run(ctx, dev, {
    type: "add-paste", agendaId: added, label: "늦은 자료", content: "열람이 열린 뒤 붙인 원문",
  }), "invalid", /제출한 뒤에는 자료를 붙여넣을 수 없습니다/);
  assert.equal(list(ctx.db, "pastes", { participantId: dev.participantId, agendaId: added }).length, 0);
  run(ctx, dev, { type: "save-response", agendaId: added, thought: "새 안건 생각", blocker: null, expectedRevision: null });
  run(ctx, dev, { type: "submit-response", agendaId: added, expectedRevision: 1, expectedSummaryRevision: null });
  assert.equal(get(ctx.db, "responses", { agendaId: added, participantId: dev.participantId })?.state, "submitted");
});

test("delete-paste: 남의 자료는 지울 수 없다", () => {
  const { ctx, dev, design, agenda } = setup();
  run(ctx, dev, { type: "add-paste", agendaId: agenda[0].id, label: "내 자료", content: "내용" });
  const paste = list(ctx.db, "pastes", { participantId: dev.participantId })[0];
  // 남의 자료는 존재 자체를 알리지 않는다 → forbidden
  assertDomainError(() => run(ctx, design, { type: "delete-paste", pasteId: paste.id }), "forbidden");
  assert.equal(list(ctx.db, "pastes", { participantId: dev.participantId }).length, 1, "지워지지 않았다");
});

test("close-collection: 여는 사람만, 두 번은 안 된다", () => {
  const { ctx, organizer, dev, meetingId } = setup();
  assertDomainError(() => run(ctx, dev, { type: "close-collection", meetingId }), "forbidden");
  run(ctx, organizer, { type: "close-collection", meetingId });
  const meeting = get(ctx.db, "meetings", { id: meetingId });
  assert.equal(meeting?.alignState, "closed");
  assertDomainError(() => run(ctx, organizer, { type: "close-collection", meetingId }), "invalid");
});

test("close-collection: 마감 뒤에는 답변을 저장할 수 없다", () => {
  const { ctx, organizer, dev, agenda, meetingId } = setup();
  run(ctx, organizer, { type: "close-collection", meetingId });
  assertDomainError(() => run(ctx, dev, {
    type: "save-response", agendaId: agenda[0].id, thought: "늦은 답", blocker: null, expectedRevision: null,
  }), "invalid", /수집이 마감/);
});

test("accept-alignment: 여는 사람만, 두 번은 안 된다", () => {
  const { ctx, organizer, dev, agenda, meetingId } = setup();
  ctx.db.prepare(
    `INSERT INTO alignments (id, meetingId, agendaId, bucket, category, summary, participantIds, citations, route, inform, origin, aiRunId, status, confidence, note, declineReason, evidenceChanged, createdAt, acceptedBy, acceptedAt)
     VALUES (?, ?, ?, 'decide', 'priority', '일정 대 품질', '["par_1"]', '[]', 'decide', NULL, 'ai', NULL, 'proposed', 'normal', NULL, NULL, 0, ?, NULL, NULL)`,
  ).run("aln_test", meetingId, agenda[0].id, "2026-11-01T00:00:00.000Z");

  assertDomainError(() => run(ctx, dev, { type: "accept-alignment", alignmentId: "aln_test" }), "forbidden");
  run(ctx, organizer, { type: "accept-alignment", alignmentId: "aln_test" });
  const aln = get(ctx.db, "alignments", { id: "aln_test" });
  assert.equal(aln?.status, "accepted");
  assert.ok(aln?.acceptedAt);
  assertDomainError(() => run(ctx, organizer, { type: "accept-alignment", alignmentId: "aln_test" }), "invalid");
});

test("dismiss-alignment: 사유가 필요하고 status가 dismissed가 된다", () => {
  const { ctx, organizer, agenda, meetingId } = setup();
  ctx.db.prepare(
    `INSERT INTO alignments (id, meetingId, agendaId, bucket, category, summary, participantIds, citations, route, inform, origin, aiRunId, status, confidence, note, declineReason, evidenceChanged, createdAt, acceptedBy, acceptedAt)
     VALUES (?, ?, ?, 'decide', 'priority', '다른 지점', '["par_1"]', '[]', 'decide', NULL, 'ai', NULL, 'proposed', 'normal', NULL, NULL, 0, ?, NULL, NULL)`,
  ).run("aln_test2", meetingId, agenda[0].id, "2026-11-01T00:00:00.000Z");

  run(ctx, organizer, { type: "dismiss-alignment", alignmentId: "aln_test2", reason: "이미 지난 회의에서 정했습니다" });
  const aln = get(ctx.db, "alignments", { id: "aln_test2" });
  assert.equal(aln?.status, "dismissed");
  assert.equal(aln?.declineReason, "이미 지난 회의에서 정했습니다");
});

test("update-summary: 본인만, 고치면 origin이 manual이 된다", () => {
  const { ctx, dev, design, agenda } = setup();
  run(ctx, dev, { type: "save-response", agendaId: agenda[0].id, thought: "답", blocker: null, expectedRevision: null });
  const response = get(ctx.db, "responses", { agendaId: agenda[0].id, participantId: dev.participantId })!;
  ctx.db.prepare(
    `INSERT INTO summaries (id, responseId, text, origin, confirmedAt, revision, aiRunId, createdAt, updatedAt)
     VALUES (?, ?, ?, 'ai', NULL, 1, NULL, ?, ?)`,
  ).run("sum_test", response.id, "AI가 만든 2줄", "2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z");

  assertDomainError(() => run(ctx, design, { type: "update-summary", responseId: response.id, text: "남의 요약", expectedRevision: 1 }), "forbidden");

  run(ctx, dev, { type: "update-summary", responseId: response.id, text: "내가 고친 2줄", expectedRevision: 1 });
  const summary = get(ctx.db, "summaries", { id: "sum_test" });
  assert.equal(summary?.text, "내가 고친 2줄");
  assert.equal(summary?.origin, "manual");
  assert.equal(summary?.revision, 2);
});
