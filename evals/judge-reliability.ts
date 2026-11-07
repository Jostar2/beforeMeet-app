// 판정기 신뢰도: 저장된 평가 결과의 판정 입력(judge.input)을 그대로 판정기에 다시 넣어 두 판정을 비교한다.
// 사용: npm run eval:judge-reliability -- [--input <결과.json>] [--n <호출 수>] [--dry] [--budget <usd>] [--seed <n>] [--concurrency <n>]
// API를 부른다(--dry 제외). 재판정 단위는 실행(회의) 하나다: 판정기는 정답·후보 전체를 한 번에 판정하므로 항목만 따로 뗄 수 없다.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { callValidated } from "@/ai/stages/shared";
import type { Effort } from "@/domain/types";
import { LabGatewayTransport, type AiTransport } from "@/ai/transport";
import { gatewayBaseUrl, IGNORED_PERSONAL_KEY_ENVS, keySource, readApiKey } from "@/server/settings";
import { Budget, estimateCostUsd, mapPool, PRICES, RecordingTransport, roughInputCostUsd, type CallRecord } from "./lib/calls";
import { DryTransport } from "./lib/dry";
import { stampOf } from "./lib/evaluate";
import {
  CANDIDATE_VERDICTS, JUDGE_PROMPT_VERSION, JUDGE_SCHEMA, judgePrompt, resolveJudgement,
  type CandidateVerdict, type JudgeInput, type JudgeOutput,
} from "./lib/judge";
import { EVAL_MODELS } from "./lib/pipeline";
import { cell } from "./lib/report";
import { CATEGORIES, type Planted } from "./lib/scenario";

// ── 저장된 결과에서 꺼낼 것 ─────────────────────────────────
// judge.input은 pipeline.ts가 그대로 저장한다. 여기서 독립 스키마로 다시 검증해 "대상 추출 가능"을 확인한다.
const StoredInputSchema = z.object({
  purpose: z.object({ goal: z.string().nullable(), nonGoals: z.string().nullable(), successCriteria: z.string().nullable() }),
  agenda: z.array(z.object({ key: z.string(), question: z.string() })),
  roles: z.array(z.string()),
  planted: z.array(z.object({
    id: z.string(), agenda: z.string().nullable(), category: z.enum(CATEGORIES), roles: z.array(z.string()), gist: z.string(),
  })),
  candidates: z.array(z.object({
    key: z.string(), agenda: z.string().nullable(), category: z.string(), route: z.string(), summary: z.string(),
    roles: z.array(z.string()), citations: z.array(z.string()),
  })),
  evidence: z.object({
    cards: z.array(z.object({ role: z.string(), agenda: z.string().nullable(), kind: z.string(), text: z.string() })),
    cases: z.array(z.object({
      agenda: z.string(), scenario: z.string(), question: z.string(),
      answers: z.array(z.object({ role: z.string(), stance: z.string(), answer: z.string(), reason: z.string() })),
    })),
  }),
});

const StoredFileSchema = z.object({
  startedAt: z.string(),
  mode: z.string(),
  promptVersions: z.record(z.string(), z.string()).optional(),
  evalModels: z.record(z.string(), z.object({ model: z.string(), effort: z.string() })).optional(),
  runs: z.array(z.object({
    scenarioId: z.string(),
    run: z.number(),
    judge: z.object({ ok: z.boolean(), error: z.string().nullable(), input: z.unknown(), output: z.unknown().nullable() }),
  })),
  calls: z.array(z.object({
    scenarioId: z.string(), run: z.number(), schema: z.string(), promptChars: z.number(), costUsd: z.number().nullable(),
  })).optional(),
});

/** 재판정 대상 하나 = 저장된 판정 입력 + 그때의 판정 결과. */
interface Target {
  scenarioId: string;
  run: number;
  input: JudgeInput;
  baselineOutput: JudgeOutput | null; // 저장된 판정이 실패했으면 null
  /** 같은 입력으로 만든 프롬프트 글자 수. 저장된 호출 기록과 대조해 프롬프트 변경을 잡는다. */
  promptChars: number;
  storedPromptChars: number | null;
  /** 이 실행의 저장된 판정 호출 비용 평균(USD). 없으면 null. */
  knownCallCostUsd: number | null;
}

// ── 평정 범주 ─────────────────────────────────────────────
// 판정기를 한 정답 항목에 대해 3범주로 평정하는 사람으로 본다. 두 평정을 나란히 놓으면 분할표가 나온다.
//   일치    = 후보 지목 + partial=false  (재현율에 완전히 기여)
//   부분일치 = 후보 지목했으나 partial=true (재현율엔 기여, 요지 일부 누락)
//   불일치  = 후보를 지목하지 못함(놓침 → 재현율 분자에서 빠짐)
const LABELS = ["일치", "부분일치", "불일치"] as const;
type Label = (typeof LABELS)[number];
const LABEL_INDEX = new Map<Label, number>(LABELS.map((l, i) => [l, i]));

