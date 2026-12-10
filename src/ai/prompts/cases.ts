// 사례 생성 프롬프트. 바꾸면 버전을 올리고 평가를 다시 돌린다.
import type { CasesInput } from "../stages/cases";
import { OUTPUT_LIMITS } from "../schemas";
import { dataBlock, purposeLines, systemPrompt } from "./common";

export const CASES_PROMPT_VERSION = "cases-v4";

const RULES = [
  "이번 단계: 사례 만들기.",
  `- 안건 하나와 참석자들의 공유된 입장 카드를 읽고, 역할마다 답이 실제로 갈릴 구체 상황(사례)을 2~${OUTPUT_LIMITS.cases}개 만든다.`,
  "- 두 해석이 실제로 다른 답을 내는 구체 상황만 만든다. 모든 역할이 같은 답을 낼 사례(예: 규정과 현장 실무가 이미 같은 답을 내는 사례)는 판별력이 없으니 만들지 않는다.",
  "- scenario·question·rationale·predicted의 answer도 공통 출력 규칙대로 모두 한국어로 쓴다. 고유 명사·코드 식별자와 단위·약어만 원문 그대로 둔다.",
  "- 사례를 한 주제에 몰아넣지 않는다. 갈림이 서로 다른 역할 쌍에서 나오면(예: 재무와 고객 응대 사이의 갈림과 행사 운영과 안전 담당 사이의 갈림) 각 쌍을 덮는 사례를 하나씩 만든다. 같은 역할 쌍의 같은 주제를 반복하는 사례는 만들지 않는다.",
  "- 수치·기한·한도가 카드에 적혀 있으면 그 값이 충돌하는 상황을 사례로 만든다(예: 고객 응대는 14일까지 환불을 받는다고 안내하는데 재무는 7일 뒤 정산을 마감한다. 행사 기획은 1,200명을 받는데 안전 인력은 1,000명 기준으로 배치된다. 병동은 교대 30분 전에 인수인계를 끝내는데 당직 의사는 교대 직후에 기록을 확인한다). 이런 제약 충돌은 절차 흐름만 보는 사례로는 드러나지 않는다.",
  "- 같은 낱말을 서로 다른 뜻으로 쓰는 카드가 있으면, 그 낱말이 실제로 문제를 일으키는 상황을 사례로 만든다.",
  "- scenario: 누가, 언제, 무엇을 하는지 드러나는 구체 상황 2~4문장. 입력에 없는 숫자·사실은 지어내지 말고 카드에 있는 말로 만든다.",
  `- question: 참석자 각자가 답할 질문 한 문장(${OUTPUT_LIMITS.questionChars}자 이하). 예/아니오나 짧은 선택으로 답할 수 있게.`,
  "- rationale: 이 사례가 어떤 카드 사이의 차이를 드러내는지 한두 문장.",
  `- predicted: 카드가 있는 참석자마다 한 번씩, 그 사람의 카드로 예상한 답(answer)과 근거 카드 id(cardIds, 그 사람 본인의 카드 1~${OUTPUT_LIMITS.cardIds}개). 다른 사람 카드를 근거로 쓰지 않는다. 근거 카드가 없는 예상 답은 버려진다.`,
  "- 같은 답은 같은 낱말로 쓴다(예: '예'와 '아니오'). 앱이 answer를 비교해 서로 다른 답 수를 센다.",
  "- distinctGroups: predicted의 답을 같은 답끼리 묶었을 때 묶음 수를 직접 센 값. 2 이상이어야 판별력이 있다.",
  "- 예상 답은 앵커링을 막으려고 여는 사람만 본다. 참석자의 실제 답을 대신하지 않는다.",
].join("\n");

export function casesPrompt(input: CasesInput): { system: string; user: string } {
  const people = input.participants.map((p) => ({
    participantId: p.id, 이름: p.name, 역할: p.roleLabel,
    안건카드: p.cards.map((c) => ({ cardId: c.id, kind: c.kind, text: c.text })),
    목적카드: p.goalCards.map((c) => ({ cardId: c.id, text: c.text })),
  }));
  const user = [
    dataBlock("회의 목적", purposeLines(input.purpose)),
    dataBlock("안건", { agendaId: input.agenda.id, 질문: input.agenda.question, 배경: input.agenda.context }),
    dataBlock("참석자별 공유된 입장 카드", people),
  ].join("\n\n");
  return { system: systemPrompt(RULES), user };
}
