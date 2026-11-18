// 모델 이름 → 호출 계열·구조화 방식·추론 강도 경고(설정 화면용).
// 서버 src/ai/models.ts의 modelFamily·FAMILY_INFO와 같은 판정이다. src/ui는 src/ai를 import할 수 없어 옮겨 적었다.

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
  if (name.startsWith("claude-") || name.startsWith("anthropic/") || name === "sonnet" || name === "opus") return "anthropic";
  if (name.startsWith("gemini-")) return "gemini";
  return null;
}

export const FAMILY_INFO: Record<ModelFamily, FamilyInfo> = {
  openai: {
    label: "Claude 구독 CLI 호환",
    endpoint: "claude -p --output-format json",
    structured: "--json-schema strict",
    effortParam: "--effort",
    effortVerified: true,
    warning: null,
  },
  anthropic: {
    label: "Claude 구독 CLI",
    endpoint: "claude -p --output-format json",
    structured: "--json-schema strict",
    effortParam: "--effort",
    effortVerified: true,
    warning: null,
  },
  gemini: {
    label: "Claude 구독 CLI 호환",
    endpoint: "claude -p --output-format json",
    structured: "--json-schema strict",
    effortParam: "--effort",
    effortVerified: true,
    warning: null,
  },
};

/** 모델 이름 → 계열 정보. 모르는 이름이면 null. */
export function modelInfo(model: string): (FamilyInfo & { family: ModelFamily }) | null {
  const family = modelFamily(model);
  return family ? { family, ...FAMILY_INFO[family] } : null;
}
