// Ablation 하네스. 파이프라인 단계를 하나씩 꺼 보고, 어느 단계가 갈림 재현율·정밀도에 값을 하는지 잰다.
// 사용: tsx evals/ablation.ts --scenario payment-offline --arm full --budget 5 [--runs 1] [--dry]
// 채점은 제품과 같은 판정기(lib/judge.ts)·같은 지표(lib/metrics.ts)를 쓴다. 그래야 팔 사이 비교가 성립한다.
// 제품 코드(src/)는 건드리지 않는다. 단계를 끄는 지점은 pipeline.ts의 RunOptions.arm 하나뿐이다.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PROMPT_VERSION } from "@/ai/prompts";
import { STAGE_DEFAULTS } from "@/ai/models";
import { LabGatewayTransport, redact, type AiCallRequest, type AiCallResult, type AiTransport } from "@/ai/transport";
import type { StageSetting } from "@/domain/view-types";
import { gatewayBaseUrl, IGNORED_PERSONAL_KEY_ENVS, keySource, readApiKey } from "@/server/settings";
import { runArm, ARM_PROMPT_VERSION, ARM_SCHEMA_NAME, dryArm, type ArmRun } from "./baseline-arm";
import { Budget, PRICES, RecordingTransport, type CallRecord } from "./lib/calls";
import { DryTransport, dryJudge } from "./lib/dry";
import { stampOf } from "./lib/evaluate";
import { JUDGE_PROMPT_VERSION, JUDGE_SCHEMA_NAME } from "./lib/judge";
import { metricsFor, type Metrics } from "./lib/metrics";
import { EVAL_MODELS, runScenario, type ScenarioRun } from "./lib/pipeline";
import { cell } from "./lib/report";
import { loadScenarios, type Scenario } from "./lib/scenario";
import { SIM_PROMPT_VERSION } from "./lib/sim";
import { ABLATION_ARMS, armById, type ArmDefinition, type ArmId } from "./lib/arm";

