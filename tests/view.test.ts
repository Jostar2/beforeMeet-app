// getMeetingView: 행위자별로 거르는 규칙, 인용 해석, 브리프, 준비도, 할 일.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { insert, update, nextSeq } from "@/server/repo";
import type { Actor, Ctx } from "@/server/context";
import { computePhase, getMeetingView, type PhaseInput } from "@/server/view";
import { issueToken } from "@/server/auth";
import { computeDraftBrief } from "@/server/brief-input";
import { DomainError } from "@/domain/errors";
import type { AiRun, Case, Decision, Divergence, StanceCard } from "@/domain/types";

const MID = "mtg_v";
const O = "par_o"; // 여는 사람
const P = "par_p";
const Q = "par_q";
const R = "par_r"; // 삭제된 참석자
const AG1 = "agd_1";
const AG2 = "agd_2";
const act = (id: string, isOrganizer = false, meetingId = MID): Actor => ({ participantId: id, meetingId, isOrganizer });

function setup(): Ctx {
  const ctx = makeTestCtx();
  const db = ctx.db;
  insert(db, "meetings", { id: MID, title: "뷰 회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: ctx.now() });
  insert(db, "meetings", { id: "mtg_other", title: "다른 회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: ctx.now() });
  for (const [id, name, org, removed, mid] of [[O, "오", true, false, MID], [P, "피", false, false, MID], [Q, "큐", false, false, MID], [R, "알", false, true, MID], ["par_x", "엑스", true, false, "mtg_other"]] as const) {
    insert(db, "participants", { id, meetingId: mid, name, roleLabel: `${name}역할`, isOrganizer: org, tokenVersion: 2, createdAt: ctx.now(), removedAt: removed ? ctx.now() : null });
    insert(db, "submissions", { participantId: id, submittedAt: null });
  }
  insert(db, "agenda", { id: AG2, meetingId: MID, position: 1, question: "둘째?", context: null, ownerId: null, reversibility: "unknown" });
  insert(db, "agenda", { id: AG1, meetingId: MID, position: 0, question: "첫째?", context: null, ownerId: P, reversibility: "one-way" });
  return ctx;
}

function card(ctx: Ctx, id: string, participantId: string, status: StanceCard["status"], extra: Partial<StanceCard> = {}) {
  insert(ctx.db, "cards", { id, participantId, meetingId: MID, agendaId: AG1, kind: "constraint", text: `${id} 문장`, origin: "manual", candidateId: null, revision: 1, status, createdAt: ctx.now(), updatedAt: ctx.now(), ...extra });
}
function submitted(ctx: Ctx, ...ids: string[]) {
  for (const id of ids) update(ctx.db, "submissions", { participantId: id }, { submittedAt: ctx.now() });
}
function kase(ctx: Ctx, id: string, status: Case["status"], extra: Partial<Case & { answerTargets: string[] }> = {}) {
  insert(ctx.db, "cases", {
    id, meetingId: MID, agendaId: AG1, scenario: `${id} 상황`, question: `${id} 질문?`, rationale: "r", predicted: [{ participantId: P, answer: "예측", cardIds: [] }],
    discriminating: true, origin: "manual", aiRunId: null, revision: 1, status, outcome: null, answerTargets: [], revealedAt: null, missingAtReveal: [], createdAt: ctx.now(), ...extra,
  });
}
function ans(ctx: Ctx, id: string, caseId: string, participantId: string, cardIds: string[] = []) {
  insert(ctx.db, "answers", { id, caseId, participantId, stance: "answer", answer: `${id} 답`, reason: "이유", cardIds, revision: 1, submittedAt: ctx.now() });
}
function divergence(ctx: Ctx, id: string, status: Divergence["status"], extra: Partial<Divergence> = {}) {
  insert(ctx.db, "divergences", {
    id, meetingId: MID, agendaId: AG1, caseIds: [], category: "constraint", summary: `${id} 요지`, participantIds: [P], citations: [], route: "inform",
    inform: null, origin: "manual", aiRunId: null, status, declineReason: null, mergedInto: null, evidenceChanged: false, createdAt: ctx.now(), triagedBy: null, triagedAt: null, ...extra,
  });
}
function run(ctx: Ctx, id: string, startedAt: string, extra: Partial<AiRun> = {}) {
  insert(ctx.db, "aiRuns", {
    id, meetingId: MID, stage: "cases", targetId: AG1, model: "m", effort: "low", status: "succeeded", error: null, actorId: O, privateTo: null,
    inputHash: "h", request: {}, staleInput: false, created: 0, dropped: 0, skipped: 0, inputChars: 0, usage: null, startedAt, finishedAt: startedAt, ...extra,
  });
}
function decision(ctx: Ctx, id: string, status: Decision["status"], agendaId = AG1, ownerId = P) {
  insert(ctx.db, "decisions", {
    id, meetingId: MID, agendaId, divergenceIds: [], ownerId, statement: "결정", rationale: "이유", dissent: null, consequences: null, confirmation: null, reviewAt: null,
    appliesWhen: null, supersedes: null, origin: "manual", aiRunId: null, revision: 1, status, evidenceChanged: false, approvedRevision: status === "approved" ? 1 : null,
    approvedAt: status === "approved" ? ctx.now() : null, precedentId: null, createdAt: ctx.now(), updatedAt: ctx.now(),
  });
}

test("삭제된 참석자·다른 회의 행위자는 거부되고 me는 DB 값을 쓴다", () => {
  const ctx = setup();
  assert.throws(() => getMeetingView(ctx, act(R)), (e: unknown) => e instanceof DomainError && e.code === "forbidden");
  assert.throws(() => getMeetingView(ctx, act("par_x", true, MID)), (e: unknown) => e instanceof DomainError && e.code === "forbidden");
  // 토큰 해석 때 여는 사람이라고 했어도 DB가 아니라면 여는 사람 권한이 없다.
  const v = getMeetingView(ctx, act(P, true));
  assert.equal(v.me.isOrganizer, false);
  assert.equal(v.brief.draft, null);
  assert.equal(v.testMode, true);
});

test("참석자: 삭제된 사람 제외, 링크는 여는 사람에게도 뷰로 나가지 않는다, 안건은 position 순", () => {
  const ctx = setup();
  submitted(ctx, O, P);
  const o = getMeetingView(ctx, act(O, true));
  assert.deepEqual(o.participants.map((p) => p.id), [O, P, Q]);
  assert.ok(!("removedAt" in o.participants[0]));
  assert.deepEqual(o.agenda.map((a) => a.id), [AG1, AG2]);
  for (const v of [o, getMeetingView(ctx, act(P)), getMeetingView(ctx, act(Q))]) {
    assert.ok(v.participants.every((x) => !("link" in x)), "참석자에 link 필드가 없다");
    const json = JSON.stringify(v);
    for (const id of [O, P, Q]) assert.ok(!json.includes(issueToken(ctx.secret, id, 2)), `${v.me.participantId}의 뷰에 ${id}의 링크`);
  }
});

test("카드: myCards는 철회 포함 전부, sharedCards는 제출 뒤 남의 shared만", () => {
  const ctx = setup();
  card(ctx, "card_p1", P, "shared");
  card(ctx, "card_p2", P, "withdrawn");
  card(ctx, "card_q1", Q, "draft");
  card(ctx, "card_q2", Q, "shared");
  card(ctx, "card_o1", O, "draft");
  submitted(ctx, P, Q);

  const o = getMeetingView(ctx, act(O, true));
  assert.deepEqual(o.myCards.map((c) => c.id), ["card_o1"]);
  assert.deepEqual(o.sharedCards, []);
  assert.equal(o.sharedCardsHidden, true);
  assert.equal(o.participants.find((x) => x.id === Q)?.sharedCardCount, 0, "제출 전에는 남의 카드 개수도 0");
  assert.equal(o.participants.find((x) => x.id === Q)?.submittedAt !== null, true, "제출 여부는 제출 전에도 보인다");
  assert.equal(o.readiness.agendas[0].sharedCards, 0, "제출 전에는 안건별 카드 수도 0");
  assert.equal(getMeetingView(ctx, act(Q)).participants.find((x) => x.id === P)?.sharedCardCount, 1, "제출하면 개수가 보인다");

  const p = getMeetingView(ctx, act(P));
  assert.deepEqual(p.myCards.map((c) => c.id), ["card_p1", "card_p2"]);
  assert.deepEqual(p.sharedCards.map((c) => c.id), ["card_q2"]);
  assert.equal(p.sharedCardsHidden, false);
  assert.equal(p.me.submitted, true);
});

test("바꿔 말하기: 제출 전에는 내가 쓴 것만, 제출 뒤에는 회의 전체", () => {
  const ctx = setup();
  card(ctx, "card_p1", P, "shared");
  submitted(ctx, P, Q);
  insert(ctx.db, "paraphrases", { id: "para_q", meetingId: MID, cardId: "card_p1", cardRevision: 1, authorId: Q, text: "큐의 말", status: "pending", reason: null, createdAt: ctx.now(), respondedAt: null });
  insert(ctx.db, "paraphrases", { id: "para_o", meetingId: MID, cardId: "card_p1", cardRevision: 1, authorId: O, text: "오의 말", status: "pending", reason: null, createdAt: ctx.now(), respondedAt: null });
  assert.deepEqual(getMeetingView(ctx, act(O, true)).paraphrases.map((x) => x.id), ["para_o"]);
  const p = getMeetingView(ctx, act(P));
  assert.deepEqual(p.paraphrases.map((x) => x.id), ["para_q", "para_o"]);
  assert.ok(!("meetingId" in p.paraphrases[0]));
  assert.deepEqual(p.todos.filter((t) => t.kind === "respond-paraphrase").map((t) => t.targetId), ["para_q", "para_o"]);
});

test("사례: 초안·예측은 여는 사람만, 답은 공개 뒤에만 전체, 답한 사람 목록은 내용 없이", () => {
  const ctx = setup();
  submitted(ctx, O, P, Q);
  kase(ctx, "case_d", "draft");
  kase(ctx, "case_o", "open");
  kase(ctx, "case_t", "open", { answerTargets: [P] });
  kase(ctx, "case_r", "revealed", { revealedAt: "2026-11-01T01:00:00.000Z" });
  ans(ctx, "ans_q", "case_o", Q);
  ans(ctx, "ans_rq", "case_r", Q);
  ans(ctx, "ans_rp", "case_r", P);

  const o = getMeetingView(ctx, act(O, true));
  assert.deepEqual(o.cases.map((c) => c.id), ["case_d", "case_o", "case_t", "case_r"]);
  assert.ok(o.cases.every((c) => c.predicted !== null));
  assert.deepEqual(o.cases.find((c) => c.id === "case_o")?.answerTargets, [O, P, Q], "기본 대상은 제출한 참석자 전원");
  assert.equal(o.readiness.agendas[0].casesDraft, 1);

  const p = getMeetingView(ctx, act(P));
  assert.deepEqual(p.cases.map((c) => c.id), ["case_o", "case_t", "case_r"]);
  assert.ok(p.cases.every((c) => c.predicted === null));
  const open = p.cases.find((c) => c.id === "case_o");
  assert.deepEqual(open?.answeredIds, [Q]);
  assert.equal(open?.answers, null);
  assert.equal(open?.myAnswer, null);
  assert.ok(!JSON.stringify(p).includes("ans_q 답"), "공개 전 남의 답 문장");
  assert.deepEqual(p.cases.find((c) => c.id === "case_t")?.answerTargets, [P]);
  // 공개된 사례: 답 전부, 참석자 순서
  assert.deepEqual(p.cases.find((c) => c.id === "case_r")?.answers?.map((a) => a.id), ["ans_rp", "ans_rq"]);
  assert.equal(p.cases.find((c) => c.id === "case_r")?.myAnswer?.id, "ans_rp");
  assert.equal(p.readiness.agendas[0].casesDraft, 0, "초안 개수도 여는 사람에게만");

  // 할 일: P는 case_o, case_t에 답해야 한다. Q는 case_o를 냈고 case_t 대상이 아니다.
  assert.deepEqual(p.todos.filter((t) => t.kind === "answer-case").map((t) => t.targetId), ["case_o", "case_t"]);
  assert.deepEqual(getMeetingView(ctx, act(Q)).todos.filter((t) => t.kind === "answer-case"), []);
  const q = getMeetingView(ctx, act(Q));
  assert.equal(q.cases.find((c) => c.id === "case_o")?.myAnswer?.id, "ans_q");
});

test("갈린 지점: 여는 사람은 전부, 나머지는 accepted만. 숨은 갈린 지점의 이의는 건 사람만", () => {
  const ctx = setup();
  submitted(ctx, O, P, Q);
  divergence(ctx, "div_c", "candidate");
  divergence(ctx, "div_a", "accepted");
  divergence(ctx, "div_x", "declined", { declineReason: "아님" });
  insert(ctx.db, "concerns", { id: "con_1", meetingId: MID, targetType: "divergence", targetId: "div_c", raiserId: O, text: "후보 이의", status: "open", resolvedBy: null, reason: null, createdAt: ctx.now(), resolvedAt: null });
  insert(ctx.db, "concerns", { id: "con_2", meetingId: MID, targetType: "divergence", targetId: "div_a", raiserId: Q, text: "수락 이의", status: "open", resolvedBy: null, reason: null, createdAt: ctx.now(), resolvedAt: null });
  const o = getMeetingView(ctx, act(O, true));
  assert.deepEqual(o.divergences.map((d) => d.id), ["div_c", "div_a", "div_x"]);
  assert.deepEqual(o.concerns.map((c) => c.id), ["con_1", "con_2"]);
  assert.ok(o.todos.some((t) => t.kind === "triage"));
  const p = getMeetingView(ctx, act(P));
  assert.deepEqual(p.divergences.map((d) => d.id), ["div_a"]);
  assert.deepEqual(p.concerns.map((c) => c.id), ["con_2"]);
  assert.equal(p.readiness.agendas[0].candidates, 0);
  assert.ok(!p.todos.some((t) => t.kind === "triage"));
  // 이의 할 일: 건 사람(Q)과 기각할 수 있는 여는 사람(O)
  assert.deepEqual(getMeetingView(ctx, act(Q)).todos.filter((t) => t.kind === "resolve-concern").map((t) => t.targetId), ["con_2"]);
  assert.deepEqual(o.todos.filter((t) => t.kind === "resolve-concern").map((t) => t.targetId), ["con_1", "con_2"]);
});

test("실행: 남의 privateTo 제외, 최근 20개 + 진행 중 전부, 최신순", () => {
  const ctx = setup();
  submitted(ctx, O, P, Q);
  const at = (i: number) => new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString();
  run(ctx, "run_old_running", at(0), { status: "running", finishedAt: null });
  for (let i = 1; i <= 25; i++) run(ctx, `run_${String(i).padStart(2, "0")}`, at(i));
  run(ctx, "run_p_private", at(30), { privateTo: P, stage: "extract", actorId: P });
  run(ctx, "run_q_private", at(31), { privateTo: Q, stage: "extract", actorId: Q, status: "queued", finishedAt: null });

  const p = getMeetingView(ctx, act(P));
  assert.equal(p.runs[0].id, "run_p_private");
  assert.ok(!p.runs.some((r) => r.id === "run_q_private"));
  assert.ok(p.runs.some((r) => r.id === "run_old_running"), "오래돼도 진행 중이면 보인다");
  assert.equal(p.runs.length, 21);
  assert.ok(!p.runs.some((r) => r.id === "run_01"), "21번째 이후 끝난 실행은 빠진다");
  for (let i = 1; i < p.runs.length; i++) assert.ok(p.runs[i - 1].startedAt >= p.runs[i].startedAt);
  const o = getMeetingView(ctx, act(O, true));
  assert.ok(!o.runs.some((r) => r.privateTo !== null), "여는 사람도 남의 비공개 실행을 못 본다");
});

test("타임라인: privateTo null 또는 나, seq 내림차순 100개, seq 열은 내보내지 않음", () => {
  const ctx = setup();
  submitted(ctx, O, P, Q);
  for (let i = 0; i < 105; i++) {
    insert(ctx.db, "events", { id: `evt_${i}`, seq: nextSeq(ctx.db, "events"), meetingId: MID, actorId: O, type: "x", targetType: "t", targetId: "t", revision: null, payload: {}, privateTo: i % 10 === 0 ? Q : null, at: ctx.now() });
  }
  insert(ctx.db, "events", { id: "evt_other", seq: nextSeq(ctx.db, "events"), meetingId: "mtg_other", actorId: null, type: "x", targetType: "t", targetId: "t", revision: null, payload: {}, privateTo: null, at: ctx.now() });
  const p = getMeetingView(ctx, act(P));
  assert.equal(p.timeline.length, 94);
  assert.equal(p.timeline[0].id, "evt_104");
  assert.ok(p.timeline.every((e) => e.privateTo === null && e.meetingId === MID));
  assert.ok(!("seq" in p.timeline[0]));
  const q = getMeetingView(ctx, act(Q));
  assert.equal(q.timeline.length, 100);
  assert.ok(q.timeline.some((e) => e.privateTo === Q));
});

test("제출 전 타임라인: 남의 stance.submitted는 누가 제출했는지만 보이고 카드 수(payload)는 빠진다", () => {
  const ctx = setup();
  card(ctx, "card_p1", P, "shared");
  card(ctx, "card_p2", P, "shared");
  card(ctx, "card_p3", P, "shared");
  submitted(ctx, P);
  // submit-stance 처리기가 남기는 것과 같은 모양의 공개 이벤트(payload.sharedCards = 제출한 카드 수).
  insert(ctx.db, "events", {
    id: "evt_sub_p", seq: nextSeq(ctx.db, "events"), meetingId: MID, actorId: P, type: "stance.submitted", targetType: "participant", targetId: P,
    revision: null, payload: { sharedCards: 3 }, privateTo: null, at: ctx.now(),
  });

  for (const viewer of [act(O, true), act(Q)]) {
    const v = getMeetingView(ctx, viewer);
    const e = v.timeline.find((x) => x.id === "evt_sub_p");
    assert.ok(e, `${viewer.participantId}: 제출 사실은 제출 전에도 보인다`);
    assert.deepEqual([e.type, e.actorId, e.targetId], ["stance.submitted", P, P]);
    assert.deepEqual(e.payload, {}, `${viewer.participantId}: 제출 전인데 남의 카드 수가 나왔다`);
    assert.ok(!JSON.stringify(v.timeline).includes("sharedCards"), `${viewer.participantId}: 타임라인에 카드 수 키`);
  }

  submitted(ctx, Q);
  const q = getMeetingView(ctx, act(Q));
  assert.deepEqual(q.timeline.find((x) => x.id === "evt_sub_p")?.payload, { sharedCards: 3 }, "제출하면 개수가 보인다");
  assert.deepEqual(getMeetingView(ctx, act(P)).timeline.find((x) => x.id === "evt_sub_p")?.payload, { sharedCards: 3 }, "본인 제출 이벤트");
});

test("인용 색인: stale·철회·볼 수 없는 카드·답의 cardIds·원문 없음", () => {
  const ctx = setup();
  card(ctx, "card_p1", P, "shared", { revision: 3 });
  card(ctx, "card_p2", P, "withdrawn");
  card(ctx, "card_q1", Q, "shared");
  card(ctx, "card_q0", Q, "draft");
  submitted(ctx, P, Q);
  kase(ctx, "case_r", "revealed");
  ans(ctx, "ans_q", "case_r", Q, ["card_q1"]);
  kase(ctx, "case_o", "open");
  ans(ctx, "ans_qo", "case_o", Q, ["card_q1"]);
  divergence(ctx, "div_a", "accepted", {
    citations: [
      { type: "card", id: "card_p1", revision: 2 }, { type: "card", id: "card_p2", revision: 1 }, { type: "card", id: "card_q0", revision: 1 },
      { type: "card", id: "card_nope", revision: 1 }, { type: "answer", id: "ans_q", revision: 1 }, { type: "answer", id: "ans_qo", revision: 1 },
    ],
  });

  const q = getMeetingView(ctx, act(Q));
  const p1 = q.refIndex["card:card_p1"];
  assert.equal(p1.stale, true);
  assert.equal(p1.currentRevision, 3);
  assert.equal(p1.text, "card_p1 문장");
  assert.equal(p1.authorName, "피");
  assert.equal(p1.roleLabel, "피역할");
  assert.equal(p1.label, "#1");
  assert.equal(p1.kind, "constraint");
  assert.equal(q.refIndex["card:card_p2"].text, "[철회됨]");
  assert.equal(q.refIndex["card:card_p2"].withdrawn, true);
  assert.equal(q.refIndex["card:card_q0"].text, "card_q0 문장", "내 draft 카드는 나에게 해석된다");
  assert.equal(q.refIndex["card:card_nope"], undefined);
  assert.equal(q.refIndex["answer:ans_q"].kind, "answer");
  assert.equal(q.refIndex["answer:ans_qo"].text, "ans_qo 답", "내 답은 공개 전에도 나에게 해석된다");
  assert.equal(q.refIndex["card:card_q1"].stale, false, "답의 cardIds도 해석된다");

  const p = getMeetingView(ctx, act(P));
  assert.equal(p.refIndex["card:card_q0"], undefined, "남의 draft 카드는 해석하지 않는다");
  assert.equal(p.refIndex["answer:ans_qo"], undefined, "공개 전 남의 답은 해석하지 않는다");
  assert.equal(p.refIndex["card:card_q1"].text, "card_q1 문장");

  const o = getMeetingView(ctx, act(O, true)); // 제출 안 함
  assert.ok(Object.keys(o.refIndex).every((k) => !k.startsWith("card:")), "제출 전에는 남의 카드를 해석하지 않는다");
  assert.equal(o.refIndex["answer:ans_q"], undefined, "제출 전에는 공개된 답도 해석하지 않는다");
  submitted(ctx, O);
  assert.ok(getMeetingView(ctx, act(O, true)).refIndex["answer:ans_q"], "제출하면 공개된 답을 해석한다");
});

test("브리프: 게시본은 최신 버전, 초안은 여는 사람만, 달라졌는지는 inputHash로", () => {
  const ctx = setup();
  card(ctx, "card_p1", P, "shared", { agendaId: null, kind: "goal" });
  submitted(ctx, P);
  assert.equal(getMeetingView(ctx, act(O, true)).brief.draft, null, "여는 사람도 제출 전에는 초안을 보지 않는다");
  submitted(ctx, O);
  const o0 = getMeetingView(ctx, act(O, true));
  assert.ok(o0.brief.draft);
  assert.equal(o0.brief.published, null);
  assert.equal(o0.brief.draftDiffersFromPublished, true);

  const content = computeDraftBrief(ctx.db, MID);
  const old = { ...content, inputHash: "old-hash-123" };
  insert(ctx.db, "briefs", { id: "brf_1", meetingId: MID, version: 1, content: old, organizerNote: null, publishedBy: O, publishedAt: ctx.now() });
  insert(ctx.db, "briefs", { id: "brf_2", meetingId: MID, version: 2, content, organizerNote: "메모", publishedBy: O, publishedAt: ctx.now() });
  const o1 = getMeetingView(ctx, act(O, true));
  assert.equal(o1.brief.published?.version, 2);
  assert.equal(o1.brief.published?.organizerNote, "메모");
  assert.equal(o1.brief.draftDiffersFromPublished, false);
  assert.ok(!o1.todos.some((t) => t.kind === "publish-brief"));

  submitted(ctx, Q);
  const o2 = getMeetingView(ctx, act(O, true));
  assert.equal(o2.brief.draftDiffersFromPublished, true);
  assert.ok(o2.todos.some((t) => t.kind === "publish-brief"));

  const p = getMeetingView(ctx, act(P));
  assert.equal(p.brief.published?.version, 2);
  assert.equal(p.brief.draft, null);
  assert.equal(p.brief.draftDiffersFromPublished, false);
  // 게시본 항목의 인용도 색인에 들어간다(P 본인 카드).
  const cited = Object.values(p.brief.published?.content.sections ?? {}).flat().flatMap((i) => i.refs).map((r) => `${r.type}:${r.id}`);
  assert.ok(cited.includes("card:card_p1"), "목적 미정 블록이 목적 카드를 인용한다");
  assert.equal(p.refIndex["card:card_p1"]?.text, "card_p1 문장");
});

test("단계: 나중 규칙이 앞 규칙을 이긴다", () => {
  const base: PhaseInput = { submitted: 0, participants: 3, revealedCases: 0, candidateDivergences: 0, published: false, decisions: 0, allOwnedApproved: false };
  assert.equal(computePhase(base), "setup");
  assert.equal(computePhase({ ...base, submitted: 2 }), "collecting");
  assert.equal(computePhase({ ...base, submitted: 3 }), "comparing");
  assert.equal(computePhase({ ...base, submitted: 2, revealedCases: 1 }), "comparing", "강제 공개 뒤");
  assert.equal(computePhase({ ...base, submitted: 3, candidateDivergences: 1 }), "triage");
  assert.equal(computePhase({ ...base, submitted: 3, candidateDivergences: 1, published: true }), "briefed");
  assert.equal(computePhase({ ...base, submitted: 1, published: true, decisions: 1 }), "deciding");
  assert.equal(computePhase({ ...base, submitted: 3, decisions: 2, allOwnedApproved: true }), "done");
});

test("준비도와 할 일: 결정·후속 작업·결정권자 지정·제출·후보", () => {
  const ctx = setup();
  insert(ctx.db, "artifacts", { id: "art_q", participantId: Q, kind: "doc", name: "q.md", content: "x", sha256: "0".repeat(64), lineCount: 1, createdAt: ctx.now(), purgedAt: null });
  insert(ctx.db, "candidates", { id: "cand_q", participantId: Q, agendaId: AG1, kind: "constraint", text: "후보", evidence: [], needsConfirmation: true, status: "pending", aiRunId: "run_x", createdAt: ctx.now() });
  submitted(ctx, O, P);
  decision(ctx, "dec_1", "draft");
  insert(ctx.db, "actions", { id: "act_1", meetingId: MID, decisionId: "dec_1", assigneeId: Q, text: "할 일", status: "proposed", link: null, updatedAt: ctx.now() });
  insert(ctx.db, "concerns", { id: "con_d", meetingId: MID, targetType: "decision", targetId: "dec_1", raiserId: Q, text: "이의", status: "open", resolvedBy: null, reason: null, createdAt: ctx.now(), resolvedAt: null });

  const o = getMeetingView(ctx, act(O, true));
  assert.equal(o.readiness.phase, "deciding");
  assert.equal(o.readiness.submitted, 2);
  assert.equal(o.readiness.participants, 3);
  assert.deepEqual(o.readiness.agendas.map((a) => [a.agendaId, a.hasOwner, a.decision]), [[AG1, true, "draft"], [AG2, false, "none"]]);
  assert.deepEqual(o.todos.map((t) => t.kind), ["assign-owner"]);
  assert.equal(o.todos[0].targetId, AG2);

  const p = getMeetingView(ctx, act(P));
  assert.deepEqual(p.todos.map((t) => [t.kind, t.targetId]), [["approve-decision", "dec_1"], ["resolve-concern", "con_d"]]);

  const q = getMeetingView(ctx, act(Q));
  // 제출 전이라 결정·후속 작업은 보이지 않는다. 내가 건 이의는 보인다.
  assert.deepEqual(q.todos.map((t) => t.kind), ["review-candidates", "submit-stance", "resolve-concern"]);
  assert.deepEqual(q.artifacts.map((a) => a.id), ["art_q"]);

  submitted(ctx, Q);
  assert.ok(getMeetingView(ctx, act(Q)).todos.some((t) => t.kind === "accept-action"), "제출하면 후속 작업이 보인다");
  update(ctx.db, "actions", { id: "act_1" }, { status: "accepted" });
  assert.ok(getMeetingView(ctx, act(Q)).todos.some((t) => t.kind === "reflect-action"));

  update(ctx.db, "decisions", { id: "dec_1" }, { status: "approved", approvedRevision: 1, approvedAt: ctx.now() });
  assert.equal(getMeetingView(ctx, act(O, true)).readiness.phase, "done", "결정권자 있는 안건(AG1)이 모두 승인");
  assert.equal(getMeetingView(ctx, act(O, true)).readiness.agendas[0].decision, "approved");
});

test("판례 연결: 연결된 판례의 코드·결정문·상태", () => {
  const ctx = setup();
  submitted(ctx, O, P, Q);
  insert(ctx.db, "precedents", {
    id: "prc_1", seq: 1, code: "BM-0001", decisionId: "dec_old", meetingId: "mtg_other", status: "superseded", supersededBy: null, supersedes: null, evidenceChanged: false, createdAt: ctx.now(),
    snapshot: { meetingTitle: "t", goal: null, agendaQuestion: "q", owner: { name: "n", roleLabel: "r" }, cases: [], divergences: [], decision: { statement: "옛 결정", rationale: "r", dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, origin: "manual" }, actions: [], approvedAt: ctx.now() },
  });
  insert(ctx.db, "precedentLinks", { meetingId: MID, precedentId: "prc_1", linkedBy: O, linkedAt: ctx.now() });
  assert.deepEqual(getMeetingView(ctx, act(P)).precedentLinks, [{ precedentId: "prc_1", code: "BM-0001", statement: "옛 결정", status: "superseded" }]);
});

test("제출 전 숫자: 안건별 카드·사례·수락 수와 참석자별 카드·답 수는 0, 제출 여부는 그대로", () => {
  const ctx = setup();
  card(ctx, "card_p1", P, "shared");
  card(ctx, "card_q1", Q, "shared");
  submitted(ctx, P, Q);
  kase(ctx, "case_o", "open");
  kase(ctx, "case_r", "revealed");
  kase(ctx, "case_d", "draft");
  ans(ctx, "ans_p", "case_r", P);
  ans(ctx, "ans_q", "case_o", Q);
  divergence(ctx, "div_a", "accepted");
  divergence(ctx, "div_c", "candidate");

  const o = getMeetingView(ctx, act(O, true)); // 여는 사람, 제출 전
  assert.deepEqual(
    o.readiness.agendas.map((a) => [a.sharedCards, a.casesDraft, a.casesOpen, a.casesRevealed, a.accepted, a.candidates]),
    [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]],
  );
  assert.deepEqual(o.participants.map((p) => [p.id, p.sharedCardCount, p.answeredCaseCount, p.submittedAt !== null]), [[O, 0, 0, false], [P, 0, 0, true], [Q, 0, 0, true]]);
  assert.equal(o.readiness.submitted, 2);

  submitted(ctx, O);
  const o2 = getMeetingView(ctx, act(O, true));
  assert.deepEqual(o2.readiness.agendas[0], { ...o2.readiness.agendas[0], sharedCards: 2, casesDraft: 1, casesOpen: 1, casesRevealed: 1, accepted: 1, candidates: 1 });
  assert.deepEqual(o2.participants.map((p) => [p.sharedCardCount, p.answeredCaseCount]), [[0, 0], [1, 1], [1, 1]]);
});

test("카드 번호: 볼 수 있는 카드 안에서 #1부터 매겨 숨은 카드 수가 번호 틈으로 드러나지 않는다", () => {
  const ctx = setup();
  card(ctx, "card_q0", Q, "draft"); // P에게 숨음
  card(ctx, "card_o0", O, "draft"); // P에게 숨음
  card(ctx, "card_q1", Q, "shared");
  card(ctx, "card_p1", P, "shared");
  card(ctx, "card_q2", Q, "shared");
  submitted(ctx, P, Q);
  const p = getMeetingView(ctx, act(P));
  assert.deepEqual(["card_q1", "card_p1", "card_q2"].map((id) => p.refIndex[`card:${id}`]?.label), ["#1", "#2", "#3"]);
  assert.equal(p.refIndex["card:card_q0"], undefined);
  // Q는 자기 draft 카드를 본다. 번호는 Q가 보는 카드 안에서 매긴다(O의 draft는 빠진다).
  const q = getMeetingView(ctx, act(Q));
  assert.deepEqual(["card_q0", "card_q1", "card_p1", "card_q2"].map((id) => q.refIndex[`card:${id}`]?.label), ["#1", "#2", "#3", "#4"]);
  // 제출 전 O는 자기 카드만 본다.
  assert.equal(getMeetingView(ctx, act(O, true)).refIndex["card:card_o0"]?.label, "#1");
});

test("여는 사람 할 일: 사례 만들기(제출 2명+·shared 카드·사례 없음), 갈린 지점 찾기(공개 사례·분류 항목 없음)", () => {
  const ctx = setup();
  card(ctx, "card_p1", P, "shared");
  card(ctx, "card_p2", P, "shared", { agendaId: AG2 });
  // 사례는 서로 다른 두 사람 이상의 카드를 비교하므로 안건마다 두 참석자의 카드가 있어야 권한다.
  card(ctx, "card_o1", O, "shared");
  card(ctx, "card_o2", O, "shared", { agendaId: AG2 });
  submitted(ctx, O);
  const kinds = (v: ReturnType<typeof getMeetingView>) => v.todos.filter((t) => t.kind === "generate-cases" || t.kind === "run-comparison").map((t) => [t.kind, t.targetId, t.tab, t.label]);
  assert.deepEqual(kinds(getMeetingView(ctx, act(O, true))), [], "제출자 1명: 아직 아님");
  submitted(ctx, P);
  assert.deepEqual(kinds(getMeetingView(ctx, act(O, true))), [
    ["generate-cases", AG1, "cases", "사례 만들기: 첫째?"],
    ["generate-cases", AG2, "cases", "사례 만들기: 둘째?"],
  ]);
  assert.deepEqual(kinds(getMeetingView(ctx, act(P))), [], "여는 사람이 아니면 없다");

  kase(ctx, "case_d", "draft");
  assert.deepEqual(kinds(getMeetingView(ctx, act(O, true))).map((k) => [k[0], k[1]]), [["generate-cases", AG2]], "초안 사례가 있으면 만들기 할 일 없음");
  update(ctx.db, "cases", { id: "case_d" }, { status: "open" });
  assert.deepEqual(kinds(getMeetingView(ctx, act(O, true))).map((k) => [k[0], k[1]]), [["generate-cases", AG2]]);
  update(ctx.db, "cases", { id: "case_d" }, { status: "revealed" });
  assert.deepEqual(kinds(getMeetingView(ctx, act(O, true))), [
    ["run-comparison", AG1, "cases", "갈린 지점 찾기: 첫째?"],
    ["generate-cases", AG2, "cases", "사례 만들기: 둘째?"],
  ]);
  // 어떤 상태든 분류 항목이 있으면 비교한 것으로 본다.
  divergence(ctx, "div_x", "declined", { declineReason: "아님" });
  assert.deepEqual(kinds(getMeetingView(ctx, act(O, true))).map((k) => [k[0], k[1]]), [["generate-cases", AG2]]);
});

test("결정권자 할 일: 수락된 분류 항목이 있고 초안·승인 결정이 없으면 결정문 쓰기", () => {
  const ctx = setup();
  submitted(ctx, O, P, Q);
  const writes = (who: string, org = false) => getMeetingView(ctx, act(who, org)).todos.filter((t) => t.kind === "write-decision").map((t) => [t.targetId, t.tab, t.label]);
  divergence(ctx, "div_c", "candidate");
  assert.deepEqual(writes(P), [], "후보만 있으면 아직 아님");
  divergence(ctx, "div_a", "accepted");
  assert.deepEqual(writes(P), [[AG1, "decisions", "결정문 쓰기: 첫째?"]]);
  assert.deepEqual(writes(Q), [], "결정권자가 아니면 없다");
  assert.deepEqual(writes(O, true), [], "여는 사람이어도 결정권자가 아니면 없다");
  decision(ctx, "dec_r", "rejected");
  assert.deepEqual(writes(P).length, 1, "반려된 결정만 있으면 다시 쓴다");
  decision(ctx, "dec_d", "draft");
  assert.deepEqual(writes(P), [], "초안이 있으면 없다");
  update(ctx.db, "decisions", { id: "dec_d" }, { status: "approved", approvedRevision: 1, approvedAt: ctx.now() });
  assert.deepEqual(writes(P), [], "승인됐으면 없다");
  // 제출 전 결정권자에게는 나오지 않는다(분류 항목이 보이지 않는다).
  update(ctx.db, "submissions", { participantId: P }, { submittedAt: null });
  ctx.db.prepare("DELETE FROM decisions").run();
  assert.deepEqual(writes(P), []);
});
