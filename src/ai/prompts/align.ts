// 정렬 프롬프트. 바꾸면 버전을 올리고 평가를 다시 돌린다.
import type { AlignInput } from "../stages/align";
import { OUTPUT_LIMITS } from "../schemas";
import { dataBlock, purposeLines, systemPrompt } from "./common";

export const ALIGN_PROMPT_VERSION = "align-v1";

const COMMON = [
  "이번 단계: 한 안건에 대한 참석자 답변을 세 덩어리(agreed/share/decide)로 정렬하기.",
  `- 항목은 ${OUTPUT_LIMITS.alignments}개 이하. 한 항목에는 한 갈림만 담는다. 서로 다른 갈림을 한 행에 묶지 않는다.`,
  `- 각 항목: bucket, category, summary(무엇이 어떻게 다른지 또는 같은지 한두 문장, ${OUTPUT_LIMITS.textChars}자 이하, 누가 옳은지 판정하지 않음), participantIds(관련 참석자), citationIds(근거로 삼은 입력의 답변 id, 1~${OUTPUT_LIMITS.ids}개), route, inform.`,
  "- citationIds에는 입력에 실제 있는 답변 id만 넣는다. 입력에 없는 id는 버려진다.",
  "- participantIds에는 citationIds에 자기 답변이 있는 사람만 넣는다. 근거가 없는 사람은 버려진다.",
  "- summary는 입력 답변을 근거로만 쓴다. 입력에 없는 사실·배경·전망·숫자를 만들지 않는다. 답변에서 읽히지 않는 원인이나 결과를 추측해 덧붙이지 않는다.",
  "- 제출하지 않은 참석자에 대해서는 아무것도 쓰지 않는다. 그들이 무엇을 생각할지 추측해 채우지 않는다.",
  "- 넣을 것이 없는 덩어리는 항목을 만들지 않는다. 개수를 채우려고 억지로 만들지 않는다. 정렬할 것이 없으면 빈 배열.",
  "- 같은 갈림을 두 번 내지 않는다.",
].join("\n");

const BUCKETS = [
  "세 덩어리:",
  "- agreed: 두 사람 이상의 답변이 사실상 같다. route와 inform은 둘 다 null이다. participantIds는 2명 이상이다.",
  "- share: 한쪽만 모르는 제약이 있어서, 정보가 오가면 풀린다. route는 inform이고 inform에 fromId(아는 사람), toIds(모르는 사람들), what(무엇을 알리면 풀리는지)을 채운다. fromId는 그 항목의 근거(자기 답변)가 있어야 한다. category는 보통 constraint.",
  "- decide: 정보를 다 알아도 우선순위가 갈린다. route는 decide 또는 clarify-goal이고 inform은 null이다.",
  "- share로도 decide로도 읽히면 decide로 둔다. 정보를 알려 주는 것만으로는 풀리지 않는 것이 decide다.",
].join("\n");

const AGREED = [
  "agreed 판정은 보수적으로 한다. 잘못 agreed로 묶는 비용이 잘못 나누는 비용보다 훨씬 크다.",
  "- agreed로 묶이면 회의에서 그 지점이 다시 꺼내지지 않고, 그 위에 결정이 선다. 잘못 나눠 둔 것은 회의에서 1분이면 합쳐진다. 그래서 확신이 없으면 agreed로 올리지 않는다.",
  "- 표현이 비슷하다는 것만으로 묶지 않는다. 쓰는 말이 달라도 같은 얘기일 수 있고, 같은 단어를 써도 전제가 다를 수 있다.",
  "- 전제가 다르면 agreed가 아니다. 조건, 기간, 범위, 책임 소재가 다르면 share나 decide로 본다.",
  "- 스스로 물어라: '두 사람이 같은 상황에서 같은 행동을 할까?' 답이 '아마'거나 '조건에 따라'면 agreed가 아니다. '그렇다'고 확신할 때만 agreed로 쓴다.",
  "- 같은 결론을 말해도 이유가 다르면 갈린 것이다(term 후보). 나중에 조건이 바뀌면 행동이 갈라진다.",
  "- 한 사람만 낸 답은 agreed가 아니다.",
].join("\n");

const ROUTE = [
  "분류·경로:",
  "- category는 기존 분류(term/constraint/priority/goal/owner)를 그대로 쓴다.",
  "- route 기본: constraint → inform, priority → decide, term은 각자의 뜻을 확인하면 풀리면 inform이고 하나로 정해야 하면 decide, goal → clarify-goal, owner → decide.",
  "- bucket과 route는 어긋나면 안 된다. share의 route는 inform뿐이고, decide의 route는 decide 또는 clarify-goal이다.",
].join("\n");

const OWNER = [
  "결정권자:",
  "- 결정권자가 \"(없음)\"이면 그 사실을 별도 항목으로 만든다. bucket은 decide, category는 owner, route는 decide, inform은 null. 누가 정할지 정해지지 않았다는 것 자체가 이 안건의 갈림이다. 참석자들이 서로 다른 것을 결정하려 하거나 '내 소관 아님'에 해당하는 답을 냈다면 특히 그렇다.",
  "- 결정권자가 있으면 owner 항목을 만들지 않는다.",
].join("\n");

const COVERAGE = [
  "coverageNote:",
  `- 제출하지 않은 참석자가 있으면 정렬이 부분적인 이유를 한 문장으로 쓴다(무엇을 기준으로 정렬했는지, ${OUTPUT_LIMITS.textChars}자 이하).`,
  "- 제출하지 않은 참석자가 없으면 null.",
  "- coverageNote는 항목마다가 아니라 결과 전체에 한 번 붙는 문장이다.",
].join("\n");

export function alignPrompt(input: AlignInput): { system: string; user: string } {
  const people = input.participants.map((p) => ({
    participantId: p.id, 이름: p.name, 역할: p.roleLabel,
    답변: p.statements.map((s) => ({ id: s.id, 종류: s.kind, text: s.text })),
  }));
  const blocks = [
    dataBlock("회의 목적", purposeLines(input.purpose)),
    dataBlock("안건", { agendaId: input.agenda.id, 질문: input.agenda.question, 배경: input.agenda.context }),
    dataBlock("결정권자", input.owner === null ? "(없음)" : { id: input.owner.id, 이름: input.owner.name }),
    dataBlock("제출한 참석자의 답변", people),
    dataBlock("미제출자", input.missing.length === 0 ? "(없음)" : input.missing.map((m) => m.name)),
  ];
  return {
    system: systemPrompt([COMMON, BUCKETS, AGREED, ROUTE, OWNER, COVERAGE].join("\n\n")),
    user: blocks.join("\n\n"),
  };
}
