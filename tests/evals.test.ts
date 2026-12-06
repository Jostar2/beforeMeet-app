// 평가 실행기(evals/)의 순수 부분과 --dry 파이프라인. 게이트웨이를 부르지 않는다(fetch를 막아 확인).
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadScenarios, checkScenario, parseScenario, toCreateMeetingInput, type Scenario } from "../evals/lib/scenario";
import { judgePrompt, resolveJudgement, type JudgeOutput } from "../evals/lib/judge";
import { validateSimAnswers } from "../evals/lib/sim";
import { Budget, BudgetExceededError, CallLimitError, PRICES, RecordingTransport, describeInput, estimateCostUsd, mapPool, roughInputCostUsd } from "../evals/lib/calls";
import { MODEL_PRICES, STAGE_DEFAULTS } from "@/ai/models";
import { addCounts, countRun, rate, toMetrics } from "../evals/lib/metrics";
import { INCOMPLETE_EXIT_CODE, defaultMaxCalls, evaluate, exitCodeFor, parseArgs, stampOf } from "../evals/lib/evaluate";
import { DryTransport } from "../evals/lib/dry";
import { EVAL_MODELS } from "../evals/lib/pipeline";
import { HTTP_RETRY, RetryTransport, createEvalSetup, defaultProductInfo, sameModel } from "../evals/lib/providers";
import { renderMarkdown, cell } from "../evals/lib/report";
import { AiCallError, ClaudeCliTransport, OpenAiApiTransport, buildCliArgs, toCliModel, type AiCallRequest, type AiCallResult, type AiTransport } from "@/ai/transport";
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
  assert.deepEqual(parseArgs([]), { scenario: null, runs: 1, dry: false, budgetUsd: 3, provider: "claude-cli", model: null, maxCalls: "auto" });
  assert.deepEqual(parseArgs(["--dry", "--scenario", "x", "--runs", "2", "--budget", "0"]), { scenario: "x", runs: 2, dry: true, budgetUsd: null, provider: "claude-cli", model: null, maxCalls: "auto" });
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

// ── 평가 대상 전송·모델 고르기(--provider, --model, --max-calls) ──────────

const PRODUCT_SCHEMAS = new Set(["extract", "cases", "compare"]);
const EVAL_SCHEMAS = new Set(["sim-answer", "judge"]);

/** 받은 요청을 모으고 DryTransport로 답한다. usage를 주면 응답에 붙인다(단가 없는 모델의 토큰 합계 확인용). */
class SpyTransport implements AiTransport {
  readonly reqs: AiCallRequest[] = [];
  private readonly inner = new DryTransport();
  constructor(private readonly usage: AiCallResult["usage"] = null) {}
  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    this.reqs.push(req);
    const res = await this.inner.callStructured(req);
    return { ...res, usage: this.usage };
  }
}

/** 읽은 환경변수 이름을 남기는 env. 키 격리(고른 provider의 키만 읽음)를 확인한다. */
function watchedEnv(values: Record<string, string>): { env: Record<string, string | undefined>; read: Set<string> } {
  const read = new Set<string>();
  const env = new Proxy(values as Record<string, string | undefined>, {
    get(target, prop) {
      if (typeof prop === "string") read.add(prop);
      return target[prop as string];
    },
  });
  return { env, read };
}

const FAKE_OPENAI_KEY = "sk-evaltest-0123456789abcdef";
const FAKE_ANTHROPIC_KEY = "sk-ant-evaltest-0123456789abcdef";