interface Rating {
  label: Label;
  key: string | null;
  partial: boolean;
}

/** 한쪽 판정의 처분: 완전(지목+요지), 부분(지목했으나 요지 누락), 놓침. kappa의 평정 축이다. */
function rate(r: { candidateKey: string | null; partial: boolean }): Rating {
  if (r.candidateKey === null) return { label: "불일치", key: null, partial: false };
  return { label: r.partial ? "부분일치" : "일치", key: r.candidateKey, partial: r.partial };
}

/**
 * 두 판정의 관계. 처분이 같아도 후보를 다르게 골랐으면 "동일 판정"이 아니다.
 * - 둘 다 놓침, 또는 같은 후보+같은 partial → 일치
 * - 같은 후보인데 partial만 다름, 또는 서로 다른 후보를 골랐음(찾았다는 판단은 같고 지목이 다름) → 부분일치
 * - 한쪽만 골랐음(재현율이 뒤집힘) → 불일치
 */
function relationOf(a: Rating, b: Rating): Label {
  if (a.key === b.key) {
    if (a.key === null) return "일치";
    return a.partial === b.partial ? "일치" : "부분일치";
  }
  return a.key !== null && b.key !== null ? "부분일치" : "불일치";
}

/** 분할표에서 우연 일치를 뺀 Cohen kappa. 주변 합이 한쪽으로 몰리면(pe=1) 정의 불가 → null. */
function kappa(matrix: number[][]): number | null {
  const total = matrix.reduce((s, row) => s + row.reduce((x, y) => x + y, 0), 0);
  if (total === 0) return null;
  const rowSums = matrix.map((r) => r.reduce((x, y) => x + y, 0));
  const colSums = matrix[0].map((_, j) => matrix.reduce((s, r) => s + r[j], 0));
  let observed = 0;
  let expected = 0;
  for (let i = 0; i < matrix.length; i++) {
    observed += matrix[i][i];
    expected += (rowSums[i] * colSums[i]) / total;
  }
  const pe = expected / total;
  return pe >= 1 ? null : (observed / total - pe) / (1 - pe);
}

/** 인접 범주 오차를 0.5로 깎는 선형 가중 kappa. 순서가 없는 후보 verdict 쪽에는 쓰지 않는다. */
function linearWeightedKappa(matrix: number[][]): number | null {
  const k = matrix.length;
  if (k < 2) return null;
  const total = matrix.reduce((s, row) => s + row.reduce((x, y) => x + y, 0), 0);
  if (total === 0) return null;
  const rowSums = matrix.map((r) => r.reduce((x, y) => x + y, 0));
  const colSums = matrix[0].map((_, j) => matrix.reduce((s, r) => s + r[j], 0));
  const w = (i: number, j: number) => 1 - Math.abs(i - j) / (k - 1);
  let observed = 0;
  let expected = 0;
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      observed += w(i, j) * matrix[i][j];
      expected += (w(i, j) * rowSums[i] * colSums[j]) / total;
    }
  }
  const pe = expected / total;
  return pe >= 1 ? null : (observed / total - pe) / (1 - pe);
}

/** 2범주 kappa(재현율이 뒤집혔는지만 본다). a=저장 판정이 매칭, b=재판정이 매칭. */
function binaryKappa(pairs: { a: boolean; b: boolean }[]): number | null {
  if (!pairs.length) return null;
  const m = [
    [pairs.filter((p) => p.a && p.b).length, pairs.filter((p) => p.a && !p.b).length],
    [pairs.filter((p) => !p.a && p.b).length, pairs.filter((p) => !p.a && !p.b).length],
  ];
  return kappa(m);
}

function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx === 0 || syy === 0 ? null : sxy / Math.sqrt(sxx * syy);
}

const ratio = (n: number, d: number): number | null => (d > 0 ? n / d : null);

// ── 저장 파일 읽기 ────────────────────────────────────────
function defaultInput(): string {
  const dir = resolve("evals/results");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !f.includes("-dry") && !f.includes("judge-reliability") && !f.includes("baseline-arm"))
    .sort();
  if (!files.length) throw new Error(`${dir}에 판정 결과 JSON이 없습니다. --input으로 지정하세요.`);
  return join(dir, files[files.length - 1]);
}

