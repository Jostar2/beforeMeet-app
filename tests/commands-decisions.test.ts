import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { dispatch } from "@/server/commands/dispatch";
import { computeDraftBrief } from "@/server/brief-input";
import { get, insert, list } from "@/server/repo";
import type { Actor, Ctx } from "@/server/context";
import type { Command, CommandOf, CommandType } from "@/domain/commands";
import { DomainError } from "@/domain/errors";
import type { Decision, Divergence } from "@/domain/types";

// ── 픽스처: createMeeting 대신 repo로 직접 만든다 ─────────────
// par_org(여는 사람), par_own(agd_1·agd_2 결정권자), par_b. 안건 agd_1, agd_2, agd_3(결정권자 없음).
// 공개된 사례 case_1(답 ans_own, ans_b), accepted 분류 항목 div_1(agd_1 decide), div_2(agd_2 decide).

const T0 = "2026-10-31T00:00:00.000Z";

function setup(): Ctx {
  const ctx = makeTestCtx();
  const db = ctx.db;
  insert(db, "meetings", { id: "mtg_1", title: "조율", scheduledAt: null, goal: "출시 범위", nonGoals: null, successCriteria: null, createdAt: T0 });
  ([["par_org", "가", "PM", true], ["par_own", "나", "PL", false], ["par_b", "다", "백엔드", false]] as const).forEach(([id, name, roleLabel, isOrganizer], i) => {
    insert(db, "participants", { id, meetingId: "mtg_1", name, roleLabel, isOrganizer, tokenVersion: 1, createdAt: `2026-10-31T00:00:0${i}.000Z`, removedAt: null });
    insert(db, "submissions", { participantId: id, submittedAt: T0 });
  });
  insert(db, "agenda", { id: "agd_1", meetingId: "mtg_1", position: 0, question: "완료 기준은?", context: null, ownerId: "par_own", reversibility: "one-way" });
  insert(db, "agenda", { id: "agd_2", meetingId: "mtg_1", position: 1, question: "부채 먼저?", context: null, ownerId: "par_own", reversibility: "two-way" });
  insert(db, "agenda", { id: "agd_3", meetingId: "mtg_1", position: 2, question: "누가?", context: null, ownerId: null, reversibility: "unknown" });
  for (const [id, participantId, agendaId, kind] of [
    ["card_org0", "par_org", null, "goal"], ["card_own0", "par_own", null, "goal"], ["card_own1", "par_own", "agd_1", "priority"], ["card_b1", "par_b", "agd_1", "constraint"],
  ] as const) {
    insert(db, "cards", { id, participantId, meetingId: "mtg_1", agendaId, kind, text: `${id} 문장`, origin: "manual", candidateId: null, revision: 1, status: "shared", createdAt: T0, updatedAt: T0 });
  }
  insert(db, "cases", {
    id: "case_1", meetingId: "mtg_1", agendaId: "agd_1", scenario: "시안 확정, 배포 전", question: "완료인가?", rationale: "", predicted: [], discriminating: true,
    origin: "manual", aiRunId: null, revision: 1, status: "revealed", outcome: "diverged", answerTargets: ["par_own", "par_b"], revealedAt: T0, missingAtReveal: [], createdAt: T0,
  });
  insert(db, "answers", { id: "ans_b", caseId: "case_1", participantId: "par_b", stance: "answer", answer: "아니다", reason: "배포 전", cardIds: ["card_b1"], revision: 1, submittedAt: T0 });
  insert(db, "answers", { id: "ans_own", caseId: "case_1", participantId: "par_own", stance: "answer", answer: "그렇다", reason: "시안 기준", cardIds: [], revision: 1, submittedAt: T0 });
  divergence(ctx, "div_1", { agendaId: "agd_1", caseIds: ["case_1"] });
  divergence(ctx, "div_2", { agendaId: "agd_2" });
  return ctx;
}

function divergence(ctx: Ctx, id: string, over: Partial<Divergence>): void {
  insert(ctx.db, "divergences", {
    id, meetingId: "mtg_1", agendaId: "agd_1", caseIds: [], category: "priority", summary: `${id} 요지`, participantIds: ["par_own", "par_b"],
    citations: [{ type: "answer", id: "ans_b", revision: 1 }], route: "decide", inform: null, origin: "ai", aiRunId: null, status: "accepted",
    declineReason: null, mergedInto: null, evidenceChanged: false, createdAt: T0, triagedBy: "par_org", triagedAt: T0, ...over,
  });
}

const actor = (participantId: string): Actor => ({ participantId, meetingId: "mtg_1", isOrganizer: participantId === "par_org" });
const ORG = actor("par_org");
const OWN = actor("par_own");
const B = actor("par_b");

function run<T extends CommandType>(ctx: Ctx, who: Actor, cmd: CommandOf<T>): unknown {
  return dispatch(ctx, who, cmd as Command).result;
}

function rejects(fn: () => unknown, code: DomainError["code"], message?: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof DomainError, `DomainError가 아님: ${String(e)}`);
    assert.equal(e.code, code, e.message);
    if (message) assert.match(e.message, message);
    return true;
  });
}

const events = (ctx: Ctx, type: string) => list(ctx.db, "events", { type }, "seq");
const decision = (ctx: Ctx, id: string) => get(ctx.db, "decisions", { id }) as Decision;

const saveCmd = (over: Partial<CommandOf<"save-decision">> = {}): CommandOf<"save-decision"> => ({
  type: "save-decision", agendaId: "agd_1", decisionId: null, expectedRevision: null, divergenceIds: ["div_1"],
  statement: "배포까지가 완료", rationale: "사용자는 배포된 것만 쓴다", dissent: "디자인은 시안 확정을 원함", consequences: null,
  confirmation: "릴리스 노트", reviewAt: "2027-01-01", appliesWhen: null, supersedes: null, ...over,
});

