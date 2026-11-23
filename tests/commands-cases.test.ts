import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { dispatch } from "@/server/commands/dispatch";
import { get, insert, list } from "@/server/repo";
import type { Actor, Ctx } from "@/server/context";
import type { Command, CommandOf, CommandType } from "@/domain/commands";
import { DomainError } from "@/domain/errors";
import type { Divergence } from "@/domain/types";

// ── 픽스처: createMeeting 대신 repo로 직접 만든다 ─────────────
// par_org(여는 사람, 제출), par_b(제출), par_c(제출), par_d(미제출). 안건 agd_1(결정권자 par_org), agd_2.

const T0 = "2026-10-31T00:00:00.000Z";

function setup(): Ctx {
  const ctx = makeTestCtx();
  const db = ctx.db;
  insert(db, "meetings", { id: "mtg_1", title: "조율", scheduledAt: null, goal: "출시 범위", nonGoals: null, successCriteria: null, createdAt: T0 });
  const people: [string, string, string, boolean, boolean][] = [
    ["par_org", "가", "PM", true, true], ["par_b", "나", "백엔드", false, true], ["par_c", "다", "디자인", false, true], ["par_d", "라", "인프라", false, false],
  ];
  people.forEach(([id, name, roleLabel, isOrganizer, submitted], i) => {
    insert(db, "participants", { id, meetingId: "mtg_1", name, roleLabel, isOrganizer, tokenVersion: 1, createdAt: `2026-10-31T00:00:0${i}.000Z`, removedAt: null });
    insert(db, "submissions", { participantId: id, submittedAt: submitted ? T0 : null });
  });
  insert(db, "agenda", { id: "agd_1", meetingId: "mtg_1", position: 0, question: "완료 기준은?", context: null, ownerId: "par_org", reversibility: "two-way" });
  insert(db, "agenda", { id: "agd_2", meetingId: "mtg_1", position: 1, question: "애니메이션 범위는?", context: null, ownerId: null, reversibility: "unknown" });
  for (const [id, participantId, agendaId, kind, status] of [
    ["card_org0", "par_org", null, "goal", "shared"], ["card_b0", "par_b", null, "goal", "shared"], ["card_c0", "par_c", null, "goal", "shared"],
    ["card_org1", "par_org", "agd_1", "requirement", "shared"], ["card_b1", "par_b", "agd_1", "constraint", "shared"],
    ["card_d1", "par_d", "agd_1", "constraint", "draft"],
  ] as const) {
    insert(db, "cards", { id, participantId, meetingId: "mtg_1", agendaId, kind, text: `${id} 문장`, origin: "manual", candidateId: null, revision: 1, status, createdAt: T0, updatedAt: T0 });
  }
  // 다른 회의(경계 확인용)
  insert(db, "meetings", { id: "mtg_2", title: "다른 회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: T0 });
  insert(db, "participants", { id: "par_x", meetingId: "mtg_2", name: "엑스", roleLabel: "QA", isOrganizer: true, tokenVersion: 1, createdAt: T0, removedAt: null });
  insert(db, "agenda", { id: "agd_x", meetingId: "mtg_2", position: 0, question: "다른?", context: null, ownerId: "par_x", reversibility: "unknown" });
  insert(db, "cards", { id: "card_x", participantId: "par_x", meetingId: "mtg_2", agendaId: "agd_x", kind: "constraint", text: "x", origin: "manual", candidateId: null, revision: 1, status: "shared", createdAt: T0, updatedAt: T0 });
  return ctx;
}

const actor = (participantId: string): Actor => ({ participantId, meetingId: participantId === "par_x" ? "mtg_2" : "mtg_1", isOrganizer: participantId === "par_org" || participantId === "par_x" });
const ORG = actor("par_org");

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

const createCase = (ctx: Ctx, agendaId = "agd_1") =>
  (run(ctx, ORG, { type: "create-case", agendaId, scenario: "시안 확정, 배포 전", question: "완료인가?", rationale: null }) as { caseId: string }).caseId;

function openCase(ctx: Ctx, answerTargets: string[] | null = null, agendaId = "agd_1"): string {
  const caseId = createCase(ctx, agendaId);
  run(ctx, ORG, { type: "open-case", caseId, answerTargets });
  return caseId;
}

const answerCmd = (caseId: string, over: Partial<CommandOf<"answer-case">> = {}): CommandOf<"answer-case"> =>
  ({ type: "answer-case", caseId, stance: "answer", answer: "아니다", reason: "배포 전이라서", cardIds: [], ...over });

/** par_org·par_b 두 명이 답하고 공개된 사례. */
function revealedCase(ctx: Ctx): string {
  const caseId = openCase(ctx, ["par_org", "par_b"]);
  run(ctx, ORG, answerCmd(caseId, { cardIds: ["card_org1"] }));
  run(ctx, actor("par_b"), answerCmd(caseId, { answer: "그렇다" }));
  return caseId;
}

function candidate(ctx: Ctx, over: Partial<Divergence> = {}): string {
  const id = `div_c${list(ctx.db, "divergences").length + 1}`;
  insert(ctx.db, "divergences", {
    id, meetingId: "mtg_1", agendaId: "agd_1", caseIds: [], category: "constraint", summary: "성능 한도", participantIds: ["par_org", "par_b"],
    citations: [{ type: "card", id: "card_b1", revision: 1 }], route: "inform", inform: null, origin: "ai", aiRunId: null,
    status: "candidate", declineReason: null, mergedInto: null, evidenceChanged: false, createdAt: T0, triagedBy: null, triagedAt: null, ...over,
  });
  return id;
}

const triage = (divergenceId: string, over: Partial<CommandOf<"triage-divergence">>): CommandOf<"triage-divergence"> =>
  ({ type: "triage-divergence", divergenceId, action: "accept", category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null, ...over });

/** createRun이 스텁이면(아직 구현되지 않음) 성공 경로 테스트를 todo로 남긴다. */
function createRunReady(): boolean {
  const ctx = setup();
  try {
    run(ctx, ORG, { type: "generate-cases", agendaId: "agd_1" });
    return true;
  } catch (e) {
    return !(e instanceof Error && /아직 구현되지 않음/.test(e.message));
  }
}
const AI_TODO = createRunReady() ? false : "src/ai/jobs.ts createRun이 스텁";

// ── generate-cases ────────────────────────────────────────

test("generate-cases 거부: 다른 회의 안건, shared 카드 없는 안건, 여는 사람 아님", () => {
  const ctx = setup();
  rejects(() => run(ctx, ORG, { type: "generate-cases", agendaId: "agd_x" }), "not_found");
  rejects(() => run(ctx, ORG, { type: "generate-cases", agendaId: "agd_2" }), "invalid", /공유된 입장 카드가 없어/);
  rejects(() => run(ctx, actor("par_b"), { type: "generate-cases", agendaId: "agd_1" }), "forbidden");
});

test("generate-cases 거부: 이 안건에 입장 카드를 공유한 참석자가 1명뿐이면 AI를 부르지 않는다", () => {
  const ctx = setup();
  insert(ctx.db, "cards", { id: "card_org2", participantId: "par_org", meetingId: "mtg_1", agendaId: "agd_2", kind: "constraint", text: "card_org2 문장", origin: "manual", candidateId: null, revision: 1, status: "shared", createdAt: T0, updatedAt: T0 });
  rejects(() => run(ctx, ORG, { type: "generate-cases", agendaId: "agd_2" }), "invalid", /1명뿐/);
  assert.equal(list(ctx.db, "aiRuns").length, 0);
});

test("generate-cases 성공: runId를 돌려주고 커밋 뒤 AI 실행을 시작한다", { todo: AI_TODO }, () => {
  const started: string[] = [];
  const ctx = setup();
  ctx.ai = { start: (id) => { started.push(id); }, drain: async () => {} };
  const result = run(ctx, ORG, { type: "generate-cases", agendaId: "agd_1" }) as { runId: string };
  assert.ok(result.runId);
  assert.deepEqual(started, [result.runId]);
  assert.equal(get(ctx.db, "aiRuns", { id: result.runId })?.stage, "cases");
});

// ── create/update/delete ──────────────────────────────────

test("create-case: manual 초안, 판별력 있음, 빈 예측·대상", () => {
  const ctx = setup();
  const caseId = createCase(ctx);
  const c = get(ctx.db, "cases", { id: caseId })!;
  assert.equal(c.origin, "manual");
  assert.equal(c.status, "draft");
  assert.equal(c.revision, 1);
  assert.equal(c.discriminating, true);
  assert.deepEqual([c.predicted, c.answerTargets, c.missingAtReveal], [[], [], []]);
  assert.equal(c.rationale, "");
  assert.equal(events(ctx, "case.created")[0].privateTo, "par_org");
});

test("create-case 거부: 여는 사람 아님, 없는 안건", () => {
  const ctx = setup();
  rejects(() => run(ctx, actor("par_b"), { type: "create-case", agendaId: "agd_1", scenario: "s", question: "q", rationale: null }), "forbidden");
  rejects(() => run(ctx, ORG, { type: "create-case", agendaId: "agd_x", scenario: "s", question: "q", rationale: null }), "not_found");
});

test("update-case: revision+1, 다른 revision은 conflict, 열린 사례는 invalid", () => {
  const ctx = setup();
  const caseId = createCase(ctx);
  run(ctx, ORG, { type: "update-case", caseId, scenario: "새 상황", question: "새 질문", rationale: "판별", expectedRevision: 1 });
  const c = get(ctx.db, "cases", { id: caseId })!;
  assert.deepEqual([c.scenario, c.question, c.rationale, c.revision], ["새 상황", "새 질문", "판별", 2]);
  rejects(() => run(ctx, ORG, { type: "update-case", caseId, scenario: "x", question: "y", rationale: null, expectedRevision: 1 }), "conflict");
  run(ctx, ORG, { type: "open-case", caseId, answerTargets: null });
  rejects(() => run(ctx, ORG, { type: "update-case", caseId, scenario: "x", question: "y", rationale: null, expectedRevision: 2 }), "invalid");
});

test("delete-case: 초안만 지운다", () => {
  const ctx = setup();
  const draft = createCase(ctx);
  run(ctx, ORG, { type: "delete-case", caseId: draft });
  assert.equal(get(ctx.db, "cases", { id: draft }), null);
  const open = openCase(ctx);
  rejects(() => run(ctx, ORG, { type: "delete-case", caseId: open }), "invalid");
  rejects(() => run(ctx, actor("par_b"), { type: "delete-case", caseId: open }), "forbidden");
});

// ── open-case ─────────────────────────────────────────────

test("open-case: null이면 제출한 활성 참석자 전원(미제출·삭제 제외)", () => {
  const ctx = setup();
  ctx.db.prepare("UPDATE participants SET removedAt = ? WHERE id = 'par_c'").run(T0);
  const caseId = openCase(ctx, null);
  const c = get(ctx.db, "cases", { id: caseId })!;
  assert.equal(c.status, "open");
  assert.deepEqual(c.answerTargets, ["par_org", "par_b"]);
  assert.deepEqual(events(ctx, "case.opened")[0].payload, { answerTargets: ["par_org", "par_b"] });
});

test("open-case: 지정한 대상(중복 제거, 참석자 순서)", () => {
  const ctx = setup();
  const caseId = openCase(ctx, ["par_c", "par_b", "par_c"]);
  assert.deepEqual(get(ctx.db, "cases", { id: caseId })!.answerTargets, ["par_b", "par_c"]);
});

test("open-case 거부: 미제출자 지정, 1명, 제출자 2명 미만, 초안 아님", () => {
  const ctx = setup();
  const caseId = createCase(ctx);
  rejects(() => run(ctx, ORG, { type: "open-case", caseId, answerTargets: ["par_b", "par_d"] }), "invalid", /제출한 참석자 중에서만/);
  rejects(() => run(ctx, ORG, { type: "open-case", caseId, answerTargets: ["par_b"] }), "invalid", /2명 이상/);
  rejects(() => run(ctx, ORG, { type: "open-case", caseId, answerTargets: ["par_x", "par_b"] }), "invalid");
  ctx.db.prepare("UPDATE submissions SET submittedAt = NULL WHERE participantId IN ('par_b', 'par_c')").run();
  rejects(() => run(ctx, ORG, { type: "open-case", caseId, answerTargets: null }), "invalid", /사례를 열려면 입장을 제출한 사람이 2명 이상이어야 합니다/);

  const ctx2 = setup();
  const opened = openCase(ctx2);
  rejects(() => run(ctx2, ORG, { type: "open-case", caseId: opened, answerTargets: null }), "invalid");
});

// ── answer-case ───────────────────────────────────────────

test("answer-case: 답 저장, 다시 내면 revision+1, 공유 이벤트에는 내용이 없다", () => {
  const ctx = setup();
  const caseId = openCase(ctx);
  const first = run(ctx, actor("par_b"), answerCmd(caseId, { cardIds: ["card_b1", "card_b1"] })) as { answerId: string; revision: number; revealed: boolean };
  assert.deepEqual([first.revision, first.revealed], [1, false]);
  const again = run(ctx, actor("par_b"), answerCmd(caseId, { answer: "바꾼 답" })) as { answerId: string; revision: number };
  assert.equal(again.answerId, first.answerId);
  assert.equal(again.revision, 2);
  const a = get(ctx.db, "answers", { id: first.answerId })!;
  assert.deepEqual([a.answer, a.revision, a.cardIds], ["바꾼 답", 2, []]);
  for (const e of events(ctx, "case.answered")) assert.ok(!JSON.stringify(e).includes("바꾼 답"));
});

test("answer-case: 내 소관 아님은 답을 비워도 된다", () => {
  const ctx = setup();
  const caseId = openCase(ctx);
  run(ctx, actor("par_c"), answerCmd(caseId, { stance: "not-mine", answer: "", reason: "" }));
  assert.equal(get(ctx.db, "answers", { caseId, participantId: "par_c" })?.stance, "not-mine");
});

test("answer-case 거부: 대상 아님, 답·이유 비움, 남의 카드·draft 카드·다른 회의 카드, 열리지 않음", () => {
  const ctx = setup();
  const caseId = openCase(ctx, ["par_org", "par_b"]);
  rejects(() => run(ctx, actor("par_c"), answerCmd(caseId)), "forbidden");
  rejects(() => run(ctx, actor("par_b"), answerCmd(caseId, { reason: "" })), "invalid", /답과 이유/);
  rejects(() => run(ctx, actor("par_b"), answerCmd(caseId, { answer: "" })), "invalid");
  rejects(() => run(ctx, actor("par_b"), answerCmd(caseId, { cardIds: ["card_org1"] })), "invalid", /내가 공유한/);
  rejects(() => run(ctx, actor("par_b"), answerCmd(caseId, { cardIds: ["card_x"] })), "invalid");
  const draft = createCase(ctx);
  rejects(() => run(ctx, actor("par_b"), answerCmd(draft)), "invalid");
});

test("answer-case: 마지막 대상이 내면 같은 트랜잭션에서 자동 공개, 공개 뒤 수정 불가", () => {
  const ctx = setup();
  const caseId = openCase(ctx, ["par_org", "par_b"]);
  run(ctx, ORG, answerCmd(caseId));
  const last = run(ctx, actor("par_b"), answerCmd(caseId)) as { revealed: boolean };
  assert.equal(last.revealed, true);
  const c = get(ctx.db, "cases", { id: caseId })!;
  assert.equal(c.status, "revealed");
  assert.ok(c.revealedAt);
  assert.deepEqual(c.missingAtReveal, []);
  const ev = events(ctx, "case.revealed");
  assert.equal(ev.length, 1);
  assert.equal(ev[0].payload.forced, false);
  rejects(() => run(ctx, actor("par_b"), answerCmd(caseId, { answer: "고침" })), "invalid", /공개된 사례/);
});

test("answer-case: 대상 중 삭제된 참석자는 기다리지 않는다", () => {
  const ctx = setup();
  const caseId = openCase(ctx, ["par_org", "par_b", "par_c"]);
  ctx.db.prepare("UPDATE participants SET removedAt = ? WHERE id = 'par_c'").run(T0);
  run(ctx, ORG, answerCmd(caseId));
  run(ctx, actor("par_b"), answerCmd(caseId));
  assert.equal(get(ctx.db, "cases", { id: caseId })!.status, "revealed");
});

// ── reveal-case ───────────────────────────────────────────

test("reveal-case: force 없이 미제출자가 있으면 이름을 포함해 거부", () => {
  const ctx = setup();
  const caseId = openCase(ctx);
  run(ctx, ORG, answerCmd(caseId));
  rejects(() => run(ctx, ORG, { type: "reveal-case", caseId, force: false }), "invalid", /나, 다/);
  rejects(() => run(ctx, actor("par_b"), { type: "reveal-case", caseId, force: true }), "forbidden");
});

test("reveal-case: 강제 공개는 미제출자를 기록하고 이벤트에 남긴다", () => {
  const ctx = setup();
  const caseId = openCase(ctx);
  run(ctx, ORG, answerCmd(caseId));
  run(ctx, ORG, { type: "reveal-case", caseId, force: true });
  const c = get(ctx.db, "cases", { id: caseId })!;
  assert.equal(c.status, "revealed");
  assert.deepEqual(c.missingAtReveal, ["par_b", "par_c"]);
  const e = events(ctx, "case.revealed")[0];
  assert.equal(e.actorId, "par_org");
  assert.deepEqual(e.payload, { forced: true, missing: ["par_b", "par_c"], missingNames: ["나", "다"] });
  rejects(() => run(ctx, ORG, { type: "reveal-case", caseId, force: true }), "invalid");
});

// ── mark-case ─────────────────────────────────────────────

test("mark-case: revealed이고 accepted 분류 항목이 없을 때 aligned, null이면 해제", () => {
  const ctx = setup();
  const caseId = revealedCase(ctx);
  run(ctx, ORG, { type: "mark-case", caseId, outcome: "aligned" });
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, "aligned");
  run(ctx, ORG, { type: "mark-case", caseId, outcome: null });
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, null);
  assert.equal(events(ctx, "case.marked").length, 2);
});

