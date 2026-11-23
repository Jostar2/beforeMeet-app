// 평가 실행기(evals/)의 순수 부분과 --dry 파이프라인. 게이트웨이를 부르지 않는다(fetch를 막아 확인).
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadScenarios, checkScenario, parseScenario, toCreateMeetingInput, type Scenario } from "../evals/lib/scenario";
import { judgePrompt, resolveJudgement, type JudgeOutput } from "../evals/lib/judge";
import { validateSimAnswers } from "../evals/lib/sim";
import { Budget, BudgetExceededError, PRICES, RecordingTransport, describeInput, estimateCostUsd, mapPool, roughInputCostUsd } from "../evals/lib/calls";
import { MODEL_PRICES } from "@/ai/models";
import { addCounts, countRun, rate, toMetrics } from "../evals/lib/metrics";
import { evaluate, parseArgs, stampOf } from "../evals/lib/evaluate";
import { DryTransport } from "../evals/lib/dry";
import { renderMarkdown, cell } from "../evals/lib/report";
import type { AiCallRequest, AiTransport } from "@/ai/transport";
import { PROMPT_VERSION } from "@/ai/prompts";

const SCENARIOS = loadScenarios(resolve("evals/scenarios"));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

test("시나리오 3개가 형식·참조 검사를 통과하고 회의 생성 입력으로 바뀐다", () => {
  assert.deepEqual(SCENARIOS.map((s) => s.id).sort(), ["dashboard-beta", "delete-meaning", "payment-offline"]);
  for (const s of SCENARIOS) {
    assert.deepEqual(checkScenario(s), []);
    const input = toCreateMeetingInput(s);
    assert.equal(input.organizer.roleLabel, s.roles.find((r) => r.organizer)!.role);
    assert.equal(input.participants.length + 1, s.roles.length);
    const people = [input.organizer, ...input.participants];
    s.agenda.forEach((a, i) => assert.equal(people[input.agenda[i].ownerIndex!].roleLabel, a.owner));
  }
});

test("시나리오 검사: 없는 역할·안건, 여는 사람 수, 짧은 작업물을 거부한다", () => {
  const base = SCENARIOS.find((s) => s.id === "delete-meaning")!;
  const badRole = clone(base);
  badRole.planted[0].roles.push("디자인");
  assert.match(checkScenario(badRole).join(), /역할 디자인이 없다/);
  const badAgenda = clone(base);
  badAgenda.planted[0].agenda = "nope";
  assert.match(checkScenario(badAgenda).join(), /안건 nope가 없다/);
  const twoOrg = clone(base);
  twoOrg.roles[1].organizer = true;
  assert.match(checkScenario(twoOrg).join(), /1명이어야/);
  const goalless = clone(base);
  goalless.planted[0].agenda = null;
  assert.match(checkScenario(goalless).join(), /goal 분류만/);
  const short = clone(base) as Scenario;
  short.roles[0].artifacts[0].lines = short.roles[0].artifacts[0].lines.slice(0, 5);
  assert.throws(() => parseScenario(short, "x.json"), /시나리오 형식 오류/);
});

test("함정 검사: 안건·역할이 실재해야 하고, 함정 id는 정답 id와 겹치면 안 된다", () => {
  const base = SCENARIOS.find((s) => s.id === "delete-meaning")!;
  assert.ok(base.traps.length >= 1, "delete-meaning에 함정이 있어야 한다");
  const badAgenda = clone(base);
  badAgenda.traps[0].agenda = "nope";
  assert.match(checkScenario(badAgenda).join(), /함정 t1의 안건 nope가 없다/);
  const badRole = clone(base);
  badRole.traps[0].roles = ["디자인"];
  assert.match(checkScenario(badRole).join(), /함정 t1의 역할 디자인이 없다/);
  const dupId = clone(base);
  dupId.traps[0].id = dupId.planted[0].id;
  assert.match(checkScenario(dupId).join(), /정답 id와 겹친다/);
  const dupTrap = clone(base);
  dupTrap.traps = [clone(base).traps[0], clone(base).traps[0]];
  assert.match(checkScenario(dupTrap).join(), /함정 id t1가 겹친다/);
});

const P = (id: string, category: "term" | "constraint" | "priority" | "goal" = "term") => ({ id, agenda: "a", category, roles: ["A"], gist: id });
const C = (key: string, category: string) => ({ key, category });