const save = (ctx: Ctx, over: Partial<CommandOf<"save-decision">> = {}, who = OWN) =>
  run(ctx, who, saveCmd(over)) as { decisionId: string; revision: number };

const approve = (ctx: Ctx, decisionId: string, expectedRevision = 1, who = OWN) =>
  run(ctx, who, { type: "approve-decision", decisionId, expectedRevision }) as { precedentId: string; code: string };

const raise = (ctx: Ctx, who: Actor, targetType: CommandOf<"raise-concern">["targetType"], targetId: string) =>
  (run(ctx, who, { type: "raise-concern", targetType, targetId, text: "동의하지 않음" }) as { concernId: string }).concernId;

/** createRun이 스텁이면 성공 경로 테스트를 todo로 남긴다. */
function createRunReady(): boolean {
  const ctx = setup();
  try {
    run(ctx, OWN, { type: "draft-decision", agendaId: "agd_1" });
    return true;
  } catch (e) {
    return !(e instanceof Error && /아직 구현되지 않음/.test(e.message));
  }
}
const AI_TODO = createRunReady() ? false : "src/ai/jobs.ts createRun이 스텁";

// ── publish-brief ─────────────────────────────────────────

test("publish-brief: inputHash가 맞으면 version 1, 2로 고정하고 이벤트를 남긴다", () => {
  const ctx = setup();
  const draft = computeDraftBrief(ctx.db, "mtg_1");
  const first = run(ctx, ORG, { type: "publish-brief", organizerNote: "메모", expectedInputHash: draft.inputHash }) as { briefId: string; version: number };
  assert.equal(first.version, 1);
  const row = get(ctx.db, "briefs", { id: first.briefId })!;
  assert.deepEqual(row.content, draft);
  assert.equal(row.organizerNote, "메모");
  const second = run(ctx, ORG, { type: "publish-brief", organizerNote: null, expectedInputHash: draft.inputHash }) as { version: number };
  assert.equal(second.version, 2);
  assert.equal(events(ctx, "brief.published").length, 2);
});

test("publish-brief 거부: 그 사이 입력이 바뀌면 conflict, 여는 사람 아니면 forbidden", () => {
  const ctx = setup();
  const before = computeDraftBrief(ctx.db, "mtg_1").inputHash;
  ctx.db.prepare("UPDATE divergences SET status = 'declined' WHERE id = 'div_2'").run();
  rejects(() => run(ctx, ORG, { type: "publish-brief", organizerNote: null, expectedInputHash: before }), "conflict", /브리프가 그 사이 바뀌었습니다/);
  rejects(() => run(ctx, B, { type: "publish-brief", organizerNote: null, expectedInputHash: computeDraftBrief(ctx.db, "mtg_1").inputHash }), "forbidden");
  assert.equal(list(ctx.db, "briefs").length, 0);
});

// ── 이의 ──────────────────────────────────────────────────

test("raise-concern: 여는 사람은 현재 초안·최신 게시본, 일반 참석자는 최신 게시본의 항목 key에 걸 수 있다", () => {
  const ctx = setup();
  const keys = Object.values(computeDraftBrief(ctx.db, "mtg_1").sections).flat().map((i) => i.key);
  assert.ok(keys.includes("decide:agd_1"));
  // #7 초안은 여는 사람만 본다. 게시 전에는 일반 참석자에게 없는 항목이다.
  rejects(() => raise(ctx, B, "brief-item", "decide:agd_1"), "not_found");
  raise(ctx, ORG, "brief-item", "decide:agd_1");
  // 게시 뒤 항목이 초안에서 사라져도 게시본 key로는 걸 수 있다
  run(ctx, ORG, { type: "publish-brief", organizerNote: null, expectedInputHash: computeDraftBrief(ctx.db, "mtg_1").inputHash });
  ctx.db.prepare("UPDATE divergences SET status = 'declined' WHERE id = 'div_2'").run();
  assert.ok(!Object.values(computeDraftBrief(ctx.db, "mtg_1").sections).flat().some((i) => i.key === "decide:agd_2"));
  raise(ctx, B, "brief-item", "decide:agd_2");
  assert.equal(list(ctx.db, "concerns", { status: "open" }).length, 2);
  assert.equal(events(ctx, "concern.raised").length, 2);
});

test("raise-concern 거부: 없는 항목 key, 다른 회의·없는 결정, 승인된 결정, accepted 아닌 분류 항목", () => {
  const ctx = setup();
  rejects(() => raise(ctx, B, "brief-item", "decide:agd_9"), "not_found");
  rejects(() => raise(ctx, B, "decision", "dec_none"), "not_found");
  ctx.db.prepare("UPDATE divergences SET status = 'candidate' WHERE id = 'div_2'").run();
  rejects(() => raise(ctx, ORG, "divergence", "div_2"), "invalid");
  const { decisionId } = save(ctx);
  approve(ctx, decisionId);
  rejects(() => raise(ctx, B, "decision", decisionId), "invalid", /승인된 결정에는 이의를 걸 수 없습니다. 새 판례로 대체하세요/);
});

test("resolve-concern: 건 사람만, open만", () => {
  const ctx = setup();
  const id = raise(ctx, B, "divergence", "div_1");
  rejects(() => run(ctx, ORG, { type: "resolve-concern", concernId: id }), "forbidden");
  run(ctx, B, { type: "resolve-concern", concernId: id });
  const c = get(ctx.db, "concerns", { id })!;
  assert.deepEqual([c.status, c.resolvedBy], ["resolved", "par_b"]);
  rejects(() => run(ctx, B, { type: "resolve-concern", concernId: id }), "invalid");
});

