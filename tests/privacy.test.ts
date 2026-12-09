// 개인정보 불변 조건(docs/spec/domain.md 불변 조건 1, 2). 흐름의 매 단계에서 모든 참석자의 뷰를
// JSON으로 직렬화해 남의 표식 문자열이 나오지 않는지 문자열 검색으로 확인한다. 여는 사람도 예외가 아니다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCtx } from "./helpers";
import { insert, update, nextSeq } from "@/server/repo";
import { dispatch } from "@/server/commands/dispatch";
import { createMeeting } from "@/server/commands/meeting";
import { DomainError } from "@/domain/errors";
import type { Actor, Ctx } from "@/server/context";
import { getMeetingView } from "@/server/view";
import { computeDraftBrief } from "@/server/brief-input";
import { issueToken } from "@/server/auth";
import { setDemoMarker } from "@/server/demo/marker";
import { AI_FAILURE_MESSAGES } from "@/ai/failure";
import type { DemoView } from "@/domain/view-types";

type Who = "A" | "B" | "C";
const PEOPLE: Who[] = ["A", "B", "C"];
const MID = "mtg_priv";
const AGD = "agd_priv";
const pid = (w: Who) => `par_${w.toLowerCase()}`;
const actorOf = (w: Who): Actor => ({ participantId: pid(w), meetingId: MID, isOrganizer: w === "A" });

/**
 * 본인 전용 실행(입장 후보 뽑기·압축)의 실패. ai.failed 이벤트에 분류(retryable)가 남는다:
 * 운영자 조치(false)와 다시 시도(true). 실행 id(존재)와 문장 모두 소유자만 보는 표식이다.
 */
const privateFailures = (w: Who) => [
  { id: `run_${w.toLowerCase()}_failop`, error: `SECRET-FAILOP-${w}-f61`, retryable: false },
  { id: `run_${w.toLowerCase()}_failrt`, error: `SECRET-FAILRT-${w}-f62`, retryable: true },
];
/** 소유자만 봐야 하는 표식(작업물 내용·이름, 후보 문장, 근거 인용, 비공개 실행·이벤트, 본인 전용 실행의 실패). */
const privateMarkers = (w: Who) => [
  `SECRET-ART-${w}-7f3`, `SECRET-ARTNAME-${w}-1c9`, `SECRET-CAND-${w}-a01`, `SECRET-CANDEX-${w}-a02`,
  `SECRET-QUOTE-${w}-q55`, `SECRET-RUN-${w}-r12`, `SECRET-EVT-${w}-e34`,
  ...privateFailures(w).flatMap((f) => [f.id, f.error]),
];
/**
 * 공유 실행(사례 만들기)의 운영자 조치 실패. 제출한 사람에게는 실행 기록의 분류 문장과 retryable만 보이고,
 * 제출 전에는 실행도 이벤트도 보이지 않는다. 실행기 내부 요청 기록(request)은 누구에게도 나가지 않는다.
 */
const SHARED_FAILURE = { id: "run_shared_failop", error: AI_FAILURE_MESSAGES.operator(401), request: "SECRET-SHAREDREQ-s19" };
/** 뷰 실행 기록의 필드: 실행 행(AiRun)에서 request를 뺀 것 + retryable. 필드가 늘면 여기서 걸린다(누출 검사 대상에 넣을지 판단). */
const RUN_VIEW_KEYS = [
  "actorId", "created", "dropped", "effort", "error", "finishedAt", "id", "inputChars", "inputHash", "meetingId", "model",
  "privateTo", "retryable", "skipped", "stage", "staleInput", "startedAt", "status", "targetId", "usage",
];
const FAILED_EVENT_PAYLOAD_KEYS = ["calls", "error", "retryable", "stage"];
/** 제출 뒤 shared가 되는 카드 문장. */
const cardMarkers = (w: Who) => [`SECRET-CARD-${w}-c77`, `SECRET-GOAL-${w}-g88`];
const answerMarkers = (w: Who) => [`SECRET-ANS-${w}-n41`, `SECRET-WHY-${w}-y42`];
const WITHDRAWN_B = "SECRET-WD-B-w90";
const PARA_B = "SECRET-PARA-B-p61";
const DRAFT_CASE = "SECRET-DRAFTCASE-d13";
const OPEN_CASE = "OPEN-CASE-SCENARIO-5d1";
const PREDICTED = "SECRET-PRED-x29";
const DIV_SUMMARY = "SECRET-DIVSUM-v50";