function loadTargets(path: string): { targets: Target[]; file: z.infer<typeof StoredFileSchema>; skipped: string[]; runCount: number } {
  const file = StoredFileSchema.parse(JSON.parse(readFileSync(path, "utf8")) as unknown);
  const targets: Target[] = [];
  const skipped: string[] = [];
  for (const r of file.runs) {
    const tag = `${r.scenarioId}#${r.run}`;
    const input = StoredInputSchema.safeParse(r.judge.input);
    if (!input.success) {
      skipped.push(`${tag}: 판정 입력 없음·형식 불일치(${input.error.issues.slice(0, 2).map((i) => `${i.path.join(".") || "(전체)"}: ${i.message}`).join("; ")})`);
      continue;
    }
    let baselineOutput: JudgeOutput | null = null;
    if (r.judge.output !== null) {
      const parsed = JUDGE_SCHEMA.zod.safeParse(r.judge.output);
      if (!parsed.success) {
        skipped.push(`${tag}: 저장된 판정 출력이 스키마에 맞지 않음`);
        continue;
      }
      baselineOutput = parsed.data;
    }
    const judgeCalls = file.calls?.filter((c) => c.schema === "judge" && c.scenarioId === r.scenarioId && c.run === r.run) ?? [];
    const prompt = judgePrompt(input.data);
    targets.push({
      scenarioId: r.scenarioId,
      run: r.run,
      input: input.data,
      baselineOutput,
      promptChars: prompt.system.length + prompt.user.length,
      storedPromptChars: judgeCalls[0]?.promptChars ?? null,
      knownCallCostUsd: judgeCalls.length && judgeCalls.every((c) => c.costUsd !== null)
        ? judgeCalls.reduce((s, c) => s + (c.costUsd ?? 0), 0) / judgeCalls.length
        : null,
    });
  }
  return { targets, file, skipped, runCount: file.runs.length };
}

/** 표본 = 판정 호출 1회. 실행을 돌아가며 뽑아 같은 실행을 여러 번 다시 판정한다(재시험 신뢰도). */
function planSamples(count: number, n: number, seed: number): number[] {
  const offset = count > 0 ? ((seed % count) + count) % count : 0;
  return Array.from({ length: n }, (_, i) => (offset + i) % count);
}

// ── 결과 형태 ────────────────────────────────────────────
interface PairResult {
  target: string;
  pass: number; // 같은 실행을 몇 번째로 다시 판정했는지
  plantedId: string;
  category: string;
  baseline: Rating;
  repeated: Rating;
  /** 두 판정의 관계. kappa 평정은 각 판정의 처분(baseline.label / repeated.label)이고 이 값은 일치율 쪽이다. */
  relation: Label;
  sameKey: boolean;
  missStageSame: boolean | null;
  baselineReason: string;
  repeatedReason: string;
}

interface PassResult {
  target: string;
  pass: number;
  pairs: PairResult[];
  candidatePairs: { key: string; baseline: CandidateVerdict | "unjudged"; repeated: CandidateVerdict | "unjudged" }[];
  recallBaseline: number | null;
  recallRepeated: number | null;
  costUsd: number | null;
}

interface ReliabilityResult {
  startedAt: string;
  finishedAt: string;
  mode: "gateway" | "dry";
  source: string;
  sourceStartedAt: string;
  sourceMode: string;
  judgePromptVersion: string;
  sourceJudgePromptVersion: string | null;
  model: { model: string; effort: string };
  options: { n: number; seed: number; concurrency: number; budgetUsd: number | null; allowDrift: boolean };
  targets: {
    runs: number;
    rejudgedRuns: number;
    skipped: string[];
    missingBaseline: string[];
    promptCharsChanged: { target: string; stored: number | null; now: number }[];
  };
  sampling: { target: string; passes: number }[];
  agreement: {
    unit: string;
    total: number;
    exact: number;
    partial: number;
    disagree: number;
    exactRate: number | null;
    sameDispositionRate: number | null;
    agreeWithinOneRate: number | null;
    kappa: number | null;
    weightedKappa: number | null;
    binaryKappa: number | null;
    sameKeyRate: number | null;
    confusion: number[][];
    labels: readonly string[];
    byCategory: Record<string, { total: number; exact: number }>;
    missStage: { total: number; same: number; rate: number | null };
  };
  candidates: {
    total: number;
    agree: number;
    rate: number | null;
    kappa: number | null;
    labels: readonly string[];
    confusion: number[][];
  };
  scoreLevel: {
    note: string;
    runsWithBothRecalls: number;
    recallPearsonR: number | null;
    recallMeanBaseline: number | null;
    recallMeanRepeated: number | null;
  };
  rejudge: { calls: number; succeeded: number; failed: number; failures: { target: string; error: string }[] };
  disagreements: PairResult[];
  cost: { totalUsd: number; unknownCostCalls: number; expectedUsd: number; meanKnownPerCallUsd: number | null; prices: Record<string, { input: number; output: number }> };
  calls: CallRecord[];
}