test("dismiss-concern: 결정 대상은 결정권자만, 그 밖은 여는 사람만, 사유 저장", () => {
  const ctx = setup();
  const { decisionId } = save(ctx);
  const onDecision = raise(ctx, B, "decision", decisionId);
  rejects(() => run(ctx, ORG, { type: "dismiss-concern", concernId: onDecision, reason: "r" }), "forbidden");
  run(ctx, OWN, { type: "dismiss-concern", concernId: onDecision, reason: "이미 반영" });
  const c = get(ctx.db, "concerns", { id: onDecision })!;
  assert.deepEqual([c.status, c.resolvedBy, c.reason], ["dismissed", "par_own", "이미 반영"]);
  rejects(() => run(ctx, OWN, { type: "dismiss-concern", concernId: onDecision, reason: "또" }), "invalid");

  run(ctx, ORG, { type: "publish-brief", organizerNote: null, expectedInputHash: computeDraftBrief(ctx.db, "mtg_1").inputHash });
  const onItem = raise(ctx, B, "brief-item", "decide:agd_1");
  rejects(() => run(ctx, OWN, { type: "dismiss-concern", concernId: onItem, reason: "r" }), "forbidden");
  run(ctx, ORG, { type: "dismiss-concern", concernId: onItem, reason: "범위 밖" });
  assert.equal(get(ctx.db, "concerns", { id: onItem })!.status, "dismissed");
});

// ── draft-decision ────────────────────────────────────────

test("draft-decision 거부: 결정권자 아님, 결정권자 없는 안건, accepted 항목 없음, 이미 draft 있음", () => {
  const ctx = setup();
  rejects(() => run(ctx, ORG, { type: "draft-decision", agendaId: "agd_1" }), "forbidden");
  rejects(() => run(ctx, ORG, { type: "draft-decision", agendaId: "agd_3" }), "invalid", /결정권자가 없는/);
  ctx.db.prepare("UPDATE divergences SET status = 'candidate' WHERE id = 'div_2'").run();
  rejects(() => run(ctx, OWN, { type: "draft-decision", agendaId: "agd_2" }), "invalid", /결정할 내용 항목/);
  save(ctx);
  rejects(() => run(ctx, OWN, { type: "draft-decision", agendaId: "agd_1" }), "invalid", /이미 결정에 연결/);
});

test("draft-decision 성공: decision-draft 실행을 만들고 커밋 뒤 시작한다", { todo: AI_TODO }, () => {
  const started: string[] = [];
  const ctx = setup();
  ctx.ai = { start: (id) => { started.push(id); }, drain: async () => {} };
  const r = run(ctx, OWN, { type: "draft-decision", agendaId: "agd_1" }) as { runId: string };
  assert.deepEqual(started, [r.runId]);
  assert.equal(get(ctx.db, "aiRuns", { id: r.runId })?.stage, "decision-draft");
});

// ── save-decision ─────────────────────────────────────────

test("save-decision: 새로 만들면 manual draft revision 1, 고치면 revision+1, ai-draft → ai-edited, evidenceChanged 해제", () => {
  const ctx = setup();
  const { decisionId, revision } = save(ctx);
  let d = decision(ctx, decisionId);
  assert.deepEqual([d.origin, d.status, revision, d.ownerId, d.divergenceIds], ["manual", "draft", 1, "par_own", ["div_1"]]);
  ctx.db.prepare("UPDATE decisions SET origin = 'ai-draft', evidenceChanged = 1 WHERE id = ?").run(decisionId);
  const again = save(ctx, { decisionId, expectedRevision: 1, statement: "고친 결정" });
  d = decision(ctx, decisionId);
  assert.deepEqual([again.revision, d.statement, d.origin, d.evidenceChanged], [2, "고친 결정", "ai-edited", false]);
  assert.equal(events(ctx, "decision.saved").length, 2);
});

test("save-decision 거부: 결정권자 아님, 다른 안건의 분류 항목, revision 불일치, 같은 안건에 draft 있음, 승인된 결정, 대체된 판례", () => {
  const ctx = setup();
  rejects(() => save(ctx, {}, B), "forbidden");
  rejects(() => save(ctx, { agendaId: "agd_3" }, B), "invalid", /결정권자가 없는/);
  rejects(() => save(ctx, { divergenceIds: ["div_2"] }), "invalid", /수락된 갈린 지점만/);
  rejects(() => save(ctx, { supersedes: "prc_none" }), "not_found");
  const { decisionId } = save(ctx);
  rejects(() => save(ctx, { decisionId, expectedRevision: 9 }), "conflict");
  rejects(() => save(ctx, { decisionId, expectedRevision: null }), "conflict");
  rejects(() => save(ctx), "invalid", /작성 중인 결정/);
  rejects(() => save(ctx, { decisionId, expectedRevision: 1, agendaId: "agd_2", divergenceIds: [] }), "invalid");
  approve(ctx, decisionId);
  rejects(() => save(ctx, { decisionId, expectedRevision: 1 }), "invalid", /승인된 결정은 고칠 수 없습니다/);
  rejects(() => save(ctx), "invalid", /이미 승인된 결정/);
});

// ── set-decision-status ───────────────────────────────────