test("mark-case 거부: 공개 전, accepted 분류 항목 연결됨(해제하면 diverged 유지), 여는 사람 아님", () => {
  const ctx = setup();
  const open = openCase(ctx);
  rejects(() => run(ctx, ORG, { type: "mark-case", caseId: open, outcome: "aligned" }), "invalid");
  const caseId = revealedCase(ctx);
  const div = candidate(ctx, { caseIds: [caseId] });
  run(ctx, ORG, triage(div, { inform: { fromId: "par_b", toIds: ["par_org"], what: "한도" } }));
  rejects(() => run(ctx, ORG, { type: "mark-case", caseId, outcome: "aligned" }), "invalid", /수락된 갈린 지점/);
  run(ctx, ORG, { type: "mark-case", caseId, outcome: null });
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, "diverged");
  rejects(() => run(ctx, actor("par_b"), { type: "mark-case", caseId, outcome: null }), "forbidden");
});

// ── run-comparison ────────────────────────────────────────

test("run-comparison 거부: 공개된 사례 없는 안건, 목적 카드 낸 사람 2명 미만, 여는 사람 아님", () => {
  const ctx = setup();
  rejects(() => run(ctx, ORG, { type: "run-comparison", agendaId: "agd_1" }), "invalid", /공개된 사례가 없어/);
  rejects(() => run(ctx, ORG, { type: "run-comparison", agendaId: "agd_x" }), "not_found");
  rejects(() => run(ctx, actor("par_b"), { type: "run-comparison", agendaId: null }), "forbidden");
  ctx.db.prepare("UPDATE cards SET status = 'withdrawn' WHERE id IN ('card_b0', 'card_c0')").run();
  rejects(() => run(ctx, ORG, { type: "run-comparison", agendaId: null }), "invalid", /2명 이상/);
});

