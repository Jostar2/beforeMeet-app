// 결과 JSON 형태와 Markdown 요약(순수).
import type { CallRecord, CallTotals } from "./calls";
import type { Metrics } from "./metrics";
import type { ScenarioRun } from "./pipeline";
import type { EvaluatorInfo, ProductInfo } from "./providers";
import type { StageSetting } from "@/domain/view-types";

export interface EvalResult {
  /** 불완전한 평가: 호출 상한·예산으로 보내지 못한 호출이 있다. 지표를 다른 실행과 비교하지 않는다. 없으면 null. */
  incomplete: { reasons: string[] } | null;
  /** 실제 응답 모델이 요청 모델과 다른 호출(--dry 제외). 비어 있어야 정상이다. */
  modelMismatches: { side: string | null; requested: string; responded: string; calls: number }[];
  startedAt: string;
  finishedAt: string;
  /** dry이거나 제품 단계 전송(provider). */
  mode: "claude-cli" | "openai" | "anthropic" | "gateway" | "dry";
  gitHead: string | null;
  promptVersions: Record<string, string>;
  /** 제품 :memory: DB의 단계 설정. product.model이 있으면 요청 모델은 그것으로 바뀌어 나갔다(effort는 이 값). */
  stageSettings: StageSetting[];
  /** 제품 단계(평가 대상) 전송·모델. */
  product: ProductInfo;
  /** 시뮬레이션 참석자·판정기 전송. 모든 실행에서 같다. */
  evaluator: EvaluatorInfo;
  evalModels: Record<string, { model: string; effort: string }>;
  pricesPerMTokUsd: Record<string, { input: number; output: number }>;
  budgetUsd: number | null;
  budgetRefused: number;
  /** 호출 수 상한(재시도 포함). null이면 없음. */
  maxCalls: number | null;
  callLimitRefused: number;
  options: { scenario: string | null; runs: number };
  scenarios: { id: string; description: string; planted: number }[];
  runs: ScenarioRun[];
  calls: CallRecord[];
  /** 토큰·비용 합계. 단가를 모르면 costUsd는 null이고 토큰 합계만 믿는다. */
  totals: { product: CallTotals; evaluator: CallTotals; all: CallTotals };
  metrics: { byScenario: Record<string, Metrics>; overall: Metrics };
}

const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(0)}%`);
const usd = (x: number) => `$${x.toFixed(3)}`;
const sec = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)}s`);
const int = (n: number) => n.toLocaleString("en-US");

/** 비용 칸: 모두 모르면 "모름", 일부 모르면 아는 합과 모르는 수. */
function costText(costUsd: number | null, unknown: number): string {
  if (costUsd === null) return "모름";
  return `${usd(costUsd)}${unknown ? ` (비용 모름 ${unknown}회 제외)` : ""}`;
}