test("--provider·--model·--max-calls 인자: 조합 검사와 거부", () => {
  assert.deepEqual(
    parseArgs(["--provider", "openai", "--model", "gpt-6.1-terra", "--max-calls", "40"]),
    { scenario: null, runs: 1, dry: false, budgetUsd: 3, provider: "openai", model: "gpt-6.1-terra", maxCalls: 40 },
  );
  assert.equal(parseArgs(["--model", "claude-opus-5-5"]).provider, "claude-cli");
  assert.equal(parseArgs(["--max-calls", "0"]).maxCalls, null);
  assert.equal(defaultMaxCalls(3, 1), 90); // 시나리오 3개 1회 약 44호출의 2배쯤
  assert.throws(() => parseArgs(["--provider", "gateway"]), /claude-cli, openai, anthropic 중 하나/);
  assert.throws(() => parseArgs(["--provider", "openai"]), /--model이 필요/);
  // CLI는 opus가 아닌 이름을 전부 sonnet으로 부르므로, 고를 수 없는 이름은 거부한다.
  assert.throws(() => parseArgs(["--model", "gpt-6.1-terra"]), /claude-sonnet-5-5, claude-opus-5-5 중 하나/);
  assert.throws(() => parseArgs(["--provider", "anthropic", "--model", "gpt-6.1-terra"]), /중 하나/);
  // OpenAI 전송은 claude-* 이름을 BM_OPENAI_MODEL로 바꾸므로 거부한다.
  assert.throws(() => parseArgs(["--provider", "openai", "--model", "claude-opus-5-5"]), /Claude 모델/);
  assert.throws(() => parseArgs(["--provider", "openai", "--model", "gpt 6"]), /이름 형식/);
  assert.throws(() => parseArgs(["--max-calls", "-1"]), /0 이상 정수/);
  assert.throws(() => parseArgs(["--max-calls", "1.5"]), /0 이상 정수/);
});

test("전송 만들기: 기본은 제품·평가 모두 구독 CLI이고 상용 키를 읽지 않는다", () => {
  const { env, read } = watchedEnv({ OPENAI_API_KEY: FAKE_OPENAI_KEY, ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY });
  const s = createEvalSetup({ provider: "claude-cli", model: null, dry: false }, env);
  assert.ok(s.product instanceof ClaudeCliTransport);
  assert.ok(s.evaluator instanceof ClaudeCliTransport);
  assert.notEqual(s.product, s.evaluator);
  assert.deepEqual(s.productInfo, { provider: "claude-cli", model: null, priced: true, transport: "ClaudeCliTransport", retry: null, endpoint: null, serverFallback: null });
  assert.deepEqual(s.evaluatorInfo, { provider: "claude-cli", transport: "ClaudeCliTransport", cliModel: { sim: "sonnet", judge: "sonnet" } });
  assert.deepEqual([...read], []);
  const opus = createEvalSetup({ provider: "claude-cli", model: "claude-opus-5-5", dry: false }, env);
  assert.equal(opus.productInfo.model, "claude-opus-5-5");
  assert.deepEqual([...read], []);
});

test("전송 만들기: openai는 OPENAI_API_KEY만 읽고, 평가 전용은 구독 CLI로 남는다. 키 값은 기록에 없다", () => {
  const { env, read } = watchedEnv({ OPENAI_API_KEY: FAKE_OPENAI_KEY, ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY });
  const s = createEvalSetup({ provider: "openai", model: "gpt-6.1-terra", dry: false }, env);
  assert.ok(s.product instanceof OpenAiApiTransport);
  assert.ok(s.evaluator instanceof ClaudeCliTransport);
  assert.deepEqual(s.productInfo, { provider: "openai", model: "gpt-6.1-terra", priced: false, transport: "OpenAiApiTransport", retry: HTTP_RETRY, endpoint: "https://api.openai.com", serverFallback: null });
  assert.ok(read.has("OPENAI_API_KEY"));
  assert.ok(!read.has("ANTHROPIC_API_KEY"));
  assert.ok(!JSON.stringify(s.productInfo).includes(FAKE_OPENAI_KEY));
});

test("전송 만들기 거부: 키가 없으면 호출 전에 한 줄 오류로 끝낸다. --dry는 키를 읽지 않는다", () => {
  const oneLine = (re: RegExp) => (e: unknown) => e instanceof Error && re.test(e.message) && !e.message.includes("\n");
  assert.throws(() => createEvalSetup({ provider: "openai", model: "gpt-6.1-terra", dry: false }, {}), oneLine(/OPENAI_API_KEY 환경변수가 필요/));
  assert.throws(() => createEvalSetup({ provider: "openai", model: "gpt-6.1-terra", dry: false }, { OPENAI_API_KEY: "   " }), oneLine(/OPENAI_API_KEY/));
  assert.throws(() => createEvalSetup({ provider: "anthropic", model: null, dry: false }, { OPENAI_API_KEY: FAKE_OPENAI_KEY }), oneLine(/ANTHROPIC_API_KEY 환경변수가 필요/));
  assert.throws(() => createEvalSetup({ provider: "openai", model: "gpt-6.1-terra", dry: false }, { OPENAI_API_KEY: FAKE_OPENAI_KEY, BM_OPENAI_BASE_URL: "not a url" }), oneLine(/URL 형식/));
  const { env, read } = watchedEnv({});
  const dry = createEvalSetup({ provider: "openai", model: "gpt-6.1-terra", dry: true }, env);
  assert.ok(dry.product instanceof DryTransport && dry.evaluator instanceof DryTransport);
  assert.equal(dry.productInfo.provider, "openai");
  assert.deepEqual([...read], []);
});