test("run-comparison 성공: 안건 비교·목적 비교 모두 compare 실행을 만든다", { todo: AI_TODO }, () => {
  const started: string[] = [];
  const ctx = setup();
  ctx.ai = { start: (id) => { started.push(id); }, drain: async () => {} };
  revealedCase(ctx);
  const a = run(ctx, ORG, { type: "run-comparison", agendaId: "agd_1" }) as { runId: string };
  const b = run(ctx, ORG, { type: "run-comparison", agendaId: null }) as { runId: string };
  assert.deepEqual(started, [a.runId, b.runId]);
  assert.equal(get(ctx.db, "aiRuns", { id: a.runId })?.stage, "compare");
});

// ── triage-divergence ─────────────────────────────────────

const INFORM = { fromId: "par_b", toIds: ["par_org", "par_c"], what: "응답 한도 200ms" };

test("triage accept: 분류·경로·요지·전달 내용 덮어쓰기, triagedBy/At, 연결 사례 diverged", () => {
  const ctx = setup();
  const caseId = revealedCase(ctx);
  run(ctx, ORG, { type: "mark-case", caseId, outcome: "aligned" });
  const div = candidate(ctx, { caseIds: [caseId] });
  run(ctx, ORG, triage(div, { category: "priority", route: "inform", summary: "고친 요지", inform: INFORM }));
  const d = get(ctx.db, "divergences", { id: div })!;
  assert.deepEqual([d.status, d.category, d.route, d.summary, d.triagedBy], ["accepted", "priority", "inform", "고친 요지", "par_org"]);
  assert.deepEqual(d.inform, INFORM);
  assert.ok(d.triagedAt);
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, "diverged");
  assert.equal(events(ctx, "divergence.accepted").length, 1);
});

