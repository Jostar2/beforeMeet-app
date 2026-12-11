import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { createAiRunner, createRun, buildInput, loadSharedSnapshot, promptFor, type RunRequest } from "@/ai/jobs";
import type { AiCallRequest, AiCallResult, AiTransport } from "@/ai/transport";
import type { Actor, Ctx } from "@/server/context";
import { transaction } from "@/server/db";
import { findMeetingByInviteCode, get, insert, list, update } from "@/server/repo";
import { getMeetingView } from "@/server/view";
import { setStageSettings } from "@/server/settings";
import { DomainError } from "@/domain/errors";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { AiCallError, AiOutputError } from "@/ai/transport";
import { AI_FAILURE_MESSAGES } from "@/ai/failure";
import { openDb, SCHEMA_VERSION } from "@/server/db";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 작업물·후보·근거·draft 카드·공개 전 답에 심는 표식. 공유 단계 입력에 나오면 누출이다.
const SECRET = {
  artifact: "SECRET_ARTIFACT_원문_7f3a",
  artifactName: "SECRET_NAME_9b1c.md",
  candidate: "SECRET_CANDIDATE_후보_4d2e",
  quote: "SECRET_QUOTE_인용_8a6f",
  draftCard: "SECRET_DRAFTCARD_초안_1c9d",
  sealedAnswer: "SECRET_SEALED_잠긴답_5e7b",
};

class Scripted implements AiTransport {
  calls: AiCallRequest[] = [];
  constructor(private readonly reply: (req: AiCallRequest) => unknown | Promise<unknown>) {}
  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    this.calls.push(req);
    const out = await this.reply(req);
    if (out instanceof Error) throw out;
    return { output: out, usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.01 }, model: req.model };
  }
}

const ORG: Actor = { participantId: "par_org", meetingId: "mtg_1", isOrganizer: true };
const BE: Actor = { participantId: "par_be", meetingId: "mtg_1", isOrganizer: false };
const PO: Actor = { participantId: "par_po", meetingId: "mtg_1", isOrganizer: false };

function seed(ctx: Ctx) {
  const at = "2026-11-01T00:00:00.000Z";
  const db = ctx.db;
  insert(db, "meetings", { id: "mtg_1", title: "결제 실패", scheduledAt: null, goal: "결제 실패 화면 합의", nonGoals: null, successCriteria: null, createdAt: at });
  const people: [string, string, boolean][] = [["par_org", "디자인", true], ["par_be", "백엔드", false], ["par_po", "PO", false]];
  people.forEach(([id, role, org], i) => {
    insert(db, "participants", { id, meetingId: "mtg_1", name: `사람${i}`, roleLabel: role, isOrganizer: org, tokenVersion: 1, createdAt: `2026-11-01T00:00:0${i}.000Z`, removedAt: null });
    insert(db, "submissions", { participantId: id, submittedAt: id === "par_po" ? null : at });
  });
  insert(db, "agenda", { id: "agd_1", meetingId: "mtg_1", position: 0, question: "끊기면 어떻게?", context: null, ownerId: "par_po", reversibility: "two-way" });
  insert(db, "agenda", { id: "agd_2", meetingId: "mtg_1", position: 1, question: "누가 정하나?", context: null, ownerId: null, reversibility: "unknown" });
  for (const [id, pid] of [["art_be", "par_be"], ["art_org", "par_org"]] as const) {
    const content = `첫 줄 ${pid}\n${SECRET.artifact}\n셋째 줄`;
    insert(db, "artifacts", { id, participantId: pid, kind: "doc", name: SECRET.artifactName, content, sha256: "x", lineCount: 3, createdAt: at, purgedAt: null });
  }
  insert(db, "candidates", { id: "cand_1", participantId: "par_be", agendaId: "agd_1", kind: "constraint", text: SECRET.candidate, evidence: [{ artifactId: "art_be", startLine: 2, endLine: 2, quote: SECRET.quote }], needsConfirmation: false, status: "included", aiRunId: "run_old", createdAt: at });
  const card = (id: string, pid: string, agendaId: string | null, kind: string, text: string, status: "shared" | "draft", revision = 1) =>
    insert(db, "cards", { id, participantId: pid, meetingId: "mtg_1", agendaId, kind: kind as never, text, origin: "manual", candidateId: id === "card_be1" ? "cand_1" : null, revision, status, createdAt: at, updatedAt: at });
  card("card_org1", "par_org", "agd_1", "requirement", "즉시 실패 화면", "shared");
  card("card_be1", "par_be", "agd_1", "constraint", "이중 결제 금지", "shared", 3);
  card("card_orgg", "par_org", null, "goal", "사용자가 헤매지 않게", "shared");
  card("card_beg", "par_be", null, "goal", "돈이 두 번 빠지지 않게", "shared");
  card("card_po1", "par_po", "agd_1", "priority", SECRET.draftCard, "draft");
  insert(db, "cases", { id: "case_rev", meetingId: "mtg_1", agendaId: "agd_1", scenario: "끊김 직후", question: "재시도 버튼?", rationale: "r", predicted: [], discriminating: true, origin: "ai", aiRunId: null, revision: 1, status: "revealed", outcome: null, answerTargets: ["par_org", "par_be"], revealedAt: at, missingAtReveal: [], createdAt: at });
  insert(db, "cases", { id: "case_open", meetingId: "mtg_1", agendaId: "agd_1", scenario: "열린 사례", question: "q", rationale: "r", predicted: [], discriminating: true, origin: "ai", aiRunId: null, revision: 1, status: "open", outcome: null, answerTargets: ["par_org", "par_be"], revealedAt: null, missingAtReveal: [], createdAt: at });
  insert(db, "answers", { id: "ans_org", caseId: "case_rev", participantId: "par_org", stance: "answer", answer: "예", reason: "빨리 알려야", cardIds: ["card_org1", "card_be1"], revision: 1, submittedAt: at });
  insert(db, "answers", { id: "ans_be", caseId: "case_rev", participantId: "par_be", stance: "answer", answer: "아니오", reason: "이중 결제", cardIds: ["card_be1"], revision: 2, submittedAt: at });
  insert(db, "answers", { id: "ans_sealed", caseId: "case_open", participantId: "par_be", stance: "answer", answer: SECRET.sealedAnswer, reason: SECRET.sealedAnswer, cardIds: [], revision: 1, submittedAt: at });
  insert(db, "paraphrases", { id: "para_1", meetingId: "mtg_1", cardId: "card_be1", cardRevision: 3, authorId: "par_org", text: "결제는 한 번만", status: "rejected", reason: "그 뜻이 아님", createdAt: at, respondedAt: at });
  insert(db, "divergences", { id: "div_1", meetingId: "mtg_1", agendaId: "agd_1", caseIds: ["case_rev"], category: "priority", summary: "속도 대 안전", participantIds: ["par_org", "par_be"], citations: [{ type: "card", id: "card_be1", revision: 3 }, { type: "answer", id: "ans_org", revision: 1 }], route: "decide", inform: null, origin: "manual", aiRunId: null, status: "accepted", declineReason: null, mergedInto: null, evidenceChanged: false, createdAt: at, triagedBy: "par_org", triagedAt: at });
}

function setup(reply: (req: AiCallRequest) => unknown | Promise<unknown>) {
  const transport = new Scripted(reply);
  let ctxRef: Ctx | null = null;
  const ai = createAiRunner({ getCtx: () => ctxRef!, transport });
  const ctx = makeTestCtx({ ai });
  ctxRef = ctx;
  seed(ctx);
  return { ctx, transport };
}

const run = (ctx: Ctx, actor: Actor, req: RunRequest) => transaction(ctx.db, () => createRun(ctx, actor, req));
const code = (c: string) => (e: unknown) => e instanceof DomainError && e.code === c;