const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(0)}%`);
const usd = (x: number) => `$${x.toFixed(3)}`;
/** 예산 표기. dry는 비용을 재지 않으므로 예산이 걸리지 않는다. */
const budgetLabel = (mode: "gateway" | "dry", budgetUsd: number | null) =>
  mode === "dry" ? "없음(dry)" : budgetUsd === null ? "없음" : `$${budgetUsd}`;

// ── dry transport ────────────────────────────────────────
/**
 * --dry 전용. 게이트웨이를 절대 부르지 않는다.
 * 제품 단계는 lib/dry.ts의 고정 응답(FixtureTransport)을 그대로 쓰고, 기준선 팔·판정기만 여기서 기계 응답을 준다.
 */
class DryAblationTransport implements AiTransport {
  private readonly inner = new DryTransport();
  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    if (req.schemaName === ARM_SCHEMA_NAME) return { output: dryArm(req.input as Parameters<typeof dryArm>[0]), usage: null, model: "dry" };
    if (req.schemaName === JUDGE_SCHEMA_NAME) return { output: dryJudge(req.input as Parameters<typeof dryJudge>[0]), usage: null, model: "dry" };
    return this.inner.callStructured(req);
  }
}

// ── single-shot 어댑터 ────────────────────────────────────
/**
 * 기준선 팔 결과를 ScenarioRun 모양으로 옮긴다. 지표 함수(countRun)가 읽는 필드만 채우고 나머지는 비운다.
 * 단계를 돌리지 않았으므로 extract·cases·sim·compare는 빈 배열이다(단계 실패 0으로 세어지지 않는다).
 * 카드 evidence는 기준선이 목적 카드만 갖고(추출 단계 없음), 사례 답은 이 팔이 직접 만든 것을 쓴다.
 */
export function armRunToScenarioRun(r: ArmRun, stageSettings: StageSetting[]): ScenarioRun {
  return {
    scenarioId: r.scenarioId, run: r.run, startedAt: r.startedAt, finishedAt: r.finishedAt,
    stageSettings,
    agendaIds: {}, roles: {}, // 제품 id를 쓰지 않는다(후보 key만 쓴다)
    extract: [], submit: [], sharedCards: [], cases: [], sim: [], reveal: [], answers: [], compare: [],
    candidates: r.candidates.map((c) => ({
      key: c.key, id: c.key, status: "candidate", agenda: c.scope, category: c.kind, route: "-",
      summary: c.title, roles: c.roles, citations: c.quote ? [`${c.roles.join("·") || "자료"} 작업물 인용: ${c.quote}`] : [],
    })),
    judge: r.judge, planted: r.planted, candidateVerdicts: r.candidateVerdicts,
    traps: [], trapAnswers: [], trace: [],
  };
}

// ── 게이트웨이 호출 실측 ─────────────────────────────────
/**
 * 게이트웨이로 실제 나간 호출을 센다. 결과를 상수로 두지 않는다.
 * 1) transport 계층: LabGatewayTransport.prototype.callStructured를 실행 동안만 감싼다. 어느 깊이에서 만들어졌든 잡힌다.
 * 2) 네트워크 계층: 전역 fetch를 감시한다. 게이트웨이 transport를 거치지 않은 직접 요청도 잡는다.
 * dry에서는 둘 다 0이어야 한다.
 */
function watchGateway(): { readonly calls: number; restore: () => void } {
  const proto = LabGatewayTransport.prototype;
  const original = proto.callStructured;
  let n = 0;
  proto.callStructured = function (this: LabGatewayTransport, req: AiCallRequest) {
    n++;
    return original.call(this, req);
  };
  return {
    get calls() { return n; },
    restore: () => { proto.callStructured = original; },
  };
}

/** globalThis.fetch를 감시한다. 반환값의 calls를 읽으면 지금까지의 호출 수가 나오고, restore로 원래대로 되돌린다. */
function watchFetch(): { readonly calls: number; restore: () => void } {
  const original = globalThis.fetch;
  if (typeof original !== "function") return { get calls() { return 0; }, restore: () => {} };
  let n = 0;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
    n++;
    return original(...args);
  }) as typeof fetch;
  return {
    get calls() { return n; },
    restore: () => { globalThis.fetch = original; },
  };
}

/** 로그용 오류 문장. 스택을 남기되 URL의 쿼리·키와 알려진 키를 지운다. */
export function errorForLog(e: unknown, secrets: (string | null | undefined)[] = []): string {
  const raw = e instanceof Error ? (e.stack ?? `${e.name}: ${e.message}`) : String(e);
  const scrubbed = raw
    .replace(/\b(https?:\/\/)([^\s/?#]*@)?([^\s?#]*)\?[^\s]*/gi, "$1$2$3?***")
    .replace(/\b(https?:\/\/)[^\s/?#]*@/gi, "$1***@");
  return redact(scrubbed, secrets).slice(0, 4000);
}

// ── 실행 ────────────────────────────────────────────────
export interface AblationOptions {
  scenarios: Scenario[];
  arm: ArmDefinition;
  runs: number;
  dry: boolean;
  budgetUsd: number | null;
  transport: AiTransport; // 감싸기 전 transport
  log: (line: string) => void;
  now?: () => string;
}

export interface AblationResult {
  startedAt: string;
  finishedAt: string;
  mode: "gateway" | "dry";
  arm: ArmId;
  armName: string;
  whatItTests: string;
  caveat: string | null;
  categoriesComparable: boolean;
  plan: ArmDefinition["plan"];
  gitHead: string | null;
  promptVersions: Record<string, string>;
  stageSettings: StageSetting[];
  evalModels: Record<string, { model: string; effort: string }>;
  pricesPerMTokUsd: Record<string, { input: number; output: number }>;
  budgetUsd: number | null;
  budgetRefused: number;
  /** dry 모드에서 실제 게이트웨이로 나간 호출 수. dry는 항상 0이어야 한다(검증 항목). */
  gatewayCalls: number;
  options: { scenario: string | null; runs: number };
  runs: ScenarioRun[];
  calls: CallRecord[];
  metrics: { byScenario: Record<string, Metrics>; overall: Metrics };
}

function gitHead(): string | null {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

export async function runAblation(opts: AblationOptions): Promise<AblationResult> {
  // dry는 게이트웨이 transport를 절대 들고 오지 않는다. 들고 오면 조용히 과금되므로 여기서 막는다.
  if (opts.dry && opts.transport instanceof LabGatewayTransport) {
    throw new Error("dry 실행에 LabGatewayTransport가 넘어왔습니다. 게이트웨이 호출 0회 원칙 위반.");
  }
  const startedAt = (opts.now ?? (() => new Date().toISOString()))();
  const budget = new Budget(opts.budgetUsd);
  // 단일 호출 팔은 제품 DB를 열지 않으므로 단계 설정을 기본값에서 만든다(빈 배열로 두면 리포트가 원인을 감춘다).
  const stageSettings: StageSetting[] = Object.entries(STAGE_DEFAULTS).map(([stage, v]) => ({ stage: stage as keyof typeof STAGE_DEFAULTS, ...v }));
  const out: ScenarioRun[] = [];
  // 실제 게이트웨이 이동을 실측한다. dry는 transport 계층(gateway)과 네트워크 계층(fetch) 둘 다 0이어야 한다.
  const gw = watchGateway();
  const net = watchFetch();

  try {
    for (const s of opts.scenarios) {
      for (let run = 1; run <= opts.runs; run++) {
        const rt = new RecordingTransport(opts.transport, budget, { scenarioId: s.id, run });
        if (opts.arm.id === "single-shot") {
          const r = await runArm({ scenario: s, run, transport: rt, dry: opts.dry, log: opts.log });
          out.push(armRunToScenarioRun(r, stageSettings));
        } else {
          out.push(await runScenario({ scenario: s, run, transport: rt, testMode: opts.dry, log: opts.log, arm: opts.arm.plan }));
        }
      }
    }
  } finally {
    gw.restore();
    net.restore();
  }
  // transport를 거치지 않은 직접 fetch는 dry에서만 더한다(게이트웨이 모드에서는 게이트웨이 호출과 겹친다).
  const gatewayCalls = gw.calls + (opts.dry ? net.calls : 0);

  const calls = [...budget.calls].sort((a, b) => a.seq - b.seq);
  const byScenario = Object.fromEntries(opts.scenarios.map((s) => [s.id, metricsFor(out.filter((r) => r.scenarioId === s.id), calls)]));
  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    mode: opts.dry ? "dry" : "gateway",
    arm: opts.arm.id,
    armName: opts.arm.name,
    whatItTests: opts.arm.whatItTests,
    caveat: opts.arm.caveat,
    categoriesComparable: opts.arm.categoriesComparable,
    plan: opts.arm.plan,
    gitHead: gitHead(),
    promptVersions: { ...PROMPT_VERSION, sim: SIM_PROMPT_VERSION, judge: JUDGE_PROMPT_VERSION, arm: ARM_PROMPT_VERSION },
    stageSettings: out[0]?.stageSettings ?? Object.entries(STAGE_DEFAULTS).map(([stage, v]) => ({ stage: stage as keyof typeof STAGE_DEFAULTS, ...v })),
    evalModels: EVAL_MODELS,
    pricesPerMTokUsd: PRICES,
    budgetUsd: opts.budgetUsd,
    budgetRefused: budget.refused,
    gatewayCalls,
    options: { scenario: opts.scenarios.length === 1 ? opts.scenarios[0].id : null, runs: opts.runs },
    runs: out,
    calls,
    metrics: { byScenario, overall: metricsFor(out, calls) },
  };
}

// ── Markdown ────────────────────────────────────────────
function armHeader(res: AblationResult): string[] {
  return [
    `# beforeMeet ablation — ${res.arm} (${res.armName}) ${res.startedAt}`,
    "",
    ...(res.mode === "dry" ? ["> **--dry**: 게이트웨이를 부르지 않았다(게이트웨이 호출 0회). 고정·기계 응답이라 품질 지표가 아니다(경로 확인용).", ""] : []),
    `- 팔: \`${res.arm}\` — ${res.whatItTests}`,
    `- 단계: 사례 ${res.plan.runCases ? "실행" : "생략"} · 답 ${res.plan.runSim ? "실행" : "생략"} · compare ${res.plan.runCompare ? "실행" : "생략"} · 후보 출처 \`${res.plan.candidateSource}\``,
    ...(res.caveat ? [`- 단서: ${res.caveat}`] : []),
    ...(res.categoriesComparable ? [] : ["- 분류 정확도는 제품 어휘(term/constraint/priority/goal/owner)와 비교 불가한 팔이다. 다른 팔과 나란히 읽지 말 것."]),
    `- 모드: ${res.mode}, 실행 ${res.options.runs}회${res.options.scenario ? `, 시나리오 ${res.options.scenario}` : ""}, git ${res.gitHead ?? "?"}`,
    `- 호출 ${res.calls.length}회(게이트웨이 ${res.gatewayCalls}회, 실패 ${res.calls.filter((c) => !c.ok).length}) · 비용 추정 ${usd(res.calls.reduce((n, c) => n + (c.costUsd ?? 0), 0))} · 예산 ${budgetLabel(res.mode, res.budgetUsd)}${res.budgetRefused ? ` · 예산으로 거절 ${res.budgetRefused}회` : ""}`,
    "",
  ];
}

