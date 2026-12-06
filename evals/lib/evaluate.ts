// 평가 한 번: 시나리오 × 실행 횟수를 돌리고 지표를 모은다. 파일 쓰기는 run.ts가 한다.
import { execFileSync } from "node:child_process";
import { PROMPT_VERSION } from "@/ai/prompts";
import { STAGE_DEFAULTS } from "@/ai/models";
import type { AiTransport } from "@/ai/transport";
import { Budget, PRICES, RecordingTransport, totalsOf, type CallRecord } from "./calls";
import { metricsFor } from "./metrics";
import { EVAL_MODELS, runScenario, type ScenarioRun } from "./pipeline";
import {
  ModelOverrideTransport, RetryTransport, checkProductModel, defaultEvaluatorInfo, defaultProductInfo, isProductProvider, sameModel,
  PRODUCT_PROVIDERS, type EvaluatorInfo, type ProductInfo, type ProductProvider,
} from "./providers";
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
  /** 제품 단계 전송(감싸기 전: ClaudeCliTransport·OpenAiApiTransport·AnthropicApiTransport·DryTransport). */
  transport: AiTransport;
  /** 시뮬레이션 참석자·판정기 전송(감싸기 전). 없으면 transport를 같이 쓴다. */
  evalTransport?: AiTransport;
  /** 결과에 적을 제품 단계 전송·모델. model이 있으면 모든 제품 단계 요청의 모델을 그것으로 바꾼다. */
  product?: ProductInfo;
  evaluator?: EvaluatorInfo;
  /** 보낼 호출 수 상한(재시도 포함). null·없음이면 상한 없음. */
  maxCalls?: number | null;
  /** 재시도 대기(테스트가 주입). */
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

