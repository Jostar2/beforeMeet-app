import { test } from "node:test";
import assert from "node:assert/strict";
import { compileBrief, type BriefInput } from "@/domain/brief";
import { precedentToMarkdown } from "@/domain/precedent";
import type { AgendaItem, Alignment, CaseAnswer, Divergence, Participant, StanceCard } from "@/domain/types";
import type { BriefContent, PrecedentDetail } from "@/domain/view-types";

// ── 픽스처(순수 입력) ─────────────────────────────────────

const T = "2026-11-01T00:00:00.000Z";
const person = (id: string, name: string, roleLabel: string, n: number): Participant => ({
  id, meetingId: "mtg_1", name, roleLabel, isOrganizer: id === "par_a", tokenVersion: 1, createdAt: `2026-11-01T00:00:0${n}.000Z`,
});
const agendaItem = (id: string, position: number, ownerId: string | null): AgendaItem => ({
  id, meetingId: "mtg_1", position, question: `${id} 질문?`, context: null, ownerId, reversibility: "one-way",
});
const card = (id: string, participantId: string, agendaId: string | null, kind: StanceCard["kind"] = "requirement", revision = 1): StanceCard => ({
  id, participantId, meetingId: "mtg_1", agendaId, kind, text: `${id} 문장`, origin: "manual", candidateId: null,
  revision, status: "shared", createdAt: T, updatedAt: T,
});
const answer = (id: string, caseId: string, participantId: string): CaseAnswer => ({
  id, caseId, participantId, stance: "answer", answer: "a", reason: "r", cardIds: [], revision: 1, submittedAt: T,
});
const div = (id: string, over: Partial<Divergence>): Divergence => ({
  id, meetingId: "mtg_1", agendaId: "agd_1", caseIds: [], category: "constraint", summary: `${id} 요지`,
  participantIds: ["par_a", "par_b"], citations: [{ type: "card", id: "card_a1", revision: 1 }], route: "inform",
  inform: null, origin: "ai", aiRunId: null, status: "accepted", declineReason: null, mergedInto: null,
  evidenceChanged: false, createdAt: T, triagedBy: "par_a", triagedAt: T, ...over,
});
const caseRow = (id: string, agendaId: string, status: "open" | "revealed", outcome: "aligned" | "diverged" | null) => ({
  id, meetingId: "mtg_1", agendaId, scenario: `${id} 상황`, question: `${id} 질문`, rationale: "", predicted: [],
  discriminating: true, origin: "manual" as const, aiRunId: null, revision: 1, status, outcome,
  revealedAt: status === "revealed" ? T : null, missingAtReveal: [], createdAt: T, answerTargets: ["par_a", "par_b"],
});

function baseInput(over: Partial<BriefInput> = {}): BriefInput {
  return {
    meeting: { id: "mtg_1", title: "회의", scheduledAt: null, goal: "출시 범위를 정한다", nonGoals: null, successCriteria: null, createdAt: T },
    participants: [person("par_a", "가", "PM", 1), person("par_b", "나", "백엔드", 2), person("par_c", "다", "디자인", 3)],
    agenda: [agendaItem("agd_1", 0, "par_a"), agendaItem("agd_2", 1, "par_b")],
    submissions: [{ participantId: "par_a", submittedAt: T }, { participantId: "par_b", submittedAt: T }, { participantId: "par_c", submittedAt: T }],
    cards: [card("card_a0", "par_a", null, "goal"), card("card_b0", "par_b", null, "goal"), card("card_a1", "par_a", "agd_1"), card("card_b1", "par_b", "agd_1")],
    paraphrases: [],
    cases: [],
    answers: [],
    divergences: [],
    concerns: [],
    precedents: [],
    ...over,
  };
}

const keys = (b: BriefContent, s: keyof BriefContent["sections"]) => b.sections[s].map((i) => i.key);
const allKeys = (b: BriefContent) => Object.values(b.sections).flat().map((i) => i.key);

// ── 섹션별 규칙 ───────────────────────────────────────────

