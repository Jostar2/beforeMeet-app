// 합성 시나리오 평가 실행기. 사용: npm run eval -- [--scenario <id>] [--runs <n>] [--dry] [--budget <usd>]
//   [--provider claude-cli|openai|anthropic] [--model <이름>] [--max-calls <n>]
// 제품 단계만 --provider·--model로 바꾸고, 시뮬레이션 참석자·판정기는 언제나 구독 CLI(ClaudeCliTransport)의 Sonnet이다.
// 상용 키는 --provider openai|anthropic인 실제 실행에서만 읽는다. 명세: docs/spec/ai.md "평가", evals/README.md
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkClaudeAuthStatus } from "@/ai/transport";
import { defaultMaxCalls, evaluate, exitCodeFor, parseArgs, stampOf } from "./lib/evaluate";
import { createEvalSetup, type EvalSetup } from "./lib/providers";
import { renderMarkdown } from "./lib/report";
import { loadScenarios } from "./lib/scenario";

const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(0)}%`);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const all = loadScenarios(resolve("evals/scenarios"));
  const scenarios = args.scenario ? all.filter((s) => s.id === args.scenario) : all;
  if (scenarios.length === 0) throw new Error(`시나리오 ${args.scenario}가 없습니다. 있는 것: ${all.map((s) => s.id).join(", ")}`);
  const maxCalls = args.maxCalls === "auto" ? defaultMaxCalls(scenarios.length, args.runs) : args.maxCalls;
  let setup: EvalSetup;
  try {
    setup = createEvalSetup({ provider: args.provider, model: args.model, dry: args.dry });
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  }
  if (!args.dry) {
    // 시뮬레이션 참석자·판정기는 provider와 상관없이 구독 CLI로 부른다.
    const auth = await checkClaudeAuthStatus();
    if (!auth.ok) {
      console.error(auth.error ?? "Claude 구독 CLI 연결 상태를 확인하지 못했습니다.");
      process.exit(2);
    }
  }
  const { productInfo: p, evaluatorInfo: e } = setup;
  console.error([
    `평가 시작: ${args.dry ? "dry(AI 안 부름)" : "실제 호출"} · 제품 단계 ${p.provider}/${p.model ?? "단계 설정 그대로"} · sim·judge ${e.provider}${e.cliModel ? `(--model ${e.cliModel.sim})` : ""}`,
    `  시나리오 ${scenarios.map((s) => s.id).join(", ")} · ${args.runs}회 · 예산 ${args.budgetUsd === null ? "없음" : `$${args.budgetUsd}`} · 호출 상한 ${maxCalls === null ? "없음" : `${maxCalls}회`}`,
    ...(p.priced ? [] : [`  제품 단계 모델(${p.model})이 단가표에 없어 비용을 null로 적고 토큰만 셉니다. 예산은 이 호출을 막지 못하고 호출 상한이 막습니다.`]),
  ].join("\n"));
  const t0 = Date.now();
  const result = await evaluate({
    scenarios, runs: args.runs, dry: args.dry, budgetUsd: args.budgetUsd, scenarioFilter: args.scenario,
    transport: setup.product, evalTransport: setup.evaluator, product: p, evaluator: e, maxCalls,
    log: (line) => console.error(`  ${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s ${line}`),
  });
  const dir = resolve("evals/results");
  mkdirSync(dir, { recursive: true });
  const base = join(dir, `${stampOf(result.startedAt)}${args.dry ? "-dry" : ""}`);
  writeFileSync(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(`${base}.md`, renderMarkdown(result));
  const m = result.metrics.overall;
  const t = result.totals.all;
  const cost = t.costUsd === null ? "비용 모름" : `비용 추정 $${t.costUsd.toFixed(3)}${t.costUnknownCalls ? `(모름 ${t.costUnknownCalls}회 제외)` : ""}`;
  console.log([
    `결과: ${base}.json, ${base}.md`,
    `호출 ${t.calls}회(실패 ${t.failedCalls}${result.callLimitRefused ? `, 상한 거절 ${result.callLimitRefused}` : ""}) · ${cost} · 토큰 입력 ${t.inputTokens}/출력 ${t.outputTokens} · ${((Date.now() - t0) / 1000).toFixed(0)}초`,
    `제품 단계 ${p.provider}/${p.model ?? "단계 설정"}: 토큰 입력 ${result.totals.product.inputTokens}/출력 ${result.totals.product.outputTokens} · ${result.totals.product.costUsd === null ? "비용 모름" : `$${result.totals.product.costUsd.toFixed(3)}`}`,
    `재현율 ${pct(m.recall)} (${m.plantedMatched}/${m.plantedJudged}) · 분류 정확도 ${pct(m.categoryAccuracy)} · 정답 밖 후보 ${m.extraCandidates} · 근거 유효율 ${pct(m.evidenceValidity)} · 판별력 ${pct(m.discriminatingRate)}`,
  ].join("\n"));
  for (const mm of result.modelMismatches) console.error(`경고: 실제 응답 모델이 요청과 다릅니다(${mm.side ?? "?"} ${mm.requested} → ${mm.responded}, ${mm.calls}회).`);
  if (result.incomplete) {
    console.error(`불완전한 평가: ${result.incomplete.reasons.join("; ")}. 지표를 다른 실행과 비교하지 마세요.`);
    process.exitCode = exitCodeFor(result);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
