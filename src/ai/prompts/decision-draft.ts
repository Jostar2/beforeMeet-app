// 결정문 초안 프롬프트. 바꾸면 버전을 올리고 평가를 다시 돌린다.
import type { DecisionDraftInput } from "../stages/decision-draft";
import { dataBlock, systemPrompt } from "./common";

export const DECISION_DRAFT_PROMPT_VERSION = "decision-draft-v3";

const RULES = [
  "이번 단계: 결정문 초안.",
  "- 결정권자가 요청해서 쓰는 초안이다. 결정권자가 고치고 승인해야 결정이 된다.",
  "- 승인된 것처럼 쓰지 않는다: '~하기로 했다', '합의됐다', '확정됐다'를 쓰지 않는다.",
  "- statement: 결정권자가 고를 수 있는 선택 하나를 '~한다' 꼴의 제안 문장으로 쓴다(이것은 제안이며 확정 문장이 아니다). 갈린 지점의 근거 카드·답에 있는 선택지 안에서만 고른다.",
  "- rationale: 그 선택을 제안한 이유. 갈린 지점과 근거 카드·답을 들어 설명한다.",
  "- dissent: 이 선택과 다른 답을 낸 역할과 그 이유. 없으면 null.",
  "- consequences: 이 선택으로 손해를 보거나 일이 늘어나는 역할과 내용. 없으면 null.",
  "- confirmation: 이 결정이 맞았는지 나중에 확인할 방법. 모르면 null.",
  "- 근거에 없는 일정·숫자·사람을 만들지 않는다.",
  "- 본문에 cardId·answerId 같은 식별자(card_…, ans_…)를 쓰지 않는다. 근거는 사람이 읽는 말('백엔드의 카드', '디자인의 답')로 가리킨다.",
].join("\n");

export function decisionDraftPrompt(input: DecisionDraftInput): { system: string; user: string } {
  const user = [
    dataBlock("안건", { agendaId: input.agenda.id, 질문: input.agenda.question, 배경: input.agenda.context, 결정권자: input.agenda.ownerId }),
    dataBlock("수락된 갈린 지점", input.divergences.map((d) => ({
      분류: d.category, 경로: d.route, 요지: d.summary, 관련참석자: d.participantIds, 근거: d.citationIds, 전달: d.inform,
    }))),
    dataBlock("참석자", input.participants.map((p) => ({ participantId: p.id, 이름: p.name, 역할: p.roleLabel }))),
    dataBlock("인용된 입장 카드", input.cards.map((c) => ({ cardId: c.id, participantId: c.participantId, kind: c.kind, text: c.text }))),
    dataBlock("인용된 사례 답", input.answers.map((a) => ({ answerId: a.id, participantId: a.participantId, stance: a.stance, 답: a.answer, 이유: a.reason }))),
  ].join("\n\n");
  return { system: systemPrompt(RULES), user };
}
