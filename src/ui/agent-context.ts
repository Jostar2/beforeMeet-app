// 사람이 승인한 결정을 다음 AI 에이전트(Claude·ChatGPT·Cursor·MCP) 작업의 기준선 마크다운으로 정리한다.
// 순수 UI 헬퍼: src/server/, src/ai/, node:* 를 가져오지 않는다. 개인 작업물 원문·후보는 포함하지 않는다.
import { cleanDisplayProse, formatDateTime } from "./format";

export interface AgentContextInput {
  code?: string | null;
  agendaQuestion: string;
  statement: string;
  rationale?: string | null;
  dissent?: string | null;
  consequences?: string | null;
  confirmation?: string | null;
  ownerLabel: string;
  approvedAt?: string | null;
}

export function buildAgentContextMarkdown(input: AgentContextInput): string {
  const codeTag = input.code ? ` [${input.code}]` : "";
  const approvedWhen = input.approvedAt ? ` (${formatDateTime(input.approvedAt)})` : "";
  const rationale = input.rationale ? cleanDisplayProse(input.rationale) : "";
  const dissent = input.dissent ? cleanDisplayProse(input.dissent) : "";
  const consequences = input.consequences ? cleanDisplayProse(input.consequences) : "";
  const confirmation = input.confirmation ? cleanDisplayProse(input.confirmation) : "";

  const lines = [
    `# 확정된 팀 결정 기준${codeTag}`,
    "> beforeMeet에서 사람이 최종 승인한 합의 기준입니다. 이후 문서 작성·설계·코드 작업은 아래 결정을 전제로 진행하세요.",
    "",
    `- **안건**: ${cleanDisplayProse(input.agendaQuestion)}`,
    `- **확정 결정**: ${cleanDisplayProse(input.statement)}`,
    ...(rationale ? [`- **결정 이유**: ${rationale}`] : []),
    ...(dissent ? [`- **고려할 반대 의견**: ${dissent}`] : []),
    ...(consequences ? [`- **영향·손해 보는 역할**: ${consequences}`] : []),
    ...(confirmation ? [`- **확인 방법**: ${confirmation}`] : []),
    `- **최종 승인**: ${input.ownerLabel}${approvedWhen}`,
  ];
  return lines.join("\n");
}
