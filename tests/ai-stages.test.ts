import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { AiOutputError, FixtureTransport, type AiCallRequest, type AiCallResult, type AiTransport, type AiUsage } from "@/ai/transport";
import { DomainError } from "@/domain/errors";
import { buildExtractInput, cutQuote, runExtract, type ExtractInput } from "@/ai/stages/extract";
import { runCases, type CasesInput } from "@/ai/stages/cases";
import { runCompare, type CompareInput } from "@/ai/stages/compare";
import { runAlign, type AlignInput } from "@/ai/stages/align";
import { buildDecisionDraftInput, runDecisionDraft, stripIdRefs, type DecisionDraftInput } from "@/ai/stages/decision-draft";
import { AiStageError, hangulRatio } from "@/ai/stages/shared";
import { AiCallError, claudeSubprocessEnv, OpenAiApiTransport } from "@/ai/transport";
import { providerErrorCode } from "@/ai/failure";
import { createAiRunner, createRun } from "@/ai/jobs";
import { insert, get, list, update } from "@/server/repo";
import { makeTestCtx } from "./helpers";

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
  const bad = { candidates: [{ agendaId: null, kind: "question", text: "질문", needsConfirmation: false, evidence: [{ artifactId: "art_1", startLine: 1, endLine: 1, quote: "모델이 지어낸 인용" }] }] };
  const good = { candidates: [{ agendaId: null, kind: "question", text: "질문", needsConfirmation: false, evidence: [{ artifactId: "art_1", startLine: 1, endLine: 1 }] }] };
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
      { scenario: "상황1", question: "질문1", rationale: "이유1", distinctGroups: 2, predicted: [
        { participantId: "par_1", answer: "예", cardIds: ["card_1", "card_2"] }, // card_2는 남의 카드
        { participantId: "par_2", answer: "아니오", cardIds: ["card_2"] },
        { participantId: "par_9", answer: "?", cardIds: ["card_1"] }, // 없는 참석자
      ] },
      { scenario: "상황2", question: "질문2", rationale: "이유2", distinctGroups: 2, predicted: [
        { participantId: "par_1", answer: "예", cardIds: ["card_g1"] },
        { participantId: "par_2", answer: "아니오", cardIds: ["card_zzz"] }, // 근거 0개 → 이 예상 답 버림
      ] },
      { scenario: "상황3", question: "질문3", rationale: "이유3", distinctGroups: 1, predicted: [{ participantId: "par_9", answer: "모름", cardIds: ["card_1"] }] }, // 사례 통째로 버림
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