function recallTable(res: AblationResult): string[] {
  const m = res.metrics.overall;
  const ids = Object.keys(res.metrics.byScenario);
  const row = (label: string, f: (x: Metrics) => string) =>
    `| ${label} | ${ids.map((id) => f(res.metrics.byScenario[id])).join(" | ")} | ${f(m)} |`;
  return [
    `| 지표 | ${ids.join(" | ")} | 전체 |`,
    `|---|${ids.map(() => "---").join("|")}|---|`,
    row("재현율(관대)", (x) => `${pct(x.recall)} (${x.plantedMatched}/${x.plantedJudged})`),
    row("재현율(엄격)", (x) => `${pct(x.recallStrict)} (${x.plantedMatchedStrict}/${x.plantedJudged})`),
    row("부분 일치", (x) => `${x.plantedPartial}/${x.plantedMatched}`),
    row("정밀도", (x) => `${pct(x.precision)} (${x.matchedCandidates}/${x.divergenceCandidates})`),
    row("분류 정확도", (x) => (res.categoriesComparable ? `${pct(x.categoryAccuracy)} (${x.categoryCorrect}/${x.plantedMatched})` : "비교 불가(어휘 다름)")),
    row("정답 밖 후보", (x) => `${x.extraPlausible + x.extraNoise + x.unjudged} (${x.extraPlausible}/${x.extraNoise}/${x.unjudged})`),
    row("함정 기권율", (x) => (x.trapAnswered === 0 ? "-" : `${pct(x.abstentionRate)} (${x.trapAbstained}/${x.trapAnswered})`)),
    row("사례 판별력", (x) => (x.casesDrafted === 0 ? "-" : `${pct(x.discriminatingRate)} (${x.casesDiscriminating}/${x.casesDrafted})`)),
    row("호출", (x) => String(x.stages ? Object.values(x.stages).reduce((n, s) => n + s.calls, 0) : 0)),
  ];
}

