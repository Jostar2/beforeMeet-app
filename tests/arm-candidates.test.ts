// 팔 후보 조립기 단위 테스트. cardCandidates·answerCandidates·caseQuestionCandidates·buildCandidates.
// 게이트웨이를 부르지 않는다. 순수 함수라 픽스처만 있으면 충분하다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardCandidates, answerCandidates, caseQuestionCandidates, buildCandidates } from "../evals/lib/arm";
import type { BuildCandidatesCtx } from "../evals/lib/arm";
import type { MeetingView } from "@/domain/view-types";
import type { Id } from "@/domain/types";

// ── cardCandidates ───────────────────────────────────────

test("cardCandidates: 역할 2명 이상이 다른 문장을 내면 갈림 후보가 된다", () => {
  const cards = [
    { role: "PM", agenda: "a1", kind: "constraint", text: "60fps 유지" },
    { role: "디자인", agenda: "a1", kind: "constraint", text: "30fps도 충분" },
  ];
  const result = cardCandidates(cards);
  assert.equal(result.length, 1);
  assert.equal(result[0].agenda, "a1");
  assert.equal(result[0].category, "constraint");
  assert.ok(result[0].roles.includes("PM"));
  assert.ok(result[0].roles.includes("디자인"));
});

test("cardCandidates: 역할 1명뿐이면 갈림 없음", () => {
  const cards = [
    { role: "PM", agenda: "a1", kind: "priority", text: "출시 우선" },
    { role: "PM", agenda: "a1", kind: "priority", text: "안정 우선" },
  ];
  assert.equal(cardCandidates(cards).length, 0);
});

test("cardCandidates: 역할은 다르지만 문장이 같으면 갈림 없음(공백 정규화 적용)", () => {
  const cards = [
    { role: "PM", agenda: "a1", kind: "constraint", text: "60fps 유지" },
    { role: "디자인", agenda: "a1", kind: "constraint", text: "60fps  유지" }, // 공백 2개
  ];
  assert.equal(cardCandidates(cards).length, 0);
});

test("cardCandidates: 안건이 다르면 별도 그룹", () => {
  const cards = [
    { role: "PM", agenda: "a1", kind: "constraint", text: "A" },
    { role: "디자인", agenda: "a1", kind: "constraint", text: "B" },
    { role: "PM", agenda: "a2", kind: "constraint", text: "C" },
    { role: "디자인", agenda: "a2", kind: "constraint", text: "D" },
  ];
  assert.equal(cardCandidates(cards).length, 2);
});

test("cardCandidates: goal 종류 카드는 buildCandidates가 미리 제거하므로 직접 넘기면 후보가 된다", () => {
  // cardCandidates 자체는 goal 필터가 없다(buildCandidates가 걸러준다). 직접 테스트.
  const cards = [
    { role: "PM", agenda: null, kind: "goal", text: "출시를 우선한다" },
    { role: "디자인", agenda: null, kind: "goal", text: "품질을 우선한다" },
  ];
  assert.equal(cardCandidates(cards).length, 1);
});

// ── answerCandidates ─────────────────────────────────────

test("answerCandidates: 같은 사례에서 다른 답이 나오면 갈림 후보", () => {
  const cases = [{
    agenda: "a1", scenario: "성능", question: "60fps가 필요한가?",
    answers: [
      { role: "PM", stance: "yes", answer: "필요하다", reason: "사용자 경험" },
      { role: "디자인", stance: "no", answer: "30fps로 충분", reason: "UI 복잡도" },
    ],
  }];
  const result = answerCandidates(cases);
  assert.equal(result.length, 1);
  assert.equal(result[0].agenda, "a1");
});

test("answerCandidates: 답이 1개면 갈림 없음", () => {
  const cases = [{
    agenda: "a1", scenario: "성능", question: "60fps?",
    answers: [{ role: "PM", stance: "yes", answer: "필요", reason: "r" }],
  }];
  assert.equal(answerCandidates(cases).length, 0);
});

test("answerCandidates: stance가 같고 답도 같으면 갈림 없음", () => {
  const cases = [{
    agenda: "a1", scenario: "성능", question: "60fps?",
    answers: [
      { role: "PM", stance: "yes", answer: "필요하다", reason: "r1" },
      { role: "디자인", stance: "yes", answer: "필요하다", reason: "r2" },
    ],
  }];
  assert.equal(answerCandidates(cases).length, 0);
});

// ── caseQuestionCandidates ───────────────────────────────

test("caseQuestionCandidates: 사례마다 후보 하나, 모든 역할 포함", () => {
  const cases = [
    { agenda: "a1", scenario: "s1", question: "Q1" },
    { agenda: "a2", scenario: "s2", question: "Q2" },
  ];
  const roles = ["PM", "디자인"];
  const result = caseQuestionCandidates(cases, roles);
  assert.equal(result.length, 2);
  assert.deepEqual(result[0].roles, roles);
  assert.equal(result[0].agenda, "a1");
});

test("caseQuestionCandidates: 사례 없으면 빈 배열", () => {
  assert.equal(caseQuestionCandidates([], ["PM"]).length, 0);
});

// ── buildCandidates ──────────────────────────────────────

