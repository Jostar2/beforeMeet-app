// 결과 JSON 형태와 Markdown 요약(순수).
import type { CallRecord } from "./calls";
import type { Metrics } from "./metrics";
import type { ScenarioRun } from "./pipeline";
import type { StageSetting } from "@/domain/view-types";

export interface EvalResult {
  startedAt: string;
  finishedAt: string;
  mode: "claude-cli" | "gateway" | "dry";
  gitHead: string | null;
  promptVersions: Record<string, string>;
  stageSettings: StageSetting[];
  evalModels: Record<string, { model: string; effort: string }>;
  pricesPerMTokUsd: Record<string, { input: number; output: number }>;
  budgetUsd: number | null;
  budgetRefused: number;
  options: { scenario: string | null; runs: number };
  scenarios: { id: string; description: string; planted: number }[];
  runs: ScenarioRun[];
  calls: CallRecord[];
  metrics: { byScenario: Record<string, Metrics>; overall: Metrics };
}

const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(0)}%`);
const usd = (x: number) => `$${x.toFixed(3)}`;
const sec = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)}s`);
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
      return `| ${k} | ${s.calls} | ${s.failedCalls} | ${sec(s.latencyMsP50)} | ${sec(s.latencyMsMax)} | ${s.inputTokens.toLocaleString("en-US")} | ${s.outputTokens.toLocaleString("en-US")} | ${usd(s.costUsd)}${s.costMissing ? ` (모름 ${s.costMissing})` : ""} |`;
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
  const totalCost = res.calls.reduce((n, c) => n + (c.costUsd ?? 0), 0);
  const unknownCost = res.calls.filter((c) => c.costUsd === null).length;
  const lines: string[] = [
    `# beforeMeet 평가 ${res.startedAt}`,
    "",
    ...(res.mode === "dry" ? ["> **--dry**: 게이트웨이를 부르지 않았다. 고정 응답·기계 판정이라 품질 지표가 아니다(파이프라인 확인용).", ""] : []),
    `- 모드: ${res.mode}, 실행 ${res.options.runs}회${res.options.scenario ? `, 시나리오 ${res.options.scenario}` : ""}, git ${res.gitHead ?? "?"}`,
    `- 프롬프트: ${Object.entries(res.promptVersions).map(([k, v]) => `${k}=${v}`).join(", ")}`,
    `- 제품 단계 모델: ${res.stageSettings.map((s) => `${s.stage}=${s.model}/${s.effort}`).join(", ")}`,
    `- 평가 전용: ${Object.entries(res.evalModels).map(([k, v]) => `${k}=${v.model}/${v.effort}`).join(", ")}`,
    `- 호출 ${res.calls.length}회(실패 ${res.calls.filter((c) => !c.ok).length}), 비용 추정 ${usd(totalCost)}${unknownCost ? `(비용 모름 ${unknownCost}회)` : ""}${res.budgetUsd !== null ? `, 예산 $${res.budgetUsd}` : ""}${res.budgetRefused ? `, 예산으로 거절 ${res.budgetRefused}회` : ""}`,
    "- 비용은 /v1/responses 스트림에 비용 헤더가 없어 토큰 × 단가(evals/lib/calls.ts PRICES)로 추정했다.",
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