test("triage edit: 수락한 항목의 분류·요지만 고치고 상태·사례 outcome은 그대로, 후보는 고칠 수 없다", () => {
  const ctx = setup();
  const caseId = revealedCase(ctx);
  const div = candidate(ctx, { caseIds: [caseId], route: "decide", category: "priority" });
  rejects(() => run(ctx, ORG, triage(div, { action: "edit", summary: "x" })), "invalid", /수락한 항목만/);
  run(ctx, ORG, triage(div, {}));
  run(ctx, ORG, triage(div, { action: "edit", category: "term", summary: "용어가 다름" }));
  const d = get(ctx.db, "divergences", { id: div })!;
  assert.deepEqual([d.status, d.category, d.route, d.summary], ["accepted", "term", "decide", "용어가 다름"]);
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, "diverged");
  assert.equal(events(ctx, "divergence.edited").length, 1);
  rejects(() => run(ctx, actor("par_b"), triage(div, { action: "edit", summary: "y" })), "forbidden");
});

test("triage accept: 주지 않은 값은 후보 값을 쓰고, inform이 아니면 전달 내용을 비운다", () => {
  const ctx = setup();
  const div = candidate(ctx, { route: "decide", category: "priority", inform: INFORM });
  run(ctx, ORG, triage(div, {}));
  const d = get(ctx.db, "divergences", { id: div })!;
  assert.deepEqual([d.category, d.route, d.summary, d.inform], ["priority", "decide", "성능 한도", null]);
});