test("goal: 목적이 없으면 인용 없이도 '목적 미정' 블록을 만들고 목적 카드를 나란히 인용한다", () => {
  const b = compileBrief(baseInput({ meeting: { ...baseInput().meeting, goal: "  " } }));
  assert.deepEqual(keys(b, "goal"), ["goal"]);
  const g = b.sections.goal[0];
  assert.equal(g.title, "목적 미정");
  assert.deepEqual(g.refs, [{ type: "card", id: "card_a0", revision: 1 }, { type: "card", id: "card_b0", revision: 1 }]);
  assert.deepEqual(g.participantIds, ["par_a", "par_b"]);

  const empty = compileBrief(baseInput({ meeting: { ...baseInput().meeting, goal: null }, cards: [] }));
  assert.deepEqual(keys(empty, "goal"), ["goal"]);
  assert.deepEqual(empty.sections.goal[0].refs, []);
});

test("goal: 목적이 있고 목적 갈림이 없으면 블록이 없다. goal 분류·clarify-goal 경로·안건 없는 decide는 목적 블록으로 간다", () => {
  assert.deepEqual(keys(compileBrief(baseInput()), "goal"), []);
  const b = compileBrief(baseInput({
    divergences: [
      div("div_g1", { agendaId: null, category: "goal", route: "clarify-goal", citations: [{ type: "card", id: "card_b0", revision: 1 }] }),
      div("div_g2", { agendaId: "agd_1", category: "term", route: "clarify-goal" }),
      div("div_g3", { agendaId: null, category: "priority", route: "decide" }),
    ],
  }));
  assert.deepEqual(keys(b, "goal"), ["goal"]);
  const g = b.sections.goal[0];
  assert.equal(g.title, "목적 이해 차이");
  assert.deepEqual(g.divergenceIds, ["div_g1", "div_g2", "div_g3"]);
  // 목적 카드 다음에 갈림 인용, 중복 없음
  assert.deepEqual(g.refs.map((r) => r.id), ["card_a0", "card_b0", "card_a1"]);
  assert.deepEqual(keys(b, "decide"), []);
  assert.deepEqual(keys(b, "inform"), []);
});

test("goal: 목적이 있는데 목적 갈림에 인용이 하나도 없으면 블록을 만들지 않는다", () => {
  const b = compileBrief(baseInput({ cards: [], divergences: [div("div_g1", { agendaId: null, category: "goal", route: "clarify-goal", citations: [] })] }));
  assert.deepEqual(keys(b, "goal"), []);
});

test("owner: 결정권자 없는 안건, 빠진 결정권자, owner 분류 항목", () => {
  const b = compileBrief(baseInput({
    participants: [person("par_a", "가", "PM", 1), person("par_c", "다", "디자인", 3)], // par_b 빠짐
    agenda: [agendaItem("agd_1", 0, null), agendaItem("agd_2", 1, "par_b"), agendaItem("agd_3", 2, "par_a")],
    divergences: [div("div_o", { agendaId: "agd_1", category: "owner", route: "decide" })],
  }));
  assert.deepEqual(keys(b, "owner"), ["owner:agd_1", "owner-div:div_o", "owner:agd_2"]);
  assert.equal(b.sections.owner[0].refs.length, 0); // 구조 사실
  assert.equal(b.sections.owner[1].refs.length, 1);
  assert.equal(b.metrics.agendasWithoutOwner, 2);
  assert.deepEqual(keys(b, "decide"), []); // owner 분류는 decide로 가지 않는다
});

test("aligned: 공개되고 aligned인 사례만, 근거는 공개된 답", () => {
  const b = compileBrief(baseInput({
    cases: [caseRow("case_1", "agd_1", "revealed", "aligned"), caseRow("case_2", "agd_1", "revealed", "diverged"), caseRow("case_3", "agd_1", "open", null)],
    answers: [answer("ans_2", "case_1", "par_b"), answer("ans_1", "case_1", "par_a"), answer("ans_3", "case_2", "par_a")],
  }));
  assert.deepEqual(keys(b, "aligned"), ["aligned:case_1"]);
  assert.deepEqual(b.sections.aligned[0].refs, [{ type: "answer", id: "ans_1", revision: 1 }, { type: "answer", id: "ans_2", revision: 1 }]);
  assert.deepEqual(b.sections.aligned[0].caseIds, ["case_1"]);
});