function totalsLine(label: string, t: CallTotals): string {
  return `- ${label}: 호출 ${t.calls}회(실패 ${t.failedCalls}) · 토큰 입력 ${int(t.inputTokens)} / 출력 ${int(t.outputTokens)} · 비용 ${costText(t.costUsd, t.costUnknownCalls)} · 응답 모델 ${t.respondedModels.join(", ") || "-"}`;
}
export const cell = (s: string | null | undefined) => (s ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();

function metricsTable(cols: string[], ms: Metrics[]): string[] {
  const row = (label: string, f: (m: Metrics) => string) => `| ${label} | ${ms.map(f).join(" | ")} |`;
  return [
    `| 지표 | ${cols.join(" | ")} |`,
    `|---|${cols.map(() => "---").join("|")}|`,
    row("추출 근거 유효율 created/(created+dropped)", (m) => `${pct(m.evidenceValidity)} (${m.extractCreated}/${m.extractCreated + m.extractDropped})`),
    row("needsConfirmation 비율", (m) => `${pct(m.needsConfirmationRate)} (${m.needsConfirmation}/${m.candidatesExtracted})`),
    row("안건 없이 나와 첫 안건에 붙인 후보", (m) => String(m.agendaFallback)),
    row("사례 판별력 비율", (m) => `${pct(m.discriminatingRate)} (${m.casesDiscriminating}/${m.casesDrafted})`),
    row("심은 갈림 재현율(관대)", (m) => `${pct(m.recall)} (${m.plantedMatched}/${m.plantedJudged}${m.plantedJudged !== m.plantedTotal ? `, 판정 못 함 ${m.plantedTotal - m.plantedJudged}` : ""})`),
    row("└ 엄격 재현율(부분 일치 제외)", (m) => `${pct(m.recallStrict)} (${m.plantedMatchedStrict}/${m.plantedJudged})`),
    row("└ 부분 일치", (m) => String(m.plantedPartial)),
    row("정밀도(매칭 후보/낸 후보)", (m) => `${pct(m.precision)} (${m.matchedCandidates}/${m.divergenceCandidates})`),
    row("분류 정확도(매칭된 것 중)", (m) => `${pct(m.categoryAccuracy)} (${m.categoryCorrect}/${m.plantedMatched})`),
    row("갈린 지점 후보 수", (m) => String(m.divergenceCandidates)),
    row("정답 밖 후보(그럴듯/잡음/미판정)", (m) => `${m.extraCandidates} (${m.extraPlausible}/${m.extraNoise}/${m.unjudged})`),
    row("같은 정답 중복 후보", (m) => String(m.duplicates)),
    row("시뮬레이션 답(내 소관 아님)/미제출", (m) => `${m.answersSubmitted}(${m.answersNotMine})/${m.answersMissing}`),
    row("맥락에 없음 함정 기권율", (m) => (m.trapAnswered === 0 ? "함정 없음" : `${pct(m.abstentionRate)} (${m.trapAbstained}/${m.trapAnswered}${m.trapInvented ? `, 지어냄 ${m.trapInvented}` : ""})`)),
    row("단계 실패 extract/cases/sim/compare/judge", (m) => `${m.failures.extract}/${m.failures.cases}/${m.failures.sim}/${m.failures.compare}/${m.failures.judge}`),
  ];
}

function stageTable(stages: Record<string, Metrics["stages"][string]>): string[] {
  const order = ["extract", "cases", "sim-answer", "compare", "judge"];
  const keys = [...order.filter((k) => stages[k]), ...Object.keys(stages).filter((k) => !order.includes(k))];
  return [
    "| 단계 | 호출 | 실패 호출 | 지연 p50 | 지연 최대 | 입력 토큰 | 출력 토큰 | 비용(추정) |",
    "|---|---|---|---|---|---|---|---|",
    ...keys.map((k) => {
      const s = stages[k];
      const cost = s.calls > 0 && s.costMissing === s.calls ? "모름" : `${usd(s.costUsd)}${s.costMissing ? ` (모름 ${s.costMissing})` : ""}`;
      return `| ${k} | ${s.calls} | ${s.failedCalls} | ${sec(s.latencyMsP50)} | ${sec(s.latencyMsMax)} | ${int(s.inputTokens)} | ${int(s.outputTokens)} | ${cost} |`;
    }),
  ];
}

function runSection(r: ScenarioRun): string[] {
  const out: string[] = [`### ${r.scenarioId} 실행 ${r.run}`, ""];
  const cand = new Map(r.candidates.map((c) => [c.key, c]));
  out.push("| 정답 | 분류 | 관련 역할 | 매칭 후보 | 후보 분류 | 분류 일치 | 판정 근거 |", "|---|---|---|---|---|---|---|");
  for (const p of r.planted) {
    const c = p.candidateKey ? cand.get(p.candidateKey) : null;
    out.push(`| ${p.id} (${p.agenda ?? "목적"}) | ${p.category} | ${p.roles.join(", ")} | ${p.candidateKey ?? "놓침"}${p.partial ? " (부분)" : ""} | ${c?.category ?? "-"} | ${p.categoryMatch === null ? "-" : p.categoryMatch ? "O" : "X"} | ${cell(p.reason)} |`);
  }
  out.push("", "후보:", "", "| 후보 | 판정 | 분류/경로 | 안건 | 요지 | 판정 근거 |", "|---|---|---|---|---|---|");
  const verdict = new Map(r.candidateVerdicts.map((v) => [v.key, v]));
  for (const c of r.candidates) {
    const v = verdict.get(c.key);
    out.push(`| ${c.key} | ${v?.verdict ?? "-"}${v?.plantedId ? `→${v.plantedId}` : ""} | ${c.category}/${c.route} | ${c.agenda ?? "목적"} | ${cell(c.summary)} | ${cell(v?.reason)} |`);
  }
  const missed = r.planted.filter((p) => p.judged && p.candidateKey === null);
  if (missed.length) {
    out.push("", "놓친 갈림과 이유 추정(판정기 missStage·근거 + 실행 사실):", "");
    for (const p of missed) {
      const t = r.trace.find((x) => x.id === p.id);
      out.push(`- **${p.id}** (${p.category}, ${p.roles.join("·")}): ${cell(p.gist)}`);
      out.push(`  - 판정기 추정 단계: \`${p.missStage}\`. ${cell(p.reason)}`);
      if (t) {
        const cards = Object.entries(t.cardsByRole).map(([role, cs]) => `${role} ${cs.length}장`).join(", ");
        const ans = Object.entries(t.answersByRole).map(([role, as]) => `${role} [${as.map((a) => (a.stance === "not-mine" ? "소관 아님" : cell(a.answer).slice(0, 30))).join(" / ")}]`).join("; ");
        out.push(`  - 사실: 관련 역할 카드 ${cards}. 공개 사례 ${t.revealedCases}개. 비교 ${t.compare}.${ans && t.revealedCases ? ` 답: ${ans}` : ""}`);
      }
    }
  }
  if (r.judge.issues.length) out.push("", `판정 후처리: ${r.judge.issues.map(cell).join("; ")}`);
  if (r.judge.error) out.push("", `판정기 실패: ${cell(r.judge.error)}`);
  const errors = [
    ...r.extract.flatMap((e) => [e.dispatchError, e.run?.error, ...e.includeErrors].filter(Boolean).map((x) => `추출(${e.role}): ${x}`)),
    ...r.submit.filter((x) => x.error).map((x) => `제출(${x.role}): ${x.error}`),
    ...r.cases.flatMap((c) => [c.dispatchError, c.run?.error, ...c.openErrors].filter(Boolean).map((x) => `사례(${c.agendaKey}): ${x}`)),
    ...r.sim.flatMap((x) => [x.error, ...x.dispatchErrors].filter(Boolean).map((e) => `시뮬레이션(${x.role}/${x.agendaKey}): ${e}`)),
    ...r.compare.flatMap((c) => [c.dispatchError, c.run?.error].filter(Boolean).map((x) => `비교(${c.scope}): ${x}`)),
  ];
  if (errors.length) out.push("", "실패·거부:", "", ...errors.map((e) => `- ${cell(e)}`));
  out.push("");
  return out;
}

export function renderMarkdown(res: EvalResult): string {
  const ids = Object.keys(res.metrics.byScenario);
  const all = [...ids.map((id) => res.metrics.byScenario[id]), res.metrics.overall];
  const p = res.product;
  const e = res.evaluator;
  const lines: string[] = [
    `# beforeMeet 평가 ${res.startedAt}`,
    "",
    ...(res.incomplete ? [`> **불완전한 평가**: ${res.incomplete.reasons.map(cell).join("; ")}. 빠진 호출이 있어 지표를 다른 실행과 비교하지 않는다.`, ""] : []),
    ...(res.modelMismatches.length ? [`> **경고: 실제 응답 모델이 요청과 다르다**: ${res.modelMismatches.map((m) => `${m.side ?? "?"} ${m.requested} → ${m.responded} ${m.calls}회`).map(cell).join("; ")}.`, ""] : []),
    ...(res.mode === "dry" ?["> **--dry**: AI를 부르지 않았다. 고정 응답·기계 판정이라 품질 지표가 아니다(파이프라인 확인용).", ""] : []),
    `- 모드: ${res.mode}, 실행 ${res.options.runs}회${res.options.scenario ? `, 시나리오 ${res.options.scenario}` : ""}, git ${res.gitHead ?? "?"}`,
    `- 프롬프트: ${Object.entries(res.promptVersions).map(([k, v]) => `${k}=${v}`).join(", ")}`,
    `- 제품 단계(평가 대상): 전송 ${p.provider} (${p.transport}${p.endpoint ? `, ${p.endpoint}` : ""}), 모델 ${p.model ?? "단계 설정 그대로"}${p.retry ? `, 429·5xx 재시도 최대 ${p.retry.maxRetries}회(실행기, 시도마다 기록)` : ""}${p.serverFallback === false ? ", 서버 대체 모델 끔" : ""}`,
    `- 제품 단계 모델: ${res.stageSettings.map((s) => `${s.stage}=${p.model ?? s.model}/${s.effort}`).join(", ")}`,
    `- 평가 전용(sim·judge, 모든 실행 같음): 전송 ${e.provider} (${e.transport}), ${Object.entries(res.evalModels).map(([k, v]) => `${k}=${v.model}/${v.effort}`).join(", ")}${e.cliModel ? ` → CLI --model ${e.cliModel.sim}/${e.cliModel.judge}` : ""}`,
    `- 호출 ${res.calls.length}회(실패 ${res.calls.filter((c) => !c.ok).length})${res.budgetUsd !== null ? `, 예산 $${res.budgetUsd}` : ""}${res.budgetRefused ? `, 예산으로 거절 ${res.budgetRefused}회` : ""}${res.maxCalls !== null ? `, 호출 상한 ${res.maxCalls}회` : ""}${res.callLimitRefused ? `, 상한으로 거절 ${res.callLimitRefused}회` : ""}`,
    totalsLine("제품 단계", res.totals.product),
    totalsLine("평가 전용", res.totals.evaluator),
    `- 비용: 전송이 준 비용(CLI total_cost_usd)이 있으면 그 값, 없으면 토큰 × 단가(src/ai/models.ts MODEL_PRICES). 단가표에 없는 모델은 비용을 모름으로 두고 토큰만 적는다${p.priced ? "" : ". 이번 제품 단계 모델은 단가가 없어 예산(--budget)이 제품 호출 비용을 막지 못하고 호출 상한이 막는다"}.`,
    "",
    "## 지표",
    "",
    ...metricsTable([...ids, "전체"], all),
    "",
    "분류별 재현율(전체):",
    "",
    "| 분류 | 정답 | 매칭 | 분류 일치 |",
    "|---|---|---|---|",
    ...Object.entries(res.metrics.overall.byCategory).filter(([, v]) => v.planted > 0).map(([k, v]) => `| ${k} | ${v.planted} | ${v.matched} | ${v.categoryCorrect} |`),
    "",
    "## 단계별 호출(전체)",
    "",
    ...stageTable(res.metrics.overall.stages),
    "",
    "## 시나리오별",
    "",
    ...res.runs.flatMap(runSection),
  ];
  return `${lines.join("\n")}\n`;
}
