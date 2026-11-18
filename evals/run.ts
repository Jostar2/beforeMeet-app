// 합성 시나리오 평가 실행기. 사용: npm run eval -- [--scenario <id>] [--runs <n>] [--dry] [--budget <usd>]
// 실제 AI 호출은 공식 Claude 구독 CLI(ClaudeCliTransport)를 쓴다(--dry 제외). 명세: docs/spec/ai.md "평가", evals/README.md
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkClaudeAuthStatus, ClaudeCliTransport } from "@/ai/transport";
import { DryTransport } from "./lib/dry";
import { evaluate, parseArgs, stampOf } from "./lib/evaluate";
import { renderMarkdown } from "./lib/report";
import { loadScenarios } from "./lib/scenario";

const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(0)}%`);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const all = loadScenarios(resolve("evals/scenarios"));
  const scenarios = args.scenario ? all.filter((s) => s.id === args.scenario) : all;
  if (scenarios.length === 0) throw new Error(`시나리오 ${args.scenario}가 없습니다. 있는 것: ${all.map((s) => s.id).join(", ")}`);
  if (!args.dry) {
    const auth = await checkClaudeAuthStatus();
    if (!auth.ok) {
      console.error(auth.error ?? "Claude 구독 CLI 연결 상태를 확인하지 못했습니다.");
      process.exit(2);
    }
  }
  const transport = args.dry ? new DryTransport() : new ClaudeCliTransport();
  console.error(`평가 시작: ${args.dry ? "dry(CLI 안 부름)" : "Claude 구독 CLI"} · 시나리오 ${scenarios.map((s) => s.id).join(", ")} · ${args.runs}회 · 예산 ${args.budgetUsd === null ? "없음" : `$${args.budgetUsd}`}`);
  const t0 = Date.now();
  const result = await evaluate({
    scenarios, runs: args.runs, dry: args.dry, budgetUsd: args.budgetUsd, scenarioFilter: args.scenario, transport,
    log: (line) => console.error(`  ${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s ${line}`),
  });
  const dir = resolve("evals/results");
  mkdirSync(dir, { recursive: true });
  const base = join(dir, `${stampOf(result.startedAt)}${args.dry ? "-dry" : ""}`);
  writeFileSync(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(`${base}.md`, renderMarkdown(result));
  const m = result.metrics.overall;
  const cost = result.calls.reduce((n, c) => n + (c.costUsd ?? 0), 0);
  console.log([
    `결과: ${base}.json, ${base}.md`,
    `호출 ${result.calls.length}회(실패 ${result.calls.filter((c) => !c.ok).length}) · 비용 추정 $${cost.toFixed(3)} · ${((Date.now() - t0) / 1000).toFixed(0)}초`,
    `재현율 ${pct(m.recall)} (${m.plantedMatched}/${m.plantedJudged}) · 분류 정확도 ${pct(m.categoryAccuracy)} · 정답 밖 후보 ${m.extraCandidates} · 근거 유효율 ${pct(m.evidenceValidity)} · 판별력 ${pct(m.discriminatingRate)}`,
  ].join("\n"));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
