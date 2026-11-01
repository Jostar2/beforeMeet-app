import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { AiOutputError, FixtureTransport, type AiCallRequest, type AiCallResult, type AiTransport, type AiUsage } from "@/ai/transport";
import { DomainError } from "@/domain/errors";
import { buildExtractInput, cutQuote, runExtract, type ExtractInput } from "@/ai/stages/extract";
import { runCases, type CasesInput } from "@/ai/stages/cases";
import { runCompare, type CompareInput } from "@/ai/stages/compare";
import { runDecisionDraft, type DecisionDraftInput } from "@/ai/stages/decision-draft";
import { AiStageError } from "@/ai/stages/shared";

const SETTING = { model: "gpt-6-sol", effort: "low" as const };

/** 준비한 출력(또는 오류)을 차례로 돌려주고 요청을 기록하는 가짜 transport. */
class Scripted implements AiTransport {
  calls: AiCallRequest[] = [];
  constructor(private readonly replies: (unknown | Error)[], private readonly usage: AiUsage | null = { inputTokens: 10, outputTokens: 5, costUsd: 0.001 }) {}
  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    this.calls.push(req);
    const next = this.replies.shift();
    if (next === undefined) throw new Error("준비한 응답이 없습니다");
    if (next instanceof Error) throw next;
    return { output: next, usage: this.usage, model: req.model };
  }
}

const LINES = ["# 결제 실패 처리", "", "재시도 버튼은 3초 뒤에 보인다.", "이중 결제는 절대 안 된다.", ...Array.from({ length: 40 }, (_, i) => `줄 ${i + 5}`)];

function extractInput(): ExtractInput {
  return buildExtractInput(
    { goal: "결제 실패 화면 합의", nonGoals: null, successCriteria: null },
    [{ id: "agd_1", question: "끊기면 어떻게?", context: null }],
    { participantId: "par_1", roleLabel: "백엔드" },
    [{ id: "art_1", name: "note.md", kind: "doc", content: LINES.join("\n") }],
  );
}

test("extract: 앱이 원문에서 quote를 자르고, 없는 id·범위 밖 줄은 버린다", async () => {
  const t = new Scripted([{
    candidates: [
      { agendaId: "agd_1", kind: "constraint", text: "이중 결제 금지", needsConfirmation: false, evidence: [
        { artifactId: "art_1", startLine: 3, endLine: 4 },
        { artifactId: "art_X", startLine: 1, endLine: 1 }, // 없는 작업물
        { artifactId: "art_1", startLine: 40, endLine: 99 }, // 범위 밖
        { artifactId: "art_1", startLine: 0, endLine: 1 }, // 0번 줄
        { artifactId: "art_1", startLine: 4, endLine: 3 }, // 거꾸로
        { artifactId: "art_1", startLine: 2, endLine: 2 }, // 빈 줄
        { artifactId: "art_1", startLine: 3, endLine: 4 }, // 중복
      ] },
      { agendaId: "agd_NOPE", kind: "question", text: "재시도 시간?", needsConfirmation: false, evidence: [{ artifactId: "art_9", startLine: 1, endLine: 1 }] },
    ],
  }]);
  const r = await runExtract(t, SETTING, extractInput());
  assert.equal(r.output.length, 2);
  assert.deepEqual(r.output[0].evidence, [{ artifactId: "art_1", startLine: 3, endLine: 4, quote: "재시도 버튼은 3초 뒤에 보인다.\n이중 결제는 절대 안 된다." }]);
  assert.equal(r.output[0].needsConfirmation, false);
  assert.equal(r.output[1].agendaId, null, "없는 안건 id는 null로");
  assert.deepEqual(r.output[1].evidence, []);
  assert.equal(r.output[1].needsConfirmation, true, "근거가 0개가 되면 확인 필요로 남긴다");
  assert.equal(r.dropped, 6 + 2);
  assert.equal(t.calls.length, 1);
  // 프롬프트에는 줄 번호가 붙는다.
  assert.match(t.calls[0].user, / 3\| 재시도 버튼은 3초 뒤에 보인다\./);
  assert.equal(t.calls[0].schemaName, "extract");
  assert.deepEqual(t.calls[0].input, extractInput());
});