test("set-decision-status: 보류 → 다시 draft, 승인된 결정은 바꿀 수 없다", () => {
  const ctx = setup();
  const { decisionId } = save(ctx);
  rejects(() => run(ctx, B, { type: "set-decision-status", decisionId, status: "postponed", expectedRevision: 1 }), "forbidden");
  rejects(() => run(ctx, OWN, { type: "set-decision-status", decisionId, status: "postponed", expectedRevision: 2 }), "conflict");
  run(ctx, OWN, { type: "set-decision-status", decisionId, status: "postponed", expectedRevision: 1 });
  assert.equal(decision(ctx, decisionId).status, "postponed");
  // 보류 중에는 같은 안건에 새 결정을 만들 수 있고, 그러면 옛 결정을 draft로 되돌릴 수 없다
  const other = save(ctx);
  rejects(() => run(ctx, OWN, { type: "set-decision-status", decisionId, status: "draft", expectedRevision: 1 }), "invalid");
  run(ctx, OWN, { type: "set-decision-status", decisionId: other.decisionId, status: "rejected", expectedRevision: 1 });
  run(ctx, OWN, { type: "set-decision-status", decisionId, status: "draft", expectedRevision: 1 });
  approve(ctx, decisionId);
  rejects(() => run(ctx, OWN, { type: "set-decision-status", decisionId, status: "rejected", expectedRevision: 1 }), "invalid");
});

// ── approve-decision → 판례 → 대체 ─────────────────────────

test("approve-decision: 같은 트랜잭션에서 approved, 판례 BM-0001 생성, 스냅샷", () => {
  const ctx = setup();
  const { decisionId } = save(ctx);
  run(ctx, OWN, { type: "add-action", decisionId, assigneeId: "par_b", text: "정의 문서 고치기" });
  const r = approve(ctx, decisionId);
  assert.equal(r.code, "BM-0001");
  const d = decision(ctx, decisionId);
  assert.deepEqual([d.status, d.approvedRevision, d.precedentId], ["approved", 1, r.precedentId]);
  assert.ok(d.approvedAt);
  const p = get(ctx.db, "precedents", { id: r.precedentId })!;
  assert.deepEqual([p.seq, p.code, p.status, p.decisionId, p.supersedes, p.supersededBy], [1, "BM-0001", "active", decisionId, null, null]);
  const s = p.snapshot;
  assert.equal(s.meetingTitle, "조율");
  assert.equal(s.agendaQuestion, "완료 기준은?");
  assert.deepEqual(s.owner, { name: "나", roleLabel: "PL" });
  assert.equal(s.cases.length, 1);
  assert.deepEqual(s.cases[0].answers.map((a) => [a.name, a.roleLabel, a.answer]), [["나", "PL", "그렇다"], ["다", "백엔드", "아니다"]]);
  assert.deepEqual(s.divergences, [{ category: "priority", route: "decide", summary: "div_1 요지" }]);
  assert.equal(s.decision.statement, "배포까지가 완료");
  assert.deepEqual(s.actions, [{ assignee: "다", text: "정의 문서 고치기" }]);
  assert.equal(s.approvedAt, d.approvedAt);
  assert.equal(events(ctx, "decision.approved").length, 1);
  assert.equal(events(ctx, "precedent.created").length, 1);
});

test("approve-decision 거부: 결정권자 아님, revision 불일치, 빈 이유, 근거 변경, 결정권자 바뀜, draft 아님", () => {
  const ctx = setup();
  const { decisionId } = save(ctx, { rationale: "  " });
  rejects(() => approve(ctx, decisionId, 1, B), "forbidden");
  rejects(() => approve(ctx, decisionId, 2), "conflict");
  rejects(() => approve(ctx, decisionId), "invalid", /결정과 이유/);
  save(ctx, { decisionId, expectedRevision: 1 });
  ctx.db.prepare("UPDATE decisions SET evidenceChanged = 1 WHERE id = ?").run(decisionId);
  rejects(() => approve(ctx, decisionId, 2), "invalid", /근거가 바뀌었습니다/);
  ctx.db.prepare("UPDATE decisions SET evidenceChanged = 0 WHERE id = ?").run(decisionId);
  ctx.db.prepare("UPDATE agenda SET ownerId = 'par_b' WHERE id = 'agd_1'").run();
  rejects(() => approve(ctx, decisionId, 2), "forbidden");
  rejects(() => approve(ctx, decisionId, 2, B), "forbidden", /결정권자가 바뀌었습니다/);
  ctx.db.prepare("UPDATE agenda SET ownerId = 'par_own' WHERE id = 'agd_1'").run();
  run(ctx, OWN, { type: "set-decision-status", decisionId, status: "postponed", expectedRevision: 2 });
  rejects(() => approve(ctx, decisionId, 2), "invalid", /작성 중인 결정만/);
  assert.equal(list(ctx.db, "precedents").length, 0);
});

test("approve-decision 거부: 결정·연결 분류 항목·decide 브리프 항목의 열린 이의, 풀면 승인된다", () => {
  for (const target of ["decision", "divergence", "brief-item"] as const) {
    const ctx = setup();
    const { decisionId } = save(ctx);
    const targetId = target === "decision" ? decisionId : target === "divergence" ? "div_1" : "decide:agd_1";
    // 일반 참석자는 게시본 항목에만 이의를 건다.
    if (target === "brief-item") run(ctx, ORG, { type: "publish-brief", organizerNote: null, expectedInputHash: computeDraftBrief(ctx.db, "mtg_1").inputHash });
    const concernId = raise(ctx, B, target, targetId);
    rejects(() => approve(ctx, decisionId), "invalid", /열린 이의가 1개/);
    run(ctx, B, { type: "resolve-concern", concernId });
    assert.equal(approve(ctx, decisionId).code, "BM-0001");
  }
  // 다른 안건의 이의는 막지 않는다
  const ctx = setup();
  const { decisionId } = save(ctx);
  run(ctx, ORG, { type: "publish-brief", organizerNote: null, expectedInputHash: computeDraftBrief(ctx.db, "mtg_1").inputHash });
  raise(ctx, B, "brief-item", "decide:agd_2");
  raise(ctx, B, "divergence", "div_2");
  assert.equal(approve(ctx, decisionId).code, "BM-0001");
});

