// 모델 이름 → 호출 계열·구조화 방식·추론 강도 경고(설정 화면용).
// 서버 src/ai/models.ts의 modelFamily·FAMILY_INFO와 같은 판정이다. src/ui는 src/ai를 import할 수 없어 옮겨 적었다.
// 서버 쪽 판정을 바꾸면 여기도 같이 고친다. 저장할 수 있는지는 서버(PUT /api/settings)가 정한다.

export type ModelFamily = "openai" | "anthropic" | "gemini";

export interface FamilyInfo {
  /** 화면에 보일 계열 이름 */
  label: string;
  endpoint: string;
  structured: string;
  effortParam: string;
  /** 추론 강도가 실제로 적용되는지 측정으로 확인했는지 */
  effortVerified: boolean;
  /** 설정 화면 경고 문장. 없으면 null */
  warning: string | null;
}

/** 모델 이름으로 호출 계열을 고른다. 모르는 이름이면 null(서버가 저장을 거부한다). 순수 함수. */
export function modelFamily(model: string): ModelFamily | null {
  const name = model.trim().toLowerCase();
  if (name.startsWith("gpt-") || name === "codex" || name.startsWith("codex-")) return "openai";
  if (name.startsWith("claude-") || name.startsWith("anthropic/")) return "anthropic";
  if (name.startsWith("gemini-")) return "gemini";
  return null;
}

export const FAMILY_INFO: Record<ModelFamily, FamilyInfo> = {
  openai: {
    label: "OpenAI 계열",
    endpoint: "POST /v1/responses (stream)",
    structured: "text.format json_schema strict",
    effortParam: "reasoning.effort",
    effortVerified: true,
    warning: null,
  },
  anthropic: {
    label: "Claude 계열",
    endpoint: "POST /v1/messages (stream)",
    structured: "tool_use 강제(tool_choice emit)",
    effortParam: "output_config.effort",
    effortVerified: false,
    warning: "추론 강도가 실제로 적용되는지 확인할 수 없습니다.",
  },
  gemini: {
    label: "Gemini 계열",
    endpoint: "POST /v1/chat/completions (비스트리밍)",
    structured: "response_format json_schema strict",
    effortParam: "reasoning_effort",
    effortVerified: false,
    warning: "스트리밍이 실제로 되지 않아 오래 걸릴 수 있습니다.",
  },
};

/** 모델 이름 → 계열 정보. 모르는 이름이면 null. */
export function modelInfo(model: string): (FamilyInfo & { family: ModelFamily }) | null {
  const family = modelFamily(model);
  return family ? { family, ...FAMILY_INFO[family] } : null;
}