test("판정 후처리: 후보 하나는 정답 하나에만(1:1), 없는 후보는 놓침, 분류 일치는 코드가 계산", () => {
  const planted = [P("p1", "term"), P("p2", "constraint"), P("p3", "priority")];
  const candidates = [C("c1", "constraint"), C("c2", "constraint"), C("c3", "priority")];
  const out: JudgeOutput = {
    planted: [
      { plantedId: "p1", candidateKey: "c1", partial: false, missStage: null, reason: "r1" },
      { plantedId: "p2", candidateKey: "c1", partial: true, missStage: null, reason: "r2" }, // 같은 후보 두 번
      { plantedId: "p3", candidateKey: "c9", partial: false, missStage: null, reason: "r3" }, // 없는 후보
    ],
    candidates: [
      { candidateKey: "c1", verdict: "matched", plantedId: "p1", reason: "x" },
      { candidateKey: "c2", verdict: "matched", plantedId: "p2", reason: "y" }, // 매칭에 안 쓰임 → duplicate
    ],
  };
  const r = resolveJudgement(planted, candidates, out);
  assert.deepEqual(r.planted.map((p) => p.candidateKey), ["c1", null, null]);
  assert.equal(r.planted[0].categoryMatch, false); // term 정답을 constraint 후보로
  assert.equal(r.planted[1].missStage, "unclear");
  assert.match(r.planted[1].reason, /이미 p1/);
  assert.match(r.planted[2].reason, /없는 후보 c9/);
  assert.deepEqual(r.candidates.map((c) => c.verdict), ["matched", "duplicate", "unjudged"]);
  assert.ok(r.issues.length >= 4);
});

test("판정기가 실패하면 정답은 판정 못 함, 재현율 분모에서 빠진다", () => {
  const r = resolveJudgement([P("p1")], [C("c1", "term")], null);
  assert.equal(r.planted[0].judged, false);
  assert.equal(r.candidates[0].verdict, "unjudged");
  assert.deepEqual(r.issues, []);
});

test("시뮬레이션 답 검증: 없는 사례·중복·빈 답은 버리고 남의 카드 id는 지운다", () => {
  const input = { cases: [{ caseId: "k1", scenario: "", question: "" }, { caseId: "k2", scenario: "", question: "" }, { caseId: "k3", scenario: "", question: "" }], myCards: [{ cardId: "m1", kind: "goal", text: "" }] };
  const { answers, issues } = validateSimAnswers({
    answers: [
      { caseId: "k1", stance: "answer", basis: "evidence", answer: "예", reason: "이유", cardIds: ["m1", "other"] },
      { caseId: "k1", stance: "answer", basis: "evidence", answer: "아니오", reason: "다시", cardIds: [] },
      { caseId: "zz", stance: "answer", basis: "evidence", answer: "예", reason: "이유", cardIds: [] },
      { caseId: "k2", stance: "answer", basis: "evidence", answer: "", reason: "이유", cardIds: [] },
      { caseId: "k3", stance: "not-mine", basis: "no-basis", answer: "", reason: "", cardIds: [] },
    ],
  }, input);
  assert.deepEqual(answers.map((a) => [a.caseId, a.stance, a.cardIds]), [["k1", "answer", ["m1"]], ["k3", "not-mine", []]]);
  assert.ok(issues.some((i) => i.includes("답하지 않은 사례 k2")));
  assert.ok(issues.some((i) => i.includes("없는 사례 zz")));
});