test("triage accept 거부: inform 경로인데 전달 내용 없음·참석자 아님·보내는 사람이 받는 사람, 이미 accepted, 여는 사람 아님", () => {
  const ctx = setup();
  const div = candidate(ctx);
  rejects(() => run(ctx, ORG, triage(div, {})), "invalid", /누가 누구에게/);
  rejects(() => run(ctx, ORG, triage(div, { inform: { ...INFORM, toIds: ["par_x"] } })), "invalid", /참석자여야/);
  rejects(() => run(ctx, ORG, triage(div, { inform: { ...INFORM, toIds: ["par_b"] } })), "invalid");
  rejects(() => run(ctx, actor("par_b"), triage(div, { inform: INFORM })), "forbidden");
  run(ctx, ORG, triage(div, { inform: INFORM }));
  rejects(() => run(ctx, ORG, triage(div, { inform: INFORM })), "invalid");
  rejects(() => run(ctx, ORG, triage("div_none", { inform: INFORM })), "not_found");
});

test("triage decline: 사유 필수, accepted에서 빠지면 사례 outcome 다시 계산", () => {
  const ctx = setup();
  const caseId = revealedCase(ctx);
  const div = candidate(ctx, { caseIds: [caseId] });
  rejects(() => run(ctx, ORG, triage(div, { action: "decline" })), "invalid", /사유/);
  run(ctx, ORG, triage(div, { inform: INFORM }));
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, "diverged");
  run(ctx, ORG, triage(div, { action: "decline", reason: "근거 부족" }));
  const d = get(ctx.db, "divergences", { id: div })!;
  assert.deepEqual([d.status, d.declineReason], ["declined", "근거 부족"]);
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, null);
  rejects(() => run(ctx, ORG, triage(div, { action: "decline", reason: "또" })), "invalid");
});

