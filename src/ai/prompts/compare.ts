// 갈린 지점 비교 프롬프트. 바꾸면 버전을 올리고 평가를 다시 돌린다.
import type { CompareInput } from "../stages/compare";
import { OUTPUT_LIMITS } from "../schemas";
import { dataBlock, purposeLines, systemPrompt } from "./common";

export const COMPARE_PROMPT_VERSION = "compare-v5";

const COMMON = [
  "이번 단계: 갈린 지점 후보 찾기.",
  `- 후보는 ${OUTPUT_LIMITS.divergences}개 이하.`,
  `- 각 후보: category, summary(무엇이 어떻게 갈리는지 한두 문장, ${OUTPUT_LIMITS.textChars}자 이하, 누가 옳은지 판정하지 않음), participantIds(관련 참석자), citationIds(근거로 삼은 입력의 cardId 또는 answerId, 1~${OUTPUT_LIMITS.ids}개), caseIds(관련 사례), route, inform.`,
  "- participantIds에는 citationIds에 그 사람이 쓴 카드나 답이 있는 사람만 넣는다. 근거가 없는 사람은 버려진다.",
  "- route 기본 제안: constraint → inform, priority → decide, goal → clarify-goal. term은 각자의 뜻을 확인하면 풀리면 inform, 하나로 정해야 하면 decide. owner → decide.",
  "- inform: route가 inform일 때 누가(fromId) 누구에게(toIds) 무엇을(what) 알리면 풀리는지. fromId는 citationIds에 자기 카드나 답이 있는 사람이어야 한다. route가 inform이 아니면 null.",
  "- 근거로 고를 수 있는 것은 입력에 있는 카드와 답뿐이다. 바꿔 말하기는 신호로만 읽고 근거로는 그 원래 카드를 고른다.",
  "- 같은 지점을 두 번 내지 않는다. 갈린 것이 없으면 빈 배열.",
].join("\n");

const AGENDA = [
  "- 공개된 사례의 답과 입장 카드를 비교한다.",
  "- 답이 같아도 이유가 다르면 찾는다(term 후보).",
  "- 한 역할만 다른 답을 냈으면, 그 역할의 제약 때문인지 본다(constraint).",
  "- 정보를 다 알아도 갈리면 priority.",
  "- 속도 대 정확성이 가장 흔한 priority 갈림이다. 두 역할이 서로의 사정을 이미 알고도(카드에 그 사정이 적혀 있어도) 한쪽은 빨리 진행·먼저 행동을, 다른 쪽은 확정·정확성을 앞에 두면 priority 후보다. 어느 카드가 priority 종류가 아니어도, 두 카드가 각각 다른 것을 먼저 하자고 하면 만든다. 예: 고객 응대는 '환불을 먼저 처리하고 사유는 나중에 확인한다', 재무는 '사유를 확인한 뒤에 환불한다'. 행사 기획은 '신청을 오늘 마감해 바로 공지한다', 안전 담당은 '인력 배치가 확정될 때까지 공지를 미룬다'. 병동은 '교대 직후 바로 투약한다', 약제부는 '처방 확인 서명 뒤에 투약한다'.",
  "- '내 소관 아님'(not-mine) 답이 결정권 공백을 드러내면 owner를 검토한다.",
  "- 거절된 바꿔 말하기는 카드의 뜻이 서로 다르게 이해된다는 신호다(term 후보).",
].join("\n");

const GOAL = [
  "- 회의 목적과 참석자별 목적 이해 카드를 비교한다.",
  "- 참석자들이 목적을 서로 다르게 이해하거나, 회의 목적이 비어 있어 각자 다른 것을 목적으로 두면 goal 후보다(route clarify-goal).",
  "- 목적에 대한 이해가 같으면 빈 배열로 둔다.",
].join("\n");

export function comparePrompt(input: CompareInput): { system: string; user: string } {
  const people = input.participants.map((p) => ({
    participantId: p.id, 이름: p.name, 역할: p.roleLabel,
    카드: p.cards.map((c) => ({ cardId: c.id, kind: c.kind, text: c.text })),
  }));
  const blocks = [dataBlock("회의 목적", purposeLines(input.purpose))];
  if (input.scope === "agenda" && input.agenda) {
    blocks.push(dataBlock("안건", { agendaId: input.agenda.id, 질문: input.agenda.question, 배경: input.agenda.context }));
    blocks.push(dataBlock("참석자별 공유된 입장 카드", people));
    blocks.push(dataBlock("공개된 사례와 답", input.cases.map((c) => ({
      caseId: c.id, 상황: c.scenario, 질문: c.question,
      답: c.answers.map((a) => ({ answerId: a.id, participantId: a.participantId, stance: a.stance, 답: a.answer, 이유: a.reason, 근거카드: a.cardIds })),
    }))));
    blocks.push(dataBlock("거절된 바꿔 말하기", input.rejectedParaphrases.map((p) => ({
      대상카드: p.cardId, 쓴사람: p.authorId, 문장: p.text, 거절사유: p.reason,
    }))));
  } else {
    blocks.push(dataBlock("참석자별 목적 이해 카드", people));
  }
  return { system: systemPrompt([COMMON, input.scope === "agenda" ? AGENDA : GOAL].join("\n")), user: blocks.join("\n\n") };
}