test("비용 추정·비율·인자·시각·입력 요약", () => {
  assert.ok(Math.abs(estimateCostUsd("gpt-6-astra", { inputTokens: 3642, outputTokens: 12, costUsd: null })! - 0.03702) < 1e-9);
  assert.equal(estimateCostUsd("gpt-6-sol", null), null);
  assert.equal(estimateCostUsd("모르는-모델", { inputTokens: 1, outputTokens: 1, costUsd: null }), null);
  // 평가 단가표는 앱 단가표 하나를 같이 쓴다(현재 Claude 단가: sonnet 2/10, opus 4/20).
  assert.equal(PRICES, MODEL_PRICES);
  assert.equal(estimateCostUsd("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000, costUsd: null }), 24);
  assert.equal(roughInputCostUsd("claude-sonnet-5-5", 2_000_000), 2);
  assert.equal(roughInputCostUsd("모르는-모델", 2_000_000), 0);
  assert.equal(rate(1, 0), null);
  assert.deepEqual(parseArgs([]), { scenario: null, runs: 1, dry: false, budgetUsd: 3 });
  assert.deepEqual(parseArgs(["--dry", "--scenario", "x", "--runs", "2", "--budget", "0"]), { scenario: "x", runs: 2, dry: true, budgetUsd: null });
  assert.throws(() => parseArgs(["--runs", "0"]), /1~10/);
  assert.throws(() => parseArgs(["--scenario"]), /값이 필요/);
  assert.throws(() => parseArgs(["--what"]), /모르는 옵션/);
  assert.equal(stampOf("2026-11-01T04:01:52.625Z"), "2026-11-01T04-01-52Z");
  const summary = describeInput("extract", { me: { roleLabel: "QA" }, artifacts: [{ name: "a.md", lines: ["비밀 원문", "x"] }] });
  assert.equal(summary, "역할=QA 작업물=a.md(2줄)");
  assert.equal(cell("a|b\n c"), "a\\|b c");
});

const req = (model: string): AiCallRequest => ({ model, effort: "low", system: "s", user: "u".repeat(400_000), schemaName: "judge", jsonSchema: {}, input: {}, timeoutMs: 1000 });

test("예산 상한: 넘을 호출은 보내지 않고 거절을 센다. 성공 호출은 토큰으로 비용을 남긴다", async () => {
  let sent = 0;
  const inner: AiTransport = { async callStructured() { sent++; return { output: {}, usage: { inputTokens: 1000, outputTokens: 100, costUsd: null }, model: "gpt-6-luna" }; } };
  const budget = new Budget(0.5);
  const t = new RecordingTransport(inner, budget, { scenarioId: "s", run: 1 });
  await t.callStructured(req("gpt-6-luna"));
  assert.equal(budget.calls[0].costSource, "estimate");
  assert.ok(Math.abs(budget.calls[0].costUsd! - 0.00015) < 1e-12);
  await assert.rejects(t.callStructured(req("gpt-6-astra")), BudgetExceededError); // 입력 어림 $2 > 남은 예산
  assert.equal(sent, 1);
  assert.equal(budget.refused, 1);
});

test("mapPool은 동시 실행 수를 지키고 순서대로 돌려준다", async () => {
  let active = 0;
  let peak = 0;
  const out = await mapPool([1, 2, 3, 4, 5], 2, async (x) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return x * 10;
  });
  assert.deepEqual(out, [10, 20, 30, 40, 50]);
  assert.equal(peak, 2);
});

test("--dry: 실제 제품 경로를 끝까지 돌고 게이트웨이를 부르지 않는다", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error("dry에서 fetch 호출됨"); }) as typeof fetch;
  try {
    const scenarios = SCENARIOS.filter((s) => s.id === "delete-meaning");
    const res = await evaluate({ scenarios, runs: 1, dry: true, budgetUsd: 3, scenarioFilter: "delete-meaning", transport: new DryTransport() });
    const r = res.runs[0];
    assert.ok(r.extract.every((e) => e.run?.status === "succeeded"));
    assert.ok(r.submit.every((x) => x.error === null));
    assert.ok(r.cases[0].drafts.length >= 2);
    assert.ok(r.answers.length > 0);
    assert.ok(r.compare.every((c) => c.run?.status === "succeeded"));
    assert.ok(r.candidates.length > 0);
    assert.equal(r.planted.length, 5);
    assert.ok(res.calls.length > 0 && res.calls.every((c) => c.ok && c.model !== ""));
    assert.deepEqual(new Set(res.calls.map((c) => c.schema)), new Set(["extract", "cases", "sim-answer", "compare", "judge"]));
    const m = res.metrics.overall;
    assert.equal(m.plantedTotal, 5);
    assert.equal(m.failures.extract + m.failures.cases + m.failures.compare + m.failures.judge, 0);
    assert.equal(addCounts(countRun(r), countRun(r)).plantedTotal, 10);
    assert.equal(toMetrics(countRun(r), res.calls).recall, m.recall);
    const md = renderMarkdown(res);
    assert.match(md, /--dry/);
    assert.match(md, /심은 갈림 재현율/);
    assert.ok(md.includes(`extract=${PROMPT_VERSION.extract}`));
    // 판정기 입력에는 공유된 카드·답만 있고 작업물 원문은 없다(대조군: 원문에는 있는 줄)
    const backendCode = scenarios[0].roles.find((x) => x.role === "백엔드")!.artifacts[0].lines.join("\n");
    assert.ok(backendCode.includes("def purge_job"));
    const prompt = judgePrompt(r.judge.input);
    assert.ok(!prompt.user.includes("def purge_job"));
    assert.ok(prompt.user.includes(r.candidates[0].summary));
  } finally {
    globalThis.fetch = realFetch;
  }
});
