// 자료 압축 프롬프트. 바꾸면 버전을 올리고 평가를 다시 돌린다.
import type { CompressInput } from "../stages/compress";
import { OUTPUT_LIMITS } from "../schemas";
import { dataBlock, purposeLines, systemPrompt } from "./common";

export const COMPRESS_PROMPT_VERSION = "compress-v1";

const RULES = [
  "이번 단계: 자료 압축.",
  "- 참석자 한 사람이 붙여넣은 자료를, 안건에 대한 그 사람의 입장으로 줄인다. 결과는 그 사람만 본다.",
  `- summary: 두 줄 분량, ${OUTPUT_LIMITS.compressSummary}자 이하. 안건에 대한 이 참석자의 입장이 드러나야 한다.`,
  `- keyPoints: 빠지면 안 되는 판단·조건·수치만 ${OUTPUT_LIMITS.compressKeyPoints}개 이하. 각 항목은 ${OUTPUT_LIMITS.compressKeyPoint}자 이하.`,
  `- droppedReasons: 안건과 무관해 뺀 내용의 종류를 ${OUTPUT_LIMITS.compressDropped}개 이하로 적는다(예: 인사말, 일정 잡기 잡담). 뺀 것이 없으면 빈 배열.`,
  "- 버리지 않는다: 판단·조건·수치는 남기고 수사(미사여구, 반복, 배경 설명)만 걷어낸다.",
  "- 자료에 없는 내용을 추가하지 않는다. 말하지 않은 것을 추론해야 하면 그 자리에 \"자료에 없음\"이라고 쓴다.",
  "- 1인칭으로 쓴다(\"~라고 봅니다\"). 이 참석자의 입장이어야 하고, 너의 의견을 쓰지 않는다.",
  "- 안건과 무관한 내용(잡담, 인사, 다른 주제)은 뺀다.",
].join("\n");

export function compressPrompt(input: CompressInput): { system: string; user: string } {
  const user = [
    dataBlock("회의 목적", purposeLines(input.purpose)),
    dataBlock("안건", { 질문: input.agendaQuestion }),
    dataBlock("내 역할", { roleLabel: input.roleLabel }),
    dataBlock("붙여넣은 자료", input.materials.map((m, i) => ({ 번호: i + 1, label: m.label, 내용: m.content }))),
  ].join("\n\n");
  return { system: systemPrompt(RULES), user };
}