// ── 실행 ─────────────────────────────────────────────────
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = resolve(args.input ?? defaultInput());
  const { targets, file, skipped, runCount } = loadTargets(inputPath);
  if (!targets.length) throw new Error(`${inputPath}에서 재판정할 대상을 찾지 못했습니다. ${skipped.join(" / ")}`);

  const judgeSetting = {
    model: args.model ?? file.evalModels?.judge?.model ?? EVAL_MODELS.judge.model,
    effort: (args.effort ?? file.evalModels?.judge?.effort ?? EVAL_MODELS.judge.effort) as Effort,
  };
  const picks = planSamples(targets.length, args.n, args.seed).map((i) => targets[i]);

  // 비용 어림: 저장된 판정 호출의 실제 비용 평균을 먼저 쓰고, 없으면 글자 수로 하한을 잡는다.
  const knownCosts = targets.map((t) => t.knownCallCostUsd).filter((x): x is number => x !== null);
  const meanKnown = knownCosts.length ? knownCosts.reduce((a, b) => a + b, 0) / knownCosts.length : null;
  const perCallEstimate = (t: Target): number => t.knownCallCostUsd ?? meanKnown ?? roughInputCostUsd(judgeSetting.model, t.promptChars);
  const expectedUsd = picks.reduce((s, t) => s + perCallEstimate(t), 0);

  const missingBaseline = targets.filter((t) => t.baselineOutput === null);
  const promptDrift = targets.filter((t) => t.storedPromptChars !== null && t.storedPromptChars !== t.promptChars);

  console.error([
    `판정기 신뢰도: ${inputPath}`,
    `  저장 파일 ${file.startedAt} · ${file.mode} · 실행 ${runCount}개 · 재판정 대상 ${targets.length}개${skipped.length ? ` (건너뜀 ${skipped.length})` : ""}`,
    `  판정기 ${judgeSetting.model}/${judgeSetting.effort} · 프롬프트 ${JUDGE_PROMPT_VERSION}${file.promptVersions?.judge ? ` (저장 당시 ${file.promptVersions.judge})` : ""}`,
    `  표본 판정 호출 ${picks.length}회 · 비용 어림 $${expectedUsd.toFixed(2)} · ${args.dry ? "dry(게이트웨이 안 부름)" : `${gatewayBaseUrl()} (키: ${keySource() ?? "없음"})`}`,
    ...(missingBaseline.length ? [`  ⚠ 저장 판정이 실패해 비교 불가 ${missingBaseline.length}개: ${missingBaseline.map((t) => `${t.scenarioId}#${t.run}`).join(", ")}`] : []),
    ...(promptDrift.length ? [`  ⚠ 프롬프트 글자 수가 저장 당시와 다름 ${promptDrift.length}개`] : []),
  ].join("\n"));

  // 프롬프트가 바뀌었으면 두 판정의 차이에 판정기 흔들림과 프롬프트 변경이 섞인다. 신뢰도로 읽을 수 없으므로 기본은 멈춘다.
  const sourceVersion = file.promptVersions?.judge ?? null;
  const drift = sourceVersion !== null && sourceVersion !== JUDGE_PROMPT_VERSION;
  if (drift && !args.allowDrift) {
    console.error([
      `저장 당시 판정 프롬프트는 ${sourceVersion}인데 지금 코드는 ${JUDGE_PROMPT_VERSION}입니다.`,
      "이대로 다시 판정하면 판정기 흔들림과 프롬프트 변경이 섞여 신뢰도로 읽을 수 없습니다.",
      "  (a) 저장 당시 프롬프트로 재현: --input에 그 프롬프트로 만든 결과를 쓰거나, 프롬프트를 되돌린 커밋에서 실행",
      "  (b) 섞인 값을 그대로 보려면 --allow-drift (보고서에 버전 차이를 경고로 남깁니다)",
      "호출 없이 멈춥니다.",
    ].join("\n"));
    process.exit(2);
  }

  if (!args.dry && !readApiKey()) {
    console.error("실험실 게이트웨이 키가 없습니다. LAB_API_KEY 또는 macOS 키체인(aitestbed-team-key)을 확인하세요.");
    process.exit(2);
  }
  if (!args.dry) {
    IGNORED_PERSONAL_KEY_ENVS.filter((k) => process.env[k]).forEach((k) => console.error(`⚠ ${k} 무시됨(게이트웨이 단일 원칙)`));
    if (args.budgetUsd !== null && expectedUsd > args.budgetUsd) {
      console.error(`예상 비용 $${expectedUsd.toFixed(2)}가 예산 $${args.budgetUsd.toFixed(2)}를 넘습니다. --n을 줄이거나 --budget을 올리세요. 호출 없이 멈춥니다.`);
      process.exit(2);
    }
  }

  const transport: AiTransport = args.dry ? new DryTransport() : new LabGatewayTransport();
  const budget = new Budget(args.dry ? null : args.budgetUsd, args.concurrency);
  const startedAt = new Date().toISOString();
  const passCount = new Map<string, number>();

  const outs = await mapPool(picks, args.concurrency, async (t, i) => {
    const rec = new RecordingTransport(transport, budget, { scenarioId: `${t.scenarioId}#${t.run}`, run: i + 1 });
    try {
      const res = await callValidated(rec, judgeSetting, judgePrompt(t.input), JUDGE_SCHEMA, t.input);
      return { ok: true as const, target: t, output: res.value, usage: res.usage, error: null as string | null };
    } catch (e) {
      return { ok: false as const, target: t, output: null, usage: null, error: e instanceof Error ? e.message : String(e) };
    }
  });

  const passes: PassResult[] = [];
  const failures: { target: string; error: string }[] = [];
  for (const o of outs) {
    const key = `${o.target.scenarioId}#${o.target.run}`;
    if (!o.ok) {
      failures.push({ target: key, error: o.error });
      continue;
    }
    const pass = (passCount.get(key) ?? 0) + 1;
    passCount.set(key, pass);

    // 1:1 강제·분류 일치 후처리를 양쪽에 똑같이 적용해야 재현율 88.9%와 같은 단위로 비교된다.
    // 저장 스키마 검증에서 category가 CATEGORIES로 좁혀졌지만 JudgeInput 쪽은 string이라 여기서 좁힌다.
    const planted: Planted[] = o.target.input.planted.map((p) => ({ ...p, category: p.category as Planted["category"] }));
    const cands = o.target.input.candidates.map(({ key: k, category }) => ({ key: k, category }));
    const before = o.target.baselineOutput ? resolveJudgement(planted, cands, o.target.baselineOutput) : null;
    const after = resolveJudgement(planted, cands, o.output);

    const pairs: PairResult[] = [];
    if (before) {
      for (const p of planted) {
        const a = before.planted.find((x) => x.id === p.id);
        const b = after.planted.find((x) => x.id === p.id);
        if (!a || !b) continue;
        const ra = rate(a);
        const rb = rate(b);
        pairs.push({
          target: key, pass, plantedId: p.id, category: p.category,
          baseline: ra, repeated: rb,
          relation: relationOf(ra, rb),
          sameKey: ra.key === rb.key,
          missStageSame: ra.key === null && rb.key === null ? a.missStage === b.missStage : null,
          baselineReason: a.reason, repeatedReason: b.reason,
        });
      }
    }
    passes.push({
      target: key,
      pass,
      pairs,
      candidatePairs: o.target.input.candidates.map((c) => ({
        key: c.key,
        baseline: before?.candidates.find((x) => x.key === c.key)?.verdict ?? "unjudged",
        repeated: after.candidates.find((x) => x.key === c.key)?.verdict ?? "unjudged",
      })),
      recallBaseline: before ? ratio(before.planted.filter((p) => p.candidateKey !== null).length, before.planted.length) : null,
      recallRepeated: ratio(after.planted.filter((p) => p.candidateKey !== null).length, after.planted.length),
      costUsd: estimateCostUsd(judgeSetting.model, o.usage),
    });
  }

  // ── 집계 ────────────────────────────────────────────────
  const usable = passes.filter((p) => p.pairs.length > 0);
  const allPairs = usable.flatMap((p) => p.pairs);
  const total = allPairs.length;

  // 분할표: 행 = 저장 판정 평정, 열 = 재판정 평정.
  const confusion = LABELS.map(() => LABELS.map(() => 0));
  for (const p of allPairs) confusion[LABEL_INDEX.get(p.baseline.label)!][LABEL_INDEX.get(p.repeated.label)!]++;

  const exact = allPairs.filter((p) => p.relation === "일치").length;
  const disagree = allPairs.filter((p) => p.relation === "불일치").length;
  const partial = total - exact - disagree;
  // 처분만 같은 비율(후보 지목이 달라도 같은 처분이면 센다). 위 일치율과의 차이가 "지목 흔들림"이다.
  const sameDisposition = allPairs.filter((p) => p.baseline.label === p.repeated.label).length;

  // 후보 verdict(순서 없는 4범주 + unjudged). 선형 가중은 의미가 없어 일반 kappa만 낸다.
  const verdictLabels = [...CANDIDATE_VERDICTS, "unjudged"] as const;
  const verdictMatrix = verdictLabels.map(() => verdictLabels.map(() => 0));
  let verdictTotal = 0;
  let verdictAgree = 0;
  for (const p of usable) {
    for (const v of p.candidatePairs) {
      const i = verdictLabels.indexOf(v.baseline);
      const j = verdictLabels.indexOf(v.repeated);
      if (i < 0 || j < 0) continue;
      verdictMatrix[i][j]++;
      verdictTotal++;
      if (i === j) verdictAgree++;
    }
  }

  // 실행별 재현율: 유일한 연속값. 같은 실행을 여러 번 판정했으면 재판정 평균을 쓴다.
  const byTarget = new Map<string, { xs: number; ys: number[] }>();
  for (const p of usable) {
    if (p.recallBaseline === null || p.recallRepeated === null) continue;
    const e = byTarget.get(p.target) ?? { xs: p.recallBaseline, ys: [] };
    e.ys.push(p.recallRepeated);
    byTarget.set(p.target, e);
  }
  const runX = [...byTarget.values()].map((e) => e.xs);
  const runY = [...byTarget.values()].map((e) => e.ys.reduce((a, b) => a + b, 0) / e.ys.length);

  const byCategory: Record<string, { total: number; exact: number }> = {};
  for (const p of allPairs) {
    const e = byCategory[p.category] ?? (byCategory[p.category] = { total: 0, exact: 0 });
    e.total++;
    if (p.relation === "일치") e.exact++;
  }

  const missStagePairs = allPairs.filter((p) => p.missStageSame !== null);

  const costFromUsage = passes.reduce((s, p) => s + (p.costUsd ?? 0), 0);
  const billedUsd = budget.calls.reduce((s, c) => s + (c.costUsd ?? 0), 0);
  const totalUsd = billedUsd > 0 ? billedUsd : costFromUsage;
  const unknownCost = budget.calls.filter((c) => c.costUsd === null).length;

  const result: ReliabilityResult = {
    startedAt,
    finishedAt: new Date().toISOString(),
    mode: args.dry ? "dry" : "gateway",
    source: inputPath,
    sourceStartedAt: file.startedAt,
    sourceMode: file.mode,
    judgePromptVersion: JUDGE_PROMPT_VERSION,
    sourceJudgePromptVersion: file.promptVersions?.judge ?? null,
    model: judgeSetting,
    options: { n: args.n, seed: args.seed, concurrency: args.concurrency, budgetUsd: args.budgetUsd, allowDrift: args.allowDrift },
    targets: {
      runs: runCount,
      rejudgedRuns: new Set(passes.map((p) => p.target)).size,
      skipped,
      missingBaseline: missingBaseline.map((t) => `${t.scenarioId}#${t.run}`),
      promptCharsChanged: promptDrift.map((t) => ({ target: `${t.scenarioId}#${t.run}`, stored: t.storedPromptChars, now: t.promptChars })),
    },
    sampling: [...passCount.entries()].map(([target, n]) => ({ target, passes: n })).sort((a, b) => a.target.localeCompare(b.target)),
    agreement: {
      unit: "실행×정답 항목(재현율이 세는 단위)",
      total,
      exact,
      partial,
      disagree,
      exactRate: ratio(exact, total),
      sameDispositionRate: ratio(sameDisposition, total),
      agreeWithinOneRate: ratio(exact + partial, total),
      kappa: kappa(confusion),
      weightedKappa: linearWeightedKappa(confusion),
      binaryKappa: binaryKappa(allPairs.map((p) => ({ a: p.baseline.key !== null, b: p.repeated.key !== null }))),
      sameKeyRate: ratio(allPairs.filter((p) => p.sameKey).length, total),
      confusion,
      labels: LABELS,
      byCategory,
      missStage: { total: missStagePairs.length, same: missStagePairs.filter((p) => p.missStageSame).length, rate: ratio(missStagePairs.filter((p) => p.missStageSame).length, missStagePairs.length) },
    },
    candidates: { total: verdictTotal, agree: verdictAgree, rate: ratio(verdictAgree, verdictTotal), kappa: kappa(verdictMatrix), labels: verdictLabels, confusion: verdictMatrix },
    scoreLevel: {
      note: "판정기 출력은 범주형(후보 지목·partial·verdict)이라 ICC를 낼 연속 점수가 없다. 연속값은 실행별 재현율뿐이고 실행 수가 적어 Pearson r은 참고용이다.",
      runsWithBothRecalls: runX.length,
      recallPearsonR: pearson(runX, runY),
      recallMeanBaseline: runX.length ? runX.reduce((a, b) => a + b, 0) / runX.length : null,
      recallMeanRepeated: runY.length ? runY.reduce((a, b) => a + b, 0) / runY.length : null,
    },
    rejudge: { calls: picks.length, succeeded: passes.length, failed: failures.length, failures },
    disagreements: allPairs.filter((p) => p.relation !== "일치"),
    cost: { totalUsd, unknownCostCalls: unknownCost, expectedUsd, meanKnownPerCallUsd: meanKnown, prices: PRICES },
    calls: budget.calls,
  };

  const dir = resolve("evals/results");
  mkdirSync(dir, { recursive: true });
  const base = join(dir, `${stampOf(startedAt)}-judge-reliability${args.dry ? "-dry" : ""}`);
  writeFileSync(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(`${base}.md`, renderMarkdown(result));

  const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(1)}%`);
  console.log([
    `결과: ${base}.json, ${base}.md`,
    `재판정 ${passes.length}/${picks.length}회 성공 · 비용 $${totalUsd.toFixed(3)}${unknownCost ? `(모름 ${unknownCost}회)` : ""}`,
    `동일 판정 일치 ${pct(result.agreement.exactRate)} (${exact}/${total}) · 불일치 ${disagree} · kappa ${result.agreement.kappa?.toFixed(3) ?? "-"} · 가중 ${result.agreement.weightedKappa?.toFixed(3) ?? "-"} · 재현 여부 kappa ${result.agreement.binaryKappa?.toFixed(3) ?? "-"}`,
  ].join("\n"));
}

// ── 표시 ────────────────────────────────────────────────
const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(1)}%`);
const num = (x: number | null) => (x === null ? "-" : x.toFixed(3));
const k = (r: Rating) => `${r.key ?? "놓침"}${r.key && r.partial ? "(부분)" : ""}`;

function renderMarkdown(res: ReliabilityResult): string {
  const a = res.agreement;
  const lines: string[] = [
    `# 판정기 신뢰도 ${res.startedAt}`,
    "",
    ...(res.mode === "dry" ? ["> **--dry**: 게이트웨이를 부르지 않았다. 고정 응답이라 일치율은 구조 확인용이지 신뢰도가 아니다.", ""] : []),
    `- 원본: \`${res.source}\` (${res.sourceStartedAt}, ${res.sourceMode})`,
    `- 판정기: ${res.model.model}/${res.model.effort} · 프롬프트 ${res.judgePromptVersion}${res.sourceJudgePromptVersion && res.sourceJudgePromptVersion !== res.judgePromptVersion ? ` (⚠ 원본 ${res.sourceJudgePromptVersion} — 다른 프롬프트라 버전 차이를 잰다)` : ""}`,
    `- 표본: 판정 호출 ${res.rejudge.calls}회(성공 ${res.rejudge.succeeded}, 실패 ${res.rejudge.failed}) · 실행 단위 재판정 · 비용 $${res.cost.totalUsd.toFixed(3)}`,
    `- 원본 실행 ${res.targets.runs}개 중 재판정 대상 ${res.targets.rejudgedRuns}개${res.targets.skipped.length ? `, 건너뜀 ${res.targets.skipped.length}` : ""}`,
    "",
    "## 재판정 배분",
    "",
    "| 실행 | 재판정 횟수 |",
    "|---|---|",
    ...res.sampling.map((s) => `| ${s.target} | ${s.passes} |`),
    "",
    "## 일치도",
    "",
    `단위: ${a.unit}. 평정: 일치(지목·요지 완전) / 부분일치(지목했으나 partial) / 불일치(놓침).`,
    "",
    "| 지표 | 값 |",
    "|---|---|",
    `| 비교 쌍 | ${a.total} |`,
    `| 동일 판정 일치율(지목+요지까지 같음) | ${pct(a.exactRate)} (${a.exact}/${a.total}) |`,
    `| 같은 처분 비율(지목이 달라도 처분이 같으면 포함) | ${pct(a.sameDispositionRate)} |`,
    `| 부분일치 | ${a.partial} |`,
    `| 불일치 | ${a.disagree} |`,
    `| 일치+부분일치 | ${pct(a.agreeWithinOneRate)} |`,
    `| 같은 후보 지목 비율 | ${pct(a.sameKeyRate)} |`,
    `| Cohen kappa (3범주) | ${num(a.kappa)} |`,
    `| 선형 가중 kappa | ${num(a.weightedKappa)} |`,
    `| 재현 여부 kappa (매칭/놓침) | ${num(a.binaryKappa)} |`,
    `| 놓친 원인(missStage) 일치 | ${pct(a.missStage.rate)} (${a.missStage.same}/${a.missStage.total}) |`,
    "",
    "분할표(행=저장, 열=재판정):",
    "",
    `| | ${a.labels.join(" | ")} |`,
    `|---|${a.labels.map(() => "---").join("|")}|`,
    ...a.confusion.map((row, i) => `| ${a.labels[i]} | ${row.join(" | ")} |`),
    "",
    "분류별:",
    "",
    "| 분류 | 비교 쌍 | 일치 | 일치율 |",
    "|---|---|---|---|",
    ...Object.entries(a.byCategory).map(([key, v]) => `| ${key} | ${v.total} | ${v.exact} | ${pct(ratio(v.exact, v.total))} |`),
    "",
    "## 후보 판정 일치",
    "",
    "| 지표 | 값 |",
    "|---|---|",
    `| 비교 쌍 | ${res.candidates.total} |`,
    `| 일치율 | ${pct(res.candidates.rate)} (${res.candidates.agree}/${res.candidates.total}) |`,
    `| Cohen kappa (${res.candidates.labels.join("/")}) | ${num(res.candidates.kappa)} |`,
    "",
    "## 점수 수준",
    "",
    res.scoreLevel.note,
    "",
    `- 실행별 재현율 Pearson r: ${num(res.scoreLevel.recallPearsonR)} (실행 ${res.scoreLevel.runsWithBothRecalls}개)`,
    `- 평균 재현율: 저장 ${pct(res.scoreLevel.recallMeanBaseline)} → 재판정 ${pct(res.scoreLevel.recallMeanRepeated)}`,
    "",
    "## 불일치 사례",
    "",
    ...(res.disagreements.length === 0
      ? ["없음."]
      : [
        "| 실행 | 정답 | 분류/관계 | 저장 | 재판정 | 저장 근거 | 재판정 근거 |",
        "|---|---|---|---|---|---|---|",
        ...res.disagreements.map((d) => `| ${d.target} (재판정 ${d.pass}) | ${d.plantedId} | ${d.category}/${d.relation} | ${k(d.baseline)} | ${k(d.repeated)} | ${cell(d.baselineReason).slice(0, 220)} | ${cell(d.repeatedReason).slice(0, 220)} |`),
      ]),
    "",
  ];
  if (res.rejudge.failures.length) {
    lines.push("## 재판정 실패", "", ...res.rejudge.failures.map((f) => `- ${f.target}: ${cell(f.error).slice(0, 200)}`), "");
  }
  if (res.targets.missingBaseline.length) {
    lines.push("## 비교 불가(저장 판정 실패)", "", ...res.targets.missingBaseline.map((t) => `- ${t} — 원본에서 판정기가 실패해 비교할 기준이 없다. 다시 판정해도 "일치"할 대상이 없으므로 신뢰도 계산에서 뺐다.`), "");
  }
  if (res.targets.promptCharsChanged.length) {
    lines.push("## 프롬프트 글자 수 차이", "", ...res.targets.promptCharsChanged.map((p) => `- ${p.target}: 저장 ${p.stored} → 지금 ${p.now}`), "");
  }
  return `${lines.join("\n")}\n`;
}

// ── 인자 ────────────────────────────────────────────────
interface Args {
  input: string | null;
  n: number;
  dry: boolean;
  budgetUsd: number | null;
  seed: number;
  concurrency: number;
  model: string | null;
  effort: string | null;
  allowDrift: boolean;
}

/** --input <json>, --n <호출 수, 기본 20>, --dry, --budget <usd, 기본 6, 0이면 상한 없음>, --seed, --concurrency(기본 2), --model, --effort, --allow-drift */
export function parseArgs(argv: string[]): Args {
  const out: Args = { input: null, n: 20, dry: false, budgetUsd: 6, seed: 0, concurrency: 2, model: null, effort: null, allowDrift: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${a} 뒤에 값이 필요합니다.`);
      return v;
    };
    if (a === "--dry") out.dry = true;
    else if (a === "--allow-drift") out.allowDrift = true;
    else if (a === "--input") out.input = value();
    else if (a === "--n") {
      const v = Number(value());
      if (!Number.isInteger(v) || v < 1) throw new Error("--n은 1 이상 정수입니다.");
      out.n = v;
    } else if (a === "--budget") {
      const v = Number(value());
      if (!Number.isFinite(v) || v < 0) throw new Error("--budget은 0 이상 숫자(USD)입니다.");
      out.budgetUsd = v === 0 ? null : v;
    } else if (a === "--seed") {
      const v = Number(value());
      if (!Number.isInteger(v)) throw new Error("--seed는 정수입니다.");
      out.seed = v;
    } else if (a === "--concurrency") {
      const v = Number(value());
      if (!Number.isInteger(v) || v < 1 || v > 8) throw new Error("--concurrency는 1~8 정수입니다.");
      out.concurrency = v;
    } else if (a === "--model") out.model = value();
    else if (a === "--effort") out.effort = value();
    else throw new Error(`모르는 옵션: ${a}`);
  }
  return out;
}

if (process.argv[1]?.endsWith("judge-reliability.ts")) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