test("--dry 기본 실행: 제품 단계는 단계 설정 모델, sim·judge는 이전과 같은 CLI 인자(--model sonnet, low/high)", async () => {
  const spy = new SpyTransport();
  const scenarios = SCENARIOS.filter((s) => s.id === "delete-meaning");
  const res = await evaluate({ scenarios, runs: 1, dry: true, budgetUsd: 3, scenarioFilter: null, transport: spy });
  assert.equal(res.mode, "dry");
  assert.deepEqual(res.product, defaultProductInfo(true));
  const product = spy.reqs.filter((r) => PRODUCT_SCHEMAS.has(r.schemaName));
  const evals = spy.reqs.filter((r) => EVAL_SCHEMAS.has(r.schemaName));
  assert.equal(product.length + evals.length, spy.reqs.length);
  assert.ok(product.length > 0 && evals.length > 0);
  for (const r of product) assert.equal(r.model, STAGE_DEFAULTS[r.schemaName as keyof typeof STAGE_DEFAULTS].model);
  // 예전 이름(gpt-6-luna/low, gpt-6-astra/high)도 CLI에는 sonnet으로 갔다. 실제 CLI 인자가 같아야 한다.
  const cliModel = (r: AiCallRequest) => buildCliArgs(r)[buildCliArgs(r).indexOf("--model") + 1];
  for (const r of evals) {
    const old = r.schemaName === "judge" ? { model: "gpt-6-astra", effort: "high" } : { model: "gpt-6-luna", effort: "low" };
    assert.equal(cliModel(r), toCliModel(old.model));
    assert.equal(r.effort, old.effort);
  }
  assert.deepEqual(EVAL_MODELS, { sim: { model: "claude-sonnet-5-5", effort: "low" }, judge: { model: "claude-sonnet-5-5", effort: "high" } });
  assert.ok(res.calls.every((c) => c.side === (PRODUCT_SCHEMAS.has(c.schema) ? "product" : "evaluator")));
  const md = renderMarkdown(res);
  assert.match(md, /sim=claude-sonnet-5-5\/low, judge=claude-sonnet-5-5\/high/);
  assert.ok(!md.includes("gpt-6-luna") && !md.includes("gpt-6-astra"));
});

test("--dry --provider openai --model: 제품 단계와 sim·judge에 다른 전송이 들어가고, 단가 없는 모델은 비용 null·토큰 합계", async () => {
  const product = new SpyTransport({ inputTokens: 1000, outputTokens: 200, costUsd: null });
  const evaluator = new SpyTransport();
  const scenarios = SCENARIOS.filter((s) => s.id === "delete-meaning");
  const productInfo = { ...defaultProductInfo(true), provider: "openai" as const, model: "gpt-6.1-terra", priced: false };
  const res = await evaluate({ scenarios, runs: 1, dry: true, budgetUsd: 3, scenarioFilter: null, transport: product, evalTransport: evaluator, product: productInfo, maxCalls: 90 });
  assert.ok(product.reqs.length > 0 && product.reqs.every((r) => PRODUCT_SCHEMAS.has(r.schemaName) && r.model === "gpt-6.1-terra"));
  assert.ok(evaluator.reqs.length > 0 && evaluator.reqs.every((r) => EVAL_SCHEMAS.has(r.schemaName) && r.model === "claude-sonnet-5-5"));
  // effort는 제품 단계 설정 그대로다.
  assert.ok(product.reqs.every((r) => r.effort === STAGE_DEFAULTS[r.schemaName as keyof typeof STAGE_DEFAULTS].effort));
  const t = res.totals.product;
  assert.equal(t.calls, product.reqs.length);
  assert.equal(t.costUsd, null);
  assert.equal(t.inputTokens, 1000 * product.reqs.length);
  assert.equal(t.outputTokens, 200 * product.reqs.length);
  assert.equal(res.totals.evaluator.calls, evaluator.reqs.length);
  assert.ok(res.calls.filter((c) => c.side === "product").every((c) => c.model === "gpt-6.1-terra" && c.costUsd === null && c.resolvedModel === "fixture"));
  assert.equal(res.product.model, "gpt-6.1-terra");
  assert.equal(res.maxCalls, 90);
  const md = renderMarkdown(res);
  assert.match(md, /제품 단계\(평가 대상\): 전송 openai \(DryTransport\), 모델 gpt-6\.1-terra/);
  assert.match(md, /extract=gpt-6\.1-terra\/low/);
  assert.match(md, /- 제품 단계: 호출 \d+회\(실패 0\) · 토큰 입력 [\d,]+ \/ 출력 [\d,]+ · 비용 모름/);
  assert.match(md, /예산\(--budget\)이 제품 호출 비용을 막지 못하고 호출 상한이 막는다/);
});