test("extract: 인용은 최대 20줄·2000자", () => {
  const lines = Array.from({ length: 50 }, (_, i) => `line${i + 1}`);
  const a = cutQuote(lines, 5, 50);
  assert.equal(a.endLine, 24);
  assert.equal(a.quote.split("\n").length, 20);
  const long = Array.from({ length: 10 }, () => "가".repeat(900));
  const b = cutQuote(long, 1, 10);
  assert.equal(b.endLine, 2);
  assert.ok(b.quote.length <= 2000);
  const one = cutQuote(["😀".repeat(1500)], 1, 1);
  assert.ok(one.quote.length <= 2000);
  assert.ok(one.quote.isWellFormed(), "서로게이트 쌍을 가르지 않는다");
});

test("extract: 모델이 quote를 넣으면(스키마 위반) 오류를 붙여 1회 재시도한다", async () => {
  const bad = { candidates: [{ agendaId: null, kind: "question", text: "q", needsConfirmation: false, evidence: [{ artifactId: "art_1", startLine: 1, endLine: 1, quote: "모델이 지어낸 인용" }] }] };
  const good = { candidates: [{ agendaId: null, kind: "question", text: "q", needsConfirmation: false, evidence: [{ artifactId: "art_1", startLine: 1, endLine: 1 }] }] };
  const t = new Scripted([bad, good]);
  const r = await runExtract(t, SETTING, extractInput());
  assert.equal(t.calls.length, 2);
  assert.equal(t.calls[1].model, SETTING.model, "같은 모델로 재시도");
  assert.ok(t.calls[1].user.startsWith(t.calls[0].user), "원래 user 뒤에 붙인다");
  assert.match(t.calls[1].user, /\[이전 응답 오류\][\s\S]*evidence/);
  assert.equal(r.output[0].evidence[0].quote, "# 결제 실패 처리", "인용은 앱이 원문에서 자른다");
  assert.deepEqual(r.usage, { inputTokens: 20, outputTokens: 10, costUsd: 0.002 }, "두 호출 사용량 합계");
});

test("재시도해도 검증 실패면 AiStageError(ai_failed, 한국어), 사용량은 남긴다", async () => {
  const t = new Scripted([{ wrong: 1 }, { cases: [] }]);
  const input: CasesInput = { purpose: { goal: null, nonGoals: null, successCriteria: null }, agenda: { id: "agd_1", question: "q", context: null }, participants: [] };
  await assert.rejects(runCases(t, SETTING, input), (e: unknown) => {
    assert.ok(e instanceof AiStageError);
    assert.equal(e.code, "ai_failed");
    assert.match(e.message, /두 번 모두 형식 검증을 통과하지 못했습니다/);
    assert.deepEqual(e.usage, { inputTokens: 20, outputTokens: 10, costUsd: 0.002 });
    return true;
  });
  assert.equal(t.calls.length, 2);
});

test("JSON이 아닌 응답(AiOutputError)도 재시도, 전송 오류는 재시도하지 않는다", async () => {
  const ok = { candidates: [] };
  const t1 = new Scripted([new AiOutputError("모델 응답이 JSON이 아닙니다: ##"), ok]);
  const r = await runExtract(t1, SETTING, extractInput());
  assert.equal(t1.calls.length, 2);
  assert.deepEqual(r.output, []);
  const t2 = new Scripted([new DomainError("ai_failed", "게이트웨이가 HTTP 502로 응답했습니다."), ok]);
  await assert.rejects(runExtract(t2, SETTING, extractInput()), (e: unknown) => e instanceof DomainError && /HTTP 502/.test(e.message));
  assert.equal(t2.calls.length, 1);
});

function casesInput(): CasesInput {
  return {
    purpose: { goal: "g", nonGoals: null, successCriteria: null },
    agenda: { id: "agd_1", question: "끊기면?", context: null },
    participants: [
      { id: "par_1", name: "가", roleLabel: "디자인", cards: [{ id: "card_1", kind: "requirement", text: "즉시 실패 화면", revision: 1 }], goalCards: [{ id: "card_g1", kind: "goal", text: "목적1", revision: 1 }] },
      { id: "par_2", name: "나", roleLabel: "백엔드", cards: [{ id: "card_2", kind: "constraint", text: "이중 결제 금지", revision: 3 }], goalCards: [] },
    ],
  };
}