test("triage merge: 원본 merged+mergedInto, 대상에 사례·참석자·인용을 합친다", () => {
  const ctx = setup();
  const target = candidate(ctx, { participantIds: ["par_org"], caseIds: [] });
  const source = candidate(ctx, { participantIds: ["par_b", "par_org"], citations: [{ type: "card", id: "card_b1", revision: 1 }, { type: "card", id: "card_org1", revision: 1 }], caseIds: ["case_z"] });
  run(ctx, ORG, triage(source, { action: "merge", mergeInto: target }));
  const s = get(ctx.db, "divergences", { id: source })!;
  const t = get(ctx.db, "divergences", { id: target })!;
  assert.deepEqual([s.status, s.mergedInto], ["merged", target]);
  assert.deepEqual(t.participantIds, ["par_org", "par_b"]);
  assert.deepEqual(t.caseIds, ["case_z"]);
  assert.deepEqual(t.citations.map((c) => c.id), ["card_b1", "card_org1"]);
  assert.equal(t.status, "candidate");
});

test("triage merge 거부: 자기 자신, 대상 없음, 대상이 declined, 다른 회의 대상", () => {
  const ctx = setup();
  const a = candidate(ctx);
  const declined = candidate(ctx, { status: "declined" });
  const other = candidate(ctx, { meetingId: "mtg_2" });
  rejects(() => run(ctx, ORG, triage(a, { action: "merge", mergeInto: a })), "invalid", /자기 자신/);
  rejects(() => run(ctx, ORG, triage(a, { action: "merge" })), "invalid");
  rejects(() => run(ctx, ORG, triage(a, { action: "merge", mergeInto: declined })), "invalid");
  rejects(() => run(ctx, ORG, triage(a, { action: "merge", mergeInto: other })), "not_found");
});

test("triage snooze는 candidate만, reopen은 declined/snoozed/accepted → candidate", () => {
  const ctx = setup();
  const caseId = revealedCase(ctx);
  const div = candidate(ctx, { caseIds: [caseId] });
  run(ctx, ORG, triage(div, { action: "snooze" }));
  assert.equal(get(ctx.db, "divergences", { id: div })!.status, "snoozed");
  rejects(() => run(ctx, ORG, triage(div, { action: "snooze" })), "invalid");
  run(ctx, ORG, triage(div, { action: "reopen" }));
  assert.equal(get(ctx.db, "divergences", { id: div })!.status, "candidate");
  rejects(() => run(ctx, ORG, triage(div, { action: "reopen" })), "invalid");
  run(ctx, ORG, triage(div, { inform: INFORM }));
  run(ctx, ORG, triage(div, { action: "reopen" }));
  const d = get(ctx.db, "divergences", { id: div })!;
  assert.deepEqual([d.status, d.triagedBy], ["candidate", null]);
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, null);
});

// ── create-divergence ─────────────────────────────────────

const createDiv = (over: Partial<CommandOf<"create-divergence">> = {}): CommandOf<"create-divergence"> => ({
  type: "create-divergence", agendaId: "agd_1", caseIds: [], category: "priority", summary: "일정 대 부채", participantIds: ["par_org", "par_b"],
  citations: [{ type: "card", id: "card_b1", revision: 1 }], route: "decide", inform: null, ...over,
});