const EXTRACT_OUT = { candidates: [
  { agendaId: "agd_1", kind: "constraint", text: "결제는 상태 확인 뒤에만", needsConfirmation: false, evidence: [{ artifactId: "art_be", startLine: 1, endLine: 1 }, { artifactId: "art_org", startLine: 1, endLine: 1 }] },
  { agendaId: null, kind: "question", text: "  결제는 상태 확인   뒤에만 ", needsConfirmation: false, evidence: [] }, // 같은 문장(정규화)
] };

test("extract 흐름: queued → succeeded, 후보 pending·privateTo 본인, 남의 작업물 근거는 버림", async () => {
  const { ctx, transport } = setup(() => EXTRACT_OUT);
  const runId = run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] });
  const queued = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(queued.status, "queued");
  assert.equal(queued.privateTo, "par_be");
  assert.equal(queued.model, "claude-sonnet-5-5");
  assert.equal(queued.effort, "low");
  assert.match(queued.inputHash, /^[0-9a-f]{64}$/);
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const done = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(done.status, "succeeded", done.error ?? "");
  assert.equal(done.created, 1);
  assert.equal(done.dropped, 1, "남의 작업물(art_org) 근거");
  assert.deepEqual(done.usage, { inputTokens: 100, outputTokens: 20, costUsd: 0.01 });
  assert.ok(done.finishedAt);
  assert.equal(done.staleInput, false);
  const cands = list(ctx.db, "candidates", { aiRunId: runId });
  assert.equal(cands.length, 1);
  assert.equal(cands[0].status, "pending");
  assert.equal(cands[0].participantId, "par_be");
  assert.deepEqual(cands[0].evidence, [{ artifactId: "art_be", startLine: 1, endLine: 1, quote: "첫 줄 par_be" }]);
  // 입력에는 본인 작업물만
  const sent = JSON.stringify(transport.calls[0]);
  assert.ok(sent.includes("첫 줄 par_be"));
  assert.ok(!sent.includes("첫 줄 par_org"), "남의 작업물이 입력에 들어감");
  const events = list(ctx.db, "events", { targetId: runId });
  assert.deepEqual(events.map((e) => e.type), ["ai.queued", "ai.succeeded"]);
  assert.ok(events.every((e) => e.privateTo === "par_be"));
  assert.equal(events[1].payload.skipped, 1);
  assert.equal(done.skipped, 1, "건너뛴 수를 aiRuns에도 저장한다");

  // 다시 돌리면 같은 문장은 만들지 않는다(제외한 후보도 마찬가지).
  update(ctx.db, "candidates", { id: cands[0].id }, { status: "excluded" });
  const again = run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] });
  ctx.ai.start(again);
  await ctx.ai.drain();
  assert.equal(get(ctx.db, "aiRuns", { id: again })!.created, 0);
});

test("extract: 남의 작업물·중복·없는 id는 거부", () => {
  const { ctx } = setup(() => EXTRACT_OUT);
  assert.throws(() => run(ctx, BE, { stage: "extract", artifactIds: ["art_org"] }), code("not_found"));
  assert.throws(() => run(ctx, BE, { stage: "extract", artifactIds: ["art_nope"] }), code("not_found"));
  assert.throws(() => run(ctx, BE, { stage: "extract", artifactIds: ["art_be", "art_be"] }), code("invalid"));
  assert.throws(() => run(ctx, BE, { stage: "extract", artifactIds: [] }), code("invalid"));
  assert.equal(list(ctx.db, "aiRuns").length, 0);
});

test("extract: 120,000자를 넘으면 invalid, 뺄 작업물 이름을 알려 준다", () => {
  const { ctx } = setup(() => EXTRACT_OUT);
  const at = "2026-11-01T00:00:00.000Z";
  insert(ctx.db, "artifacts", { id: "art_big", participantId: "par_be", kind: "code", name: "big.ts", content: "x".repeat(130_000), sha256: "x", lineCount: 1, createdAt: at, purgedAt: null });
  assert.throws(() => run(ctx, BE, { stage: "extract", artifactIds: ["art_be", "art_big"] }), (e: unknown) => {
    assert.ok(e instanceof DomainError && e.code === "invalid");
    assert.match(e.message, /120,000자/);
    assert.match(e.message, /big\.ts/);
    assert.doesNotMatch(e.message, /SECRET_NAME/, "필요 없는 작업물까지 빼라고 하지 않는다");
    return true;
  });
});

test("권한 경계: cases·compare·decision-draft 입력과 프롬프트에 작업물·후보·근거·draft 카드·잠긴(공개 전) 답이 없다", () => {
  const { ctx } = setup(() => null);
  const requests: RunRequest[] = [
    { stage: "cases", agendaId: "agd_1" },
    { stage: "compare", agendaId: "agd_1" },
    { stage: "compare", agendaId: null },
    { stage: "decision-draft", agendaId: "agd_1" },
  ];
  for (const r of requests) {
    const si = buildInput(ctx.db, "mtg_1", "par_be", r);
    const text = JSON.stringify(si) + JSON.stringify(promptFor(si));
    for (const [what, marker] of Object.entries(SECRET)) assert.ok(!text.includes(marker), `${r.stage}(${"agendaId" in r ? r.agendaId : ""}) 입력에 ${what}`);
    assert.ok(!text.includes("cand_1"), `${r.stage} 입력에 후보 id`);
    assert.ok(!text.includes("art_"), `${r.stage} 입력에 작업물 id`);
  }
  // 반대로 extract에는 본인 작업물이 들어간다(표식 검사가 실제로 동작하는지 확인).
  const ex = JSON.stringify(buildInput(ctx.db, "mtg_1", "par_be", { stage: "extract", artifactIds: ["art_be"] }));
  assert.ok(ex.includes(SECRET.artifact));
});

test("cases 흐름: 사례 draft(answerTargets [], missingAtReveal [], outcome null, origin ai), 입력은 그 안건 shared 카드", async () => {
  const { ctx, transport } = setup(() => ({ cases: [
    { scenario: "s1", question: "q1", rationale: "r1", distinctGroups: 2, predicted: [{ participantId: "par_org", answer: "예", cardIds: ["card_org1"] }, { participantId: "par_be", answer: "아니오", cardIds: ["card_be1"] }] },
    { scenario: "s2", question: "q2", rationale: "r2", distinctGroups: 1, predicted: [{ participantId: "par_po", answer: "?", cardIds: ["card_po1"] }, { participantId: "par_be", answer: "아니오", cardIds: ["card_be1"] }] },
  ] }));
  const runId = run(ctx, ORG, { stage: "cases", agendaId: "agd_1" });
  assert.equal(get(ctx.db, "aiRuns", { id: runId })!.privateTo, null);
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.status, "succeeded", r.error ?? "");
  assert.equal(r.model, "claude-sonnet-5-5");
  const cases = list(ctx.db, "cases", { aiRunId: runId });
  assert.equal(cases.length, 2);
  for (const c of cases) {
    assert.equal(c.status, "draft");
    assert.equal(c.origin, "ai");
    assert.deepEqual(c.answerTargets, []);
    assert.deepEqual(c.missingAtReveal, []);
    assert.equal(c.outcome, null);
    assert.equal(c.revision, 1);
  }
  assert.equal(cases[0].discriminating, true);
  assert.equal(cases[1].discriminating, false);
  assert.equal(r.dropped, 1, "draft 카드(par_po)는 입력에 없으므로 그 예상 답을 버림");
  const input = transport.calls[0].input as { participants: { id: string }[] };
  assert.deepEqual(input.participants.map((p) => p.id), ["par_org", "par_be"]);
  const ev = list(ctx.db, "events", { targetId: runId, type: "ai.succeeded" })[0];
  assert.equal(ev.privateTo, null);
  assert.equal(ev.payload.promptVersion, "cases-v4");
});

