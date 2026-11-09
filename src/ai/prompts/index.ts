// 단계별 프롬프트 버전. AiRun 완료 이벤트에 남긴다.
import type { AiStage } from "@/domain/types";
import { EXTRACT_PROMPT_VERSION } from "./extract";
import { CASES_PROMPT_VERSION } from "./cases";
import { COMPARE_PROMPT_VERSION } from "./compare";
import { DECISION_DRAFT_PROMPT_VERSION } from "./decision-draft";
import { COMPRESS_PROMPT_VERSION } from "./compress";
import { ALIGN_PROMPT_VERSION } from "./align";

export const PROMPT_VERSION: Record<AiStage, string> = {
  extract: EXTRACT_PROMPT_VERSION,
  cases: CASES_PROMPT_VERSION,
  compare: COMPARE_PROMPT_VERSION,
  "decision-draft": DECISION_DRAFT_PROMPT_VERSION,
  compress: COMPRESS_PROMPT_VERSION,
  align: ALIGN_PROMPT_VERSION,
};
