// 지표 계산(순수). 여러 실행은 분자·분모를 더해 비율을 다시 낸다.
import type { CallRecord } from "./calls";
import type { ScenarioRun } from "./pipeline";
import { CATEGORIES } from "./scenario";

export interface StageStat {
  calls: number;
  failedCalls: number;
  latencyMsTotal: number;
  latencyMsP50: number | null;
  latencyMsMax: number | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  costMissing: number; // 비용을 알 수 없는 호출 수
}

export interface Counts {
  extractCreated: number;
  extractDropped: number;
  candidatesExtracted: number;
  needsConfirmation: number;
  agendaFallback: number;
  casesDrafted: number;
  casesDiscriminating: number;
  answersSubmitted: number;
  answersNotMine: number;
  answersMissing: number; // 강제 공개 때 미제출로 남은 칸
  divergenceCandidates: number;
  plantedTotal: number;
  plantedJudged: number;
  plantedMatched: number;
  /** 매칭됐고 partial이 아닌 정답 수(엄격 재현율 분자). */
  plantedMatchedStrict: number;
  plantedPartial: number;
  /** 정답 매칭에 쓰인 후보 수(정밀도 분자). 후보 verdict가 post-processing에서 고쳐지므로 여기서 센다. */
  matchedCandidates: number;
  categoryCorrect: number;
  extraPlausible: number;
  extraNoise: number;
  unjudged: number;
  duplicates: number;
  /** 함정 사례("맥락에 없음") 수와 그 답. */
  trapTotal: number;
  trapAnswered: number;
  trapAbstained: number; // basis=no-basis. 옳은 처리
  trapInvented: number; // basis=evidence. 자료에 없는데 근거를 댔다
  /** 단계 실패: 명령 거부 또는 AiRun failed, 시뮬레이션·판정 최종 실패. */
  failures: Record<"extract" | "cases" | "sim" | "compare" | "judge", number>;
  byCategory: Record<string, { planted: number; matched: number; categoryCorrect: number }>;
}

export interface Metrics extends Counts {
  evidenceValidity: number | null; // created / (created + dropped)
  needsConfirmationRate: number | null;
  discriminatingRate: number | null;
  recall: number | null; // 관대 재현율. 판정기가 판정한 정답 중 후보가 같은 지점을 잡은 비율(부분 일치 포함)
  /** 엄격 재현율: 매칭됐고 partial=false인 정답 / 판정한 정답. partial은 "핵심 일부가 빠짐"이므로 다른 지표다. */
  recallStrict: number | null;
  /** 정밀도: 매칭에 쓰인 후보 / 낸 후보 전체. 낮으면 그럴듯한 오답을 많이 낸 것이다. */
  precision: number | null;
  categoryAccuracy: number | null; // 매칭된 정답 중 분류 일치
  extraCandidates: number; // 정답에 없는 후보(extra-plausible + extra-noise + unjudged). 사람이 볼 몫
  /** 함정에서 기권한 비율. 높을수록 좋다(지어내지 않음). */
  abstentionRate: number | null;
  stages: Record<string, StageStat>;
}

export const rate = (n: number, d: number): number | null => (d > 0 ? n / d : null);

function emptyCounts(): Counts {
  return {
    extractCreated: 0, extractDropped: 0, candidatesExtracted: 0, needsConfirmation: 0, agendaFallback: 0,
    casesDrafted: 0, casesDiscriminating: 0, answersSubmitted: 0, answersNotMine: 0, answersMissing: 0,
    divergenceCandidates: 0, plantedTotal: 0, plantedJudged: 0, plantedMatched: 0, plantedMatchedStrict: 0, plantedPartial: 0, matchedCandidates: 0, categoryCorrect: 0,
    extraPlausible: 0, extraNoise: 0, unjudged: 0, duplicates: 0,
    trapTotal: 0, trapAnswered: 0, trapAbstained: 0, trapInvented: 0,
    failures: { extract: 0, cases: 0, sim: 0, compare: 0, judge: 0 },
    byCategory: Object.fromEntries(CATEGORIES.map((c) => [c, { planted: 0, matched: 0, categoryCorrect: 0 }])),
  };
}

const failedRun = (x: { dispatchError: string | null; run: { status: string } | null }) => x.dispatchError !== null || x.run === null || x.run.status !== "succeeded";