test("aligned: 답이 하나도 없으면(인용 없음) 항목을 만들지 않는다", () => {
  const b = compileBrief(baseInput({ cases: [caseRow("case_1", "agd_1", "revealed", "aligned")] }));
  assert.deepEqual(keys(b, "aligned"), []);
});

test("inform: 누가 → 누구에게: 무엇, inform 필드를 채우고 인용 없는 항목은 뺀다", () => {
  const b = compileBrief(baseInput({
    divergences: [
      div("div_i1", { inform: { fromId: "par_b", toIds: ["par_a", "par_c"], what: "응답 한도는 200ms" } }),
      div("div_i2", { citations: [] }),
    ],
  }));
  assert.deepEqual(keys(b, "inform"), ["inform:div_i1"]);
  const i = b.sections.inform[0];
  assert.equal(i.body, "나(백엔드) → 가(PM), 다(디자인): 응답 한도는 200ms");
  assert.deepEqual(i.inform, { fromId: "par_b", toIds: ["par_a", "par_c"], what: "응답 한도는 200ms" });
  assert.deepEqual(i.participantIds, ["par_a", "par_b", "par_c"]);
});

test("decide: 안건별로 묶고 결정권자·되돌림 가능성을 붙이며 position 순으로 정렬한다", () => {
  const b = compileBrief(baseInput({
    agenda: [agendaItem("agd_9", 0, "par_b"), agendaItem("agd_1", 1, "par_a")],
    divergences: [
      div("div_d2", { agendaId: "agd_1", category: "priority", route: "decide", citations: [{ type: "card", id: "card_b1", revision: 1 }] }),
      div("div_d1", { agendaId: "agd_1", category: "term", route: "decide" }),
      div("div_d3", { agendaId: "agd_9", category: "priority", route: "decide" }),
    ],
  }));
  assert.deepEqual(keys(b, "decide"), ["decide:agd_9", "decide:agd_1"]);
  const d = b.sections.decide[1];
  assert.deepEqual(d.divergenceIds, ["div_d1", "div_d2"]);
  assert.equal(d.ownerId, "par_a");
  assert.equal(d.reversibility, "one-way");
  assert.deepEqual(d.categories, ["term", "priority"]);
  assert.deepEqual(d.refs.map((r) => r.id), ["card_a1", "card_b1"]);
});

test("decide: 결정권자 없는 안건은 ownerId null로 decide에 남고 owner 블록에도 나온다", () => {
  const b = compileBrief(baseInput({
    agenda: [agendaItem("agd_1", 0, null)],
    divergences: [div("div_d", { route: "decide", category: "priority" })],
  }));
  assert.equal(b.sections.decide[0].ownerId, null);
  assert.deepEqual(keys(b, "owner"), ["owner:agd_1"]);
});

test("pending: 미제출 참석자, 공개되지 않은 사례, 비교하지 않은 안건", () => {
  const b = compileBrief(baseInput({
    submissions: [{ participantId: "par_a", submittedAt: T }, { participantId: "par_b", submittedAt: null }],
    cases: [caseRow("case_o", "agd_2", "open", null), caseRow("case_r", "agd_1", "revealed", "aligned")],
    answers: [answer("ans_1", "case_r", "par_a")],
  }));
  assert.deepEqual(keys(b, "pending"), ["pending:submit:par_b", "pending:submit:par_c", "pending:case:case_o", "pending:agenda:agd_2"]);
  assert.equal(b.metrics.submitted, 1);
});

test("precedents: 연결된 active 판례만", () => {
  const b = compileBrief(baseInput({
    precedents: [
      { id: "prc_2", code: "BM-0002", statement: "새 결정", status: "active" },
      { id: "prc_1", code: "BM-0001", statement: "옛 결정", status: "superseded" },
    ],
  }));
  assert.deepEqual(keys(b, "precedents"), ["precedent:prc_2"]);
  assert.equal(b.sections.precedents[0].title, "BM-0002");
});