test("compare 흐름: Divergence candidate, evidenceChanged false, Ref는 현재 revision", async () => {
  const { ctx, transport } = setup(() => ({ divergences: [
    { category: "term", summary: "재시도의 뜻이 다름", participantIds: ["par_org", "par_be"], citationIds: ["card_be1", "ans_be", "ans_sealed"], caseIds: ["case_rev", "case_open"], route: "inform", inform: { fromId: "par_be", toIds: ["par_org"], what: "이중 결제 위험" } },
  ] }));
  const runId = run(ctx, ORG, { stage: "compare", agendaId: "agd_1" });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.status, "succeeded", r.error ?? "");
  assert.equal(r.effort, "high");
  const divs = list(ctx.db, "divergences", { aiRunId: runId });
  assert.equal(divs.length, 1);
  assert.equal(divs[0].status, "candidate");
  assert.equal(divs[0].origin, "ai");
  assert.equal(divs[0].evidenceChanged, false);
  assert.deepEqual(divs[0].citations, [{ type: "card", id: "card_be1", revision: 3 }, { type: "answer", id: "ans_be", revision: 2 }]);
  assert.deepEqual(divs[0].caseIds, ["case_rev"]);
  // par_org는 이 항목의 인용(card_be1, ans_be)에 자기 카드·답이 없어 빠진다.
  assert.deepEqual(divs[0].participantIds, ["par_be"]);
  assert.deepEqual(divs[0].inform, { fromId: "par_be", toIds: ["par_org"], what: "이중 결제 위험" });
  assert.equal(r.dropped, 3, "잠긴(공개 전) 답, 열린 사례, 근거 없는 참석자");
  const input = transport.calls[0].input as { cases: { id: string }[]; rejectedParaphrases: { id: string }[] };
  assert.deepEqual(input.cases.map((c) => c.id), ["case_rev"]);
  assert.deepEqual(input.rejectedParaphrases.map((p) => p.id), ["para_1"]);
});

/** 정렬은 안건 답변 제출자가 있어야 돈다(align-mode). 여는 사람·백엔드가 agd_1에 답변을 제출한 상태로 만든다. */
function submitAgendaResponses(ctx: Ctx) {
  const at = "2026-11-01T00:00:00.000Z";
  for (const pid of ["par_org", "par_be"]) {
    insert(ctx.db, "responses", { id: `rsp_${pid}`, meetingId: "mtg_1", agendaId: "agd_1", participantId: pid, thought: "t", blocker: null, state: "submitted", submittedAt: at, revision: 1, createdAt: at, updatedAt: at });
  }
}

test("align: 거절된 바꿔 말하기를 인용한 정렬 항목은 Ref revision 1로 저장되고 저장 즉시 evidenceChanged가 아니다", async () => {
  const { ctx } = setup(() => ({
    alignments: [
      { bucket: "decide", category: "term", summary: "한 번만 결제의 뜻이 다름", participantIds: ["par_org", "par_be"], citationIds: ["para_1", "card_be1"], route: "decide", inform: null },
    ],
    coverageNote: null,
  }));
  submitAgendaResponses(ctx);
  const runId = run(ctx, ORG, { stage: "align", agendaId: "agd_1", force: true });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.status, "succeeded", r.error ?? "");
  const alns = list(ctx.db, "alignments", { aiRunId: runId });
  assert.equal(alns.length, 1);
  assert.equal(alns[0].evidenceChanged, false, "실행 중 아무것도 바뀌지 않았으면 근거 변경이 아니다");
  // domain.md Ref: 바꿔 말하기는 고칠 수 없으므로 그 Ref의 revision은 항상 1이다.
  assert.deepEqual(alns[0].citations, [{ type: "paraphrase", id: "para_1", revision: 1 }, { type: "card", id: "card_be1", revision: 3 }]);
});

test("카드가 고쳐지면 옛 판에 대한 거절은 rejected로 남지만 compare·align 입력에서 빠지고, 현재 판에 대한 거절만 들어간다", () => {
  const { ctx } = setup(() => { throw new Error("호출하지 않는다"); });
  const at = "2026-11-01T00:00:00.000Z";
  // 현재 판(card_org1 rev 1)에 대한 거절
  insert(ctx.db, "paraphrases", { id: "para_2", meetingId: "mtg_1", cardId: "card_org1", cardRevision: 1, authorId: "par_be", text: "화면만 바로 띄우자는 뜻", status: "rejected", reason: "결제 상태도 알려야 함", createdAt: at, respondedAt: at });
  // card_be1을 rev 3 → 4로 고친다. para_1은 rev 3에 대한 거절이다.
  dispatch(ctx, BE, parseCommand({ type: "update-card", cardId: "card_be1", kind: "constraint", text: "이중 결제는 서버가 막는다", expectedRevision: 3 }));
  assert.equal(get(ctx.db, "cards", { id: "card_be1" })!.revision, 4);
  assert.equal(get(ctx.db, "paraphrases", { id: "para_1" })!.status, "rejected", "거절 이력은 그대로 둔다(domain.md 카드 수정: stale은 pending·confirmed만)");

  const compare = buildInput(ctx.db, "mtg_1", "par_org", { stage: "compare", agendaId: "agd_1" });
  assert.equal(compare.stage, "compare");
  if (compare.stage !== "compare") return;
  assert.deepEqual(compare.input.rejectedParaphrases.map((p) => p.id), ["para_2"]);

  const align = buildInput(ctx.db, "mtg_1", "par_org", { stage: "align", agendaId: "agd_1" });
  assert.equal(align.stage, "align");
  if (align.stage !== "align") return;
  const paraIds = align.input.participants.flatMap((p) => p.statements).filter((s) => s.type === "paraphrase").map((s) => s.id);
  assert.deepEqual(paraIds, ["para_2"]);
});

test("#10 align: 실행 중 바꿔 말하기의 대상 카드가 고쳐지면 그 바꿔 말하기를 인용한 항목은 evidenceChanged=true", async () => {
  let ctxRef: Ctx | null = null;
  const { ctx } = setup(() => {
    // 모델이 답하는 사이에 카드 소유자가 para_1의 대상 카드를 고쳤다(rev 3 → 4).
    update(ctxRef!.db, "cards", { id: "card_be1" }, { text: "바뀐 문장", revision: 4 });
    return {
      alignments: [
        { bucket: "decide", category: "term", summary: "바꿔 말하기 근거 항목", participantIds: ["par_org"], citationIds: ["para_1"], route: "decide", inform: null },
        { bucket: "decide", category: "priority", summary: "다른 카드 근거 항목", participantIds: ["par_org"], citationIds: ["card_org1"], route: "decide", inform: null },
      ],
      coverageNote: null,
    };
  });
  ctxRef = ctx;
  submitAgendaResponses(ctx);
  const runId = run(ctx, ORG, { stage: "align", agendaId: "agd_1", force: true });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.status, "succeeded", r.error ?? "");
  const bySummary = new Map(list(ctx.db, "alignments", { aiRunId: runId }).map((a) => [a.summary, a]));
  assert.equal(bySummary.get("바꿔 말하기 근거 항목")!.evidenceChanged, true);
  assert.equal(bySummary.get("다른 카드 근거 항목")!.evidenceChanged, false, "바뀌지 않은 근거만 인용한 항목은 그대로");
});

test("compare(목적): 목적 카드 2명 미만이면 invalid, 아니면 agendaId null 후보", async () => {
  const { ctx } = setup(() => ({ divergences: [{ category: "goal", summary: "목적 이해 차이", participantIds: ["par_org", "par_be"], citationIds: ["card_orgg", "card_beg"], caseIds: [], route: "clarify-goal", inform: null }] }));
  const runId = run(ctx, ORG, { stage: "compare", agendaId: null });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const div = list(ctx.db, "divergences", { aiRunId: runId })[0];
  assert.equal(div.agendaId, null);
  assert.equal(div.category, "goal");
  update(ctx.db, "cards", { id: "card_beg" }, { status: "withdrawn" });
  assert.throws(() => run(ctx, ORG, { stage: "compare", agendaId: null }), code("invalid"));
});

