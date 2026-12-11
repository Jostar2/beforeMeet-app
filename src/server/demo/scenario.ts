// 혼자 체험 회의의 합성 시나리오. 이름·역할·회사·수치는 모두 지어낸 것이다(실명·실제 회사명 없음).
// 서버 코드와 함께 빌드에 들어가도록 TS 모듈로 둔다(e2e/ 아래 파일에 의존하지 않는다).
// 재생 결과(사례·갈린 지점·결정 초안)는 합성 참석자의 카드와 답만 인용한다. 방문자의 카드·답은 인용하지 않는다.
import type { CardKind, DivergenceCategory, DivergenceRoute, Reversibility } from "@/domain/types";

export interface DemoCardScript {
  /** 재생이 카드를 찾을 때 쓰는 이름. 합성 참석자는 카드를 고치지 않으므로 문장으로 찾는다. */
  key: string;
  /** 시나리오 안건 번호. null이면 목적 이해 카드(kind goal). */
  agenda: number | null;
  kind: CardKind;
  text: string;
}

export interface DemoPersona {
  name: string;
  roleLabel: string;
  cards: DemoCardScript[];
}

export interface DemoAnswerScript {
  stance: "answer" | "not-mine";
  answer: string;
  reason: string;
}

export interface DemoCaseScript {
  scenario: string;
  question: string;
  rationale: string;
  distinctGroups: number;
  /** 합성 참석자(번호)별 예상 답. 방문자는 넣지 않는다. */
  predicted: { synthetic: number; answer: string }[];
  /** 사례를 열면 합성 참석자가 내는 답. 순서는 synthetic 순서. */
  answers: DemoAnswerScript[];
}

export interface DemoDivergenceScript {
  category: DivergenceCategory;
  route: DivergenceRoute;
  summary: string;
  /** 관련 합성 참석자 번호 */
  participants: number[];
  /** 인용할 합성 참석자 카드(key) */
  cards: string[];
  /**
   * 공개된 대본 답을 인용할 합성 참석자 번호. answerCase 사례의 대본 답과 문장이 같은 답만 인용한다
   * (방문자가 열기 전에 사례 문장을 바꿔 합성 참석자가 카드 문장으로 대신 답한 경우나, 그 사례를 공개하지 않은 경우는 인용하지 않는다).
   */
  answersOf: number[];
  /** answersOf가 가리키는 안건 대본의 사례 번호 */
  answerCase: number;
  inform: { from: number; to: number[]; what: string } | null;
}

export interface DemoDecisionScript {
  statement: string;
  rationale: string;
  dissent: string | null;
  consequences: string | null;
  confirmation: string | null;
}

export interface DemoAgendaScript {
  question: string;
  context: string | null;
  reversibility: Reversibility;
  cases: DemoCaseScript[];
  divergences: DemoDivergenceScript[];
  decision: DemoDecisionScript;
}

export interface DemoScenario {
  id: string;
  meeting: { title: string; goal: string; nonGoals: string; successCriteria: string };
  /** 방문자: 여는 사람이자 모든 안건의 결정권자. 카드는 제출 전 초안으로 미리 채운다(고칠 수 있다). */
  visitor: { name: string; roleLabel: string; cards: DemoCardScript[] };
  /** 합성 참석자. 만들 때 카드를 쓰고 제출까지 마친다. */
  synthetic: DemoPersona[];
  agenda: DemoAgendaScript[];
  /** 목적 비교(run-comparison agendaId null)의 재생 결과. */
  goalDivergences: DemoDivergenceScript[];
}