test("호출 수 상한 거부: 상한을 넘는 호출은 보내지 않고 센다", async () => {
  let sent = 0;
  const inner: AiTransport = { async callStructured() { sent++; return { output: {}, usage: null, model: "m" }; } };
  const budget = new Budget(null, 6, 1);
  const t = new RecordingTransport(inner, budget, { scenarioId: "s", run: 1 });
  await t.callStructured(req("gpt-6.1-terra"));
  await assert.rejects(t.callStructured(req("gpt-6.1-terra")), CallLimitError);
  assert.equal(sent, 1);
  assert.equal(budget.callLimitRefused, 1);
  assert.equal(budget.calls.length, 1);

  const spy = new SpyTransport();
  const res = await evaluate({ scenarios: SCENARIOS.filter((s) => s.id === "delete-meaning"), runs: 1, dry: true, budgetUsd: null, scenarioFilter: null, transport: spy, maxCalls: 5 });
  assert.equal(spy.reqs.length, 5);
  assert.equal(res.calls.length, 5);
  assert.ok(res.callLimitRefused > 0);
  const md = renderMarkdown(res);
  assert.match(md, /호출 상한 5회, 상한으로 거절 \d+회/);
});

test("불완전한 평가: 상한·예산으로 호출이 거절되면 결과 머리에 적고 종료 코드가 0이 아니다", async () => {
  const one = SCENARIOS.filter((s) => s.id === "delete-meaning");
  const limited = await evaluate({ scenarios: one, runs: 1, dry: true, budgetUsd: null, scenarioFilter: null, transport: new SpyTransport(), maxCalls: 5 });
  assert.equal(Object.keys(limited)[0], "incomplete"); // JSON 머리
  assert.match(limited.incomplete!.reasons.join(), /호출 상한 5회에 닿아 \d+회를 보내지 않았다/);
  assert.match(renderMarkdown(limited).split("\n").slice(0, 4).join("\n"), /> \*\*불완전한 평가\*\*: 호출 상한 5회/);
  assert.equal(exitCodeFor(limited), INCOMPLETE_EXIT_CODE);
  assert.notEqual(INCOMPLETE_EXIT_CODE, 0);
  // 예산: 입력 어림만으로 상한을 넘어 첫 호출부터 거절된다.
  const broke = await evaluate({ scenarios: one, runs: 1, dry: true, budgetUsd: 0.0001, scenarioFilter: null, transport: new SpyTransport(), maxCalls: null });
  assert.ok(broke.budgetRefused > 0);
  assert.match(broke.incomplete!.reasons.join(), /예산 \$0\.0001에 닿아/);
  assert.equal(exitCodeFor(broke), INCOMPLETE_EXIT_CODE);
  // 기본 상한(시나리오·실행당 30) 안에서 끝난 실행은 완전하다.
  const full = await evaluate({ scenarios: one, runs: 1, dry: true, budgetUsd: 3, scenarioFilter: null, transport: new SpyTransport(), maxCalls: defaultMaxCalls(1, 1) });
  assert.equal(full.incomplete, null);
  assert.equal(exitCodeFor(full), 0);
  assert.ok(!renderMarkdown(full).includes("불완전한 평가"));
});