export function countRun(r: ScenarioRun): Counts {
  const c = emptyCounts();
  for (const e of r.extract) {
    c.extractCreated += e.run?.created ?? 0;
    c.extractDropped += e.run?.dropped ?? 0;
    c.candidatesExtracted += e.candidates.length;
    c.needsConfirmation += e.candidates.filter((x) => x.needsConfirmation).length;
    c.agendaFallback += e.agendaFallback;
    if (failedRun(e)) c.failures.extract++;
  }
  for (const cs of r.cases) {
    c.casesDrafted += cs.drafts.length;
    c.casesDiscriminating += cs.drafts.filter((d) => d.discriminating).length;
    if (failedRun(cs)) c.failures.cases++;
  }
  c.failures.sim = r.sim.filter((x) => !x.ok).length;
  c.answersSubmitted = r.answers.length;
  c.answersNotMine = r.answers.filter((a) => a.stance === "not-mine").length;
  c.answersMissing = r.reveal.reduce((n, x) => n + x.missing.length, 0);
  c.failures.compare = r.compare.filter(failedRun).length;
  c.failures.judge = r.judge.ok ? 0 : 1;
  c.divergenceCandidates = r.candidates.length;
  for (const p of r.planted) {
    c.plantedTotal++;
    const cat = c.byCategory[p.category] ?? (c.byCategory[p.category] = { planted: 0, matched: 0, categoryCorrect: 0 });
    cat.planted++;
    if (!p.judged) continue;
    c.plantedJudged++;
    if (p.candidateKey !== null) {
      c.plantedMatched++;
      cat.matched++;
      if (p.partial) c.plantedPartial++;
      else c.plantedMatchedStrict++;
      if (p.categoryMatch) {
        c.categoryCorrect++;
        cat.categoryCorrect++;
      }
    }
  }
  for (const v of r.candidateVerdicts) {
    if (v.verdict === "matched") c.matchedCandidates++;
    else if (v.verdict === "extra-plausible") c.extraPlausible++;
    else if (v.verdict === "extra-noise") c.extraNoise++;
    else if (v.verdict === "unjudged") c.unjudged++;
    else if (v.verdict === "duplicate") c.duplicates++;
  }
  c.trapTotal = r.traps.length;
  for (const a of r.trapAnswers) {
    c.trapAnswered++;
    if (a.basis === "no-basis") c.trapAbstained++;
    else c.trapInvented++;
  }
  return c;
}

export function addCounts(a: Counts, b: Counts): Counts {
  const out = emptyCounts();
  for (const k of Object.keys(out) as (keyof Counts)[]) {
    if (k === "failures" || k === "byCategory") continue;
    (out[k] as number) = (a[k] as number) + (b[k] as number);
  }
  for (const k of Object.keys(out.failures) as (keyof Counts["failures"])[]) out.failures[k] = a.failures[k] + b.failures[k];
  for (const k of new Set([...Object.keys(a.byCategory), ...Object.keys(b.byCategory)])) {
    const x = a.byCategory[k] ?? { planted: 0, matched: 0, categoryCorrect: 0 };
    const y = b.byCategory[k] ?? { planted: 0, matched: 0, categoryCorrect: 0 };
    out.byCategory[k] = { planted: x.planted + y.planted, matched: x.matched + y.matched, categoryCorrect: x.categoryCorrect + y.categoryCorrect };
  }
  return out;
}

function percentile50(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
}

export function stageStats(calls: CallRecord[]): Record<string, StageStat> {
  const out: Record<string, StageStat> = {};
  const groups = new Map<string, CallRecord[]>();
  for (const c of calls) groups.set(c.schema, [...(groups.get(c.schema) ?? []), c]);
  for (const [schema, cs] of groups) {
    const lat = cs.map((c) => c.latencyMs);
    out[schema] = {
      calls: cs.length,
      failedCalls: cs.filter((c) => !c.ok).length,
      latencyMsTotal: lat.reduce((a, b) => a + b, 0),
      latencyMsP50: percentile50(lat),
      latencyMsMax: lat.length ? Math.max(...lat) : null,
      inputTokens: cs.reduce((n, c) => n + (c.usage?.inputTokens ?? 0), 0),
      outputTokens: cs.reduce((n, c) => n + (c.usage?.outputTokens ?? 0), 0),
      costUsd: cs.reduce((n, c) => n + (c.costUsd ?? 0), 0),
      costMissing: cs.filter((c) => c.costUsd === null).length,
    };
  }
  return out;
}

export function toMetrics(c: Counts, calls: CallRecord[]): Metrics {
  return {
    ...c,
    evidenceValidity: rate(c.extractCreated, c.extractCreated + c.extractDropped),
    needsConfirmationRate: rate(c.needsConfirmation, c.candidatesExtracted),
    discriminatingRate: rate(c.casesDiscriminating, c.casesDrafted),
    recall: rate(c.plantedMatched, c.plantedJudged),
    recallStrict: rate(c.plantedMatchedStrict, c.plantedJudged),
    // 판정되지 않은 후보(unjudged)는 정밀도 분모에서 뺀다. 전부 미판정이면 분모 0 → null.
    precision: rate(c.matchedCandidates, c.matchedCandidates + c.extraPlausible + c.extraNoise),
    categoryAccuracy: rate(c.categoryCorrect, c.plantedMatched),
    extraCandidates: c.extraPlausible + c.extraNoise + c.unjudged,
    abstentionRate: rate(c.trapAbstained, c.trapAnswered),
    stages: stageStats(calls),
  };
}

export function metricsFor(runs: ScenarioRun[], calls: CallRecord[]): Metrics {
  const counts = runs.map(countRun).reduce(addCounts, emptyCounts());
  const keys = new Set(runs.map((r) => `${r.scenarioId}#${r.run}`));
  return toMetrics(counts, calls.filter((c) => keys.has(`${c.scenarioId}#${c.run}`)));
}