test("cases: 2~4개, 남의 카드·없는 참석자 근거는 버리고 distinctGroups≥2면 판별력", async () => {
  const t = new Scripted([{
    cases: [
      { scenario: "s1", question: "q1", rationale: "r1", distinctGroups: 2, predicted: [
        { participantId: "par_1", answer: "예", cardIds: ["card_1", "card_2"] }, // card_2는 남의 카드
        { participantId: "par_2", answer: "아니오", cardIds: ["card_2"] },
        { participantId: "par_9", answer: "?", cardIds: ["card_1"] }, // 없는 참석자
      ] },
      { scenario: "s2", question: "q2", rationale: "r2", distinctGroups: 2, predicted: [
        { participantId: "par_1", answer: "예", cardIds: ["card_g1"] },
        { participantId: "par_2", answer: "아니오", cardIds: ["card_zzz"] }, // 근거 0개 → 이 예상 답 버림
      ] },
      { scenario: "s3", question: "q3", rationale: "r3", distinctGroups: 1, predicted: [{ participantId: "par_9", answer: "x", cardIds: ["card_1"] }] }, // 사례 통째로 버림
    ],
  }]);
  const r = await runCases(t, SETTING, casesInput());
  assert.equal(r.output.length, 2);
  assert.deepEqual(r.output[0].predicted, [
    { participantId: "par_1", answer: "예", cardIds: ["card_1"] },
    { participantId: "par_2", answer: "아니오", cardIds: ["card_2"] },
  ]);
  assert.equal(r.output[0].discriminating, true);
  assert.equal(r.output[1].predicted.length, 1);
  assert.equal(r.output[1].discriminating, false, "예상 답이 1개만 남으면 묶음도 1개");
  assert.equal(r.output[0].agendaId, "agd_1");
  // 1(card_2) + 1(par_9) + 1(card_zzz) + 1(근거 0개 예상 답) + 1(par_9) + 1(빈 사례)
  assert.equal(r.dropped, 6);
});

test("cases: 1개나 5개면 스키마 위반으로 재시도", async () => {
  const one = { cases: [{ scenario: "s", question: "q", rationale: "r", distinctGroups: 2, predicted: [{ participantId: "par_1", answer: "a", cardIds: ["card_1"] }] }] };
  const t = new Scripted([one, { cases: Array(5).fill(one.cases[0]) }]);
  await assert.rejects(runCases(t, SETTING, casesInput()), AiStageError);
  assert.equal(t.calls.length, 2);
  assert.match(t.calls[1].user, /cases/);
});

function compareInput(): CompareInput {
  return {
    scope: "agenda",
    purpose: { goal: "g", nonGoals: null, successCriteria: null },
    agenda: { id: "agd_1", question: "q", context: null },
    participants: [
      { id: "par_1", name: "가", roleLabel: "디자인", cards: [{ id: "card_1", kind: "requirement", text: "t1", revision: 2 }] },
      { id: "par_2", name: "나", roleLabel: "백엔드", cards: [{ id: "card_2", kind: "constraint", text: "t2", revision: 5 }] },
    ],
    cases: [{ id: "case_1", scenario: "s", question: "q", answers: [
      { id: "ans_1", participantId: "par_1", stance: "answer", answer: "예", reason: "r", cardIds: ["card_1"], revision: 1 },
      { id: "ans_2", participantId: "par_2", stance: "answer", answer: "아니오", reason: "r", cardIds: ["card_2"], revision: 2 },
    ] }],
    rejectedParaphrases: [],
  };
}