test("decision-draft 흐름: 결정권자만, draft origin ai-draft, 이미 결정이 있으면 실패", async () => {
  const { ctx } = setup(() => ({ statement: "상태 확인 화면을 둔다", rationale: "이중 결제 방지", dissent: "디자인은 즉시 실패를 원함", consequences: null, confirmation: null }));
  assert.throws(() => run(ctx, ORG, { stage: "decision-draft", agendaId: "agd_1" }), code("forbidden"));
  assert.throws(() => run(ctx, ORG, { stage: "decision-draft", agendaId: "agd_2" }), code("invalid"), "결정권자 없음");
  const runId = run(ctx, PO, { stage: "decision-draft", agendaId: "agd_1" });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.status, "succeeded", r.error ?? "");
  assert.equal(r.model, "claude-sonnet-5-5");
  const decs = list(ctx.db, "decisions", { agendaId: "agd_1" });
  assert.equal(decs.length, 1);
  assert.equal(decs[0].status, "draft");
  assert.equal(decs[0].origin, "ai-draft");
  assert.equal(decs[0].ownerId, "par_po");
  assert.deepEqual(decs[0].divergenceIds, ["div_1"]);
  assert.equal(decs[0].aiRunId, runId);
  assert.equal(decs[0].evidenceChanged, false);
  assert.throws(() => run(ctx, PO, { stage: "decision-draft", agendaId: "agd_1" }), code("invalid"), "결정이 있으면 실행 자체를 막는다");
});

test("decision-draft: 실행 중에 결정권자가 직접 초안을 만들면 AI 초안은 저장하지 않는다", async () => {
  let ctxRef: Ctx | null = null;
  const { ctx } = setup(() => {
    const at = "2026-11-01T00:00:00.000Z";
    insert(ctxRef!.db, "decisions", {
      id: "dec_manual", meetingId: "mtg_1", agendaId: "agd_1", divergenceIds: [], ownerId: "par_po", statement: "직접 쓴 결정", rationale: "이유",
      dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null, origin: "manual", aiRunId: null,
      revision: 1, status: "draft", evidenceChanged: false, approvedRevision: null, approvedAt: null, precedentId: null, createdAt: at, updatedAt: at,
    });
    return { statement: "상태 확인 화면을 둔다", rationale: "이중 결제 방지", dissent: null, consequences: null, confirmation: null };
  });
  ctxRef = ctx;
  const runId = run(ctx, PO, { stage: "decision-draft", agendaId: "agd_1" });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.status, "failed");
  assert.equal(r.error, "그 사이 같은 갈린 지점에 작성 중이거나 승인된 결정이 생겨 초안을 저장하지 않았습니다.");
  assert.deepEqual(list(ctx.db, "decisions", { agendaId: "agd_1" }).map((d) => d.id), ["dec_manual"]);
});

test("#25 같은 회의·단계·대상(extract는 행위자)의 queued/running 실행이 있으면 invalid", async () => {
  const { ctx } = setup(() => EXTRACT_OUT);
  const same = /같은 실행이 진행 중입니다/;
  const rejectsSame = (fn: () => unknown) => assert.throws(fn, (e: unknown) => code("invalid")(e) && same.test((e as Error).message));
  const ex = run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] });
  rejectsSame(() => run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] }));
  assert.ok(run(ctx, ORG, { stage: "extract", artifactIds: ["art_org"] }), "다른 사람의 extract는 따로");
  const cs = run(ctx, ORG, { stage: "cases", agendaId: "agd_1" });
  rejectsSame(() => run(ctx, ORG, { stage: "cases", agendaId: "agd_1" }));
  const goal = run(ctx, ORG, { stage: "compare", agendaId: null });
  rejectsSame(() => run(ctx, ORG, { stage: "compare", agendaId: null }));
  assert.equal(list(ctx.db, "aiRuns").length, 4);
  // 끝나면 다시 만들 수 있다.
  update(ctx.db, "aiRuns", { id: cs }, { status: "succeeded" });
  update(ctx.db, "aiRuns", { id: goal }, { status: "running" });
  assert.ok(run(ctx, ORG, { stage: "cases", agendaId: "agd_1" }));
  rejectsSame(() => run(ctx, ORG, { stage: "compare", agendaId: null }));
  update(ctx.db, "aiRuns", { id: ex }, { status: "failed" });
  assert.ok(run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] }));
});

test("#10 compare: 실행 중 인용 카드가 고쳐지면(카드 revision 불일치) 그 후보는 evidenceChanged=true", async () => {
  let ctxRef: Ctx | null = null;
  const { ctx } = setup(() => {
    // 모델이 답하는 사이에 카드 소유자가 카드를 고쳤다.
    update(ctxRef!.db, "cards", { id: "card_be1" }, { text: "바뀐 문장", revision: 4 });
    return { divergences: [
      { category: "constraint", summary: "카드 근거 항목", participantIds: ["par_be"], citationIds: ["card_be1"], caseIds: [], route: "decide", inform: null },
      { category: "priority", summary: "답 근거 항목", participantIds: ["par_org"], citationIds: ["ans_org"], caseIds: [], route: "decide", inform: null },
    ] };
  });
  ctxRef = ctx;
  const runId = run(ctx, ORG, { stage: "compare", agendaId: "agd_1" });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.status, "succeeded", r.error ?? "");
  const divs = list(ctx.db, "divergences", { aiRunId: runId }, "createdAt");
  const bySummary = new Map(divs.map((d) => [d.summary, d]));
  assert.equal(bySummary.get("카드 근거 항목")!.evidenceChanged, true);
  assert.deepEqual(bySummary.get("카드 근거 항목")!.citations, [{ type: "card", id: "card_be1", revision: 3 }]);
  assert.equal(bySummary.get("답 근거 항목")!.evidenceChanged, false, "바뀌지 않은 근거만 인용한 항목은 그대로");
});

test("#10 compare: 실행 중 인용 카드가 철회되거나 답 revision이 바뀌면 evidenceChanged=true", async () => {
  let ctxRef: Ctx | null = null;
  const { ctx } = setup(() => {
    update(ctxRef!.db, "cards", { id: "card_org1" }, { status: "withdrawn" });
    update(ctxRef!.db, "answers", { id: "ans_be" }, { revision: 3 });
    return { divergences: [
      { category: "constraint", summary: "철회 카드 항목", participantIds: ["par_org"], citationIds: ["card_org1"], caseIds: [], route: "decide", inform: null },
      { category: "priority", summary: "바뀐 답 항목", participantIds: ["par_be"], citationIds: ["ans_be"], caseIds: [], route: "decide", inform: null },
    ] };
  });
  ctxRef = ctx;
  const runId = run(ctx, ORG, { stage: "compare", agendaId: "agd_1" });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const divs = list(ctx.db, "divergences", { aiRunId: runId });
  assert.equal(divs.length, 2);
  assert.ok(divs.every((d) => d.evidenceChanged), JSON.stringify(divs.map((d) => [d.summary, d.evidenceChanged])));
});