/** 최소 가짜 뷰. cases와 divergences만 있으면 된다. */
function emptyView(overrides: Partial<Pick<MeetingView, "cases" | "divergences">> = {}): MeetingView {
  return {
    meetingId: "mtg_1", cases: [], divergences: [],
    me: { participantId: "par_1", name: "PM", roleLabel: "PM", isOrganizer: true, tokenVersion: 1, removedAt: null, submittedAt: null },
    myCards: [], sharedCards: [], otherArtifacts: [], artifacts: [], candidates: [], aiRuns: [], events: [],
    agenda: [], runs: [], paraphrases: [], concerns: [], briefs: [], decisions: [], actions: [], precedents: [],
    readiness: { phase: "setup", submitted: 0, participants: 1, agendas: [], submitted1: 0, canPublishBrief: false, pendingConcerns: 0 },
    divergencesByCategory: { term: 0, constraint: 0, priority: 0, goal: 0, owner: 0 },
    todoForMe: { createCases: false, findDivergences: false, writeDecision: false },
    refIndex: {},
    ...overrides,
  } as unknown as MeetingView;
}

function baseCtx(overrides: Partial<BuildCandidatesCtx> = {}): BuildCandidatesCtx {
  return {
    view: emptyView(),
    roleOf: new Map<Id, string>([["par_1", "PM"], ["par_2", "디자인"]]),
    sharedCards: [],
    agendaKey: (id) => id,
    scenarioRoles: ["PM", "디자인"],
    cite: (type, id) => `${type}:${id}`,
    ...overrides,
  };
}

test("buildCandidates cards: goal 종류 카드는 제외된다", () => {
  const ctx = baseCtx({
    sharedCards: [
      { role: "PM", agendaKey: null, kind: "goal", text: "출시 목적" },
      { role: "디자인", agendaKey: null, kind: "goal", text: "다른 목적" },
      { role: "PM", agendaKey: "a1", kind: "constraint", text: "A" },
      { role: "디자인", agendaKey: "a1", kind: "constraint", text: "B" },
    ],
  });
  const result = buildCandidates("cards", ctx);
  // goal 카드 쌍은 제외돼야 하고 constraint 쌍만 후보가 된다.
  assert.equal(result.length, 1);
  assert.equal(result[0].category, "constraint");
  // key 접두사는 "cards" 소스는 "k"
  assert.ok(result[0].key.startsWith("k"));
});

test("buildCandidates cards: 후보 없으면 빈 배열", () => {
  const ctx = baseCtx({
    sharedCards: [
      { role: "PM", agendaKey: null, kind: "goal", text: "목적" },
      { role: "디자인", agendaKey: null, kind: "goal", text: "다른 목적" },
    ],
  });
  assert.equal(buildCandidates("cards", ctx).length, 0);
});

test("buildCandidates case-questions: trapCaseIds가 있으면 그 사례를 제외한다", () => {
  const view = emptyView({
    cases: [
      { id: "case_1", agendaId: "a1", scenario: "s", question: "Q1", status: "revealed", answers: null } as unknown as MeetingView["cases"][0],
      { id: "case_trap", agendaId: "a1", scenario: "s", question: "Q함정", status: "revealed", answers: null } as unknown as MeetingView["cases"][0],
    ],
  });
  const ctx = baseCtx({ view, trapCaseIds: new Set(["case_trap"]) });
  const result = buildCandidates("case-questions", ctx);
  assert.equal(result.length, 1);
  assert.ok(result[0].summary.includes("Q1"), "함정 사례 Q는 빠지고 Q1만 남아야 한다");
  assert.ok(!result[0].summary.includes("Q함정"));
});

test("buildCandidates cards+answers: 함정 사례 answers가 갈림 후보에 섞이지 않는다", () => {
  const trapId = "case_trap";
  const view = emptyView({
    cases: [
      {
        id: trapId, agendaId: "a1", scenario: "s", question: "함정?", status: "revealed",
        answers: [
          { participantId: "par_1", stance: "abstain", answer: "맥락에 없음", reason: "r" },
          { participantId: "par_2", stance: "yes", answer: "있음", reason: "r" },
        ],
      } as unknown as MeetingView["cases"][0],
    ],
  });
  const ctx = baseCtx({ view, trapCaseIds: new Set([trapId]) });
  // 함정 사례를 제외하면 갈림 답 후보가 없어야 한다.
  const result = buildCandidates("cards+answers", ctx);
  assert.equal(result.length, 0);
});

test("buildCandidates compare: AI 갈림만 후보로, key는 c 접두사", () => {
  const view = emptyView({
    divergences: [
      {
        id: "div_1", agendaId: "a1", origin: "ai", status: "candidate",
        category: "priority", route: "decide", summary: "우선순위 갈림",
        participantIds: ["par_1", "par_2"], citations: [],
      } as unknown as MeetingView["divergences"][0],
      {
        id: "div_2", agendaId: "a1", origin: "manual", status: "candidate",
        category: "constraint", route: "decide", summary: "수동 갈림",
        participantIds: ["par_1"], citations: [],
      } as unknown as MeetingView["divergences"][0],
    ],
  });
  const ctx = baseCtx({ view });
  const result = buildCandidates("compare", ctx);
  assert.equal(result.length, 1, "AI 기원만 남아야 한다");
  assert.equal(result[0].key, "c1");
  assert.equal(result[0].category, "priority");
});