interface State {
  submitted: Set<Who>;
  answered: Set<Who>;
  revealed: boolean;
  paraphrased: boolean;
  draftCase: boolean;
  divergence: "none" | "candidate" | "accepted";
  /** 이 회의의 체험 표시(뷰의 demo 필드). 체험이 아니면 null. */
  demo?: DemoView | null;
}

function seed(ctx: Ctx) {
  const db = ctx.db;
  insert(db, "meetings", { id: MID, title: "개인정보 회의", scheduledAt: null, goal: "출시 범위를 정한다", nonGoals: null, successCriteria: null, createdAt: ctx.now() });
  for (const w of PEOPLE) {
    insert(db, "participants", { id: pid(w), meetingId: MID, name: `사람${w}`, roleLabel: `역할${w}`, isOrganizer: w === "A", tokenVersion: 1, createdAt: ctx.now(), removedAt: null });
    insert(db, "submissions", { participantId: pid(w), submittedAt: null });
  }
  insert(db, "agenda", { id: AGD, meetingId: MID, position: 0, question: "무엇을 먼저 내보내나?", context: null, ownerId: pid("A"), reversibility: "two-way" });
  for (const w of PEOPLE) {
    const [art, artName, cand, candEx, quote, run, evt] = privateMarkers(w);
    const l = w.toLowerCase();
    insert(db, "artifacts", { id: `art_${l}`, participantId: pid(w), kind: "doc", name: `${artName}.md`, content: `첫 줄\n${art}\n${quote}\n`, sha256: "0".repeat(64), lineCount: 3, createdAt: ctx.now(), purgedAt: null });
    insert(db, "aiRuns", {
      id: `run_${l}`, meetingId: MID, stage: "extract", targetId: null, model: "gpt-6-sol", effort: "low", status: "failed", error: run,
      actorId: pid(w), privateTo: pid(w), inputHash: `hash-${l}`, request: {}, staleInput: false, created: 2, dropped: 0, skipped: 0, inputChars: 0, usage: null, startedAt: ctx.now(), finishedAt: ctx.now(),
    });
    insert(db, "candidates", { id: `cand_${l}1`, participantId: pid(w), agendaId: AGD, kind: "constraint", text: cand, evidence: [{ artifactId: `art_${l}`, startLine: 3, endLine: 3, quote }], needsConfirmation: false, status: "pending", aiRunId: `run_${l}`, createdAt: ctx.now() });
    insert(db, "candidates", { id: `cand_${l}2`, participantId: pid(w), agendaId: AGD, kind: "priority", text: candEx, evidence: [{ artifactId: `art_${l}`, startLine: 2, endLine: 2, quote: art }], needsConfirmation: false, status: "excluded", aiRunId: `run_${l}`, createdAt: ctx.now() });
    insert(db, "events", { id: `evt_${l}`, seq: nextSeq(db, "events"), meetingId: MID, actorId: null, type: "extraction.finished", targetType: "aiRun", targetId: `run_${l}`, revision: null, payload: { note: evt }, privateTo: pid(w), at: ctx.now() });
    // 실패 기록은 src/ai/jobs.ts와 같은 모양: 실행 행의 error와 ai.failed 이벤트가 같은 문장·같은 privateTo.
    for (const f of privateFailures(w)) {
      insert(db, "aiRuns", {
        id: f.id, meetingId: MID, stage: "compress", targetId: null, model: "gpt-6-sol", effort: "low", status: "failed", error: f.error,
        actorId: pid(w), privateTo: pid(w), inputHash: `hash-${f.id}`, request: {}, staleInput: false, created: 0, dropped: 0, skipped: 0, inputChars: 0, usage: null, startedAt: ctx.now(), finishedAt: ctx.now(),
      });
      insert(db, "events", { id: `evt_${f.id}`, seq: nextSeq(db, "events"), meetingId: MID, actorId: null, type: "ai.failed", targetType: "aiRun", targetId: f.id, revision: null, payload: { stage: "compress", error: f.error, calls: 1, retryable: f.retryable }, privateTo: pid(w), at: ctx.now() });
    }
    const [card, goal] = cardMarkers(w);
    insert(db, "cards", { id: `card_${l}1`, participantId: pid(w), meetingId: MID, agendaId: AGD, kind: "constraint", text: card, origin: "ai-edited", candidateId: `cand_${l}1`, revision: 1, status: "draft", createdAt: ctx.now(), updatedAt: ctx.now() });
    insert(db, "cards", { id: `card_${l}g`, participantId: pid(w), meetingId: MID, agendaId: null, kind: "goal", text: goal, origin: "manual", candidateId: null, revision: 1, status: "draft", createdAt: ctx.now(), updatedAt: ctx.now() });
  }
  insert(db, "cards", { id: "card_bw", participantId: pid("B"), meetingId: MID, agendaId: AGD, kind: "priority", text: WITHDRAWN_B, origin: "manual", candidateId: null, revision: 1, status: "draft", createdAt: ctx.now(), updatedAt: ctx.now() });
  insert(db, "aiRuns", {
    id: SHARED_FAILURE.id, meetingId: MID, stage: "cases", targetId: AGD, model: "gpt-6-sol", effort: "low", status: "failed", error: SHARED_FAILURE.error,
    actorId: pid("A"), privateTo: null, inputHash: "hash-shared", request: { stage: "cases", agendaId: AGD, note: SHARED_FAILURE.request }, staleInput: false,
    created: 0, dropped: 0, skipped: 0, inputChars: 0, usage: null, startedAt: ctx.now(), finishedAt: ctx.now(),
  });
  insert(db, "events", { id: `evt_${SHARED_FAILURE.id}`, seq: nextSeq(db, "events"), meetingId: MID, actorId: null, type: "ai.failed", targetType: "aiRun", targetId: SHARED_FAILURE.id, revision: null, payload: { stage: "cases", error: SHARED_FAILURE.error, calls: 1, retryable: false }, privateTo: null, at: ctx.now() });
}