function gitHead(): string | null {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

/** 제품 단계 전송 감싸기: 모델 바꾸기 → 재시도 → 기록. 시도마다 기록·계수되도록 재시도를 기록 바깥에 둔다. */
function productTransport(opts: EvaluateOptions, product: ProductInfo, recorded: AiTransport, log: (line: string) => void): AiTransport {
  let t = recorded;
  if (product.retry) t = new RetryTransport(t, product.retry, opts.sleep, log);
  if (product.model !== null) t = new ModelOverrideTransport(t, product.model);
  return t;
}

/** 상한·예산으로 거절된 호출이 있으면 이유 목록, 없으면 null. */
function incompleteOf(budget: Budget, maxCalls: number | null, budgetUsd: number | null): EvalResult["incomplete"] {
  const reasons = [
    ...(budget.callLimitRefused ? [`호출 상한 ${maxCalls}회에 닿아 ${budget.callLimitRefused}회를 보내지 않았다(--max-calls)`] : []),
    ...(budget.refused ? [`예산 $${budgetUsd}에 닿아 ${budget.refused}회를 보내지 않았다(--budget)`] : []),
  ];
  return reasons.length ? { reasons } : null;
}

/** 실제 응답 모델이 요청 모델과 다른 호출(서버 대체 모델 등). 요청·응답 모델 쌍마다 한 줄. */
function modelMismatchesOf(calls: CallRecord[]): EvalResult["modelMismatches"] {
  const out = new Map<string, EvalResult["modelMismatches"][number]>();
  for (const c of calls) {
    if (c.resolvedModel === null || sameModel(c.model, c.resolvedModel)) continue;
    const k = `${c.side ?? ""}\u0000${c.model}\u0000${c.resolvedModel}`;
    const hit = out.get(k) ?? { side: c.side ?? null, requested: c.model, responded: c.resolvedModel, calls: 0 };
    hit.calls++;
    out.set(k, hit);
  }
  return [...out.values()];
}

/** 프로세스 종료 코드. 불완전한 평가(상한·예산 거절)는 0이 아니게 해 자동화가 성공으로 읽지 않게 한다. */
export const INCOMPLETE_EXIT_CODE = 3;

export function exitCodeFor(res: Pick<EvalResult, "incomplete">): number {
  return res.incomplete ? INCOMPLETE_EXIT_CODE : 0;
}

export async function evaluate(opts: EvaluateOptions): Promise<EvalResult> {
  const log = opts.log ?? (() => {});
  const startedAt = new Date().toISOString();
  const product = opts.product ?? defaultProductInfo(opts.dry);
  const evaluator = opts.evaluator ?? defaultEvaluatorInfo(opts.dry);
  const maxCalls = opts.maxCalls ?? null;
  const budget = new Budget(opts.budgetUsd, undefined, maxCalls);
  const evalInner = opts.evalTransport ?? opts.transport;
  const jobs = opts.scenarios.flatMap((s) => Array.from({ length: opts.runs }, (_, i) => ({ s, run: i + 1 })));
  const runs: ScenarioRun[] = await Promise.all(jobs.map(({ s, run }) =>
    runScenario({
      scenario: s, run, testMode: opts.dry, log,
      transport: productTransport(opts, product, new RecordingTransport(opts.transport, budget, { scenarioId: s.id, run, side: "product" }), log),
      evalTransport: new RecordingTransport(evalInner, budget, { scenarioId: s.id, run, side: "evaluator" }),
    }),
  ));
  const byScenario = Object.fromEntries(opts.scenarios.map((s) => [s.id, metricsFor(runs.filter((r) => r.scenarioId === s.id), budget.calls)]));
  const calls = [...budget.calls].sort((a, b) => a.seq - b.seq);
  const side = (k: CallRecord["side"]) => calls.filter((c) => c.side === k);
  return {
    // 머리에 둔다: 상한·예산으로 보내지 못한 호출이 있으면 지표를 다른 실행과 비교할 수 없다.
    incomplete: incompleteOf(budget, maxCalls, opts.budgetUsd),
    modelMismatches: opts.dry ? [] : modelMismatchesOf(calls),
    startedAt,
    finishedAt: new Date().toISOString(),
    mode: opts.dry ? "dry" : product.provider,
    gitHead: gitHead(),
    promptVersions: { ...PROMPT_VERSION, sim: SIM_PROMPT_VERSION, judge: JUDGE_PROMPT_VERSION },
    stageSettings: runs[0]?.stageSettings ?? Object.entries(STAGE_DEFAULTS).map(([stage, v]) => ({ stage: stage as keyof typeof STAGE_DEFAULTS, ...v })),
    product,
    evaluator,
    evalModels: EVAL_MODELS,
    pricesPerMTokUsd: PRICES,
    budgetUsd: opts.budgetUsd,
    budgetRefused: budget.refused,
    maxCalls,
    callLimitRefused: budget.callLimitRefused,
    options: { scenario: opts.scenarioFilter, runs: opts.runs },
    scenarios: opts.scenarios.map((s) => ({ id: s.id, description: s.description, planted: s.planted.length })),
    runs,
    calls,
    totals: { product: totalsOf(side("product")), evaluator: totalsOf(side("evaluator")), all: totalsOf(calls) },
    metrics: { byScenario, overall: metricsFor(runs, budget.calls) },
  };
}

export interface CliArgs {
  scenario: string | null;
  runs: number;
  dry: boolean;
  budgetUsd: number | null;
  /** 제품 단계 전송. sim·judge는 이 값과 상관없이 구독 CLI다. */
  provider: ProductProvider;
  /** 모든 제품 단계에 쓸 모델. null이면 단계 설정 그대로. */
  model: string | null;
  /** 호출 수 상한. "auto"면 defaultMaxCalls, null이면 상한 없음. */
  maxCalls: number | null | "auto";
}

/** 시나리오 3개 1회가 약 44호출(형식 재시도 없을 때)이다. 시나리오·실행 1개당 30회로 그 2배쯤을 기본 상한으로 둔다. */
export const MAX_CALLS_PER_SCENARIO_RUN = 30;

export function defaultMaxCalls(scenarios: number, runs: number): number {
  return MAX_CALLS_PER_SCENARIO_RUN * scenarios * runs;
}

/**
 * --scenario <id>, --runs <n>(기본 1), --dry, --budget <usd>(기본 3, 0이면 상한 없음),
 * --provider claude-cli|openai|anthropic(기본 claude-cli, 제품 단계 전송), --model <이름>(제품 단계 모델),
 * --max-calls <n>(기본 시나리오·실행당 30, 0이면 상한 없음).
 */
export function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { scenario: null, runs: 1, dry: false, budgetUsd: 3, provider: "claude-cli", model: null, maxCalls: "auto" };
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
    } else if (a === "--provider") {
      const v = value().trim().toLowerCase();
      if (!isProductProvider(v)) throw new Error(`--provider는 ${PRODUCT_PROVIDERS.join(", ")} 중 하나입니다.`);
      out.provider = v;
    } else if (a === "--model") out.model = value().trim();
    else if (a === "--max-calls") {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 0) throw new Error("--max-calls는 0 이상 정수입니다(0이면 상한 없음).");
      out.maxCalls = n === 0 ? null : n;
    } else throw new Error(`모르는 옵션: ${a}`);
  }
  checkProductModel(out.provider, out.model);
  return out;
}

/** 결과 파일 이름용 시각(파일 시스템에 안전한 ISO 형태). */
export function stampOf(iso: string): string {
  return iso.replace(/:/g, "-").replace(/\.\d{3}Z$/, "Z");
}