test("#21 cases 개수: 5개면 앞 4개만 남기고 dropped, 1개도 재시도 없이 받는다, 0개면 형태 오류로 재시도", async () => {
  const one = { scenario: "상황", question: "질문", rationale: "이유", distinctGroups: 2, predicted: [{ participantId: "par_1", answer: "예", cardIds: ["card_1"] }] };
  const t5 = new Scripted([{ cases: Array(5).fill(one) }]);
  const r5 = await runCases(t5, SETTING, casesInput());
  assert.equal(t5.calls.length, 1, "개수 상한은 재시도 사유가 아니다");
  assert.equal(r5.output.length, 4);
  assert.equal(r5.dropped, 1);
  const t1 = new Scripted([{ cases: [one] }]);
  const r1 = await runCases(t1, SETTING, casesInput());
  assert.equal(t1.calls.length, 1);
  assert.equal(r1.output.length, 1);
  const t0 = new Scripted([{ cases: [] }, { cases: [one] }]);
  const r0 = await runCases(t0, SETTING, casesInput());
  assert.equal(t0.calls.length, 2, "사례가 하나도 없으면 결과가 없으므로 재시도");
  assert.equal(r0.output.length, 1);
  assert.match(t0.calls[1].user, /cases/);
  // 개수 지시는 프롬프트에 숫자로 들어간다.
  assert.match(t1.calls[0].system, /2~4개/);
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
      // ans_2는 par_2가 썼다: par_1은 이 항목에 근거가 없어 빠진다. 알리는 사람이 입력에 없어 inform 무효 → decide.
      { category: "term", summary: "말뜻", participantIds: ["par_1", "par_2"], citationIds: ["ans_2"], caseIds: [], route: "inform", inform: { fromId: "par_X", toIds: ["par_1"], what: "엑스" } },
      // route가 inform이 아니면 inform은 비운다(버린 수에는 넣지 않는다).
      { category: "priority", summary: "우선순위", participantIds: ["par_1"], citationIds: ["card_1"], caseIds: [], route: "decide", inform: { fromId: "par_1", toIds: ["par_2"], what: "알림" } },
    ],
  }]);
  const r = await runCompare(t, SETTING, compareInput());
  assert.equal(r.output.length, 3);
  const d = r.output[0];
  assert.deepEqual(d.citations, [{ type: "card", id: "card_2", revision: 5 }, { type: "answer", id: "ans_1", revision: 1 }]);
  assert.deepEqual(d.participantIds, ["par_1", "par_2"]);
  assert.deepEqual(d.caseIds, ["case_1"]);
  assert.deepEqual(d.inform, { fromId: "par_2", toIds: ["par_1"], what: "한도 공유" });
  assert.equal(d.agendaId, "agd_1");
  assert.equal(r.output[1].inform, null, "보내는 사람이 입력에 없으면 inform을 비운다");
  assert.equal(r.output[1].route, "decide", "#27 inform이 무효면 결정 경로로 바꾼다");
  assert.deepEqual(r.output[1].participantIds, ["par_2"], "#23 인용에 자기 카드·답이 없는 사람은 뺀다");
  assert.equal(r.output[2].route, "decide");
  assert.equal(r.output[2].inform, null, "#27 route가 inform이 아니면 inform null");
  // 첫 항목 1(par_X) + 2(art_1, cand_1) + 1(case_9), 둘째 1(card_404) + 1(par_1: 인용이 없어 근거 없음) + 1(근거 없는 후보),
  // 셋째 1(par_1 근거 없음) + 1(잘못된 inform → decide). inform 받는 사람 중 par_X는 걸러 내기만 한다.
  assert.equal(r.dropped, 9);
});

test("decision-draft: 갈린 지점 id는 입력에서 앱이 붙이고, 빈 선택 문장은 null", async () => {
  const input: DecisionDraftInput = {
    agenda: { id: "agd_1", question: "q", context: null, ownerId: "par_1" },
    divergences: [{ id: "div_1", category: "priority", route: "decide", summary: "일정 대 품질", participantIds: ["par_1"], citationIds: ["card_1"], inform: null }],
    participants: [{ id: "par_1", name: "가", roleLabel: "PO" }],
    cards: [{ id: "card_1", participantId: "par_1", kind: "priority", text: "일정", revision: 1 }],
    answers: [],
  };
  const t = new Scripted([{ statement: "일정을 먼저 지킨다", rationale: "목적", dissent: "  ", consequences: null, confirmation: "다음 회의" }]);
  const r = await runDecisionDraft(t, { model: "gpt-6-luna", effort: "low" }, input);
  assert.deepEqual(r.output, { agendaId: "agd_1", divergenceIds: ["div_1"], statement: "일정을 먼저 지킨다", rationale: "목적", dissent: null, consequences: null, confirmation: "다음 회의" });
  assert.equal(r.dropped, 0);
});

