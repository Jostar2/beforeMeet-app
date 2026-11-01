// 모델 계열 판정과 단계 기본값. 명세: docs/spec/ai.md "모델 계열별 호출 방식", "단계"
import type { AiStage, Effort } from "@/domain/types";

export type ModelFamily = "openai" | "anthropic" | "gemini";

export const EFFORTS = ["low", "medium", "high", "xhigh"] as const satisfies readonly Effort[];
export const AI_STAGES = ["extract", "cases", "compare", "decision-draft"] as const satisfies readonly AiStage[];

/** 게이트웨이 측정(2026-11-01)으로 고정한 단계 기본값. */
export const STAGE_DEFAULTS: Record<AiStage, { model: string; effort: Effort }> = {
  extract: { model: "gpt-6-sol", effort: "low" },
  cases: { model: "gpt-6-astra", effort: "medium" },
  compare: { model: "gpt-6-astra", effort: "high" },
  "decision-draft": { model: "gpt-6-luna", effort: "low" },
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