export function renderAblationMarkdown(res: AblationResult): string {
  const lines: string[] = [...armHeader(res), "## 지표", "", ...recallTable(res), ""];

  lines.push("## 시나리오별", "");
  for (const r of res.runs) {
    const m = res.metrics.byScenario[r.scenarioId];
    lines.push(`### ${r.scenarioId} 실행 ${r.run}`, "");
    lines.push(`- 낸 후보 ${r.candidates.length}개 · 판정 정답 ${m.plantedJudged}/${m.plantedTotal}${m.plantedJudged !== m.plantedTotal ? "(판정기 실패 포함)" : ""}`);
    lines.push("", "| 정답 | 분류 | 관련 역할 | 매칭 후보 | 부분 | 판정 근거 |", "|---|---|---|---|---|---|");
    for (const p of r.planted) {
      lines.push(`| ${p.id} (${p.agenda ?? "목적"}) | ${p.category} | ${p.roles.join(", ")} | ${p.candidateKey ?? (p.judged ? "놓침" : "판정 없음")} | ${p.partial ? "O" : "-"} | ${cell(p.reason)} |`);
    }
    if (r.candidates.length) {
      const verdict = new Map(r.candidateVerdicts.map((v) => [v.key, v]));
      lines.push("", "후보:", "", "| 후보 | 판정 | 분류/경로 | 안건 | 요지 |", "|---|---|---|---|---|");
      for (const c of r.candidates) {
        const v = verdict.get(c.key);
        lines.push(`| ${c.key} | ${v?.verdict ?? "-"}${v?.plantedId ? `→${v.plantedId}` : ""} | ${c.category}/${c.route} | ${c.agenda ?? "목적"} | ${cell(c.summary)} |`);
      }
    }
    if (r.judge.error) lines.push("", `판정기 실패: ${cell(r.judge.error)}`);
    if (r.judge.issues.length) lines.push("", `판정 후처리: ${r.judge.issues.map(cell).join("; ")}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

// ── CLI ─────────────────────────────────────────────────
export interface AblationArgs {
  scenario: string | null;
  arm: ArmId;
  runs: number;
  dry: boolean;
  budgetUsd: number | null;
}

/** --scenario <id>, --arm <full|no-compare|extract-only|cases-only|single-shot>(기본 full), --runs <n>(기본 1), --dry, --budget <usd>(기본 5, 0이면 상한 없음). */
export function parseAblationArgs(argv: string[]): AblationArgs {
  const out: AblationArgs = { scenario: null, arm: "full", runs: 1, dry: false, budgetUsd: 5 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${a} 뒤에 값이 필요합니다.`);
      return v;
    };
    if (a === "--dry") out.dry = true;
    else if (a === "--scenario") out.scenario = value();
    else if (a === "--arm") out.arm = armById(value()).id;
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

/** 결과 파일 이름: <ts>-ablation-<arm>[-dry]. */
export function ablationBaseName(startedAt: string, arm: ArmId, dry: boolean): string {
  return `${stampOf(startedAt)}-ablation-${arm}${dry ? "-dry" : ""}`;
}

async function main() {
  const args = parseAblationArgs(process.argv.slice(2));
  const arm = armById(args.arm);
  const all = loadScenarios(resolve("evals/scenarios"));
  const scenarios = args.scenario ? all.filter((s) => s.id === args.scenario) : all;
  if (scenarios.length === 0) throw new Error(`시나리오 ${args.scenario}가 없습니다. 있는 것: ${all.map((s) => s.id).join(", ")}`);
  if (!args.dry && !readApiKey()) {
    console.error("실험실 게이트웨이 키가 없습니다. LAB_API_KEY 또는 macOS 키체인(aitestbed-team-key)을 확인하세요.");
    process.exit(2);
  }
  if (!args.dry) for (const k of IGNORED_PERSONAL_KEY_ENVS.filter((k) => process.env[k])) console.error(`⚠ ${k} 무시됨(게이트웨이 단일 원칙)`);

  const inner: AiTransport = args.dry ? new DryAblationTransport() : new LabGatewayTransport();
  console.error(
    `ablation ${arm.id} 시작: ${args.dry ? "dry(게이트웨이 안 부름)" : `${gatewayBaseUrl()} (키: ${keySource() ?? "(키 없음)"})`} · ` +
    `시나리오 ${scenarios.map((s) => s.id).join(", ")} · ${args.runs}회 · 사례 ${arm.plan.runCases ? "O" : "X"}/답 ${arm.plan.runSim ? "O" : "X"}/compare ${arm.plan.runCompare ? "O" : "X"} · 예산 ${budgetLabel(args.dry ? "dry" : "gateway", args.budgetUsd)}`,
  );
  const t0 = Date.now();
  const result = await runAblation({
    scenarios, arm, runs: args.runs, dry: args.dry, budgetUsd: args.budgetUsd, transport: inner,
    log: (line) => console.error(`  ${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s ${line}`),
  });

  const dir = resolve("evals/results");
  mkdirSync(dir, { recursive: true });
  const base = join(dir, ablationBaseName(result.startedAt, arm.id, args.dry));
  writeFileSync(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(`${base}.md`, renderAblationMarkdown(result));

  const m = result.metrics.overall;
  console.log([
    `팔: ${arm.id} (${arm.name}) · ${arm.plan.runCases ? "cases O" : "cases X"} / ${arm.plan.runSim ? "sim O" : "sim X"} / ${arm.plan.runCompare ? "compare O" : "compare X"} / 후보=${arm.plan.candidateSource}`,
    `결과: ${base}.json, ${base}.md`,
    `호출 ${result.calls.length}회(게이트웨이 ${result.gatewayCalls}회, 실패 ${result.calls.filter((c) => !c.ok).length}) · 비용 추정 ${usd(result.calls.reduce((n, c) => n + (c.costUsd ?? 0), 0))} · ${((Date.now() - t0) / 1000).toFixed(0)}초`,
    `재현율 관대 ${pct(m.recall)} (${m.plantedMatched}/${m.plantedJudged}) · 엄격 ${pct(m.recallStrict)} (${m.plantedMatchedStrict}/${m.plantedJudged}) · 부분 ${m.plantedPartial} · 정밀도 ${pct(m.precision)} (${m.matchedCandidates}/${m.divergenceCandidates})`,
    `분류 정확도 ${arm.categoriesComparable ? pct(m.categoryAccuracy) : "비교 불가(어휘 다름)"} · 정답 밖 후보 ${m.extraPlausible + m.extraNoise + m.unjudged} · 함정 기권율 ${m.trapAnswered ? pct(m.abstentionRate) : "-"}`,
  ].join("\n"));
  if (args.dry) console.error(`dry 확인: 게이트웨이 호출 ${result.gatewayCalls}회(0이어야 정상)`);
}

// tsx로 직접 실행할 때만 돈다(테스트에서 import할 수 있게).
if (process.argv[1] && /ablation\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    // 스택을 남긴다. 키·토큰은 지운다(URL 쿼리·자격증명, 알려진 키 값).
    let key: string | null = null;
    try {
      key = readApiKey();
    } catch {
      key = null;
    }
    console.error(errorForLog(e, [key, process.env.LAB_API_KEY]));
    process.exit(1);
  });
}

// 팔 목록을 CLI에서 볼 수 있게 다시 내보낸다.
export { ABLATION_ARMS };
export type { ArmDefinition, ArmId };
