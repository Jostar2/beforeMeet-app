// 합성 시나리오 평가 실행기. 사용: npm run eval -- [--scenario <id>] [--runs <n>] [--dry] [--budget <usd>]
// 비용이 든다(--dry 제외). 수동 실행만. 키는 출력·저장하지 않는다. 명세: docs/spec/ai.md "평가", evals/README.md
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LabGatewayTransport } from "@/ai/transport";
import { gatewayBaseUrl, readApiKey, keySource, IGNORED_PERSONAL_KEY_ENVS } from "@/server/settings";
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
  if (!args.dry && !readApiKey()) {
    console.error("실험실 게이트웨이 키가 없습니다. LAB_API_KEY 또는 macOS 키체인(aitestbed-team-key)을 확인하세요.");
    process.exit(2);
  }
  const transport = args.dry ? new DryTransport() : new LabGatewayTransport();
  const keyInfo = args.dry ? "dry" : (keySource() ?? "(키 없음)");
  const personalKeyWarnings = !args.dry
    ? IGNORED_PERSONAL_KEY_ENVS.filter((k) => process.env[k]).map((k) => `⚠ ${k} 무시됨(게이트웨이 단일 원칙)`)
    : [];
  if (personalKeyWarnings.length) personalKeyWarnings.forEach((w) => console.error(w));
  console.error(`평가 시작: ${args.dry ? "dry(게이트웨이 안 부름)" : `${gatewayBaseUrl()} (키: ${keyInfo})`} · 시나리오 ${scenarios.map((s) => s.id).join(", ")} · ${args.runs}회 · 예산 ${args.budgetUsd === null ? "없음" : `$${args.budgetUsd}`}`);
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
