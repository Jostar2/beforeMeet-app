// 평가 한 번: 시나리오 × 실행 횟수를 돌리고 지표를 모은다. 파일 쓰기는 run.ts가 한다.
import { execFileSync } from "node:child_process";
import { PROMPT_VERSION } from "@/ai/prompts";
import { STAGE_DEFAULTS } from "@/ai/models";
import type { AiTransport } from "@/ai/transport";
import { Budget, PRICES, RecordingTransport } from "./calls";
import { metricsFor } from "./metrics";
import { EVAL_MODELS, runScenario, type ScenarioRun } from "./pipeline";
import type { EvalResult } from "./report";
import type { Scenario } from "./scenario";
import { SIM_PROMPT_VERSION } from "./sim";
import { JUDGE_PROMPT_VERSION } from "./judge";

export interface EvaluateOptions {
  scenarios: Scenario[];
  runs: number;
  dry: boolean;
  budgetUsd: number | null;
  scenarioFilter: string | null;
  transport: AiTransport; // 감싸기 전 transport(ClaudeCliTransport 또는 DryTransport)
  log?: (line: string) => void;
}

function gitHead(): string | null {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

export async function evaluate(opts: EvaluateOptions): Promise<EvalResult> {
  const log = opts.log ?? (() => {});
  const startedAt = new Date().toISOString();
  const budget = new Budget(opts.budgetUsd);
  const jobs = opts.scenarios.flatMap((s) => Array.from({ length: opts.runs }, (_, i) => ({ s, run: i + 1 })));
  const runs: ScenarioRun[] = await Promise.all(jobs.map(({ s, run }) =>
    runScenario({ scenario: s, run, transport: new RecordingTransport(opts.transport, budget, { scenarioId: s.id, run }), testMode: opts.dry, log }),
  ));
  const byScenario = Object.fromEntries(opts.scenarios.map((s) => [s.id, metricsFor(runs.filter((r) => r.scenarioId === s.id), budget.calls)]));
  const calls = [...budget.calls].sort((a, b) => a.seq - b.seq);
  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    mode: opts.dry ? "dry" : "claude-cli",
    gitHead: gitHead(),
    promptVersions: { ...PROMPT_VERSION, sim: SIM_PROMPT_VERSION, judge: JUDGE_PROMPT_VERSION },
    stageSettings: runs[0]?.stageSettings ?? Object.entries(STAGE_DEFAULTS).map(([stage, v]) => ({ stage: stage as keyof typeof STAGE_DEFAULTS, ...v })),
    evalModels: EVAL_MODELS,
    pricesPerMTokUsd: PRICES,
    budgetUsd: opts.budgetUsd,
    budgetRefused: budget.refused,
    options: { scenario: opts.scenarioFilter, runs: opts.runs },
    scenarios: opts.scenarios.map((s) => ({ id: s.id, description: s.description, planted: s.planted.length })),
    runs,
    calls,
    metrics: { byScenario, overall: metricsFor(runs, budget.calls) },
  };
}

export interface CliArgs {
  scenario: string | null;
  runs: number;
  dry: boolean;
  budgetUsd: number | null;
}

/** --scenario <id>, --runs <n>(기본 1), --dry, --budget <usd>(기본 3, 0이면 상한 없음). */
export function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { scenario: null, runs: 1, dry: false, budgetUsd: 3 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${a} 뒤에 값이 필요합니다.`);
      return v;
    };
    if (a === "--dry") out.dry = true;
    else if (a === "--scenario") out.scenario = value();
    else if (a === "--runs") {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error("--runs는 1~10 정수입니다.");
      out.runs = n;
    } else if (a === "--budget") {
      const n = Number(value());
      if (!Number.isFinite(n) || n < 0) throw new Error("--budget은 0 이상 숫자(USD)입니다.");
      out.budgetUsd = n === 0 ? null : n;
    } else throw new Error(`모르는 옵션: ${a}`);
  }
  return out;
}

/** 결과 파일 이름용 시각(파일 시스템에 안전한 ISO 형태). */
export function stampOf(iso: string): string {
  return iso.replace(/:/g, "-").replace(/\.\d{3}Z$/, "Z");
}
