// 통합 단계에서 정한 규칙: 제출 전 금지 명령, 브리프 항목 이의의 승인 차단.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { get, list } from "@/server/repo";
import { computeDraftBrief } from "@/server/brief-input";
import { getMeetingView } from "@/server/view";
import { DomainError } from "@/domain/errors";
import type { Command } from "@/domain/commands";
import type { Actor, Ctx } from "@/server/context";

function setup() {
  const ctx = makeTestCtx();
  const created = createMeeting(ctx, {
    title: "규칙 시험",
    scheduledAt: null,
    goal: "목적",
    nonGoals: null,
    successCriteria: null,
    organizer: { name: "가", roleLabel: "PM" },
    participants: [{ name: "나", roleLabel: "디자인" }, { name: "다", roleLabel: "백엔드" }],
    agenda: [{ question: "무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  const [org, design, back] = created.participants.map((p) => resolveActor(ctx, p.token));
  const agendaId = list(ctx.db, "agenda", { meetingId: created.meetingId })[0].id;
  return { ctx, org, design, back, agendaId };
}

const run = (ctx: Ctx, actor: Actor, command: Command) => dispatch(ctx, actor, command).result as Record<string, string>;

function submitWithCard(ctx: Ctx, actor: Actor, agendaId: string): string {
  const { cardId } = run(ctx, actor, { type: "create-card", agendaId, kind: "constraint", text: `${actor.participantId} 제약` });
  run(ctx, actor, { type: "create-card", agendaId: null, kind: "goal", text: "목적 이해" });
  run(ctx, actor, { type: "submit-stance" });
  return cardId;
}

function rejectsWith(fn: () => unknown, code: string, message: RegExp) {
  assert.throws(fn, (e: unknown) => e instanceof DomainError && e.code === code && message.test(e.message));
}

test("제출하지 않은 여는 사람은 사례·비교·분류·브리프·결정 명령을 못 한다", () => {
  const { ctx, org, design, back, agendaId } = setup();
  submitWithCard(ctx, design, agendaId);
  submitWithCard(ctx, back, agendaId);
  const blocked: Command[] = [
    { type: "generate-cases", agendaId },
    { type: "create-case", agendaId, scenario: "상황", question: "질문?", rationale: null },
    { type: "run-comparison", agendaId: null },
    { type: "publish-brief", organizerNote: null, expectedInputHash: "x".repeat(16) },
    { type: "draft-decision", agendaId },
    { type: "save-decision", agendaId, decisionId: null, expectedRevision: null, divergenceIds: [], statement: "s", rationale: "r", dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null },
    { type: "raise-concern", targetType: "brief-item", targetId: "decide:x", text: "이의" },
  ];
  for (const command of blocked) rejectsWith(() => run(ctx, org, command), "forbidden", /먼저 내 입장을 제출/);
  // 자기 입장 작업은 제출 전에도 된다.
  run(ctx, org, { type: "create-card", agendaId, kind: "priority", text: "여는 사람 우선순위" });
  submitWithCard(ctx, org, agendaId);
  const { caseId } = run(ctx, org, { type: "create-case", agendaId, scenario: "상황", question: "질문?", rationale: null });
  assert.ok(get(ctx.db, "cases", { id: caseId }));
});

test("결정에 연결한 갈린 지점의 브리프 항목(inform:<id>)에 열린 이의가 있으면 승인할 수 없다", () => {
  const { ctx, org, design, back, agendaId } = setup();
  const card = submitWithCard(ctx, design, agendaId);
  submitWithCard(ctx, back, agendaId);
  submitWithCard(ctx, org, agendaId);
  const { divergenceId } = run(ctx, org, {
    type: "create-divergence", agendaId, caseIds: [], category: "constraint", route: "inform", summary: "응답 한도를 모름",
    participantIds: [design.participantId, back.participantId],
    citations: [{ type: "card", id: card, revision: 1 }],
    inform: { fromId: design.participantId, toIds: [back.participantId], what: "응답 한도" },
  });
  // 일반 참석자는 게시본 항목에 이의를 건다.
  const { inputHash } = computeDraftBrief(ctx.db, org.meetingId);
  run(ctx, org, { type: "publish-brief", organizerNote: null, expectedInputHash: inputHash });
  const { concernId } = run(ctx, back, { type: "raise-concern", targetType: "brief-item", targetId: `inform:${divergenceId}`, text: "전달 내용이 틀림" });
  const { decisionId } = run(ctx, org, {
    type: "save-decision", agendaId, decisionId: null, expectedRevision: null, divergenceIds: [divergenceId],
    statement: "10초 뒤 실패 화면", rationale: "한도", dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null,
  });
  const revision = get(ctx.db, "decisions", { id: decisionId })!.revision;
  rejectsWith(() => run(ctx, org, { type: "approve-decision", decisionId, expectedRevision: revision }), "invalid", /열린 이의가 1개/);
  run(ctx, back, { type: "resolve-concern", concernId });
  run(ctx, org, { type: "approve-decision", decisionId, expectedRevision: revision });
  assert.equal(get(ctx.db, "decisions", { id: decisionId })!.status, "approved");
});

test("#5 분류 결과가 accepted가 아니면 다른 참석자의 타임라인에 그 이벤트와 기각 사유가 나오지 않는다", () => {
  const { ctx, org, design, back, agendaId } = setup();
  const card = submitWithCard(ctx, design, agendaId);
  submitWithCard(ctx, back, agendaId);
  submitWithCard(ctx, org, agendaId);
  const { divergenceId } = run(ctx, org, {
    type: "create-divergence", agendaId, caseIds: [], category: "priority", route: "decide", summary: "일정 대 품질",
    participantIds: [design.participantId], citations: [{ type: "card", id: card, revision: 1 }], inform: null,
  });
  const triage = (action: "decline" | "reopen", reason: string | null) =>
    run(ctx, org, { type: "triage-divergence", divergenceId, action, category: null, route: null, summary: null, inform: null, reason, mergeInto: null });
  triage("decline", "SECRET_기각사유_91af");
  triage("reopen", null);
  const types = (actor: Actor) => getMeetingView(ctx, actor).timeline.filter((e) => e.targetId === divergenceId).map((e) => e.type).sort();
  assert.deepEqual(types(back), ["divergence.created", "divergence.unaccepted"]);
  assert.ok(!JSON.stringify(getMeetingView(ctx, back)).includes("SECRET_기각사유_91af"));
  assert.deepEqual(types(org), ["divergence.created", "divergence.declined", "divergence.reopened", "divergence.unaccepted"]);
});