test("#11 decision-draft: 실행 중 입력이 바뀌었거나(staleInput) 연결 분류 항목의 근거가 바뀌었으면 결정 evidenceChanged=true", async () => {
  // (가) 연결한 분류 항목이 이미 evidenceChanged
  {
    const { ctx } = setup(() => ({ statement: "상태 확인 화면을 둔다", rationale: "이중 결제 방지", dissent: null, consequences: null, confirmation: null }));
    update(ctx.db, "divergences", { id: "div_1" }, { evidenceChanged: true });
    const runId = run(ctx, PO, { stage: "decision-draft", agendaId: "agd_1" });
    ctx.ai.start(runId);
    await ctx.ai.drain();
    assert.equal(get(ctx.db, "aiRuns", { id: runId })!.status, "succeeded");
    assert.equal(list(ctx.db, "decisions", { aiRunId: runId })[0].evidenceChanged, true);
  }
  // (나) 실행 중 인용 카드가 바뀌어 staleInput
  {
    let ctxRef: Ctx | null = null;
    const { ctx } = setup(() => {
      update(ctxRef!.db, "cards", { id: "card_be1" }, { text: "바뀐 문장", revision: 4 });
      return { statement: "상태 확인 화면을 둔다", rationale: "이중 결제 방지", dissent: null, consequences: null, confirmation: null };
    });
    ctxRef = ctx;
    const runId = run(ctx, PO, { stage: "decision-draft", agendaId: "agd_1" });
    ctx.ai.start(runId);
    await ctx.ai.drain();
    const r = get(ctx.db, "aiRuns", { id: runId })!;
    assert.equal(r.staleInput, true);
    assert.equal(list(ctx.db, "decisions", { aiRunId: runId })[0].evidenceChanged, true);
  }
});

test("#6 공유 실행 실패: aiRuns.error·이벤트에 제공사 본문·원응답을 넣지 않고 분류 문장만", async () => {
  const LEAK = "LEAK_제공사본문_원응답_3c1d";
  const cases: [string, Error | unknown, RegExp][] = [
    ["http", new AiCallError(`OpenAI API가 HTTP 500로 응답했습니다: ${LEAK}`, "http", 500), /^AI 서비스가 일시적으로 요청을 처리하지 못했습니다\(HTTP 500\)/],
    ["timeout", new AiCallError("모델 응답이 540초 안에 끝나지 않았습니다.", "timeout"), /^AI 응답이 제한 시간 안에 오지 않았습니다/],
    ["stream", new AiOutputError("모델 응답 스트림이 12초 뒤 끊겼습니다.", null, "stream"), /^AI 응답이 중간에 끊겼습니다/],
    ["format", { divergences: [{ category: "nope", summary: LEAK }] }, /^AI 응답 형식이 맞지 않아/],
    ["json", new AiOutputError(`모델 응답이 JSON이 아닙니다: ${LEAK}`), /^AI 응답 형식이 맞지 않아/],
  ];
  for (const [what, reply, expected] of cases) {
    const { ctx } = setup(() => reply);
    const runId = run(ctx, ORG, { stage: "compare", agendaId: "agd_1" });
    const original = console.error;
    const logged: string[] = [];
    console.error = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
    try {
      ctx.ai.start(runId);
      await ctx.ai.drain();
    } finally {
      console.error = original;
    }
    const r = get(ctx.db, "aiRuns", { id: runId })!;
    assert.equal(r.status, "failed", what);
    assert.match(r.error ?? "", expected, what);
    assert.ok(!(r.error ?? "").includes(LEAK), `${what}: aiRuns.error에 원문`);
    const ev = list(ctx.db, "events", { targetId: runId, type: "ai.failed" })[0];
    assert.equal(ev.privateTo, null);
    assert.ok(!JSON.stringify(ev.payload).includes(LEAK), `${what}: 이벤트에 원문`);
    assert.equal(ev.payload.error, r.error);
    // 서버 로그에는 종류·상태 코드만 남기고 제공사 본문·원응답은 남기지 않는다.
    assert.ok(logged.some((l) => l.includes(`${runId} compare 실패(`)), `${what}: 실패 종류는 서버 콘솔에`);
    if (what === "http") assert.ok(logged.some((l) => l.includes("실패(http HTTP 500)")), "상태 코드는 서버 콘솔에");
    assert.ok(!logged.some((l) => l.includes(LEAK)), `${what}: 서버 콘솔에 원문`);
  }
  // 본인 전용(extract) 실행도 제공사 본문을 화면 문장에 넣지 않고 같은 분류 문장을 쓴다.
  const { ctx } = setup(() => new AiCallError(`OpenAI API가 HTTP 500로 응답했습니다: ${LEAK}`, "http", 500));
  const runId = run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.privateTo, "par_be");
  assert.ok(!(r.error ?? "").includes(LEAK));
  assert.equal(r.error, AI_FAILURE_MESSAGES.busy(500));
});