test("accepted가 아닌 분류 항목(candidate·snoozed·declined·merged)은 어느 섹션에도 들어가지 않는다", () => {
  const statuses = ["candidate", "snoozed", "declined", "merged"] as const;
  const b = compileBrief(baseInput({
    meeting: { ...baseInput().meeting, goal: null },
    divergences: statuses.flatMap((status, i) => [
      div(`div_i${i}`, { status, inform: { fromId: "par_a", toIds: ["par_b"], what: "x" } }),
      div(`div_d${i}`, { status, route: "decide", category: "priority" }),
      div(`div_o${i}`, { status, category: "owner", route: "decide" }),
      div(`div_g${i}`, { status, category: "goal", route: "clarify-goal" }),
    ]),
  }));
  const ids = Object.values(b.sections).flat().flatMap((i) => i.divergenceIds);
  assert.deepEqual(ids, []);
  assert.deepEqual(keys(b, "inform"), []);
  assert.deepEqual(keys(b, "decide"), []);
  assert.deepEqual(keys(b, "owner"), []);
  assert.deepEqual(b.metrics.divergencesByCategory, { term: 0, constraint: 0, priority: 0, goal: 0, owner: 0 });
  assert.equal(b.metrics.pendingCandidates, 4);
});

test("섹션 순서와 전체 key가 정해져 있다", () => {
  const b = compileBrief(baseInput({
    meeting: { ...baseInput().meeting, goal: null },
    agenda: [agendaItem("agd_1", 0, "par_a"), agendaItem("agd_2", 1, null)],
    cases: [caseRow("case_1", "agd_1", "revealed", "aligned")],
    answers: [answer("ans_1", "case_1", "par_a")],
    divergences: [div("div_i", { inform: { fromId: "par_a", toIds: ["par_b"], what: "w" } }), div("div_d", { route: "decide", category: "priority" })],
    precedents: [{ id: "prc_1", code: "BM-0001", statement: "s", status: "active" }],
  }));
  assert.deepEqual(Object.keys(b.sections), ["goal", "owner", "aligned", "inform", "decide", "pending", "precedents"]);
  assert.deepEqual(allKeys(b), ["goal", "owner:agd_2", "aligned:case_1", "inform:div_i", "decide:agd_1", "pending:agenda:agd_2", "precedent:prc_1"]);
});

// ── 결정성 ────────────────────────────────────────────────

test("같은 입력 두 번 → 같은 결과·같은 hash, 입력 배열 순서가 달라도 같다", () => {
  const input = baseInput({
    meeting: { ...baseInput().meeting, goal: null },
    cases: [caseRow("case_1", "agd_1", "revealed", "aligned"), caseRow("case_2", "agd_2", "open", null)],
    answers: [answer("ans_1", "case_1", "par_a"), answer("ans_2", "case_1", "par_b")],
    divergences: [div("div_i", {}), div("div_d", { route: "decide", category: "priority" }), div("div_c", { status: "candidate" })],
    concerns: [{ id: "con_1", meetingId: "mtg_1", targetType: "brief-item", targetId: "goal", raiserId: "par_b", text: "t", status: "open", resolvedBy: null, reason: null, createdAt: T, resolvedAt: null }],
  });
  const a = compileBrief(input);
  const b = compileBrief(structuredClone(input));
  assert.deepEqual(a, b);
  assert.equal(a.inputHash, b.inputHash);
  assert.match(a.inputHash, /^[0-9a-f]{64}$/);

  const shuffled: BriefInput = {
    ...structuredClone(input),
    participants: [...input.participants].reverse(),
    cards: [...input.cards].reverse(),
    cases: [...input.cases].reverse(),
    answers: [...input.answers].reverse(),
    divergences: [...input.divergences].reverse(),
    submissions: [...input.submissions].reverse(),
  };
  assert.deepEqual(compileBrief(shuffled), a);
});