test("approve-decision 거부: 저장 뒤 연결한 분류 항목이 accepted에서 빠졌다", () => {
  const ctx = setup();
  const { decisionId } = save(ctx);
  ctx.db.prepare("UPDATE divergences SET status = 'declined' WHERE id = 'div_1'").run();
  rejects(() => approve(ctx, decisionId), "invalid", /수락 상태가 아닌/);
});

test("승인 → 판례 → 대체: 옛 판례 superseded + supersededBy, 새 판례 supersedes, 판례 code는 이어진다", () => {
  const ctx = setup();
  const first = approve(ctx, save(ctx).decisionId);
  const oldSnapshot = get(ctx.db, "precedents", { id: first.precedentId })!.snapshot;

  const { decisionId } = save(ctx, { agendaId: "agd_2", divergenceIds: ["div_2"], statement: "부채 먼저", supersedes: first.precedentId });
  const second = approve(ctx, decisionId);
  assert.equal(second.code, "BM-0002");
  const oldP = get(ctx.db, "precedents", { id: first.precedentId })!;
  const newP = get(ctx.db, "precedents", { id: second.precedentId })!;
  assert.deepEqual([oldP.status, oldP.supersededBy], ["superseded", second.precedentId]);
  assert.deepEqual([newP.status, newP.supersedes], ["active", first.precedentId]);
  assert.deepEqual(oldP.snapshot, oldSnapshot); // 판례 내용은 그대로
  assert.equal(events(ctx, "precedent.superseded").length, 1);

  // 이미 대체된 판례는 다시 대체할 수 없다
  rejects(() => save(ctx, { agendaId: "agd_2", divergenceIds: ["div_2"], supersedes: first.precedentId }), "invalid");
});

test("승인 직전 대체 대상이 이미 대체됐으면 거부한다", () => {
  const ctx = setup();
  const first = approve(ctx, save(ctx).decisionId);
  const a = save(ctx, { agendaId: "agd_2", divergenceIds: ["div_2"], supersedes: first.precedentId });
  ctx.db.prepare("UPDATE precedents SET status = 'superseded' WHERE id = ?").run(first.precedentId);
  rejects(() => approve(ctx, a.decisionId), "invalid", /이미 대체되었습니다/);
  assert.equal(list(ctx.db, "precedents").length, 1);
});

// ── link-precedent ────────────────────────────────────────

test("link-precedent: active만 연결, 중복·미연결 해제 거부, 연결하면 브리프에 들어간다", () => {
  const ctx = setup();
  const p = approve(ctx, save(ctx).decisionId);
  rejects(() => run(ctx, B, { type: "link-precedent", precedentId: p.precedentId, linked: true }), "forbidden");
  rejects(() => run(ctx, ORG, { type: "link-precedent", precedentId: p.precedentId, linked: false }), "invalid");
  run(ctx, ORG, { type: "link-precedent", precedentId: p.precedentId, linked: true });
  assert.deepEqual(computeDraftBrief(ctx.db, "mtg_1").sections.precedents.map((i) => i.key), [`precedent:${p.precedentId}`]);
  rejects(() => run(ctx, ORG, { type: "link-precedent", precedentId: p.precedentId, linked: true }), "invalid");
  run(ctx, ORG, { type: "link-precedent", precedentId: p.precedentId, linked: false });
  assert.equal(list(ctx.db, "precedentLinks").length, 0);
  ctx.db.prepare("UPDATE precedents SET status = 'superseded'").run();
  rejects(() => run(ctx, ORG, { type: "link-precedent", precedentId: p.precedentId, linked: true }), "invalid", /대체된 판례/);
  rejects(() => run(ctx, ORG, { type: "link-precedent", precedentId: "prc_none", linked: true }), "not_found");
});

// ── 후속 작업 ─────────────────────────────────────────────

test("후속 작업: 결정권자가 제안, 담당자가 수락, 담당자가 링크와 함께 반영", () => {
  const ctx = setup();
  const { decisionId } = save(ctx);
  const { actionId } = run(ctx, OWN, { type: "add-action", decisionId, assigneeId: "par_b", text: "문서" }) as { actionId: string };
  assert.equal(get(ctx.db, "actions", { id: actionId })!.status, "proposed");
  rejects(() => run(ctx, OWN, { type: "accept-action", actionId }), "forbidden");
  rejects(() => run(ctx, B, { type: "reflect-action", actionId, link: "https://x" }), "invalid", /수락한/);
  run(ctx, B, { type: "accept-action", actionId });
  rejects(() => run(ctx, B, { type: "accept-action", actionId }), "invalid");
  rejects(() => run(ctx, B, { type: "remove-action", actionId }), "forbidden");
  rejects(() => run(ctx, OWN, { type: "remove-action", actionId }), "invalid", /수락한 후속 작업은 지울 수 없습니다/);
  rejects(() => run(ctx, OWN, { type: "reflect-action", actionId, link: "https://x" }), "forbidden");
  rejects(() => run(ctx, B, { type: "reflect-action", actionId, link: "javascript:alert(1)" }), "invalid");
  run(ctx, B, { type: "reflect-action", actionId, link: "https://github.com/o/r/pull/1" });
  const a = get(ctx.db, "actions", { id: actionId })!;
  assert.deepEqual([a.status, a.link], ["reflected", "https://github.com/o/r/pull/1"]);
  rejects(() => run(ctx, B, { type: "reflect-action", actionId, link: "https://y" }), "invalid");
  assert.deepEqual(["action.added", "action.accepted", "action.reflected"].map((t) => events(ctx, t).length), [1, 1, 1]);
});