export const PAYMENT_DELAY_SCENARIO: DemoScenario = {
  id: "payment-delay-v1",
  meeting: {
    // 가운뎃점을 쓰지 않는다: 좁은 화면에서 줄이 "·실패"로 시작한다(keep-all이어도 문장부호 앞은 끊길 수 있다).
    title: "[체험 예시] 결제 지연과 실패 화면 사전 조율",
    goal: "결제 응답이 늦거나 실패했을 때 사용자에게 보이는 화면과 다시 결제 동작을 출시 전에 하나로 맞춘다.",
    nonGoals: "결제사 교체와 수수료 정책은 다루지 않는다.",
    successCriteria: "같은 결제 지연 상황에서 기획·디자인·백엔드·CS가 같은 화면과 같은 다시 결제 동작을 기대한다.",
  },
  visitor: {
    name: "체험자",
    roleLabel: "기획(PM)",
    cards: [
      { key: "visitor.goal", agenda: null, kind: "goal", text: "결제가 늦을 때 보여 줄 화면과 다시 결제 규칙을 출시 전에 하나로 정하는 자리다." },
      { key: "visitor.priority", agenda: 0, kind: "priority", text: "출시 일정이 빠듯하니 AI 초안으로 정리한 기존 10초 '결제 실패'·재결제 화면 방식을 크게 바꾸지 않고 싶다." },
    ],
  },
  synthetic: [
    {
      name: "나래",
      roleLabel: "디자인",
      cards: [
        { key: "design.goal", agenda: null, kind: "goal", text: "결제가 늦을 때 사용자가 같은 결제를 두 번 누르지 않게 화면을 맞추는 자리다." },
        { key: "design.screen", agenda: 0, kind: "requirement", text: "10초가 지나면 '결제 확인 중' 화면으로 바꾸고, 결과가 나올 때까지 다시 결제 버튼을 숨긴다." },
      ],
    },
    {
      name: "다온",
      roleLabel: "백엔드",
      cards: [
        { key: "backend.goal", agenda: null, kind: "goal", text: "결제 응답이 늦을 때 서버의 결제 상태와 화면의 상태를 하나로 맞추는 자리다." },
        { key: "backend.limit", agenda: 0, kind: "constraint", text: "결제사 승인 응답은 최대 30초까지 늦게 올 수 있다. 같은 주문 키로 다시 요청하면 서버가 중복 승인을 막는다." },
        { key: "backend.priority", agenda: 0, kind: "priority", text: "중복 승인을 막는 것이 화면을 빨리 바꾸는 것보다 먼저다. 10초에 실패로 끊으면 실제로 승인된 결제를 실패로 보여 주게 된다." },
      ],
    },
    {
      name: "라온",
      roleLabel: "CS 운영",
      cards: [
        { key: "cs.goal", agenda: null, kind: "goal", text: "'실패로 떴는데 돈이 빠져나갔다'는 문의를 줄이는 자리다." },
        { key: "cs.wording", agenda: 0, kind: "requirement", text: "결제 결과가 확정되지 않았으면 '실패'라고 쓰지 말고, 확인되는 대로 알림을 보낸다고 안내한다." },
        { key: "cs.volume", agenda: 0, kind: "constraint", text: "지난달 결제 문의 중 가장 많은 유형이 '실패 화면을 보고 다시 결제했더니 두 번 청구됐다'였다." },
      ],
    },
  ],
  agenda: [
    {
      question: "결제 승인 응답이 10초 안에 오지 않으면 사용자에게 무엇을 보여 주고, 다시 결제는 어떻게 하나?",
      context: "지금 앱은 10초가 지나면 '결제 실패' 화면과 다시 결제 버튼을 보여 준다. 최근 이 화면을 본 뒤 다시 결제해 두 번 청구됐다는 문의가 반복됐다.",
      reversibility: "two-way",
      cases: [
        {
          scenario: "사용자가 결제 버튼을 누르고 12초가 지났다. 결제사 응답은 아직 오지 않았고, 실제로는 20초 뒤에 승인된다.",
          question: "12초 시점에 사용자 화면에는 무엇이 보여야 하고, 다시 결제 버튼을 누를 수 있어야 하나?",
          rationale: "10초에 실패로 보여 주는 지금 기준과 응답이 30초까지 늦을 수 있다는 제약이 이 순간 서로 다른 화면을 만든다.",
          distinctGroups: 3,
          predicted: [
            { synthetic: 0, answer: "'결제 확인 중' 화면을 보이고 다시 결제 버튼은 숨긴다." },
            { synthetic: 1, answer: "실패로 끊지 않고 결과를 기다리며, 다시 결제가 눌려도 같은 주문 키로 보내 중복 승인을 막는다." },
            { synthetic: 2, answer: "'실패'라는 말 대신 결과를 확인해 알려 준다는 안내를 보인다." },
          ],
          answers: [
            { stance: "answer", answer: "결제 확인 중 화면을 띄우고 다시 결제 버튼은 결과가 나올 때까지 감춘다.", reason: "버튼이 보이면 사용자는 실패로 읽고 한 번 더 누른다. 확인 중이라는 것만 분명히 보이면 된다." },
            { stance: "answer", answer: "실패로 끊지 않고 30초까지 승인 결과를 기다린다. 그동안 다시 결제 요청이 와도 같은 주문 키로만 처리한다.", reason: "결제사 응답이 30초까지 늦을 수 있어서, 10초에 끊으면 이미 승인된 결제를 실패로 보여 주게 된다." },
            { stance: "answer", answer: "'실패' 대신 '결제 결과를 확인하고 있어요. 확인되면 바로 알려 드릴게요'라고 안내한다.", reason: "실패 화면을 보고 다시 결제해 두 번 청구됐다는 문의가 가장 많다." },
          ],
        },
        {
          scenario: "결제사는 '실패'를 돌려줬는데 사용자의 카드사 문자는 '승인'으로 왔다. 사용자가 앱에서 같은 상품을 다시 결제하려 한다.",
          question: "이 사용자에게 다시 결제를 허용하나, 막나? 무엇을 안내하나?",
          rationale: "결제사 응답과 실제 청구가 어긋나는 드문 경우다. 세 역할 모두 다시 결제를 권하지 않을 가능성이 높아 판별력이 낮을 수 있다.",
          distinctGroups: 1,
          predicted: [
            { synthetic: 0, answer: "다시 결제 버튼 대신 '결제 상태 확인 중' 안내를 보인다." },
            { synthetic: 1, answer: "결제사 조회로 상태를 다시 확인하기 전에는 다시 결제를 받지 않는다." },
            { synthetic: 2, answer: "다시 결제를 권하지 않고 확인 결과를 알려 준다고 안내한다." },
          ],
          answers: [
            { stance: "answer", answer: "다시 결제 대신 '결제 상태를 확인하고 있어요' 배너를 보인다.", reason: "같은 상품을 두 번 결제하게 두면 안 된다." },
            { stance: "answer", answer: "결제사 서버 조회로 다시 확인하기 전에는 같은 주문의 결제 요청을 막는다.", reason: "결제사 응답과 카드사 승인이 어긋나는 경우는 조회로만 가릴 수 있다." },
            { stance: "answer", answer: "다시 결제를 권하지 않고, 확인 결과를 24시간 안에 알려 드린다고 안내한다.", reason: "이중 청구 환불은 처리에 며칠이 걸려 문의가 더 길어진다." },
          ],
        },
      ],
      divergences: [
        {
          category: "constraint",
          route: "inform",
          summary: "결제사 응답이 최대 30초까지 늦을 수 있다는 백엔드 제약이 디자인·CS의 화면·안내 기준에 들어가 있지 않다. 이 제약을 모르면 10초 시점에 '실패'로 보이는 문제가 반복된다.",
          participants: [1, 2],
          cards: ["backend.limit"],
          answersOf: [1, 2],
          answerCase: 0,
          inform: { from: 1, to: [0, 2], what: "결제사 승인 응답은 최대 30초까지 늦게 올 수 있고, 같은 주문 키로 다시 요청하면 서버가 중복 승인을 막는다." },
        },
        {
          category: "priority",
          route: "decide",
          summary: "응답을 기다리는 동안 다시 결제 버튼을 숨길지(디자인), 같은 주문 키로 다시 결제를 받아 줄지(백엔드)가 갈린다. 제약을 모두 알아도 사용자 혼란을 줄이는 것과 결제 흐름을 단순하게 두는 것 중 무엇을 먼저 둘지에 따라 답이 다르다.",
          participants: [0, 1],
          cards: ["design.screen", "backend.priority"],
          answersOf: [0, 1],
          answerCase: 0,
          inform: null,
        },
        {
          category: "term",
          route: "inform",
          summary: "'결제 실패'를 백엔드는 결제사가 거절을 돌려준 상태로, CS는 돈이 빠져나가지 않았다고 확인된 상태로 쓴다. 같은 말이 서로 다른 상태를 가리킨다.",
          participants: [1, 2],
          cards: ["cs.wording"],
          answersOf: [1, 2],
          answerCase: 0,
          inform: { from: 2, to: [0, 1], what: "'결제 실패'는 돈이 빠져나가지 않았다고 확인된 상태에만 쓰고, 그 전에는 '확인 중'으로 쓴다." },
        },
      ],
      decision: {
        statement: "결제 응답이 10초를 넘으면 '결제 확인 중' 화면으로 바꾸고 다시 결제 버튼을 숨긴다. 승인 결과는 30초까지 기다리고, 그때까지 없으면 확인되는 대로 알려 드린다고 안내한 뒤 결과를 알림으로 보낸다. 다시 결제 요청은 같은 주문 키로만 받는다.",
        // 이유는 결정 항목(우선순위 갈림)이 언제나 인용하는 합성 카드 두 장(design.screen, backend.priority)의 내용만 쓴다.
        // 사례 답에만 있는 말은 쓰지 않는다(방문자가 그 사례를 열지 않았거나 문장을 바꿨을 수 있다).
        rationale: "디자인은 10초가 지나면 '결제 확인 중' 화면으로 바꾸고 결과가 나올 때까지 다시 결제 버튼을 숨기자고 했고, 백엔드는 10초에 실패로 끊으면 실제로 승인된 결제를 실패로 보여 주게 되므로 중복 승인을 막는 것이 먼저라고 했다. 두 입장 모두 10초에 '결제 실패'를 보여 주는 지금 화면을 바꾸는 쪽이다.",
        dissent: "실제로 실패한 결제도 최대 30초를 기다린 뒤에야 다시 결제할 수 있다. 확인 중 화면이 길어지면 이탈이 늘 수 있다.",
        consequences: "실제로 실패한 결제의 재시도가 늦어진다. 확인 중 화면과 결과 알림 문구를 새로 만들어야 한다.",
        confirmation: "출시 뒤 2주 동안 이중 청구 문의 수와 확인 중 화면 이탈률을 확인하고, 이 결정 노트를 팀과 다음 AI 작업의 기준선으로 삼는다.",
      },
    },
  ],
  goalDivergences: [],
};

const SCENARIOS: Record<string, DemoScenario> = { [PAYMENT_DELAY_SCENARIO.id]: PAYMENT_DELAY_SCENARIO };

export const DEFAULT_DEMO_SCENARIO = PAYMENT_DELAY_SCENARIO;

export function getDemoScenario(id: string): DemoScenario | null {
  return SCENARIOS[id] ?? null;
}

/** 카드 key → 합성 참석자 번호와 카드 대본. */
export function syntheticCardByKey(scenario: DemoScenario, key: string): { synthetic: number; card: DemoCardScript } | null {
  for (let i = 0; i < scenario.synthetic.length; i++) {
    const card = scenario.synthetic[i].cards.find((c) => c.key === key);
    if (card) return { synthetic: i, card };
  }
  return null;
}

/** 대본과 문구가 다른 사례(방문자가 열기 전에 고친 사례)에 합성 참석자가 내는 답의 이유. */
export const FALLBACK_ANSWER_REASON = "미리 준비한 예시 답이 없는 사례라, 이 예시 참석자의 입장 카드를 그대로 답으로 냈습니다.";