test("compare: citations는 입력의 현재 revision으로 Ref를 만들고, 근거 없는 후보는 버린다", async () => {
  const t = new Scripted([{
    divergences: [
      { category: "constraint", summary: "제약", participantIds: ["par_1", "par_2", "par_X"], citationIds: ["card_2", "ans_1", "art_1", "cand_1"], caseIds: ["case_1", "case_9"], route: "inform",
        inform: { fromId: "par_2", toIds: ["par_1", "par_X"], what: "한도 공유" } },
      { category: "priority", summary: "근거 없음", participantIds: ["par_1"], citationIds: ["card_404"], caseIds: [], route: "decide", inform: null },
      { category: "term", summary: "말뜻", participantIds: ["par_1"], citationIds: ["ans_2"], caseIds: [], route: "inform", inform: { fromId: "par_X", toIds: ["par_1"], what: "x" } },
    ],
  }]);
  const r = await runCompare(t, SETTING, compareInput());
  assert.equal(r.output.length, 2);
  const d = r.output[0];
  assert.deepEqual(d.citations, [{ type: "card", id: "card_2", revision: 5 }, { type: "answer", id: "ans_1", revision: 1 }]);
  assert.deepEqual(d.participantIds, ["par_1", "par_2"]);
  assert.deepEqual(d.caseIds, ["case_1"]);
  assert.deepEqual(d.inform, { fromId: "par_2", toIds: ["par_1"], what: "한도 공유" });
  assert.equal(d.agendaId, "agd_1");
  assert.equal(r.output[1].inform, null, "보내는 사람이 입력에 없으면 inform을 비운다");
  // 1(par_X) + 2(art_1, cand_1) + 1(case_9) + 1(card_404) + 1(근거 없는 후보) + 1(잘못된 inform)
  assert.equal(r.dropped, 7);
});

test("decision-draft: 갈린 지점 id는 입력에서 앱이 붙이고, 빈 선택 문장은 null", async () => {
  const input: DecisionDraftInput = {
    agenda: { id: "agd_1", question: "q", context: null, ownerId: "par_1" },
    divergences: [{ id: "div_1", category: "priority", route: "decide", summary: "s", participantIds: ["par_1"], citationIds: ["card_1"], inform: null }],
    participants: [{ id: "par_1", name: "가", roleLabel: "PO" }],
    cards: [{ id: "card_1", participantId: "par_1", kind: "priority", text: "일정", revision: 1 }],
    answers: [],
  };
  const t = new Scripted([{ statement: "일정을 먼저 지킨다", rationale: "목적", dissent: "  ", consequences: null, confirmation: "다음 회의" }]);
  const r = await runDecisionDraft(t, { model: "gpt-6-luna", effort: "low" }, input);
  assert.deepEqual(r.output, { agendaId: "agd_1", divergenceIds: ["div_1"], statement: "일정을 먼저 지킨다", rationale: "목적", dissent: null, consequences: null, confirmation: "다음 회의" });
  assert.equal(r.dropped, 0);
});

test("고정 응답 파일이 실제 검증·근거 검증을 그대로 통과한다", async () => {
  const fx = new FixtureTransport(join(process.cwd(), "e2e/fixtures/ai"));
  const ex = await runExtract(fx, SETTING, extractInput());
  assert.equal(ex.output.length, 3);
  assert.equal(ex.dropped, 0);
  assert.equal(ex.output[0].evidence[0].quote, LINES[0]);
  assert.equal(ex.output[2].needsConfirmation, true);
  const cs = await runCases(fx, SETTING, casesInput());
  assert.equal(cs.output.length, 2);
  assert.equal(cs.dropped, 0);
  assert.deepEqual(cs.output.map((c) => c.discriminating), [true, false]);
  const cp = await runCompare(fx, SETTING, compareInput());
  assert.equal(cp.output.length, 2);
  assert.equal(cp.dropped, 0);
  const goal: CompareInput = { ...compareInput(), scope: "goal", agenda: null, cases: [], participants: compareInput().participants.map((p) => ({ ...p, cards: [{ ...p.cards[0], kind: "goal" }] })) };
  const cg = await runCompare(fx, SETTING, goal);
  assert.equal(cg.output.length, 1);
  assert.equal(cg.output[0].category, "goal");
  assert.equal(cg.output[0].agendaId, null);
  assert.equal(cg.dropped, 0);
  const dd = await runDecisionDraft(fx, SETTING, {
    agenda: { id: "agd_1", question: "q", context: null, ownerId: "par_1" },
    divergences: [{ id: "div_1", category: "priority", route: "decide", summary: "s", participantIds: ["par_1"], citationIds: ["card_1"], inform: null }],
    participants: [], cards: [], answers: [],
  });
  assert.deepEqual(dd.output.divergenceIds, ["div_1"]);
});