test("후속 작업 거부: 결정권자 아닌 사람의 추가, 참석자 아닌 담당자, proposed는 지울 수 있다", () => {
  const ctx = setup();
  const { decisionId } = save(ctx);
  rejects(() => run(ctx, B, { type: "add-action", decisionId, assigneeId: "par_b", text: "t" }), "forbidden");
  rejects(() => run(ctx, OWN, { type: "add-action", decisionId, assigneeId: "par_none", text: "t" }), "invalid");
  ctx.db.prepare("UPDATE participants SET removedAt = ? WHERE id = 'par_b'").run(T0);
  rejects(() => run(ctx, OWN, { type: "add-action", decisionId, assigneeId: "par_b", text: "t" }), "invalid");
  const { actionId } = run(ctx, OWN, { type: "add-action", decisionId, assigneeId: "par_org", text: "t" }) as { actionId: string };
  run(ctx, OWN, { type: "remove-action", actionId });
  assert.equal(get(ctx.db, "actions", { id: actionId }), null);
  rejects(() => run(ctx, OWN, { type: "remove-action", actionId }), "not_found");
});

// ── 검토 발견 회귀 ─────────────────────────────────────────

/** 다른 회의 mtg_2에서 승인된 판례 prc_other(BM-0090). */
function otherMeetingPrecedent(ctx: Ctx): string {
  insert(ctx.db, "meetings", { id: "mtg_2", title: "다른 회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: T0 });
  insert(ctx.db, "precedents", {
    id: "prc_other", seq: 90, code: "BM-0090", decisionId: "dec_other", meetingId: "mtg_2", snapshot: get(ctx.db, "precedents", { id: approve(ctx, save(ctx, { agendaId: "agd_2", divergenceIds: ["div_2"] }).decisionId).precedentId })!.snapshot,
    status: "active", supersededBy: null, supersedes: null, evidenceChanged: false, createdAt: T0,
  });
  return "prc_other";
}

test("#0 supersedes는 이 회의의 판례이거나 이 회의에 연결된 판례만. 아니면 not_found(있는지 알리지 않음)", () => {
  const ctx = setup();
  const other = otherMeetingPrecedent(ctx);
  rejects(() => save(ctx, { supersedes: other }), "not_found", /대체할 판례/);
  // 연결하면 대체할 수 있다.
  run(ctx, ORG, { type: "link-precedent", precedentId: other, linked: true });
  const { decisionId } = save(ctx, { supersedes: other });
  // 저장 뒤 연결이 풀리면 승인할 때 다시 막는다.
  run(ctx, ORG, { type: "link-precedent", precedentId: other, linked: false });
  rejects(() => approve(ctx, decisionId), "not_found", /대체할 판례/);
  assert.equal(get(ctx.db, "precedents", { id: other })!.status, "active");
  run(ctx, ORG, { type: "link-precedent", precedentId: other, linked: true });
  approve(ctx, decisionId);
  assert.equal(get(ctx.db, "precedents", { id: other })!.status, "superseded");
});

test("#14 같은 회의·같은 안건의 승인된 결정을 그 판례로 대체하는 새 결정은 허용, draft 중복·AI 초안은 계속 막는다", () => {
  const ctx = setup();
  const first = approve(ctx, save(ctx).decisionId);
  rejects(() => save(ctx), "invalid", /이미 승인된 결정/);
  rejects(() => run(ctx, OWN, { type: "draft-decision", agendaId: "agd_1" }), "invalid");
  const second = save(ctx, { statement: "시안 확정까지가 완료", supersedes: first.precedentId });
  rejects(() => save(ctx, { supersedes: first.precedentId }), "invalid", /작성 중인 결정/);
  // draft를 고치면서 대체 대상을 빼면 승인된 결정과 겹치므로 막는다.
  rejects(() => save(ctx, { decisionId: second.decisionId, expectedRevision: 1, supersedes: null }), "invalid", /이미 승인된 결정/);
  const p2 = approve(ctx, second.decisionId);
  const oldP = get(ctx.db, "precedents", { id: first.precedentId })!;
  assert.deepEqual([oldP.status, oldP.supersededBy], ["superseded", p2.precedentId]);
  // 사슬: 새 판례를 다시 대체할 수 있다(이미 대체된 옛 결정은 막지 않는다).
  const third = save(ctx, { statement: "세 번째", supersedes: p2.precedentId });
  approve(ctx, third.decisionId);
  assert.equal(list(ctx.db, "decisions", { agendaId: "agd_1", status: "approved" }).length, 3);
  // 다른 안건의 승인 결정 판례를 supersedes로 줘도 이 안건의 승인 결정은 면제되지 않는다.
  const agd2 = approve(ctx, save(ctx, { agendaId: "agd_2", divergenceIds: ["div_2"] }).decisionId);
  rejects(() => save(ctx, { supersedes: agd2.precedentId }), "invalid", /이미 승인된 결정/);
});

test("#7 raise-concern(divergence): 일반 참석자가 볼 수 없는 항목(accepted 아님)은 없는 항목과 같은 문장", () => {
  const ctx = setup();
  let missing = "";
  try { raise(ctx, B, "divergence", "div_none"); } catch (e) { missing = (e as Error).message; }
  for (const status of ["candidate", "snoozed", "declined", "merged"]) {
    ctx.db.prepare("UPDATE divergences SET status = ? WHERE id = 'div_2'").run(status);
    assert.throws(() => raise(ctx, B, "divergence", "div_2"), (e: unknown) => e instanceof DomainError && e.code === "not_found" && e.message === missing, status);
    rejects(() => raise(ctx, ORG, "divergence", "div_2"), "invalid", /수락된 갈린 지점에만/);
  }
});

test("#7 raise-concern(brief-item): 일반 참석자는 게시 뒤 초안에만 생긴 key에 걸 수 없다", () => {
  const ctx = setup();
  run(ctx, ORG, { type: "publish-brief", organizerNote: null, expectedInputHash: computeDraftBrief(ctx.db, "mtg_1").inputHash });
  divergence(ctx, "div_3", { agendaId: null, category: "goal", route: "clarify-goal", citations: [{ type: "card", id: "card_own0", revision: 1 }] });
  assert.ok(Object.values(computeDraftBrief(ctx.db, "mtg_1").sections).flat().some((i) => i.key === "goal"));
  rejects(() => raise(ctx, B, "brief-item", "goal"), "not_found");
  raise(ctx, ORG, "brief-item", "goal");
  raise(ctx, B, "brief-item", "decide:agd_1");
});

test("#12 승인 차단 이의: 이 결정의 분류 항목에 병합된(merged) 항목의 open 이의도 센다", () => {
  const ctx = setup();
  divergence(ctx, "div_m", { agendaId: "agd_1", route: "inform", inform: { fromId: "par_b", toIds: ["par_own"], what: "배포 조건" } });
  const onSource = raise(ctx, B, "divergence", "div_m");
  run(ctx, ORG, { type: "publish-brief", organizerNote: null, expectedInputHash: computeDraftBrief(ctx.db, "mtg_1").inputHash });
  const onInform = raise(ctx, B, "brief-item", "inform:div_m");
  run(ctx, ORG, { type: "triage-divergence", divergenceId: "div_m", action: "merge", mergeInto: "div_1", category: null, route: null, summary: null, inform: null, reason: null });
  const { decisionId } = save(ctx);
  rejects(() => approve(ctx, decisionId), "invalid", /열린 이의가 2개/);
  run(ctx, B, { type: "resolve-concern", concernId: onSource });
  rejects(() => approve(ctx, decisionId), "invalid", /열린 이의가 1개/);
  run(ctx, B, { type: "resolve-concern", concernId: onInform });
  approve(ctx, decisionId);
});

test("정렬(alignments) 통합: decide-aln·inform-aln 열린 이의 차단 및 수락된 decide 정렬만으로 결정 초안·승인·판례 스냅샷 생성", () => {
  const ctx = setup();
  // agd_2의 기존 divergence를 지우고 accepted decide/share 정렬 항목으로만 진행한다.
  ctx.db.prepare("DELETE FROM divergences WHERE agendaId = 'agd_2'").run();
  insert(ctx.db, "alignments", {
    id: "aln_d2", meetingId: "mtg_1", agendaId: "agd_2", bucket: "decide", category: "constraint",
    summary: "정렬로 찾은 기한 충돌", participantIds: ["par_own", "par_b"],
    citations: [{ type: "card", id: "card_own1", revision: 1 }, { type: "card", id: "card_b1", revision: 1 }],
    route: "decide", inform: null, origin: "ai", aiRunId: null, status: "accepted", confidence: "normal",
    note: null, declineReason: null, evidenceChanged: false, createdAt: T0, acceptedBy: "par_org", acceptedAt: T0,
  });
  insert(ctx.db, "alignments", {
    id: "aln_s2", meetingId: "mtg_1", agendaId: "agd_2", bucket: "share", category: "term",
    summary: "배포 용어 공유", participantIds: ["par_own", "par_b"],
    citations: [{ type: "card", id: "card_b1", revision: 1 }],
    route: "inform", inform: { fromId: "par_b", toIds: ["par_own"], what: "핫픽스 정의" },
    origin: "ai", aiRunId: null, status: "accepted", confidence: "normal",
    note: null, declineReason: null, evidenceChanged: false, createdAt: T0, acceptedBy: "par_org", acceptedAt: T0,
  });

  // 1) draft-decision도 수락된 decide 정렬이 있으면 허용한다
  ctx.ai = { start: () => {}, drain: async () => {} };
  const draftRun = run(ctx, OWN, { type: "draft-decision", agendaId: "agd_2" }) as { runId: string };
  assert.ok(draftRun.runId);

  // 2) save-decision에 aln_d2 연결 가능 + 브리프 게시 후 decide-aln·inform-aln 이의가 승인을 막는다
  const { decisionId } = save(ctx, { agendaId: "agd_2", divergenceIds: ["aln_d2"], statement: "부채부터 해결", rationale: "장애 예방" });
  run(ctx, ORG, { type: "publish-brief", organizerNote: null, expectedInputHash: computeDraftBrief(ctx.db, "mtg_1").inputHash });
  const cDecideAln = raise(ctx, B, "brief-item", "decide-aln:agd_2");
  const cInformAln = raise(ctx, B, "brief-item", "inform-aln:aln_s2");
  rejects(() => approve(ctx, decisionId), "invalid", /열린 이의가 2개/);
  run(ctx, B, { type: "resolve-concern", concernId: cDecideAln });
  rejects(() => approve(ctx, decisionId), "invalid", /열린 이의가 1개/);
  run(ctx, B, { type: "resolve-concern", concernId: cInformAln });

  // 3) 이의 해소 뒤 승인하면 판례 스냅샷 divergences에 decide 정렬이 담긴다
  const approved = approve(ctx, decisionId);
  const snap = get(ctx.db, "precedents", { id: approved.precedentId })!.snapshot;
  assert.deepEqual(snap.divergences, [{ category: "constraint", route: "decide", summary: "정렬로 찾은 기한 충돌" }]);
});

// ── 한 안건에 결정 여러 건: 근거(갈린 지점)가 겹치지 않으면 따로 쓰고 따로 승인한다 ──

test("한 안건에 결정 여러 건: 겹치지 않는 갈린 지점이면 각각 쓰고, 겹치면 거부한다", () => {
  const ctx = setup();
  divergence(ctx, "div_1b", { agendaId: "agd_1", category: "term" });
  const a = save(ctx, { divergenceIds: ["div_1"], statement: "완료는 배포까지" });
  const b = save(ctx, { divergenceIds: ["div_1b"], statement: "용어 '완료'는 릴리스 노트에 쓴다" });
  assert.notEqual(a.decisionId, b.decisionId);
  assert.equal(list(ctx.db, "decisions", { agendaId: "agd_1" }).length, 2);
  rejects(() => save(ctx, { divergenceIds: ["div_1", "div_1b"] }), "invalid", /같은 갈린 지점에 이미 작성 중/);
  rejects(() => save(ctx, { divergenceIds: [] }), "invalid", /작성 중/);
});

test("한 안건에 결정 여러 건: 다른 결정에 건 이의는 승인을 막지 않고, 승인마다 판례가 하나씩 생긴다", () => {
  const ctx = setup();
  divergence(ctx, "div_1b", { agendaId: "agd_1", category: "term" });
  const a = save(ctx, { divergenceIds: ["div_1"], statement: "완료는 배포까지" });
  const b = save(ctx, { divergenceIds: ["div_1b"], statement: "용어 '완료'는 릴리스 노트에 쓴다" });
  const concern = raise(ctx, B, "decision", b.decisionId);
  const first = approve(ctx, a.decisionId);
  assert.match(first.code, /^BM-\d+$/);
  rejects(() => approve(ctx, b.decisionId), "invalid", /열린 이의가 1개/);
  run(ctx, B, { type: "resolve-concern", concernId: concern });
  const second = approve(ctx, b.decisionId);
  assert.notEqual(first.precedentId, second.precedentId);
  assert.equal(list(ctx.db, "precedents").length, 2);
  // 승인된 결정이 가리키는 갈린 지점을 새 결정이 다시 가리킬 수 없다(대체하는 경우만 가능)
  rejects(() => save(ctx, { divergenceIds: ["div_1"] }), "invalid", /이미 승인된 결정/);
});

// ── AI 결정 초안: 결정할 내용(처리 경로 결정, 유형이 결정권자가 아닌 것)만 ──

test("draft-decision: 알림·결정권자 유형 항목은 결정 입력에서 빠지고, 고르지 않으면 남은 내용 결정 항목 전부를 쓴다", () => {
  const ctx = setup();
  ctx.ai = { start: () => {}, drain: async () => {} };
  divergence(ctx, "div_1inform", { agendaId: "agd_1", category: "constraint", route: "inform", inform: { fromId: "par_b", toIds: ["par_own"], what: "한도" } });
  divergence(ctx, "div_1owner", { agendaId: "agd_1", category: "owner" });
  divergence(ctx, "div_1c", { agendaId: "agd_1", category: "priority" });
  const r = run(ctx, OWN, { type: "draft-decision", agendaId: "agd_1" }) as { runId: string };
  const request = get(ctx.db, "aiRuns", { id: r.runId })!.request as { divergenceIds?: string[] };
  assert.deepEqual([...(request.divergenceIds ?? [])].sort(), ["div_1", "div_1c"]);
});

test("draft-decision: 고른 항목만, 이미 결정에 연결된 항목·내용 결정 항목이 아닌 것은 거부한다", () => {
  const ctx = setup();
  ctx.ai = { start: () => {}, drain: async () => {} };
  divergence(ctx, "div_1inform", { agendaId: "agd_1", category: "constraint", route: "inform", inform: { fromId: "par_b", toIds: ["par_own"], what: "한도" } });
  divergence(ctx, "div_1c", { agendaId: "agd_1", category: "priority" });
  const one = run(ctx, OWN, { type: "draft-decision", agendaId: "agd_1", divergenceIds: ["div_1c"] }) as { runId: string };
  assert.deepEqual((get(ctx.db, "aiRuns", { id: one.runId })!.request as { divergenceIds?: string[] }).divergenceIds, ["div_1c"]);
  rejects(() => run(ctx, OWN, { type: "draft-decision", agendaId: "agd_1", divergenceIds: ["div_1inform"] }), "invalid", /내용 결정 항목/);
  // 같은 안건의 AI 초안은 한 번에 하나만 돈다. 첫 실행이 끝난 것으로 보고 다음을 요청한다.
  ctx.db.prepare("UPDATE aiRuns SET status = 'succeeded' WHERE id = ?").run(one.runId);
  save(ctx, { divergenceIds: ["div_1c"] });
  rejects(() => run(ctx, OWN, { type: "draft-decision", agendaId: "agd_1", divergenceIds: ["div_1c"] }), "invalid", /이미 다른 결정/);
  const rest = run(ctx, OWN, { type: "draft-decision", agendaId: "agd_1" }) as { runId: string };
  assert.deepEqual((get(ctx.db, "aiRuns", { id: rest.runId })!.request as { divergenceIds?: string[] }).divergenceIds, ["div_1"]);
});

test("draft-decision: 내용 결정 항목이 없고 결정권자 불명 항목만 있으면 먼저 정할 것을 알려 준다", () => {
  const ctx = setup();
  ctx.db.prepare("UPDATE divergences SET status = 'declined' WHERE id = 'div_2'").run();
  divergence(ctx, "div_2owner", { agendaId: "agd_2", category: "owner" });
  rejects(() => run(ctx, OWN, { type: "draft-decision", agendaId: "agd_2" }), "invalid", /누가 정할지부터/);
});