test("실제 응답 모델이 요청과 다르면 경고한다(날짜 붙은 스냅샷 이름은 같은 모델)", async () => {
  assert.ok(sameModel("gpt-6.1-terra", "gpt-6.1-terra-2026-11-01"));
  assert.ok(sameModel("claude-opus-5-5", "Claude-Opus-5-5"));
  assert.ok(!sameModel("claude-opus-5-5", "claude-sonnet-5-5"));
  const swapped: AiTransport = {
    async callStructured(r) {
      const res = await new DryTransport().callStructured(r);
      return { ...res, model: PRODUCT_SCHEMAS.has(r.schemaName) ? "claude-sonnet-5-5" : r.model };
    },
  };
  const productInfo = { ...defaultProductInfo(false), model: "claude-opus-5-5" };
  // 가짜 전송이라 dry: false여도 AI를 부르지 않는다(--dry는 응답 모델이 fixture라 경고를 건너뛴다).
  const res = await evaluate({ scenarios: SCENARIOS.filter((s) => s.id === "delete-meaning"), runs: 1, dry: false, budgetUsd: 3, scenarioFilter: null, transport: swapped, product: productInfo });
  assert.equal(res.modelMismatches.length, 1);
  assert.deepEqual({ ...res.modelMismatches[0], calls: 0 }, { side: "product", requested: "claude-opus-5-5", responded: "claude-sonnet-5-5", calls: 0 });
  assert.match(renderMarkdown(res), /경고: 실제 응답 모델이 요청과 다르다\*\*: product claude-opus-5-5 → claude-sonnet-5-5 \d+회/);
});

test("Anthropic 제품 단계(가짜 HTTP): SDK 재시도·서버 대체 모델을 끄고, 실제 요청 수 = 기록 수 ≤ 호출 상한", async () => {
  const bodies: Record<string, unknown>[] = [];
  const betas: string[] = [];
  const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    betas.push(new Headers(init?.headers).get("anthropic-beta") ?? "");
    return new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "overloaded" } }), { status: 529, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const setup = createEvalSetup({ provider: "anthropic", model: "claude-opus-5-5", dry: false, fetch: fakeFetch }, { ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY });
  assert.deepEqual(
    { retry: setup.productInfo.retry, serverFallback: setup.productInfo.serverFallback, transport: setup.productInfo.transport },
    { retry: HTTP_RETRY, serverFallback: false, transport: "AnthropicApiTransport" },
  );
  const run = (maxCalls: number | null) => evaluate({
    scenarios: SCENARIOS.filter((s) => s.id === "delete-meaning"), runs: 1, dry: true, budgetUsd: 3, scenarioFilter: null,
    transport: setup.product, evalTransport: new DryTransport(), product: setup.productInfo, maxCalls, sleep: async () => {},
  });
  const res = await run(null);
  const productCalls = res.calls.filter((c) => c.side === "product");
  assert.ok(bodies.length >= 3);
  assert.equal(bodies.length, productCalls.length); // SDK 안쪽 재시도가 없다: 요청마다 기록 하나
  assert.equal(productCalls.length % (HTTP_RETRY.maxRetries + 1), 0); // 실행기 재시도 2회까지 시도마다 기록
  assert.ok(productCalls.every((c) => !c.ok && /HTTP 529/.test(c.error ?? "")));
  assert.ok(bodies.every((b) => b.model === "claude-opus-5-5" && !("fallbacks" in b)));
  assert.ok(betas.every((b) => !b.includes("fallback")));
  assert.ok(!JSON.stringify(res).includes(FAKE_ANTHROPIC_KEY));

  bodies.length = 0;
  const capped = await run(2);
  assert.equal(bodies.length, 2); // 상한 2회면 실제 요청도 2회
  assert.equal(capped.calls.filter((c) => c.side === "product").length, 2);
  assert.ok(capped.incomplete);
});

