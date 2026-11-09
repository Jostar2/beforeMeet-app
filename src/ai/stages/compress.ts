// 자료 압축. 본인 전용 단계(AssertShared 검사 없음). 결과는 CompressedStance.
import type { StageSetting } from "@/domain/view-types";
import type { AiTransport } from "../transport";
import { OUTPUT_LIMITS, SCHEMAS, cleanText } from "../schemas";
import { compressPrompt } from "../prompts/compress";
import { AiStageError, callValidated, type MeetingPurpose, type StageOptions, type StageResult } from "./shared";

export interface CompressInput {
  agendaQuestion: string;
  purpose: MeetingPurpose;
  roleLabel: string;
  materials: { label: string; content: string }[];
}

export interface CompressedStance {
  summary: string;
  keyPoints: string[];
  droppedReasons: string[];
}

export async function runCompress(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  input: CompressInput,
  options: StageOptions = {},
): Promise<StageResult<CompressedStance>> {
  const { value, usage, model, calls } = await callValidated(transport, setting, compressPrompt(input), SCHEMAS.compress, input, options);

  // 1. summary 검증: null이면 이 단계는 결과가 하나뿐이라 버릴 수 없다. 스키마 재시도로 못 고치면 실패.
  const summary = cleanText(value.summary, OUTPUT_LIMITS.compressSummary);
  if (summary === null) {
    throw new AiStageError(
      `summary가 비었거나 ${OUTPUT_LIMITS.compressSummary}자를 넘습니다.`,
      usage,
      "format",
      null,
      calls,
    );
  }

  // 2. keyPoints: 각 항목 정제, null이면 dropped++, 최대 compressKeyPoints개
  let dropped = 0;
  const rawKeyPoints = value.keyPoints.slice(0, OUTPUT_LIMITS.compressKeyPoints);
  dropped += Math.max(0, value.keyPoints.length - OUTPUT_LIMITS.compressKeyPoints);
  const keyPoints: string[] = [];
  for (const kp of rawKeyPoints) {
    const cleaned = cleanText(kp, OUTPUT_LIMITS.compressKeyPoint);
    if (cleaned === null) {
      dropped++;
    } else {
      keyPoints.push(cleaned);
    }
  }

  // 3. droppedReasons: 각 항목 정제(100자), null 버림, 최대 compressDropped개
  const droppedReasons: string[] = [];
  for (const r of value.droppedReasons.slice(0, OUTPUT_LIMITS.compressDropped)) {
    const cleaned = cleanText(r, 100);
    if (cleaned !== null) droppedReasons.push(cleaned);
  }

  // 4. 정보 손실 감지: 압축 결과가 원문의 10% 미만이면 note에 기록한다
  const totalChars = input.materials.reduce((sum, m) => sum + m.content.length, 0);
  const note =
    totalChars > 0 && summary.length / totalChars < 0.1
      ? "압축이 원문의 10% 미만입니다. 자료가 짧거나 AI가 내용을 버렸을 수 있습니다."
      : null;

  return { output: { summary, keyPoints, droppedReasons }, dropped, usage, model, calls, note };
}