test("의미 있는 필드가 바뀌면 hash가 바뀌고, 무관한 필드(카드 문장·시각)는 hash를 바꾸지 않는다", () => {
  const input = baseInput({ divergences: [div("div_i", {})] });
  const h = compileBrief(input).inputHash;
  const changed = (over: Partial<BriefInput>) => compileBrief({ ...input, ...over }).inputHash;
  assert.notEqual(changed({ cards: input.cards.map((c) => (c.id === "card_a1" ? { ...c, revision: 2 } : c)) }), h);
  assert.notEqual(changed({ divergences: [div("div_i", { status: "declined" })] }), h);
  assert.notEqual(changed({ meeting: { ...input.meeting, goal: null } }), h);
  assert.notEqual(changed({ agenda: [agendaItem("agd_1", 0, null), agendaItem("agd_2", 1, "par_b")] }), h);
  assert.equal(changed({ cards: input.cards.map((c) => ({ ...c, text: "다른 문장", updatedAt: "2027-01-01T00:00:00.000Z" })) }), h);
});

test("metrics", () => {
  const b = compileBrief(baseInput({
    cases: [caseRow("case_1", "agd_1", "revealed", "diverged"), caseRow("case_2", "agd_1", "open", null)],
    divergences: [div("div_1", {}), div("div_2", { category: "priority", route: "decide" }), div("div_3", { status: "candidate" })],
    concerns: [{ id: "con_1", meetingId: "mtg_1", targetType: "brief-item", targetId: "goal", raiserId: "par_b", text: "t", status: "open", resolvedBy: null, reason: null, createdAt: T, resolvedAt: null }],
  }));
  assert.deepEqual(b.metrics, {
    participants: 3, submitted: 3, casesOpen: 1, casesRevealed: 1,
    divergencesByCategory: { term: 0, constraint: 1, priority: 1, goal: 0, owner: 0 },
    agendasWithoutOwner: 0, openConcerns: 1, pendingCandidates: 1,
  });
});

test("#34 이의만 바뀌면 inputHash가 바뀌지 않는다(게시 후 바뀜이 되지 않음). metrics.openConcerns는 그대로 센다", () => {
  const concern = (id: string, targetId: string) => ({ id, meetingId: "mtg_1", targetType: "brief-item" as const, targetId, raiserId: "par_b", text: "t", status: "open" as const, resolvedBy: null, reason: null, createdAt: T, resolvedAt: null });
  const input = baseInput({ divergences: [div("div_i", {})] });
  const none = compileBrief(input);
  const one = compileBrief({ ...input, concerns: [concern("con_1", "inform:div_i")] });
  const two = compileBrief({ ...input, concerns: [concern("con_1", "inform:div_i"), concern("con_2", "goal")] });
  assert.equal(one.inputHash, none.inputHash);
  assert.equal(two.inputHash, none.inputHash);
  assert.deepEqual([none.metrics.openConcerns, one.metrics.openConcerns, two.metrics.openConcerns], [0, 1, 2]);
  assert.deepEqual(one.sections, none.sections, "이의는 섹션 내용에 들어가지 않는다(뷰에서 key로 붙는다)");
});

test("#19 목적 블록: 목적 분류 항목은 id 순으로 요지를 잇는다(입력 순서와 무관)", () => {
  const goalDivs = [
    div("div_g2", { agendaId: null, category: "goal", route: "clarify-goal", summary: "둘째 요지", citations: [{ type: "card", id: "card_b0", revision: 1 }] }),
    div("div_g1", { agendaId: null, category: "goal", route: "clarify-goal", summary: "첫째 요지", citations: [{ type: "card", id: "card_a0", revision: 1 }] }),
  ];
  const a = compileBrief(baseInput({ divergences: goalDivs }));
  const b = compileBrief(baseInput({ divergences: [...goalDivs].reverse() }));
  assert.equal(a.sections.goal[0].body, "첫째 요지\n둘째 요지");
  assert.deepEqual(a, b);
});

// ── 판례 Markdown ─────────────────────────────────────────