test("OpenAI 주소: 결과에는 origin만 남고 경로·쿼리·사용자 정보의 비밀값은 JSON·md에 없다", async () => {
  const SECRET = "pathsecret-0123456789";
  const urls: string[] = [];
  const fakeFetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return new Response("{}", { status: 400 });
  }) as typeof fetch;
  const setup = createEvalSetup(
    { provider: "openai", model: "gpt-6.1-terra", dry: false, fetch: fakeFetch },
    { OPENAI_API_KEY: FAKE_OPENAI_KEY, BM_OPENAI_BASE_URL: `https://user:${SECRET}@proxy.example.test/${SECRET}/openai?token=${SECRET}` },
  );
  assert.equal(setup.productInfo.endpoint, "https://proxy.example.test");
  const res = await evaluate({
    scenarios: SCENARIOS.filter((s) => s.id === "delete-meaning"), runs: 1, dry: true, budgetUsd: 3, scenarioFilter: null,
    transport: setup.product, evalTransport: new DryTransport(), product: setup.productInfo, maxCalls: 10, sleep: async () => {},
  });
  assert.ok(urls.length > 0 && urls.every((u) => u.includes(`/${SECRET}/openai`))); // 호출 주소 자체는 제품과 같다
  assert.ok(!JSON.stringify(res).includes(SECRET));
  assert.ok(!renderMarkdown(res).includes(SECRET));
  assert.match(renderMarkdown(res), /OpenAiApiTransport, https:\/\/proxy\.example\.test\)/);
});

test("재시도: 429·5xx만 최대 2회 지수 대기로 다시 보내고, 그 밖은 바로 실패", async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); };
  const failing = (statuses: number[]): AiTransport & { calls: number } => ({
    calls: 0,
    async callStructured() {
      const s = statuses[this.calls++];
      if (s === undefined) return { output: {}, usage: null, model: "ok" };
      throw new AiCallError(`HTTP ${s}`, "http", s);
    },
  });
  const a = failing([429, 503]);
  assert.equal((await new RetryTransport(a, HTTP_RETRY, sleep).callStructured(req("x"))).model, "ok");
  assert.equal(a.calls, 3);
  assert.deepEqual(waits, [2000, 4000]);
  const b = failing([429, 429, 500]);
  await assert.rejects(new RetryTransport(b, HTTP_RETRY, sleep).callStructured(req("x")), (e: unknown) => e instanceof AiCallError && e.status === 500);
  assert.equal(b.calls, 3);
  const c = failing([400]);
  await assert.rejects(new RetryTransport(c, HTTP_RETRY, sleep).callStructured(req("x")), (e: unknown) => e instanceof AiCallError && e.status === 400);
  assert.equal(c.calls, 1);
});

test("OpenAI 제품 단계(가짜 fetch): 모델·키가 요청에만 실리고, 재시도는 시도마다 기록되며, 키는 결과에 남지 않는다", async () => {
  const realFetch = globalThis.fetch;
  const seen: { model: string; auth: string }[] = [];
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { model: string };
    seen.push({ model: body.model, auth: String((init?.headers as Record<string, string>).authorization) });
    // 응답 본문에 키가 섞여 와도 결과에 남지 않아야 한다.
    return new Response(`{"error":"overloaded ${FAKE_OPENAI_KEY}"}`, { status: 503 });
  }) as typeof fetch;
  try {
    const setup = createEvalSetup({ provider: "openai", model: "gpt-6.1-terra", dry: false }, { OPENAI_API_KEY: FAKE_OPENAI_KEY });
    const res = await evaluate({
      scenarios: SCENARIOS.filter((s) => s.id === "delete-meaning"), runs: 1, dry: true, budgetUsd: 3, scenarioFilter: null,
      transport: setup.product, evalTransport: new DryTransport(), product: setup.productInfo, maxCalls: 30, sleep: async () => {},
    });
    assert.ok(seen.length >= 3);
    assert.ok(seen.every((x) => x.model === "gpt-6.1-terra" && x.auth === `Bearer ${FAKE_OPENAI_KEY}`));
    const productCalls = res.calls.filter((c) => c.side === "product");
    assert.equal(productCalls.length, seen.length); // 재시도도 한 번씩 기록·계수
    assert.equal(productCalls.length % (HTTP_RETRY.maxRetries + 1), 0);
    assert.ok(productCalls.every((c) => !c.ok && /HTTP 503/.test(c.error ?? "")));
    assert.ok(!JSON.stringify(res).includes(FAKE_OPENAI_KEY));
    assert.ok(!renderMarkdown(res).includes(FAKE_OPENAI_KEY));
  } finally {
    globalThis.fetch = realFetch;
  }
});