function emitPublic(ctx: Ctx, type: string, targetType: string, targetId: string, actorId: string) {
  insert(ctx.db, "events", { id: `evt_${type}_${targetId}`, seq: nextSeq(ctx.db, "events"), meetingId: MID, actorId, type, targetType, targetId, revision: null, payload: {}, privateTo: null, at: ctx.now() });
}

function submit(ctx: Ctx, w: Who) {
  const l = w.toLowerCase();
  update(ctx.db, "submissions", { participantId: pid(w) }, { submittedAt: ctx.now() });
  for (const id of [`card_${l}1`, `card_${l}g`, ...(w === "B" ? ["card_bw"] : [])]) update(ctx.db, "cards", { id }, { status: "shared" });
  emitPublic(ctx, "stance.submitted", "participant", pid(w), pid(w));
}

/** 이 단계에서 viewer의 뷰에 있으면 안 되는 표식과 있어야 하는 표식(검사가 헛돌지 않게). */
function expectations(viewer: Who, s: State) {
  const mustNot: string[] = [];
  const must: string[] = [...privateMarkers(viewer), ...cardMarkers(viewer)];
  for (const owner of PEOPLE) {
    if (owner === viewer) continue;
    mustNot.push(...privateMarkers(owner));
    if (s.submitted.has(viewer) && s.submitted.has(owner)) must.push(...cardMarkers(owner));
    else mustNot.push(...cardMarkers(owner));
  }
  const gate = s.submitted.has(viewer); // 제출 전에는 남의 입장에서 나온 것(사례·갈린 지점·브리프)을 보지 않는다
  for (const owner of PEOPLE) {
    if (!s.answered.has(owner)) continue;
    if (owner === viewer || (s.revealed && gate)) must.push(...answerMarkers(owner));
    else mustNot.push(...answerMarkers(owner));
  }
  // 철회된 카드 문장은 소유자 말고는 아무도 보지 못한다(제출 전에는 draft였다).
  if (viewer === "B") must.push(WITHDRAWN_B); else mustNot.push(WITHDRAWN_B);
  if (s.paraphrased) (viewer === "B" || s.submitted.has(viewer) ? must : mustNot).push(PARA_B);
  if (s.draftCase) (viewer === "A" && gate ? must : mustNot).push(DRAFT_CASE, PREDICTED);
  if (s.draftCase) (gate ? must : mustNot).push(OPEN_CASE);
  if (s.divergence !== "none") (gate && (viewer === "A" || s.divergence === "accepted") ? must : mustNot).push(DIV_SUMMARY);
  // 공유 실행의 실패: 제출한 사람만 그 존재와 분류 문장을 본다. 내부 요청 기록은 실행한 사람(A)에게도 없다.
  (gate ? must : mustNot).push(SHARED_FAILURE.id, SHARED_FAILURE.error);
  mustNot.push(SHARED_FAILURE.request);
  return { must, mustNot };
}