function detail(over: Partial<PrecedentDetail> = {}): PrecedentDetail {
  return {
    id: "prc_1", code: "BM-0001", agendaQuestion: "완료의 기준은?", caseSummary: "", statement: "배포까지가 완료", categories: ["term"],
    owner: { name: "가", roleLabel: "PM" }, roles: ["PM", "백엔드"], status: "superseded", supersededByCode: "BM-0002",
    actionsReflected: 1, actionsTotal: 2, evidenceChanged: true, createdAt: T, supersedesCode: null,
    actions: [
      { assignee: "나", text: "정의 문서 고치기", status: "reflected", link: "https://example.com/pr/1" },
      { assignee: "다", text: "시안 체크리스트", status: "proposed", link: null },
    ],
    snapshot: {
      meetingTitle: "주간 조율", goal: "출시", agendaQuestion: "완료의 기준은?", owner: { name: "가", roleLabel: "PM" },
      cases: [{ scenario: "시안은 됐고 배포 전", question: "완료인가?", answers: [
        { name: "가", roleLabel: "PM", stance: "answer", answer: "아니다", reason: "배포 전" },
        { name: "다", roleLabel: "디자인", stance: "not-mine", answer: "", reason: "" },
      ] }],
      divergences: [{ category: "term", route: "decide", summary: "완료의 뜻이 다르다" }],
      decision: {
        statement: "배포까지가 완료", rationale: "사용자 기준", dissent: "디자인은 시안 확정을 원함", consequences: "디자인 일정이 늦음",
        confirmation: "릴리스 노트", reviewAt: "2027-01-01", appliesWhen: null, origin: "ai-edited",
      },
      actions: [{ assignee: "나", text: "정의 문서 고치기" }], approvedAt: T,
    },
    ...over,
  };
}

test("precedentToMarkdown: MADR 순서", () => {
  const md = precedentToMarkdown(detail());
  const order = ["# BM-0001", "- 상태: 대체됨 → BM-0002", "- 결정권자: 가 · PM", "- 승인 시각:", "## 결정", "## 이유", "## 사례", "## 역할별 답",
    "## 갈린 지점", "## 반대 의견", "## 손해 보는 역할", "## 확인 방법", "## 재검토일", "## 적용 조건", "## 후속 작업", "## 대체 관계", "## 근거 변경됨"];
  let at = -1;
  for (const marker of order) {
    const i = md.indexOf(marker);
    assert.ok(i > at, `${marker}가 순서대로 나와야 한다`);
    at = i;
  }
  assert.ok(md.includes("| 디자인 | 다 | 내 소관 아님 |"));
  assert.ok(md.includes("작업반영 1/2"));
  assert.ok(md.includes("(작업반영: https://example.com/pr/1)"));
  assert.ok(!precedentToMarkdown(detail({ evidenceChanged: false })).includes("근거 변경됨"));
});

test("precedentToMarkdown: 사용자 입력의 HTML·Markdown 문법을 무력화한다", () => {
  const base = detail();
  const md = precedentToMarkdown(detail({
    snapshot: {
      ...base.snapshot,
      decision: { ...base.snapshot.decision, statement: "<script>alert(1)</script> [링크](javascript:x) **굵게**\n# 제목", rationale: "a|b" },
      cases: [{ scenario: "s", question: "q", answers: [{ name: "가|나", roleLabel: "PM", stance: "answer", answer: "x\ny", reason: "r" }] }],
    },
  }));
  assert.ok(!md.includes("<script>"));
  assert.ok(md.includes("&lt;script&gt;"));
  assert.ok(md.includes("\\[링크\\](javascript:x)"));
  assert.ok(md.includes("\\*\\*굵게\\*\\*"));
  assert.ok(md.includes("\\# 제목"));
  assert.ok(md.includes("| PM | 가\\|나 | x y | r |"));
});

// ── 정렬(alignments) 연동 ─────────────────────────────────

const aln = (id: string, over: Partial<Alignment>): Alignment => ({
  id, meetingId: "mtg_1", agendaId: "agd_1", bucket: "agreed", category: "priority",
  summary: `${id} 요지`, participantIds: ["par_a", "par_b"],
  citations: [{ type: "card", id: "card_a1", revision: 1 }],
  route: null, inform: null, origin: "ai", aiRunId: null, status: "accepted",
  confidence: "normal", note: null, declineReason: null, evidenceChanged: false,
  createdAt: T, acceptedBy: "par_a", acceptedAt: T, ...over,
});