test("create-divergence: manual, 바로 accepted, 공개된 답 인용, 연결 사례 diverged", () => {
  const ctx = setup();
  const caseId = revealedCase(ctx);
  const ans = get(ctx.db, "answers", { caseId, participantId: "par_b" })!;
  const r = run(ctx, ORG, createDiv({ caseIds: [caseId], citations: [{ type: "card", id: "card_b1", revision: 1 }, { type: "answer", id: ans.id, revision: ans.revision }] })) as { divergenceId: string };
  const d = get(ctx.db, "divergences", { id: r.divergenceId })!;
  assert.deepEqual([d.origin, d.status, d.triagedBy], ["manual", "accepted", "par_org"]);
  assert.equal(d.citations.length, 2);
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, "diverged");
});

test("create-divergence: 응답된 바꿔 말하기를 인용할 수 있다", () => {
  const ctx = setup();
  insert(ctx.db, "paraphrases", { id: "para_1", meetingId: "mtg_1", cardId: "card_b1", cardRevision: 1, authorId: "par_org", text: "p", status: "rejected", reason: "아님", createdAt: T0, respondedAt: T0 });
  insert(ctx.db, "paraphrases", { id: "para_2", meetingId: "mtg_1", cardId: "card_b1", cardRevision: 1, authorId: "par_c", text: "p", status: "pending", reason: null, createdAt: T0, respondedAt: null });
  run(ctx, ORG, createDiv({ category: "term", citations: [{ type: "paraphrase", id: "para_1", revision: 1 }] }));
  rejects(() => run(ctx, ORG, createDiv({ citations: [{ type: "paraphrase", id: "para_2", revision: 1 }] })), "invalid");
});

test("create-divergence 거부: 인용 없음, 옛 revision, draft 카드, 다른 회의 카드, 공개 전 답, 공개 전 사례, 참석자 아님, inform 없음", () => {
  const ctx = setup();
  rejects(() => run(ctx, ORG, createDiv({ citations: [] })), "invalid", /1개 이상/);
  rejects(() => run(ctx, ORG, createDiv({ citations: [{ type: "card", id: "card_b1", revision: 2 }] })), "conflict");
  rejects(() => run(ctx, ORG, createDiv({ citations: [{ type: "card", id: "card_d1", revision: 1 }] })), "invalid");
  rejects(() => run(ctx, ORG, createDiv({ citations: [{ type: "card", id: "card_x", revision: 1 }] })), "invalid");
  const open = openCase(ctx);
  run(ctx, actor("par_b"), answerCmd(open));
  const hidden = get(ctx.db, "answers", { caseId: open, participantId: "par_b" })!;
  rejects(() => run(ctx, ORG, createDiv({ citations: [{ type: "answer", id: hidden.id, revision: 1 }] })), "invalid");
  rejects(() => run(ctx, ORG, createDiv({ caseIds: [open] })), "invalid", /공개된 사례/);
  rejects(() => run(ctx, ORG, createDiv({ participantIds: ["par_x"] })), "invalid");
  rejects(() => run(ctx, ORG, createDiv({ route: "inform" })), "invalid");
  rejects(() => run(ctx, actor("par_b"), createDiv()), "forbidden");
  assert.equal(list(ctx.db, "divergences").length, 0);
});

// ── 검토 발견 회귀 ─────────────────────────────────────────

/** agd_1의 draft 결정(결정권자 par_org)이 이 분류 항목들을 연결한다. */
function draftDecision(ctx: Ctx, divergenceIds: string[]): string {
  insert(ctx.db, "decisions", {
    id: "dec_1", meetingId: "mtg_1", agendaId: "agd_1", divergenceIds, ownerId: "par_org", statement: "결정", rationale: "이유",
    dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null, origin: "manual", aiRunId: null,
    revision: 1, status: "draft", evidenceChanged: false, approvedRevision: null, approvedAt: null, precedentId: null, createdAt: T0, updatedAt: T0,
  });
  return "dec_1";
}