function checkAll(ctx: Ctx, s: State, stage: string) {
  for (const viewer of PEOPLE) {
    const view = getMeetingView(ctx, actorOf(viewer));
    const json = JSON.stringify(view);
    const { must, mustNot } = expectations(viewer, s);
    for (const marker of mustNot) assert.ok(!json.includes(marker), `[${stage}] ${viewer}의 뷰에 ${marker}가 나왔다`);
    for (const marker of must) assert.ok(json.includes(marker), `[${stage}] ${viewer}의 뷰에 ${marker}가 없다(검사 대조군)`);
    // 링크는 누구의 뷰에도 없다(발급 응답에서만). 토큰 문자열로 확인한다.
    for (const w of PEOPLE) assert.ok(!json.includes(issueToken(ctx.secret, pid(w), 1)), `[${stage}] ${viewer}의 뷰에 ${w}의 링크`);
    // 체험 표시는 모든 참석자에게 같은 값이고 토큰·비공개 내용을 담지 않는다.
    assert.deepEqual(view.demo, s.demo ?? null, `[${stage}] ${viewer}: demo 필드`);
    const demoJson = JSON.stringify(view.demo);
    for (const w of PEOPLE) {
      assert.ok(!demoJson.includes(issueToken(ctx.secret, pid(w), 1)), `[${stage}] ${viewer}: demo에 ${w}의 링크`);
      for (const marker of [...privateMarkers(w), ...cardMarkers(w), ...answerMarkers(w)]) assert.ok(!demoJson.includes(marker), `[${stage}] ${viewer}: demo에 ${marker}`);
    }
    assert.ok(view.participants.every((p) => !("link" in p)), `[${stage}] ${viewer}: 참석자 link 필드`);
    // 구조로도 확인: 남의 작업물·후보·비공개 실행·이벤트가 배열에 없다.
    const me = pid(viewer);
    assert.ok(view.artifacts.every((a) => a.participantId === me), `[${stage}] ${viewer}: 남의 작업물`);
    assert.ok(view.candidates.every((c) => c.participantId === me), `[${stage}] ${viewer}: 남의 후보`);
    assert.ok(view.runs.every((r) => r.privateTo === null || r.privateTo === me), `[${stage}] ${viewer}: 남의 비공개 실행`);
    assert.ok(view.timeline.every((e) => e.privateTo === null || e.privateTo === me), `[${stage}] ${viewer}: 남의 비공개 이벤트`);
    // 실패 실행과 다시 시도 여부(retryable): 본인 전용 실패는 본인 뷰에만, 공유 실패는 제출한 사람에게 분류 문장과 retryable만.
    const gate = s.submitted.has(viewer);
    for (const f of privateFailures(viewer)) {
      assert.equal(view.runs.find((r) => r.id === f.id)?.retryable, f.retryable, `[${stage}] ${viewer}: 내 실패 ${f.id}의 retryable(검사 대조군)`);
    }
    const notRetryable = view.runs.filter((r) => r.retryable === false).map((r) => r.id).sort();
    assert.deepEqual(notRetryable, [`run_${viewer.toLowerCase()}_failop`, ...(gate ? [SHARED_FAILURE.id] : [])].sort(), `[${stage}] ${viewer}: 다시 시도 불가 실행`);
    const shared = view.runs.find((r) => r.id === SHARED_FAILURE.id);
    if (gate) {
      assert.ok(shared, `[${stage}] ${viewer}: 제출했는데 공유 실행의 실패가 없다(검사 대조군)`);
      assert.deepEqual(Object.keys(shared).sort(), RUN_VIEW_KEYS, `[${stage}] ${viewer}: 공유 실패 실행의 필드`);
      assert.equal(shared.error, SHARED_FAILURE.error, `[${stage}] ${viewer}: 공유 실패의 분류 문장`);
      assert.equal(shared.retryable, false, `[${stage}] ${viewer}: 공유 실패의 retryable`);
    } else {
      assert.equal(shared, undefined, `[${stage}] ${viewer}: 제출 전인데 공유 실행의 실패`);
    }
    const failedEvents = view.timeline.filter((e) => e.type === "ai.failed");
    assert.deepEqual(
      failedEvents.map((e) => e.targetId).sort(),
      [...privateFailures(viewer).map((f) => f.id), ...(gate ? [SHARED_FAILURE.id] : [])].sort(),
      `[${stage}] ${viewer}: 보이는 ai.failed 이벤트`,
    );
    for (const e of failedEvents) assert.deepEqual(Object.keys(e.payload).sort(), FAILED_EVENT_PAYLOAD_KEYS, `[${stage}] ${viewer}: ai.failed payload 필드`);
    assert.ok(view.myCards.every((c) => c.participantId === me), `[${stage}] ${viewer}: myCards에 남의 카드`);
    assert.ok(view.sharedCards.every((c) => c.status === "shared" && c.participantId !== me), `[${stage}] ${viewer}: sharedCards에 shared 아닌 카드`);
    if (!s.submitted.has(viewer)) {
      assert.deepEqual(view.sharedCards, [], `[${stage}] ${viewer}: 제출 전인데 남의 카드`);
      assert.equal(view.sharedCardsHidden, true);
    }
    for (const rv of Object.values(view.refIndex)) {
      assert.ok(rv.ref.type === "card" || rv.ref.type === "answer" || rv.ref.type === "paraphrase");
    }
    if (viewer !== "A") {
      assert.ok(view.cases.every((c) => c.status !== "draft" && c.predicted === null), `[${stage}] ${viewer}: 초안 사례·예측 답`);
      assert.ok(view.divergences.every((d) => d.status === "accepted"), `[${stage}] ${viewer}: 수락 전 갈린 지점`);
      assert.equal(view.brief.draft, null);
    }
    if (!s.revealed) assert.ok(view.cases.every((c) => c.answers === null), `[${stage}] ${viewer}: 공개 전 답 목록`);
    if (!s.submitted.has(viewer)) {
      assert.deepEqual(view.cases, [], `[${stage}] ${viewer}: 제출 전인데 사례`);
      assert.deepEqual(view.divergences, [], `[${stage}] ${viewer}: 제출 전인데 갈린 지점`);
      assert.equal(view.brief.published, null, `[${stage}] ${viewer}: 제출 전인데 브리프`);
      assert.deepEqual(view.decisions, [], `[${stage}] ${viewer}: 제출 전인데 결정`);
    }
  }
}

