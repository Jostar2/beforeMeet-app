// 모델 계열 판정과 단계 기본값. 명세: docs/spec/ai.md "모델 계열별 호출 방식", "단계"
import type { AiStage, Effort } from "@/domain/types";

export type ModelFamily = "openai" | "anthropic" | "gemini";

export const EFFORTS = ["low", "medium", "high", "xhigh"] as const satisfies readonly Effort[];
export const AI_STAGES = ["extract", "cases", "compare", "decision-draft", "compress", "align"] as const satisfies readonly AiStage[];

/** 게이트웨이 측정(2026-11-01)으로 고정한 단계 기본값. */
export const STAGE_DEFAULTS: Record<AiStage, { model: string; effort: Effort }> = {
  extract: { model: "gpt-6-sol", effort: "low" },
  cases: { model: "gpt-6-astra", effort: "medium" },
  compare: { model: "gpt-6-astra", effort: "high" },
  "decision-draft": { model: "gpt-6-luna", effort: "low" },
  compress: { model: "gpt-6-sol", effort: "low" },
  align: { model: "gpt-6-astra", effort: "high" },
};

/** 모델 이름으로 호출 계열을 고른다. 모르는 이름이면 null(호출하지 않는다). */
export function modelFamily(model: string): ModelFamily | null {
  const name = model.trim().toLowerCase();
  if (name.startsWith("gpt-") || name === "codex" || name.startsWith("codex-")) return "openai";
  if (name.startsWith("claude-") || name.startsWith("anthropic/")) return "anthropic";
  if (name.startsWith("gemini-")) return "gemini";
  return null;
}

/** 설정 화면에 보일 계열별 호출 방식 설명. */
export const FAMILY_INFO: Record<ModelFamily, { endpoint: string; structured: string; effortParam: string; effortVerified: boolean; note: string | null }> = {
  openai: {
    endpoint: "POST /v1/responses (stream)",
    structured: "text.format json_schema strict",
    effortParam: "reasoning.effort",
    effortVerified: true,
    note: null,
  },
  anthropic: {
    endpoint: "POST /v1/messages (stream)",
    structured: "tool_use 강제(tool_choice emit)",
    effortParam: "output_config.effort",
    effortVerified: false,
    note: "effort 적용 확인 불가: 게이트웨이가 오류 없이 받지만 실제로 적용됐는지 측정할 수 없었습니다.",
  },
  gemini: {
    endpoint: "POST /v1/chat/completions (비스트리밍)",
    structured: "response_format json_schema strict",
    effortParam: "reasoning_effort",
    effortVerified: false,
    note: "스트리밍이 실제로 되지 않고 low로도 추론량이 거의 줄지 않습니다. 기본값으로 쓰지 않습니다.",
  },
};

/**
 * 1M 토큰당 USD(입력/출력). 측정: 2026-11-01 이 저장소에서 /v1/chat/completions 응답 헤더
 * x-litellm-response-cost를 입력 3,642·38토큰 두 번으로 풀어 얻은 값(evals/lib/calls.ts PRICES와 같다).
 * /v1/responses 스트림은 비용 헤더를 주지 않아 이 값으로 추정한다. 캐시 입력 할인은 반영하지 않는다(과대 추정 쪽).
 */
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-6-sol": { input: 2, output: 10 },
  "gpt-6-astra": { input: 10, output: 50 },
};

/** 토큰 × 단가. 모르는 모델이거나 토큰 수가 없으면 null. */
export function estimateCostUsd(model: string, usage: { inputTokens: number | null; outputTokens: number | null } | null): number | null {
  const p = MODEL_PRICES[model.trim().toLowerCase()];
  if (!p || !usage || usage.inputTokens === null || usage.outputTokens === null) return null;
  return (usage.inputTokens * p.input + usage.outputTokens * p.output) / 1_000_000;
}