test("#5 분류함 이벤트: 결과가 accepted가 아니면 여는 사람 전용, 기각 사유는 전용 이벤트에만, accepted에서 빠지면 공유 unaccepted", () => {
  const ctx = setup();
  const div = candidate(ctx);
  run(ctx, ORG, triage(div, { action: "snooze" }));
  run(ctx, ORG, triage(div, { action: "reopen" }));
  run(ctx, ORG, triage(div, { action: "decline", reason: "비밀 사유" }));
  for (const type of ["divergence.snoozed", "divergence.reopened", "divergence.declined"]) {
    const [e] = events(ctx, type);
    assert.equal(e.privateTo, "par_org", type);
  }
  assert.equal(events(ctx, "divergence.declined")[0].payload.reason, "비밀 사유");
  assert.equal(events(ctx, "divergence.unaccepted").length, 0, "accepted였던 적이 없으면 남기지 않는다");

  run(ctx, ORG, triage(div, { action: "reopen" }));
  run(ctx, ORG, triage(div, { inform: INFORM }));
  const accepted = events(ctx, "divergence.accepted")[0];
  assert.equal(accepted.privateTo, null, "accepted는 참석자가 보는 항목이라 공유");
  run(ctx, ORG, triage(div, { action: "decline", reason: "두 번째 비밀 사유" }));
  const unaccepted = events(ctx, "divergence.unaccepted");
  assert.equal(unaccepted.length, 1);
  assert.equal(unaccepted[0].privateTo, null);
  assert.ok(!JSON.stringify(unaccepted[0].payload).includes("비밀 사유"), "공유 이벤트에 사유 없음");
  const shared = list(ctx.db, "events", { targetId: div }).filter((e) => e.privateTo === null);
  assert.ok(shared.every((e) => !JSON.stringify(e.payload).includes("비밀 사유")), "공유 이벤트 어디에도 사유 없음");

  // accepted → merged·reopen도 공유 unaccepted를 남긴다.
  const a = candidate(ctx);
  const b = candidate(ctx);
  run(ctx, ORG, triage(a, { inform: INFORM }));
  run(ctx, ORG, triage(a, { action: "merge", mergeInto: b }));
  assert.equal(events(ctx, "divergence.merged").at(-1)!.privateTo, "par_org");
  assert.equal(events(ctx, "divergence.unaccepted").length, 2);
});

test("#13 다른 안건의 항목에는 병합할 수 없다", () => {
  const ctx = setup();
  const a = candidate(ctx, { agendaId: "agd_1" });
  const b = candidate(ctx, { agendaId: "agd_2" });
  const goal = candidate(ctx, { agendaId: null });
  rejects(() => run(ctx, ORG, triage(a, { action: "merge", mergeInto: b })), "invalid", /다른 안건/);
  rejects(() => run(ctx, ORG, triage(a, { action: "merge", mergeInto: goal })), "invalid", /다른 안건/);
  assert.equal(get(ctx.db, "divergences", { id: a })!.status, "candidate");
});

test("#12 merge: 원본 근거가 바뀌었으면 대상을 연결한 draft 결정도 evidenceChanged", () => {
  const ctx = setup();
  const target = candidate(ctx, { route: "decide" });
  run(ctx, ORG, triage(target, {}));
  const dec = draftDecision(ctx, [target]);
  const clean = candidate(ctx);
  run(ctx, ORG, triage(clean, { action: "merge", mergeInto: target }));
  assert.equal(get(ctx.db, "decisions", { id: dec })!.evidenceChanged, false, "근거가 그대로인 원본은 표시하지 않는다");
  const changed = candidate(ctx, { evidenceChanged: true });
  run(ctx, ORG, triage(changed, { action: "merge", mergeInto: target }));
  assert.equal(get(ctx.db, "divergences", { id: target })!.evidenceChanged, true);
  assert.equal(get(ctx.db, "decisions", { id: dec })!.evidenceChanged, true);
});

test("#15 triage edit: 내용이 바뀌면 그 항목을 연결한 draft 결정 evidenceChanged", () => {
  const ctx = setup();
  const div = candidate(ctx, { route: "decide", category: "priority" });
  run(ctx, ORG, triage(div, {}));
  const dec = draftDecision(ctx, [div]);
  run(ctx, ORG, triage(div, { action: "edit" })); // 아무것도 바꾸지 않음
  assert.equal(get(ctx.db, "decisions", { id: dec })!.evidenceChanged, false);
  run(ctx, ORG, triage(div, { action: "edit", summary: "고친 요지" }));
  assert.equal(get(ctx.db, "decisions", { id: dec })!.evidenceChanged, true);
});

test("#18 mark-case aligned: 그 사례에 candidate·snoozed·accepted 분류 항목이 있으면 거부, declined·merged뿐이면 허용", () => {
  const ctx = setup();
  const caseId = revealedCase(ctx);
  const div = candidate(ctx, { caseIds: [caseId] });
  rejects(() => run(ctx, ORG, { type: "mark-case", caseId, outcome: "aligned" }), "invalid", /분류하지 않았거나 보류한/);
  run(ctx, ORG, triage(div, { action: "snooze" }));
  rejects(() => run(ctx, ORG, { type: "mark-case", caseId, outcome: "aligned" }), "invalid", /분류하지 않았거나 보류한/);
  run(ctx, ORG, triage(div, { action: "reopen" }));
  run(ctx, ORG, triage(div, { action: "decline", reason: "근거 부족" }));
  run(ctx, ORG, { type: "mark-case", caseId, outcome: "aligned" });
  assert.equal(get(ctx.db, "cases", { id: caseId })!.outcome, "aligned");
  // 다른 사례의 후보는 막지 않는다.
  const other = revealedCase(ctx);
  candidate(ctx, { caseIds: [caseId] });
  run(ctx, ORG, { type: "mark-case", caseId: other, outcome: "aligned" });
});