test("정렬 agreed: 수락된 것만 '이미 맞는 것'으로 들어간다", () => {
  const b = compileBrief(baseInput({
    alignments: [
      aln("aln_1", {}),
      aln("aln_2", { status: "proposed" }),   // 수락 전에는 브리프에 못 들어간다
      aln("aln_3", { status: "dismissed" }),
    ],
  }));
  assert.deepEqual(keys(b, "aligned"), ["aligned-aln:aln_1"]);
  assert.deepEqual(b.sections.aligned[0].alignmentIds, ["aln_1"]);
  assert.equal(b.sections.aligned[0].title, "agd_1 질문?");
});

test("정렬: 근거가 없는 항목은 공유 산출물에 넣지 않는다", () => {
  const b = compileBrief(baseInput({
    alignments: [aln("aln_1", { citations: [] })],
  }));
  assert.deepEqual(allKeys(b).filter((k) => k.includes("aln")), []);
});

test("정렬 share: '정보 공유로 풀리는 것'에 누가 → 누구에게로 들어간다", () => {
  const b = compileBrief(baseInput({
    alignments: [aln("aln_s", {
      bucket: "share", category: "constraint", route: "inform",
      inform: { fromId: "par_b", toIds: ["par_a"], what: "응답 한도 200ms" },
    })],
  }));
  assert.deepEqual(keys(b, "inform"), ["inform-aln:aln_s"]);
  assert.equal(b.sections.inform[0].body, "나(백엔드) → 가(PM): 응답 한도 200ms");
});

test("정렬 decide: 안건별로 묶여 '회의에서 정할 것'에 들어간다", () => {
  const b = compileBrief(baseInput({
    alignments: [
      aln("aln_d1", { bucket: "decide", category: "priority", route: "decide", summary: "일정 우선" }),
      aln("aln_d2", { bucket: "decide", category: "term", route: "decide", summary: "완료의 뜻" }),
    ],
  }));
  assert.deepEqual(keys(b, "decide"), ["decide-aln:agd_1"]);
  const d = b.sections.decide[0];
  assert.equal(d.body, "일정 우선\n완료의 뜻");
  assert.deepEqual(d.alignmentIds, ["aln_d1", "aln_d2"]);
  assert.equal(d.ownerId, "par_a");
});

test("정렬과 갈린 지점이 같이 있으면 둘 다 들어가고 key가 겹치지 않는다", () => {
  const b = compileBrief(baseInput({
    divergences: [div("div_1", { route: "decide", category: "priority" })],
    alignments: [aln("aln_d", { bucket: "decide", route: "decide" })],
  }));
  const decide = keys(b, "decide");
  assert.equal(decide.length, 2);
  assert.equal(new Set(decide).size, 2, "key가 겹치지 않는다");
  assert.ok(decide.includes("decide-aln:agd_1"));
  assert.ok(decide.includes("decide:agd_1"));
});

test("정렬: 같은 입력이면 같은 결과(결정적)", () => {
  const input = baseInput({ alignments: [aln("aln_d2", {}), aln("aln_d1", {})] });
  const a = compileBrief(input);
  const c = compileBrief(baseInput({ alignments: [aln("aln_d1", {}), aln("aln_d2", {})] }));
  assert.deepEqual(a.sections.aligned.map((i) => i.key), c.sections.aligned.map((i) => i.key));
  assert.equal(a.inputHash, c.inputHash);
});

test("정렬: alignments 상태·요지·근거 변경이 바뀌면 briefInputHash도 바뀐다", () => {
  const base = compileBrief(baseInput({ alignments: [aln("aln_1", {})] })).inputHash;
  const dismissed = compileBrief(baseInput({ alignments: [aln("aln_1", { status: "dismissed" })] })).inputHash;
  const stale = compileBrief(baseInput({ alignments: [aln("aln_1", { evidenceChanged: true })] })).inputHash;
  const edited = compileBrief(baseInput({ alignments: [aln("aln_1", { summary: "바뀐 요지" })] })).inputHash;
  assert.notEqual(base, dismissed);
  assert.notEqual(base, stale);
  assert.notEqual(base, edited);
});