test("#28 DB 스키마 1 → 최신: aiRuns.skipped 열을 기본값 0으로 더하고, 새 DB는 처음부터 최신", () => {
  assert.equal(SCHEMA_VERSION, 11);
  const fresh = openDb(":memory:");
  assert.equal((fresh.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 11);
  const freshCols = (fresh.prepare("PRAGMA table_info(aiRuns)").all() as { name: string }[]).map((c) => c.name);
  assert.ok(freshCols.includes("skipped"));

  const path = join(mkdtempSync(join(tmpdir(), "bm-mig-")), "v1.sqlite");
  const v1 = new DatabaseSync(path);
  v1.exec(`CREATE TABLE aiRuns (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, stage TEXT NOT NULL, targetId TEXT, model TEXT NOT NULL, effort TEXT NOT NULL, status TEXT NOT NULL, error TEXT, actorId TEXT NOT NULL, privateTo TEXT, inputHash TEXT NOT NULL, request TEXT NOT NULL, staleInput INTEGER NOT NULL, created INTEGER NOT NULL, dropped INTEGER NOT NULL, usage TEXT, startedAt TEXT NOT NULL, finishedAt TEXT);
    INSERT INTO aiRuns VALUES ('run_v1', 'mtg_1', 'cases', 'agd_1', 'm', 'low', 'succeeded', NULL, 'par_1', NULL, 'h', '{}', 0, 2, 0, NULL, '2026-11-01T00:00:00.000Z', NULL);
    PRAGMA user_version = 1;`);
  v1.close();
  const db = openDb(path);
  assert.equal((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 11);
  const row = get(db, "aiRuns", { id: "run_v1" })!;
  assert.equal(row.skipped, 0);
  assert.equal(row.created, 2);
  db.close();
  // 다시 열어도 그대로(마이그레이션을 두 번 하지 않는다).
  const again = openDb(path);
  assert.equal(get(again, "aiRuns", { id: "run_v1" })!.skipped, 0);
  again.close();
});

test("DB 스키마 2인데 aiRuns.request가 없는 개발 DB(버전 1 중간에 만든 것)도 열면 고쳐지고 AI 실행 행을 쓸 수 있다", () => {
  const path = join(mkdtempSync(join(tmpdir(), "bm-mig-")), "v2-norequest.sqlite");
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE aiRuns (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, stage TEXT NOT NULL, targetId TEXT, model TEXT NOT NULL, effort TEXT NOT NULL, status TEXT NOT NULL, error TEXT, actorId TEXT NOT NULL, privateTo TEXT, inputHash TEXT NOT NULL, staleInput INTEGER NOT NULL, created INTEGER NOT NULL, dropped INTEGER NOT NULL, usage TEXT, startedAt TEXT NOT NULL, finishedAt TEXT, skipped INTEGER NOT NULL DEFAULT 0);
    INSERT INTO aiRuns VALUES ('run_old', 'mtg_1', 'cases', 'agd_1', 'm', 'low', 'succeeded', NULL, 'par_1', NULL, 'h', 0, 1, 0, NULL, '2026-11-01T00:00:00.000Z', NULL, 0);
    PRAGMA user_version = 2;`);
  old.close();
  const db = openDb(path);
  assert.equal((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 11);
  assert.deepEqual(get(db, "aiRuns", { id: "run_old" })!.request, {});
  insert(db, "aiRuns", { ...get(db, "aiRuns", { id: "run_old" })!, id: "run_new", request: { stage: "extract", artifactIds: ["art_1"] } });
  assert.deepEqual(get(db, "aiRuns", { id: "run_new" })!.request, { stage: "extract", artifactIds: ["art_1"] });
  db.close();
});

test("DB 스키마 3 → 4: meetings에 수집 창·정렬 상태 열을 더하고 수집 테이블 네 개를 만든다", () => {
  const path = join(mkdtempSync(join(tmpdir(), "bm-mig-")), "v3.sqlite");
  const v3 = new DatabaseSync(path);
  v3.exec(`CREATE TABLE meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, scheduledAt TEXT, goal TEXT, nonGoals TEXT, successCriteria TEXT, createdAt TEXT NOT NULL);
    INSERT INTO meetings VALUES ('mtg_old', '옛 회의', NULL, NULL, NULL, NULL, '2026-11-01T00:00:00.000Z');
    PRAGMA user_version = 3;`);
  v3.close();

  const db = openDb(path);
  assert.equal((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 11);
  const cols = (db.prepare("PRAGMA table_info(meetings)").all() as { name: string }[]).map((c) => c.name);
  assert.ok(cols.includes("collectionOpensAt") && cols.includes("collectionClosesAt") && cols.includes("alignState"));
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
  for (const t of ["responses", "pastes", "summaries", "alignments", "briefViews"]) assert.ok(tables.includes(t), t);
  // 기존 행은 기본값 'manual'을 받는다.
  assert.equal(get(db, "meetings", { id: "mtg_old" })!.alignState, "manual");
  assert.equal(get(db, "meetings", { id: "mtg_old" })!.title, "옛 회의");
  db.close();

  // 다시 열어도 그대로.
  const again = openDb(path);
  assert.equal(get(again, "meetings", { id: "mtg_old" })!.alignState, "manual");
  again.close();
});

test("DB 스키마 8(제출 기록은 있는데 purgedAt 열이 없다)을 열면, 이미 제출한 참석자의 작업물 원문을 백필 파기한다", () => {
  const path = join(mkdtempSync(join(tmpdir(), "bm-mig-")), "v8.sqlite");
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE artifacts (id TEXT PRIMARY KEY, participantId TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL, sha256 TEXT NOT NULL, lineCount INTEGER NOT NULL, createdAt TEXT NOT NULL);
    CREATE TABLE submissions (participantId TEXT PRIMARY KEY, submittedAt TEXT);
    INSERT INTO artifacts VALUES ('art_done', 'par_1', 'doc', 'notes.md', '제출한_회의_원문_9c1f', 'h', 1, '2026-11-01T00:00:00.000Z');
    INSERT INTO artifacts VALUES ('art_open', 'par_2', 'doc', 'draft.md', '아직_제출_전_원문_4b7e', 'h', 1, '2026-11-01T00:00:00.000Z');
    INSERT INTO submissions VALUES ('par_1', '2026-11-02T00:00:00.000Z');
    PRAGMA user_version = 8;`);
  old.close();
  const db = openDb(path);
  assert.equal((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 11);
  const done = get(db, "artifacts", { id: "art_done" })!;
  assert.equal(done.content, "", "이미 제출한 회의의 원문은 마이그레이션에서 지운다");
  assert.equal(done.purgedAt, "2026-11-02T00:00:00.000Z");
  const open = get(db, "artifacts", { id: "art_open" })!;
  assert.equal(open.content, "아직_제출_전_원문_4b7e", "제출 전 참석자의 원문은 그대로 둔다");
  assert.equal(open.purgedAt, null);
  db.close();
});

test("DB 스키마 9 → 10: 제출을 마친 참석자에게 남은 붙여넣기 원문을 파기한다. 다시 열어도 바뀌지 않는다", () => {
  // 9까지는 일괄 제출(submit-stance)이나 모든 안건 제출 뒤에도 add-paste가 열려 있어 파기되지 않은 원문이 남을 수 있었다.
  const LEFT = "제출_뒤_붙인_원문_e51d";
  const OPEN = "제출_전_원문_7a20";
  const NOSUB = "제출_행_없는_원문_3c88";
  const dir = mkdtempSync(join(tmpdir(), "bm-mig-"));
  const path = join(dir, "v9.sqlite");
  try {
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE submissions (participantId TEXT PRIMARY KEY, submittedAt TEXT);
      CREATE TABLE pastes (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, agendaId TEXT NOT NULL, participantId TEXT NOT NULL, label TEXT NOT NULL, content TEXT, purgedAt TEXT, charCount INTEGER NOT NULL, createdAt TEXT NOT NULL);
      INSERT INTO submissions VALUES ('par_done', '2026-11-02T00:00:00.000Z');
      INSERT INTO submissions VALUES ('par_open', NULL);
      INSERT INTO pastes VALUES ('paste_left', 'mtg_1', 'agd_1', 'par_done', '늦은 자료', '${LEFT}', NULL, 10, '2026-11-03T00:00:00.000Z');
      INSERT INTO pastes VALUES ('paste_purged', 'mtg_1', 'agd_2', 'par_done', '지운 자료', NULL, '2026-11-02T00:00:00.000Z', 5, '2026-11-01T00:00:00.000Z');
      INSERT INTO pastes VALUES ('paste_open', 'mtg_1', 'agd_1', 'par_open', '제출 전 자료', '${OPEN}', NULL, 9, '2026-11-03T00:00:00.000Z');
      INSERT INTO pastes VALUES ('paste_nosub', 'mtg_1', 'agd_1', 'par_none', '제출 행 없음', '${NOSUB}', NULL, 9, '2026-11-03T00:00:00.000Z');
      PRAGMA user_version = 9;`);
    old.close();

    const db = openDb(path);
    assert.equal((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 11);
    const left = get(db, "pastes", { id: "paste_left" })!;
    assert.equal(left.content, null, "제출을 마친 참석자의 남은 원문은 지운다");
    assert.ok(left.purgedAt && left.purgedAt >= left.createdAt, `지운 시각은 붙인 시각 뒤다: ${left.purgedAt}`);
    assert.deepEqual([left.label, left.charCount], ["늦은 자료", 10], "무엇을 붙였는지(이름·길이)는 남는다");
    assert.equal(get(db, "pastes", { id: "paste_purged" })!.purgedAt, "2026-11-02T00:00:00.000Z", "이미 지운 행의 시각은 그대로");
    assert.deepEqual([get(db, "pastes", { id: "paste_open" })!.content, get(db, "pastes", { id: "paste_open" })!.purgedAt], [OPEN, null], "제출 전 참석자는 그대로");
    assert.equal(get(db, "pastes", { id: "paste_nosub" })!.content, NOSUB, "제출 기록이 없는 참석자는 그대로");
    db.close();
    // 마이그레이션 뒤 VACUUM으로 디스크에서도 원문 바이트가 없다.
    const hits = readdirSync(dir).filter((f) => readFileSync(join(dir, f)).includes(LEFT));
    assert.deepEqual(hits, [], `지운 원문이 남은 파일: ${hits.join(", ")}`);

    // 멱등: 다시 열어도 지운 시각·남긴 원문이 바뀌지 않는다.
    const again = openDb(path);
    assert.equal(get(again, "pastes", { id: "paste_left" })!.purgedAt, left.purgedAt);
    assert.equal(get(again, "pastes", { id: "paste_open" })!.content, OPEN);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("DB 스키마 10 → 11: 초대코드·GitHub 컬럼, 유니크 인덱스, findMeetingByInviteCode, view 초대코드 비노출 검증", () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-mig-v11-"));
  const path = join(dir, "v10.sqlite");
  try {
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, scheduledAt TEXT, goal TEXT, nonGoals TEXT, successCriteria TEXT, collectionOpensAt TEXT, collectionClosesAt TEXT, alignState TEXT NOT NULL DEFAULT 'manual', collectNotifiedAt TEXT, reminderNotifiedAt TEXT, createdAt TEXT NOT NULL);
      INSERT INTO meetings VALUES ('mtg_v10', '기존 회의', NULL, NULL, NULL, NULL, NULL, NULL, 'manual', NULL, NULL, '2026-12-01T00:00:00.000Z');
      PRAGMA user_version = 10;`);
    old.close();

    const db = openDb(path);
    assert.equal((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 11);
    const cols = (db.prepare("PRAGMA table_info(meetings)").all() as { name: string }[]).map((c) => c.name);
    for (const col of ["inviteCode", "inviteOpen", "githubRepo", "githubBaseBranch", "githubDocsPath"]) {
      assert.ok(cols.includes(col), col);
    }
    const migrated = get(db, "meetings", { id: "mtg_v10" })!;
    assert.equal(migrated.inviteCode, null);
    assert.equal(migrated.inviteOpen, true);
    assert.equal(migrated.githubRepo, null);
    assert.equal(migrated.githubBaseBranch, null);
    assert.equal(migrated.githubDocsPath, null);

    // optional 5필드를 생략한 insert도 기본값으로 저장·반환된다.
    const inserted = insert(db, "meetings", {
      id: "mtg_def", title: "기본 회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: "2026-12-02T00:00:00.000Z",
    });
    assert.equal(inserted.inviteCode, null);
    assert.equal(inserted.inviteOpen, true);
    assert.equal(inserted.githubRepo, null);

    // inviteCode가 null인 행은 여러 개 허용하고, 값이 있는 행은 중복을 막는다.
    update(db, "meetings", { id: "mtg_v10" }, { inviteCode: "BM-ABC234", inviteOpen: false, githubRepo: "Jostar2/beforeMeet", githubBaseBranch: "main", githubDocsPath: "docs/decisions" });
    assert.equal(findMeetingByInviteCode(db, "bm-abc234")?.id, "mtg_v10");
    assert.equal(findMeetingByInviteCode(db, "BM-ABC234")?.inviteOpen, false);
    assert.equal(findMeetingByInviteCode(db, "   "), null);
    assert.throws(() => insert(db, "meetings", {
      id: "mtg_dup", title: "중복 코드", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, inviteCode: "BM-ABC234", createdAt: "2026-12-03T00:00:00.000Z",
    }));
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // getMeetingView: 여는 사람만 inviteCode를 보고 일반 참석자는 null
  const ctx = makeTestCtx();
  insert(ctx.db, "meetings", {
    id: "mtg_view_inv", title: "초대 테스트", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null,
    inviteCode: "BM-XYZ789", inviteOpen: true, githubRepo: "org/repo", githubBaseBranch: "main", githubDocsPath: "docs/decisions",
    createdAt: ctx.now(),
  });
  insert(ctx.db, "participants", { id: "par_org", meetingId: "mtg_view_inv", name: "여는사람", roleLabel: "PM", isOrganizer: true, tokenVersion: 1, createdAt: ctx.now(), removedAt: null });
  insert(ctx.db, "participants", { id: "par_mem", meetingId: "mtg_view_inv", name: "참석자", roleLabel: "개발", isOrganizer: false, tokenVersion: 1, createdAt: ctx.now(), removedAt: null });

  const orgView = getMeetingView(ctx, { meetingId: "mtg_view_inv", participantId: "par_org", isOrganizer: true });
  const memView = getMeetingView(ctx, { meetingId: "mtg_view_inv", participantId: "par_mem", isOrganizer: false });
  assert.equal(orgView.meeting.inviteCode, "BM-XYZ789");
  assert.equal(memView.meeting.inviteCode, null);
  assert.equal(orgView.meeting.inviteOpen, true);
  assert.equal(memView.meeting.githubRepo, "org/repo");
  assert.equal(memView.meeting.githubBaseBranch, "main");
  assert.equal(memView.meeting.githubDocsPath, "docs/decisions");
});

test("실패는 aiRuns에 오류 문장과 사용량으로 남고 throw하지 않는다", async () => {
  const { ctx } = setup(() => ({ nope: true }));
  const runId = run(ctx, ORG, { stage: "cases", agendaId: "agd_1" });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.status, "failed");
  assert.equal(r.error, AI_FAILURE_MESSAGES.format);
  assert.deepEqual(r.usage, { inputTokens: 200, outputTokens: 40, costUsd: 0.02 });
  assert.ok(r.finishedAt);
  assert.equal(list(ctx.db, "cases", { aiRunId: runId }).length, 0);
  assert.equal(list(ctx.db, "events", { targetId: runId, type: "ai.failed" }).length, 1);
});

test("실행 중 입력이 바뀌면 결과는 저장하고 staleInput=true", async () => {
  let ctxRef: Ctx | null = null;
  const { ctx } = setup(() => {
    update(ctxRef!.db, "cards", { id: "card_be1" }, { text: "바뀐 문장", revision: 4 });
    return { divergences: [{ category: "constraint", summary: "제약 요지", participantIds: ["par_be"], citationIds: ["card_be1"], caseIds: [], route: "inform", inform: null }] };
  });
  ctxRef = ctx;
  const runId = run(ctx, ORG, { stage: "compare", agendaId: "agd_1" });
  ctx.ai.start(runId);
  await ctx.ai.drain();
  const r = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(r.status, "succeeded", r.error ?? "");
  assert.equal(r.staleInput, true);
  const divs = list(ctx.db, "divergences", { aiRunId: runId });
  assert.equal(divs.length, 1);
  assert.equal(divs[0].route, "decide", "inform 경로인데 전달 내용이 없으면 결정 경로로 바꾼다");
  assert.equal(divs[0].inform, null);
  assert.equal(divs[0].evidenceChanged, true, "실행 중 인용 카드가 바뀌었다");
});

test("호출 한도: 참석자당 최근 1시간 30회, 회의당 queued/running 4개 → rate_limited", () => {
  const { ctx } = setup(() => null);
  const base = { meetingId: "mtg_1", stage: "extract" as const, targetId: null, model: "m", effort: "low" as const, error: null, privateTo: null, inputHash: "h", request: {}, staleInput: false, created: 0, dropped: 0, skipped: 0, inputChars: 0, usage: null, finishedAt: null };
  for (let i = 0; i < 30; i++) insert(ctx.db, "aiRuns", { ...base, id: `run_h${i}`, actorId: "par_be", status: "succeeded", startedAt: "2026-11-01T00:00:00.500Z" });
  insert(ctx.db, "aiRuns", { ...base, id: "run_old", actorId: "par_org", status: "succeeded", startedAt: "2026-10-31T22:00:00.000Z" });
  assert.throws(() => run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] }), code("rate_limited"));
  // 1시간이 지난 기록은 세지 않는다.
  for (let i = 0; i < 29; i++) insert(ctx.db, "aiRuns", { ...base, id: `run_o${i}`, actorId: "par_org", status: "succeeded", startedAt: "2026-10-31T22:00:00.000Z" });
  const ok = run(ctx, ORG, { stage: "extract", artifactIds: ["art_org"] });
  assert.ok(ok);
  // 회의당 동시 4개(방금 만든 queued 1개 + 3개). 동시 실행은 시작한 지 20분이 안 된 행만 센다.
  for (let i = 0; i < 3; i++) insert(ctx.db, "aiRuns", { ...base, id: `run_q${i}`, actorId: "par_po", status: i ? "queued" : "running", startedAt: "2026-11-01T00:00:00.700Z" });
  assert.throws(() => run(ctx, ORG, { stage: "cases", agendaId: "agd_1" }), (e: unknown) => code("rate_limited")(e) && /동시에/.test((e as Error).message));
});

