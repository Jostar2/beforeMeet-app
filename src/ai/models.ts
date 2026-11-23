// 모델 계열 판정과 단계 기본값. 명세: docs/spec/ai.md "모델 계열별 호출 방식", "단계"
import type { AiStage, Effort } from "@/domain/types";

export type ModelFamily = "openai" | "anthropic" | "gemini";

export const EFFORTS = ["low", "medium", "high", "xhigh"] as const satisfies readonly Effort[];
export const AI_STAGES = ["extract", "cases", "compare", "decision-draft", "compress", "align"] as const satisfies readonly AiStage[];

/**
 * 제품 AI는 Claude Sonnet 5.5 이상만 쓴다. 설정에서 고를 수 있는 모델도 이 둘뿐이다.
 * 실제 호출 시 ClaudeCliTransport가 "sonnet" / "opus" 별칭으로 공식 Claude 구독 CLI에 전달한다.
 * BM_AI_PROVIDER=anthropic이면 AnthropicApiTransport가 이 ID를 그대로 Messages API 모델 ID로 보낸다.
 */
export const SELECTABLE_MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"] as const;

export function isSelectableModel(model: string): boolean {
  return (SELECTABLE_MODELS as readonly string[]).includes(model.trim().toLowerCase());
}

/** 단계 기본값. 뽑기·압축은 가볍게, 사례는 중간, 비교·정렬은 깊게 본다. */
export const STAGE_DEFAULTS: Record<AiStage, { model: string; effort: Effort }> = {
  extract: { model: "claude-sonnet-5-5", effort: "low" },
  cases: { model: "claude-sonnet-5-5", effort: "medium" },
  compare: { model: "claude-sonnet-5-5", effort: "high" },
  "decision-draft": { model: "claude-sonnet-5-5", effort: "medium" },
  compress: { model: "claude-sonnet-5-5", effort: "low" },
  align: { model: "claude-sonnet-5-5", effort: "high" },
};

/** 모델 이름으로 호출 계열을 고른다. 모르는 이름이면 null(호출하지 않는다). */
export function modelFamily(model: string): ModelFamily | null {
  const name = model.trim().toLowerCase();
  if (name.startsWith("gpt-") || name === "codex" || name.startsWith("codex-")) return "openai";
  if (name.startsWith("claude-") || name.startsWith("anthropic/") || name === "sonnet" || name === "opus") return "anthropic";
  if (name.startsWith("gemini-")) return "gemini";
  return null;
}

/** 설정 화면에 보일 계열별 호출 방식 설명. */
export const FAMILY_INFO: Record<ModelFamily, { endpoint: string; structured: string; effortParam: string; effortVerified: boolean; note: string | null }> = {
  openai: {
    endpoint: "claude -p --output-format json",
    structured: "--json-schema strict",
    effortParam: "--effort",
    effortVerified: true,
    note: null,
  },
  anthropic: {
    endpoint: "claude -p --output-format json",
    structured: "--json-schema strict",
    effortParam: "--effort",
    effortVerified: true,
    note: null,
  },
  gemini: {
    endpoint: "claude -p --output-format json",
    structured: "--json-schema strict",
    effortParam: "--effort",
    effortVerified: true,
    note: null,
  },
};

/**
 * 1M 토큰당 USD 추정 단가(입력/출력). CLI가 total_cost_usd를 주지 않을 때 토큰 수 기반 추정에 쓴다.
 * Claude 단가는 claude-api 스킬의 모델 가격 표(Anthropic 1st-party API 정가) 기준, 2026-11-23 확인.
 * 과거 봉인 평가 기준선(gpt-6-*) 단가도 비교 재계산 호환을 위해 함께 유지한다.
 */
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-6-sol": { input: 2, output: 10 },
  "gpt-6-astra": { input: 10, output: 50 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  sonnet: { input: 2, output: 10 },
  opus: { input: 4, output: 20 },
};

/** 모델 이름(앞뒤 공백·대소문자 무시)의 단가. 단가표는 이것 하나다(evals/lib/calls.ts도 이걸 쓴다). 모르면 null. */
export function modelPrice(model: string): { input: number; output: number } | null {
  return MODEL_PRICES[model.trim().toLowerCase()] ?? null;
}

/** 토큰 × 단가. 모르는 모델이거나 토큰 수가 없으면 null. */
export function estimateCostUsd(model: string, usage: { inputTokens: number | null; outputTokens: number | null } | null): number | null {
  const p = modelPrice(model);
  if (!p || !usage || usage.inputTokens === null || usage.outputTokens === null) return null;
  return (usage.inputTokens * p.input + usage.outputTokens * p.output) / 1_000_000;
}