function answer(ctx: Ctx, w: Who, caseId: string, cardIds: string[]) {
  const [text, why] = answerMarkers(w);
  insert(ctx.db, "answers", { id: `ans_${w.toLowerCase()}`, caseId, participantId: pid(w), stance: "answer", answer: text, reason: why, cardIds, revision: 1, submittedAt: ctx.now() });
}

for (const withDemo of [false, true]) test(`흐름 매 단계에서 누구의 뷰에도 남의 원문·후보·인용·비공개 실행·이벤트, 제출 전 카드, 공개 전 답이 없다${withDemo ? "(체험 표식이 있는 회의)" : ""}`, () => {
  const ctx = makeTestCtx();
  seed(ctx);
  const s: State = { submitted: new Set(), answered: new Set(), revealed: false, paraphrased: false, draftCase: false, divergence: "none", demo: null };
  if (withDemo) {
    const expiresAt = "2026-11-08T00:00:00.000Z";
    setDemoMarker(ctx.db, MID, {
      v: 1, scenarioId: "privacy", visitorId: pid("A"), syntheticParticipantIds: [pid("B"), pid("C")], agendaIds: [AGD],
      createdAt: "2026-11-01T00:00:00.000Z", expiresAt,
    });
    s.demo = { syntheticParticipantIds: [pid("B"), pid("C")], aiReplayed: true, expiresAt };
  }
  checkAll(ctx, s, "S0 아무도 제출 안 함");

  // B만 제출: 여는 사람 A도 제출 전이라 B 카드를 못 본다.
  submit(ctx, "B");
  s.submitted.add("B");
  checkAll(ctx, s, "S1a B 제출");

  submit(ctx, "A");
  s.submitted.add("A");
  update(ctx.db, "cards", { id: "card_bw" }, { status: "withdrawn", updatedAt: ctx.now() });
  emitPublic(ctx, "card.withdrawn", "card", "card_bw", pid("B"));
  insert(ctx.db, "paraphrases", { id: "para_b", meetingId: MID, cardId: "card_a1", cardRevision: 1, authorId: pid("B"), text: PARA_B, status: "pending", reason: null, createdAt: ctx.now(), respondedAt: null });
  s.paraphrased = true;
  checkAll(ctx, s, "S1b A 제출, B 카드 철회, B 바꿔 말하기");

  const caseBase = { meetingId: MID, agendaId: AGD, rationale: "판별 이유", discriminating: true, origin: "ai" as const, aiRunId: null, revision: 1, outcome: null, revealedAt: null, missingAtReveal: [], answerTargets: [] };
  insert(ctx.db, "cases", { ...caseBase, id: "case_d", scenario: DRAFT_CASE, question: "초안 질문?", predicted: [{ participantId: pid("B"), answer: PREDICTED, cardIds: ["card_b1"] }], status: "draft", createdAt: ctx.now() });
  insert(ctx.db, "cases", { ...caseBase, id: "case_o", scenario: OPEN_CASE, question: "열린 질문?", predicted: [{ participantId: pid("A"), answer: PREDICTED, cardIds: ["card_a1"] }], status: "open", createdAt: ctx.now() });
  s.draftCase = true;
  checkAll(ctx, s, "S2a 초안 사례, 열린 사례");

  answer(ctx, "A", "case_o", ["card_a1"]);
  s.answered.add("A");
  checkAll(ctx, s, "S2b A 답");
  answer(ctx, "B", "case_o", ["card_b1", "card_bw"]);
  s.answered.add("B");
  // 공개 전 답을 인용한 공유 객체가 있어도(처리기 검증을 빠져나간 경우) 뷰는 답 문장을 해석하지 않는다.
  insert(ctx.db, "divergences", {
    id: "div_early", meetingId: MID, agendaId: AGD, caseIds: ["case_o"], category: "constraint", summary: "이른 인용", participantIds: [pid("B")],
    citations: [{ type: "answer", id: "ans_b", revision: 1 }, { type: "answer", id: "ans_a", revision: 1 }], route: "inform", inform: null, origin: "manual", aiRunId: null,
    status: "accepted", declineReason: null, mergedInto: null, evidenceChanged: false, createdAt: ctx.now(), triagedBy: pid("A"), triagedAt: ctx.now(),
  });
  checkAll(ctx, s, "S2c B 답, 공개 전 답 인용");
  // 답한 사람 목록은 내용 없이 제출한 사람 모두에게 보인다.
  for (const w of ["A", "B"] as const) {
    const c = getMeetingView(ctx, actorOf(w)).cases.find((x) => x.id === "case_o");
    assert.deepEqual(c?.answeredIds, [pid("A"), pid("B")]);
  }

  update(ctx.db, "cases", { id: "case_o" }, { status: "revealed", revealedAt: ctx.now() });
  emitPublic(ctx, "case.revealed", "case", "case_o", pid("A"));
  s.revealed = true;
  checkAll(ctx, s, "S3 공개");

  insert(ctx.db, "divergences", {
    id: "div_1", meetingId: MID, agendaId: AGD, caseIds: ["case_o"], category: "priority", summary: DIV_SUMMARY, participantIds: [pid("A"), pid("B")],
    citations: [{ type: "card", id: "card_a1", revision: 1 }, { type: "card", id: "card_bw", revision: 1 }, { type: "answer", id: "ans_b", revision: 1 }, { type: "paraphrase", id: "para_b", revision: 1 }],
    route: "decide", inform: null, origin: "ai", aiRunId: null, status: "candidate", declineReason: null, mergedInto: null, evidenceChanged: false,
    createdAt: ctx.now(), triagedBy: null, triagedAt: null,
  });
  s.divergence = "candidate";
  checkAll(ctx, s, "S4 분류 후보");

  update(ctx.db, "divergences", { id: "div_1" }, { status: "accepted", triagedBy: pid("A"), triagedAt: ctx.now() });
  emitPublic(ctx, "divergence.accepted", "divergence", "div_1", pid("A"));
  s.divergence = "accepted";
  checkAll(ctx, s, "S5 분류 수락");
  // 철회된 카드는 인용에서 [철회됨]으로만 나온다.
  const aView = getMeetingView(ctx, actorOf("A"));
  assert.equal(aView.refIndex["card:card_bw"]?.text, "[철회됨]");
  assert.equal(aView.refIndex["card:card_bw"]?.withdrawn, true);
  // 제출하지 않은 C의 인용 색인에는 남의 카드가 없다.
  const cView = getMeetingView(ctx, actorOf("C"));
  assert.equal(cView.refIndex["card:card_a1"], undefined);
  assert.equal(cView.refIndex["card:card_bw"], undefined);
  assert.equal(cView.refIndex["answer:ans_b"], undefined, "제출 전에는 공개된 답도 해석하지 않는다");
  assert.equal(cView.refIndex["paraphrase:para_b"], undefined, "제출 전에는 남의 바꿔 말하기를 해석하지 않는다");

  // 브리프 게시(실제 compileBrief 결과를 게시본으로 저장).
  const content = computeDraftBrief(ctx.db, MID);
  insert(ctx.db, "briefs", { id: "brf_1", meetingId: MID, version: 1, content, organizerNote: null, publishedBy: pid("A"), publishedAt: ctx.now() });
  emitPublic(ctx, "brief.published", "brief", "brf_1", pid("A"));
  checkAll(ctx, s, "S6 브리프 게시");
  assert.equal(getMeetingView(ctx, actorOf("C")).brief.published, null, "제출 전에는 게시본도 보지 않는다");

  // 마지막으로 C 제출: 이제 C도 A·B의 shared 카드를 보지만 철회 카드와 원문은 여전히 못 본다.
  submit(ctx, "C");
  s.submitted.add("C");
  checkAll(ctx, s, "S7 C 제출");
  assert.ok(getMeetingView(ctx, actorOf("C")).brief.published, "제출하면 게시본을 본다");
});