test("#20 비용 한도: 회의당 최근 1시간 120회, 서버 전체 최근 1시간 400회", () => {
  const base = { stage: "cases" as const, targetId: "agd_x", model: "m", effort: "low" as const, error: null, privateTo: null, inputHash: "h", request: {}, staleInput: false, created: 0, dropped: 0, skipped: 0, inputChars: 0, usage: null, finishedAt: null, status: "succeeded" as const };
  const recent = "2026-11-01T00:00:00.500Z";
  const old = "2026-10-31T22:00:00.000Z";
  {
    const { ctx } = setup(() => null);
    // 사람마다 30회 미만이 되게 나눠서 회의 전체로 120회
    for (let i = 0; i < 119; i++) insert(ctx.db, "aiRuns", { ...base, id: `run_m${i}`, meetingId: "mtg_1", actorId: `par_ghost${i % 5}`, startedAt: recent });
    for (let i = 0; i < 10; i++) insert(ctx.db, "aiRuns", { ...base, id: `run_mo${i}`, meetingId: "mtg_1", actorId: `par_ghost${i}`, startedAt: old });
    assert.ok(run(ctx, ORG, { stage: "cases", agendaId: "agd_1" }), "119회 + 1 = 120회까지는 된다");
    assert.throws(() => run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] }), (e: unknown) => code("rate_limited")(e) && /한 회의에서 1시간에 120회/.test((e as Error).message));
  }
  {
    const { ctx } = setup(() => null);
    for (let i = 0; i < 400; i++) insert(ctx.db, "aiRuns", { ...base, id: `run_s${i}`, meetingId: `mtg_other${i % 10}`, actorId: `par_other${i % 40}`, startedAt: recent });
    assert.throws(() => run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] }), (e: unknown) => code("rate_limited")(e) && /서버의 AI 실행은 1시간에 400회/.test((e as Error).message));
    for (let i = 0; i < 400; i++) update(ctx.db, "aiRuns", { id: `run_s${i}` }, { startedAt: old });
    assert.ok(run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] }), "1시간이 지난 기록은 세지 않는다");
  }
});