test("decision-draft: 본문에 적힌 카드·답 id는 지운다(괄호 묶음, 쉼표 나열, 맨 id)", async () => {
  const input: DecisionDraftInput = {
    agenda: { id: "agd_1", question: "q", context: null, ownerId: "par_1" },
    divergences: [{ id: "div_1", category: "priority", route: "decide", summary: "일정 대 품질", participantIds: ["par_1"], citationIds: ["card_1"], inform: null }],
    participants: [{ id: "par_1", name: "가", roleLabel: "PO" }],
    cards: [{ id: "card_1", participantId: "par_1", kind: "priority", text: "일정", revision: 1 }],
    answers: [],
  };
  const id1 = "card_378abb2657d64d34a397eafc0a276bda", id2 = "ans_e1378d057dba4f99af09fa76de0b6e40";
  const t = new Scripted([{
    statement: `일정을 먼저 지킨다 (${id1}, ${id2}).`,
    rationale: `운영은 1회 판정 시 안내만 보내는 기준을 제시했다. (${id1}, ${id2}) 다만 반대 의견도 있다 ${id1}`,
    dissent: `백엔드는 상태 확인 전 재시도를 반대했다 ${id2}`, consequences: "인프라는 재시도 제한 설정을 추가로 만들어야 한다 (card_deadbeef12)", confirmation: "다음 회의 때 확인한다",
  }]);
  const r = await runDecisionDraft(t, { model: "gpt-6-luna", effort: "low" }, input);
  assert.equal(r.output.statement, "일정을 먼저 지킨다.");
  assert.equal(r.output.rationale, "운영은 1회 판정 시 안내만 보내는 기준을 제시했다. 다만 반대 의견도 있다");
  assert.equal(r.output.dissent, "백엔드는 상태 확인 전 재시도를 반대했다");
  assert.equal(r.output.consequences, "인프라는 재시도 제한 설정을 추가로 만들어야 한다");
  assert.equal(r.output.confirmation, "다음 회의 때 확인한다");
  assert.equal(stripIdRefs(id2), id2, "id만 있는 문장은 비우지 않고 그대로 둔다(내용을 지어내지 않는다)");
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
  // 고정 응답의 1번 후보는 첫 답과 세 번째 답을 인용한다(e2e/fixtures/ai/README.md "답 3개 이상").
  const ci = compareInput();
  ci.participants.push({ id: "par_3", name: "다", roleLabel: "인프라", cards: [{ id: "card_3", kind: "constraint", text: "t3", revision: 1 }] });
  ci.cases[0].answers.push({ id: "ans_3", participantId: "par_3", stance: "answer", answer: "아니오", reason: "r", cardIds: ["card_3"], revision: 1 });
  const cp = await runCompare(fx, SETTING, ci);
  assert.equal(cp.output.length, 2);
  assert.equal(cp.dropped, 0);
  assert.deepEqual(cp.output[0].citations.map((r) => r.id), ["ans_1", "ans_3"]);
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

// ── 검토 발견 회귀 ─────────────────────────────────────────

test("#29 extract: 20줄 제한으로 끝 줄을 당기면 requestedEndLine에 모델이 고른 끝 줄을 남긴다", async () => {
  const t = new Scripted([{ candidates: [
    { agendaId: "agd_1", kind: "constraint", text: "긴 범위", needsConfirmation: false, evidence: [{ artifactId: "art_1", startLine: 3, endLine: 40 }] },
    { agendaId: "agd_1", kind: "constraint", text: "짧은 범위", needsConfirmation: false, evidence: [{ artifactId: "art_1", startLine: 3, endLine: 4 }] },
  ] }]);
  const r = await runExtract(t, SETTING, extractInput());
  const long = r.output[0].evidence[0];
  assert.equal(long.endLine, 22);
  assert.equal(long.requestedEndLine, 40);
  assert.equal(long.quote.split("\n").length, 20);
  assert.ok(!("requestedEndLine" in r.output[1].evidence[0]), "줄이지 않았으면 남기지 않는다");
});

test("#21 extract: 빈 문장·너무 긴 문장·근거 상한 초과는 그 항목만 버리고 재시도하지 않는다", async () => {
  const eleven = Array.from({ length: 11 }, (_, i) => ({ artifactId: "art_1", startLine: 5 + i, endLine: 5 + i }));
  const t = new Scripted([{ candidates: [
    { agendaId: "agd_1", kind: "constraint", text: "   ", needsConfirmation: false, evidence: [{ artifactId: "art_1", startLine: 3, endLine: 3 }] },
    { agendaId: "agd_1", kind: "constraint", text: "가".repeat(1001), needsConfirmation: false, evidence: [] },
    { agendaId: "agd_1", kind: "constraint", text: "  근거가 많은 후보 ", needsConfirmation: false, evidence: eleven },
  ] }]);
  const r = await runExtract(t, SETTING, extractInput());
  assert.equal(t.calls.length, 1, "항목 단위 제약은 재시도 사유가 아니다");
  assert.equal(r.output.length, 1);
  assert.equal(r.output[0].text, "근거가 많은 후보", "앞뒤 공백을 걷는다");
  assert.equal(r.output[0].evidence.length, 10);
  assert.equal(r.dropped, 3, "빈 문장 1 + 긴 문장 1 + 11번째 근거 1");
  assert.match(t.calls[0].system, /후보는 50개 이하/);
});

test("#21 cases: 빈 상황·빈 예상 답은 그 사례·예상 답만 버린다", async () => {
  const t = new Scripted([{ cases: [
    { scenario: " ", question: "질문", rationale: "이유", distinctGroups: 2, predicted: [{ participantId: "par_1", answer: "예", cardIds: ["card_1"] }] },
    { scenario: "상황", question: "질문", rationale: "이유", distinctGroups: 2, predicted: [
      { participantId: "par_1", answer: "", cardIds: ["card_1"] },
      { participantId: "par_2", answer: "아니오", cardIds: ["card_2"] },
    ] },
  ] }]);
  const r = await runCases(t, SETTING, casesInput());
  assert.equal(t.calls.length, 1);
  assert.equal(r.output.length, 1);
  assert.deepEqual(r.output[0].predicted.map((p) => p.participantId), ["par_2"]);
  assert.equal(r.dropped, 2);
});

test("#21 compare: 인용 0개·빈 요지 항목은 버리고, 20개를 넘으면 앞 20개만", async () => {
  const ok = { category: "constraint", summary: "제약 차이", participantIds: ["par_2"], citationIds: ["card_2"], caseIds: [], route: "decide", inform: null };
  const t = new Scripted([{ divergences: [
    { ...ok, citationIds: [] },
    { ...ok, summary: "  " },
    ...Array(21).fill(ok),
  ] }]);
  const r = await runCompare(t, SETTING, compareInput());
  assert.equal(t.calls.length, 1);
  // 23개 중 앞 20개만 본다(3개 버림). 그 20개 중 인용 0개 항목(관련 참석자도 근거가 없어 1 + 항목 1), 빈 요지 항목(1)을 버린다.
  assert.equal(r.output.length, 18);
  assert.equal(r.dropped, 3 + 2 + 1);
});

test("#22 cases 판별력: 앱이 남은 예상 답을 정규화해 센 서로 다른 답 수 ≥ 2 그리고 모델 distinctGroups ≥ 2", async () => {
  const pred = (a1: string, a2: string) => [
    { participantId: "par_1", answer: a1, cardIds: ["card_1"] },
    { participantId: "par_2", answer: a2, cardIds: ["card_2"] },
  ];
  const t = new Scripted([{ cases: [
    { scenario: "같은 답", question: "질문", rationale: "이유", distinctGroups: 2, predicted: pred("예 ", " 예") }, // 모델은 2라 했지만 같은 답
    { scenario: "다른 답", question: "질문", rationale: "이유", distinctGroups: 1, predicted: pred("예", "아니오") }, // 모델이 1이라 함
    { scenario: "둘 다", question: "질문", rationale: "이유", distinctGroups: 2, predicted: pred("예", "아니오") },
  ] }]);
  const r = await runCases(t, SETTING, casesInput());
  assert.deepEqual(r.output.map((c) => c.discriminating), [false, false, true]);
});

test("#23 compare: inform 알리는 사람도 이 항목에 자기 카드·답 근거가 있어야 한다", async () => {
  const t = new Scripted([{ divergences: [
    // 인용은 par_2의 카드뿐인데 par_1이 알린다고 함 → inform 무효 → decide
    { category: "constraint", summary: "제약 차이", participantIds: ["par_2"], citationIds: ["card_2"], caseIds: [], route: "inform", inform: { fromId: "par_1", toIds: ["par_2"], what: "한도 공유" } },
    { category: "constraint", summary: "제약 차이", participantIds: ["par_2"], citationIds: ["card_2"], caseIds: [], route: "inform", inform: { fromId: "par_2", toIds: ["par_1"], what: "한도 공유" } },
  ] }]);
  const r = await runCompare(t, SETTING, compareInput());
  assert.equal(r.output[0].route, "decide");
  assert.equal(r.output[0].inform, null);
  assert.equal(r.output[1].route, "inform");
  assert.deepEqual(r.output[1].inform, { fromId: "par_2", toIds: ["par_1"], what: "한도 공유" });
  assert.equal(r.dropped, 1);
});

test("#24 한글 비율: 사람이 읽는 문장의 한글 글자 비율이 30% 미만이면 검증 실패로 재시도한다", async () => {
  const english = { candidates: [{ agendaId: null, kind: "question", text: "Should we retry payments after a timeout?", needsConfirmation: false, evidence: [] }] };
  const korean = { candidates: [{ agendaId: null, kind: "question", text: "timeout 뒤 결제 재시도를 허용하나?", needsConfirmation: false, evidence: [] }] };
  const t = new Scripted([english, korean]);
  const r = await runExtract(t, SETTING, extractInput());
  assert.equal(t.calls.length, 2);
  assert.match(t.calls[1].user, /한국어가 아닙니다\(한글 글자 비율 0%/);
  assert.equal(r.output[0].text, korean.candidates[0].text, "코드 식별자가 섞인 한국어 문장은 통과");
  // 두 번 다 영어면 형식 오류로 실패
  const t2 = new Scripted([english, english]);
  await assert.rejects(runExtract(t2, SETTING, extractInput()), (e: unknown) => e instanceof AiStageError && e.kind === "format" && /한국어가 아닙니다/.test(e.message));
  // decision-draft도 같은 검사
  const ddInput: DecisionDraftInput = {
    agenda: { id: "agd_1", question: "질문", context: null, ownerId: "par_1" },
    divergences: [{ id: "div_1", category: "priority", route: "decide", summary: "일정 대 품질", participantIds: ["par_1"], citationIds: ["card_1"], inform: null }],
    participants: [], cards: [], answers: [],
  };
  const t3 = new Scripted([
    { statement: "Ship on schedule", rationale: "Deadline first", dissent: null, consequences: null, confirmation: null },
    { statement: "일정을 먼저 지킨다", rationale: "목적이 출시라서", dissent: null, consequences: null, confirmation: null },
  ]);
  const dd = await runDecisionDraft(t3, SETTING, ddInput);
  assert.equal(t3.calls.length, 2);
  assert.equal(dd.output.statement, "일정을 먼저 지킨다");
});

test("#24 decision-draft 프롬프트: 공통 지시와 결정문 제안 지시가 충돌하지 않는다", async () => {
  const t = new Scripted([{ statement: "일정을 먼저 지킨다", rationale: "목적", dissent: null, consequences: null, confirmation: null }]);
  await runDecisionDraft(t, SETTING, {
    agenda: { id: "agd_1", question: "질문", context: null, ownerId: "par_1" },
    divergences: [{ id: "div_1", category: "priority", route: "decide", summary: "일정 대 품질", participantIds: ["par_1"], citationIds: ["card_1"], inform: null }],
    participants: [], cards: [], answers: [],
  });
  const system = t.calls[0].system;
  assert.doesNotMatch(system, /'이렇게 하기로 한다' 같은 확정 문장을 쓰지 않는다/, "'~한다' 제안 문장까지 금지하던 옛 공통 지시");
  assert.match(system, /승인된 것처럼 쓰지 않는다: '~하기로 했다', '합의됐다'/);
  assert.match(system, /statement: .*'~한다' 꼴의 제안 문장/);
});

test("#26 재시도해도 스트림이 끊기면 AiStageError kind stream", async () => {
  const cut = () => new AiOutputError("모델 응답 스트림이 3초 뒤 끊겼습니다.", null, "stream");
  const t = new Scripted([cut(), cut()]);
  await assert.rejects(runExtract(t, SETTING, extractInput()), (e: unknown) => e instanceof AiStageError && e.kind === "stream" && e.calls === 2);
  assert.equal(t.calls.length, 2);
});

test("decision-draft 입력: 알림·목적 명확화·결정권자 유형 항목은 빠지고, 고른 항목만 남는다", () => {
  const snapshot = {
    agenda: [{ id: "agd_1", question: "q", context: null, ownerId: "par_1" }],
    purpose: { goal: "g", nonGoals: null, successCriteria: null },
    participants: [{ id: "par_1", name: "가", roleLabel: "PO" }],
    cards: [
      { id: "card_1", participantId: "par_1", agendaId: "agd_1", kind: "priority", text: "일정", revision: 1, status: "shared" },
      { id: "card_2", participantId: "par_1", agendaId: "agd_1", kind: "constraint", text: "한도", revision: 1, status: "shared" },
    ],
    answers: [],
    divergences: [
      { id: "div_decide", agendaId: "agd_1", category: "priority", route: "decide", summary: "a", participantIds: ["par_1"], citations: [{ type: "card", id: "card_1", revision: 1 }], inform: null },
      { id: "div_decide2", agendaId: "agd_1", category: "term", route: "decide", summary: "b", participantIds: ["par_1"], citations: [{ type: "card", id: "card_2", revision: 1 }], inform: null },
      { id: "div_inform", agendaId: "agd_1", category: "constraint", route: "inform", summary: "c", participantIds: ["par_1"], citations: [{ type: "card", id: "card_2", revision: 1 }], inform: null },
      { id: "div_owner", agendaId: "agd_1", category: "owner", route: "decide", summary: "d", participantIds: ["par_1"], citations: [{ type: "card", id: "card_1", revision: 1 }], inform: null },
      { id: "div_goal", agendaId: "agd_1", category: "goal", route: "clarify-goal", summary: "e", participantIds: ["par_1"], citations: [{ type: "card", id: "card_1", revision: 1 }], inform: null },
    ],
  } as unknown as Parameters<typeof buildDecisionDraftInput>[0];
  assert.deepEqual(buildDecisionDraftInput(snapshot, "agd_1").divergences.map((d) => d.id), ["div_decide", "div_decide2"]);
  assert.deepEqual(buildDecisionDraftInput(snapshot, "agd_1", ["div_decide2", "div_inform"]).divergences.map((d) => d.id), ["div_decide2"]);
  assert.deepEqual(buildDecisionDraftInput(snapshot, "agd_1", ["div_decide2"]).cards.map((c) => c.id), ["card_2"], "고른 항목이 인용한 카드만 보낸다");
});

test("근거 검증 100% 탈락 차단: 원출력이 1개 이상인데 유효 항목이 0개면 1회 재시도하고 계속 0개면 format 실패, 빈 배열 []은 정상 성공", async () => {
  // 1) compare: 원래 빈 배열 []은 재시도 없이 정상 성공(갈린 지점 0건)
  const tEmpty = new Scripted([{ divergences: [] }]);
  const rEmpty = await runCompare(tEmpty, SETTING, compareInput());
  assert.equal(tEmpty.calls.length, 1);
  assert.equal(rEmpty.output.length, 0);
  assert.equal(rEmpty.dropped, 0);

  // 2) compare: 1차에 없는 ID만 인용해 0개가 되면 인용 ID 안내와 함께 1회 재시도 → 2차 정상 통과
  const badCompare = {
    divergences: [{
      category: "constraint", summary: "타임아웃 상한 차이", participantIds: ["par_1", "par_2"],
      citationIds: ["card_999", "ans_999"], caseIds: ["case_1"], route: "decide", inform: null,
    }],
  };
  const goodCompare = {
    divergences: [{
      category: "constraint", summary: "타임아웃 상한 차이", participantIds: ["par_1", "par_2"],
      citationIds: ["card_1", "card_2"], caseIds: ["case_1"], route: "decide", inform: null,
    }],
  };
  const tRetry = new Scripted([badCompare, goodCompare]);
  const rRetry = await runCompare(tRetry, SETTING, compareInput());
  assert.equal(tRetry.calls.length, 2);
  assert.match(tRetry.calls[1].user, /\[이전 응답 오류\][\s\S]*card_1/);
  assert.equal(rRetry.output.length, 1);

  // 3) compare: 두 번 다 100% 인용 탈락이면 거짓 성공 대신 AiStageError("format")
  const tFail = new Scripted([badCompare, badCompare]);
  await assert.rejects(runCompare(tFail, SETTING, compareInput()), (e: unknown) => {
    assert.ok(e instanceof AiStageError);
    assert.equal(e.kind, "format");
    assert.equal(e.calls, 2);
    return true;
  });

  // 4) cases: 원출력 사례 1건의 카드 ID가 남의 카드뿐이라 유효 사례 0개면 재시도 후 실패
  const badCases = {
    cases: [{
      scenario: "상황", question: "질문", rationale: "이유", distinctGroups: 2,
      predicted: [{ participantId: "par_1", answer: "예", cardIds: ["card_999"] }],
    }],
  };
  const tCasesFail = new Scripted([badCases, badCases]);
  await assert.rejects(runCases(tCasesFail, SETTING, casesInput()), (e: unknown) => e instanceof AiStageError && e.kind === "format" && e.calls === 2);

  // 5) align: 결정권자가 없는 안건에서도 모델 출력 항목이 100% 인용 오기면 합성 owner에 가려지지 않고 재시도·실패
  const alignIn: AlignInput = {
    purpose: { goal: "목적", nonGoals: null, successCriteria: null },
    agenda: { id: "agd_1", question: "질문", context: null },
    owner: null,
    participants: [
      { id: "par_1", name: "가", roleLabel: "디자인", statements: [{ id: "card_1", type: "card", kind: "current-thought", text: "입장 1", revision: 1 }] },
      { id: "par_2", name: "나", roleLabel: "백엔드", statements: [{ id: "card_2", type: "card", kind: "current-thought", text: "입장 2", revision: 1 }] },
    ],
    missing: [],
  };
  const badAlign = {
    alignments: [{
      bucket: "agreed", category: "term", summary: "잘못된 인용 합의",
      participantIds: ["par_1", "par_2"], citationIds: ["card_404"], route: null, inform: null,
    }],
    coverageNote: null,
  };
  const tAlignFail = new Scripted([badAlign, badAlign]);
  await assert.rejects(runAlign(tAlignFail, SETTING, alignIn), (e: unknown) => e instanceof AiStageError && e.kind === "format" && e.calls === 2);
});

test("hangulRatio: 백틱 인라인 코드와 URL을 제외한 본문 기준으로 한글 비율을 계산한다", () => {
  const ratio = hangulRatio([
    "`PaymentGatewayTimeoutException` 발생 시 `https://api.internal.example.com/v2/payments/confirm` 재호출을 막는다.",
  ]);
  assert.ok(ratio !== null && ratio > 0.8, `코드·URL 제거 후 한글 비율(${ratio})이 충분히 높아야 한다`);
  const englishOnly = hangulRatio(["`PaymentGatewayTimeoutException` should not retry `https://api.example.com/v2` automatically."]);
  assert.equal(englishOnly, 0);
});

test("환경변수 격리 및 제공사 오류 분류: 외부 과금 우회 변수 제거, CLAUDE_CONFIG_DIR 유지, 중첩 error_code 및 OpenAI refusal 매핑", async () => {
  const env = claudeSubprocessEnv({
    PATH: "/usr/bin",
    CLAUDE_CONFIG_DIR: "/custom/claude-config",
    ANTHROPIC_API_KEY: "sk-ant-secret",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_USE_VERTEX: "1",
    CLAUDE_CODE_USE_FOUNDRY: "1",
    CLAUDE_CODE_OAUTH_TOKEN: "tok",
    ANTHROPIC_CUSTOM_HEADERS: "x-foo: bar",
    ANTHROPIC_PROFILE: "work",
  });
  assert.equal(env.CLAUDE_CONFIG_DIR, "/custom/claude-config");
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.CLAUDE_CODE_USE_BEDROCK, undefined);
  assert.equal(env.CLAUDE_CODE_USE_VERTEX, undefined);
  assert.equal(env.CLAUDE_CODE_USE_FOUNDRY, undefined);
  assert.equal(env.ANTHROPIC_CUSTOM_HEADERS, undefined);
  assert.equal(env.ANTHROPIC_PROFILE, undefined);

  assert.equal(
    providerErrorCode({ error: { type: "invalid_request_error", details: { error_code: "context_length_exceeded" } } }),
    "context_length_exceeded",
  );

  const refusalTransport = new OpenAiApiTransport({
    apiKey: () => "sk-test",
    fetch: (async () => new Response(JSON.stringify({
      model: "gpt-5-mini",
      usage: { input_tokens: 12, output_tokens: 4 },
      output: [{ type: "message", content: [{ type: "refusal", refusal: "I cannot assist with that." }] }],
    }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch,
  });
  await assert.rejects(
    refusalTransport.callStructured({
      model: "claude-sonnet-5-5", effort: "low", system: "s", user: "u",
      schemaName: "test", jsonSchema: { type: "object" }, input: {}, timeoutMs: 5000,
    }),
    (e: unknown) => e instanceof AiCallError && e.kind === "model",
  );
});

test("파기 후 역저장 차단: 제출·원문 파기(purgedAt) 뒤 늦게 끝난 extract는 후보·인용을 DB에 역저장하지 않고 skipped로 기록한다", async () => {
  let releaseCall!: () => void;
  const gate = new Promise<void>((resolve) => { releaseCall = resolve; });
  let startedResolve!: () => void;
  const started = new Promise<void>((resolve) => { startedResolve = resolve; });
  const slowTransport: AiTransport = {
    async callStructured(req) {
      startedResolve();
      await gate;
      return {
        output: {
          candidates: [{
            agendaId: "agd_1", kind: "constraint", text: "비공개 원문에서 뽑은 후보",
            needsConfirmation: false, evidence: [{ artifactId: "art_1", startLine: 1, endLine: 1 }],
          }],
        },
        usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 },
        model: req.model,
      };
    },
  };
  const ctx = makeTestCtx();
  const runner = createAiRunner({ getCtx: () => ctx, transport: slowTransport });
  ctx.ai = runner;
  try {
    const now = ctx.now();
    insert(ctx.db, "meetings", {
      id: "mtg_1", title: "회의", scheduledAt: null, goal: "목적", nonGoals: null, successCriteria: null,
      collectionOpensAt: null, collectionClosesAt: null, alignState: "manual", collectNotifiedAt: null, reminderNotifiedAt: null, createdAt: now,
    });
    insert(ctx.db, "participants", {
      id: "par_1", meetingId: "mtg_1", name: "민준", roleLabel: "백엔드", isOrganizer: false, tokenVersion: 1, slackUserId: null, createdAt: now, removedAt: null,
    });
    insert(ctx.db, "agenda", {
      id: "agd_1", meetingId: "mtg_1", position: 0, question: "타임아웃 기준?", context: null, ownerId: null, reversibility: "two-way",
    });
    insert(ctx.db, "artifacts", {
      id: "art_1", participantId: "par_1", kind: "doc", name: "secret.md", content: "TOP_SECRET_LINE_1", sha256: "abc", lineCount: 1, createdAt: now, purgedAt: null,
    });
    const runId = createRun(ctx, { meetingId: "mtg_1", participantId: "par_1", isOrganizer: false }, { stage: "extract", artifactIds: ["art_1"] });
    runner.start(runId);
    await started;

    // extract가 진행 중일 때 참석자가 제출해 원문이 파기된 상황을 재현
    const purgedTime = ctx.now();
    insert(ctx.db, "submissions", { participantId: "par_1", submittedAt: purgedTime });
    update(ctx.db, "artifacts", { id: "art_1" }, { content: "", purgedAt: purgedTime });

    releaseCall();
    await runner.drain();

    assert.equal(list(ctx.db, "candidates", { participantId: "par_1" }).length, 0, "파기 뒤에는 후보나 인용 원문이 DB에 들어가면 안 된다");
    const runRow = get(ctx.db, "aiRuns", { id: runId });
    assert.equal(runRow?.status, "succeeded");
    assert.equal(runRow?.created, 0);
    assert.equal(runRow?.skipped, 1);
  } finally {
    ctx.db.close();
  }
});