test("API 응답(GET /api/view, POST /api/command)도 행위자 기준으로 걸러지고 캐시되지 않는다", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-privacy-"));
  const prev = process.env.BM_DATA_DIR;
  process.env.BM_DATA_DIR = dir;
  try {
    const { getRuntime } = await import("@/server/runtime");
    const viewRoute = await import("@/app/api/view/route");
    const commandRoute = await import("@/app/api/command/route");
    const ctx = getRuntime();
    seed(ctx);
    submit(ctx, "A");
    submit(ctx, "B");
    update(ctx.db, "cards", { id: "card_bw" }, { status: "withdrawn" });
    const bearer = (w: Who) => ({ authorization: `Bearer ${issueToken(ctx.secret, pid(w), 1)}` });

    for (const w of PEOPLE) {
      const res = await viewRoute.GET(new Request("http://127.0.0.1:3010/api/view", { headers: bearer(w) }));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const text = await res.text();
      const s: State = { submitted: new Set(["A", "B"]), answered: new Set(), revealed: false, paraphrased: false, draftCase: false, divergence: "none" };
      const { must, mustNot } = expectations(w, s);
      for (const marker of mustNot) assert.ok(!text.includes(marker), `API ${w}: ${marker}`);
      for (const marker of must) assert.ok(text.includes(marker), `API ${w}: ${marker} 없음(대조군)`);
    }

    const bad = await viewRoute.GET(new Request("http://127.0.0.1:3010/api/view", { headers: { authorization: "Bearer par_b.wrong" } }));
    assert.equal(bad.status, 401);
    const badBody = await bad.json() as { ok: boolean; error: { code: string } };
    assert.equal(badBody.ok, false);
    assert.equal(badBody.error.code, "unauthorized");

    const none = await viewRoute.GET(new Request("http://127.0.0.1:3010/api/view"));
    assert.equal(none.status, 401);

    // 검증 실패 명령: 422, 본문 내용이 오류 메시지로 되돌아오지 않는다.
    const invalidCmd = await commandRoute.POST(new Request("http://127.0.0.1:3010/api/command", {
      method: "POST", headers: { ...bearer("B"), "content-type": "application/json" }, body: JSON.stringify({ type: "no-such", note: "SECRET-BODY-z00" }),
    }));
    assert.equal(invalidCmd.status, 422);
    assert.ok(!(await invalidCmd.text()).includes("SECRET-BODY-z00"));

    const notJson = await commandRoute.POST(new Request("http://127.0.0.1:3010/api/command", { method: "POST", headers: bearer("B"), body: "{" }));
    assert.equal(notJson.status, 422);

    // B가 남의 작업물을 지우려 하면 거부된다(명령 처리기 구현 뒤 확인됨).
    const foreign = await commandRoute.POST(new Request("http://127.0.0.1:3010/api/command", {
      method: "POST", headers: { ...bearer("B"), "content-type": "application/json" }, body: JSON.stringify({ type: "remove-artifact", artifactId: "art_a" }),
    }));
    assert.ok(foreign.status === 403 || foreign.status === 404, `남의 작업물 삭제가 ${foreign.status}로 응답`);
    assert.ok(!(await foreign.text()).includes("SECRET-ART-A-7f3"));
    ctx.db.close();
  } finally {
    if (prev === undefined) delete process.env.BM_DATA_DIR; else process.env.BM_DATA_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("참석자 제외(remove-participant) 시 비공개 원문·후보·초안·진행 중 비공개 실행을 즉시 파기한다", () => {
  const ctx = makeTestCtx();
  const created = createMeeting(ctx, {
    title: "제외 파기 테스트",
    scheduledAt: null,
    goal: "목적",
    nonGoals: null,
    successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" },
    participants: [{ name: "보라", roleLabel: "백엔드" }],
    agenda: [{ question: "안건1", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  const org: Actor = { participantId: created.participants[0].participantId, meetingId: created.meetingId, isOrganizer: true };
  const member: Actor = { participantId: created.participants[1].participantId, meetingId: created.meetingId, isOrganizer: false };
  const agendaId = (ctx.db.prepare("SELECT id FROM agenda WHERE meetingId = ?").get(created.meetingId) as { id: string }).id;

  dispatch(ctx, member, { type: "add-artifact", name: "secret.md", kind: "doc", content: "SECRET_RAW_ARTIFACT_TEXT" });
  dispatch(ctx, member, { type: "add-paste", agendaId, label: "메모", content: "SECRET_PASTE_TEXT" });
  const saved = dispatch(ctx, member, { type: "save-response", agendaId, thought: "SECRET_THOUGHT", blocker: null, expectedRevision: null }).result as { responseId: string };
  dispatch(ctx, member, { type: "update-summary", responseId: saved.responseId, text: "SECRET_SUMMARY", expectedRevision: 0 });
  insert(ctx.db, "candidates", {
    id: "cand_rem", participantId: member.participantId, agendaId, kind: "constraint", text: "SECRET_CAND",
    evidence: [{ artifactId: "art_1", startLine: 1, endLine: 1, quote: "SECRET_QUOTE" }],
    needsConfirmation: false, status: "pending", aiRunId: "run_1", createdAt: ctx.now(),
  });
  insert(ctx.db, "aiRuns", {
    id: "run_rem_ext", meetingId: created.meetingId, stage: "extract", targetId: null, model: "m", effort: "low",
    status: "running", error: null, actorId: member.participantId, privateTo: member.participantId, inputHash: "h",
    request: { stage: "extract", artifactIds: [] }, staleInput: false, created: 0, dropped: 0, skipped: 0,
    usage: null, inputChars: 10, startedAt: ctx.now(), finishedAt: null,
  });

  dispatch(ctx, org, { type: "remove-participant", participantId: member.participantId });

  const art = ctx.db.prepare("SELECT content, purgedAt FROM artifacts WHERE participantId = ?").get(member.participantId) as { content: string; purgedAt: string | null };
  assert.equal(art.content, "");
  assert.notEqual(art.purgedAt, null);
  const paste = ctx.db.prepare("SELECT content, purgedAt FROM pastes WHERE participantId = ?").get(member.participantId) as { content: string | null; purgedAt: string | null };
  assert.equal(paste.content, null);
  assert.notEqual(paste.purgedAt, null);
  assert.equal((ctx.db.prepare("SELECT COUNT(*) AS n FROM candidates WHERE participantId = ?").get(member.participantId) as { n: number }).n, 0);
  assert.equal((ctx.db.prepare("SELECT COUNT(*) AS n FROM responses WHERE participantId = ?").get(member.participantId) as { n: number }).n, 0);
  assert.equal((ctx.db.prepare("SELECT COUNT(*) AS n FROM summaries WHERE responseId = ?").get(saved.responseId) as { n: number }).n, 0);
  const run = ctx.db.prepare("SELECT status FROM aiRuns WHERE id = 'run_rem_ext'").get() as { status: string };
  assert.equal(run.status, "failed");
});

test("submit-response 모든 안건 제출 시 진행 중(20분 이내) extract가 있으면 거부한다", () => {
  const ctx = makeTestCtx();
  const created = createMeeting(ctx, {
    title: "추출 경합 테스트",
    scheduledAt: null,
    goal: "목적",
    nonGoals: null,
    successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" },
    participants: [],
    agenda: [{ question: "안건1", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  const org: Actor = { participantId: created.participants[0].participantId, meetingId: created.meetingId, isOrganizer: true };
  const agendaId = (ctx.db.prepare("SELECT id FROM agenda WHERE meetingId = ?").get(created.meetingId) as { id: string }).id;
  const saved = dispatch(ctx, org, { type: "save-response", agendaId, thought: "내 생각", blocker: null, expectedRevision: null }).result as { revision: number };

  insert(ctx.db, "aiRuns", {
    id: "run_inflight", meetingId: created.meetingId, stage: "extract", targetId: null, model: "m", effort: "low",
    status: "running", error: null, actorId: org.participantId, privateTo: org.participantId, inputHash: "h",
    request: { stage: "extract", artifactIds: [] }, staleInput: false, created: 0, dropped: 0, skipped: 0,
    usage: null, inputChars: 10, startedAt: ctx.now(), finishedAt: null,
  });

  assert.throws(
    () => dispatch(ctx, org, { type: "submit-response", agendaId, expectedRevision: saved.revision, expectedSummaryRevision: null }),
    (e: unknown) => e instanceof DomainError && e.code === "invalid" && /뽑는 중/.test(e.message),
  );
});