test("권한: 사례·비교는 여는 사람만, 없는 안건은 not_found, 조건 미달은 invalid", () => {
  const { ctx } = setup(() => null);
  assert.throws(() => run(ctx, BE, { stage: "cases", agendaId: "agd_1" }), code("forbidden"));
  assert.throws(() => run(ctx, BE, { stage: "compare", agendaId: "agd_1" }), code("forbidden"));
  assert.throws(() => run(ctx, ORG, { stage: "cases", agendaId: "agd_zz" }), code("not_found"));
  assert.throws(() => run(ctx, ORG, { stage: "cases", agendaId: "agd_2" }), code("invalid"), "shared 카드 없음");
  assert.throws(() => run(ctx, ORG, { stage: "compare", agendaId: "agd_2" }), code("invalid"), "공개 사례 없음");
});

test("설정을 바꾸면 새 실행은 그 모델·강도를 쓰고, 실행 중에는 만들 때 값을 쓴다", async () => {
  const { ctx, transport } = setup(() => EXTRACT_OUT);
  setStageSettings(ctx.db, [{ stage: "extract", model: "claude-sonnet-5-5", effort: "medium" }]);
  const runId = run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] });
  setStageSettings(ctx.db, [{ stage: "extract", model: "claude-opus-5-5", effort: "high" }]);
  ctx.ai.start(runId);
  await ctx.ai.drain();
  assert.equal(transport.calls[0].model, "claude-sonnet-5-5");
  assert.equal(transport.calls[0].effort, "medium");
});

test("start를 두 번 불러도 한 번만 실행한다", async () => {
  const { ctx, transport } = setup(() => EXTRACT_OUT);
  const runId = run(ctx, BE, { stage: "extract", artifactIds: ["art_be"] });
  ctx.ai.start(runId);
  ctx.ai.start(runId);
  await ctx.ai.drain();
  assert.equal(transport.calls.length, 1);
});

test("공유 단계 입력 순서: 같은 시각에 만든 사례·답·갈린 지점은 넣은 순서대로, 몇 번을 읽어도 같다(id 무작위와 무관)", () => {
  const ctx = makeTestCtx();
  const db = ctx.db;
  const at = "2026-11-01T00:00:00.000Z";
  insert(db, "meetings", { id: "mtg_o", title: "순서", scheduledAt: null, goal: "목표", nonGoals: null, successCriteria: null, createdAt: at });
  for (const [i, id] of ["par_y", "par_x"].entries()) {
    insert(db, "participants", { id, meetingId: "mtg_o", name: `사람${i}`, roleLabel: `역할${i}`, isOrganizer: i === 0, tokenVersion: 1, createdAt: at, removedAt: null });
    insert(db, "submissions", { participantId: id, submittedAt: at });
  }
  insert(db, "agenda", { id: "agd_o", meetingId: "mtg_o", position: 0, question: "질문", context: null, ownerId: "par_y", reversibility: "two-way" });
  // 한 AI 실행이 만든 행처럼 createdAt이 같고, id 사전순은 넣은 순서와 반대다.
  for (const [id, pid] of [["card_z", "par_y"], ["card_a", "par_x"]] as const) {
    insert(db, "cards", { id, participantId: pid, meetingId: "mtg_o", agendaId: "agd_o", kind: "constraint", text: `카드 ${id}`, origin: "manual", candidateId: null, revision: 1, status: "shared", createdAt: at, updatedAt: at });
  }
  const caseIds = ["case_c", "case_a", "case_b"];
  for (const id of caseIds) {
    insert(db, "cases", { id, meetingId: "mtg_o", agendaId: "agd_o", scenario: `상황 ${id}`, question: `질문 ${id}`, rationale: "r", predicted: [], discriminating: true, origin: "ai", aiRunId: "run_x", revision: 1, status: "revealed", outcome: null, answerTargets: ["par_y", "par_x"], revealedAt: at, missingAtReveal: [], createdAt: at });
  }
  // 답은 사례 순서와 다르게 넣는다. 같은 사례 안에서는 같은 시각.
  for (const cid of ["case_b", "case_c", "case_a"]) {
    for (const pid of ["par_x", "par_y"]) {
      insert(db, "answers", { id: `ans_${cid}_${pid}`, caseId: cid, participantId: pid, stance: "answer", answer: "예", reason: "이유", cardIds: [], revision: 1, submittedAt: at });
    }
  }
  for (const id of ["div_z", "div_a"]) {
    insert(db, "divergences", { id, meetingId: "mtg_o", agendaId: "agd_o", caseIds: ["case_c"], category: "priority", summary: `요지 ${id}`, participantIds: ["par_y", "par_x"], citations: [{ type: "card", id: "card_z", revision: 1 }], route: "decide", inform: null, origin: "ai", aiRunId: "run_y", status: "accepted", declineReason: null, mergedInto: null, evidenceChanged: false, createdAt: at, triagedBy: "par_y", triagedAt: at });
  }
  const first = loadSharedSnapshot(db, "mtg_o");
  assert.deepEqual(first.participants.map((p) => p.id), ["par_y", "par_x"]);
  assert.deepEqual(first.cards.map((c) => c.id), ["card_z", "card_a"]);
  assert.deepEqual(first.cases.map((c) => c.id), caseIds, "사례는 넣은 순서(화면과 같은 rowid 순)");
  assert.deepEqual(first.answers.map((a) => a.id), caseIds.flatMap((cid) => [`ans_${cid}_par_x`, `ans_${cid}_par_y`]), "답은 사례 순서, 같은 사례 안에서는 넣은 순서");
  assert.deepEqual(first.divergences.map((d) => d.id), ["div_z", "div_a"]);
  // 같은 입력이면 같은 순서·같은 입력 해시.
  assert.deepEqual(loadSharedSnapshot(db, "mtg_o"), first);
  const compareInput = buildInput(db, "mtg_o", "par_y", { stage: "compare", agendaId: "agd_o" });
  assert.deepEqual(buildInput(db, "mtg_o", "par_y", { stage: "compare", agendaId: "agd_o" }), compareInput);
  assert.ok(JSON.stringify(compareInput).indexOf("case_c") < JSON.stringify(compareInput).indexOf("case_a"));
  db.close();
});
