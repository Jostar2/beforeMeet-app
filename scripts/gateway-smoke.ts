// 실험실 게이트웨이 수동 점검. 단계 기본 모델 4개에 합성 입력을 1번씩 보내 검증 통과·지연·비용을 출력한다.
// 사용: npx tsx scripts/gateway-smoke.ts   (비용이 든다. 실제 사람·회사 자료를 넣지 않는다. 키는 출력하지 않는다.)
import { LabGatewayTransport } from "@/ai/transport";
import { STAGE_DEFAULTS } from "@/ai/models";
import { runStage, type StageInput } from "@/ai/jobs";
import { buildExtractInput } from "@/ai/stages/extract";
import { DomainError } from "@/domain/errors";
import { gatewayBaseUrl, readApiKey } from "@/server/settings";

// 전부 지어낸 문장이다(가짜 안건: 결제 중 네트워크가 끊기면?).
const purpose = { goal: "결제 중 네트워크가 끊겼을 때 보여 줄 화면을 정한다", nonGoals: "결제사 교체", successCriteria: "역할별 조건이 모두 적힌 화면 규칙" };
const agenda = { id: "agd_s1", question: "결제 중 네트워크가 끊기면 무엇을 보여 줄까?", context: null };
const people = [
  { id: "par_s1", name: "가상 디자이너", roleLabel: "디자인" },
  { id: "par_s2", name: "가상 백엔드", roleLabel: "백엔드" },
];
const cards = {
  d: { id: "card_s1", kind: "requirement", text: "끊기면 바로 실패 화면과 재시도 버튼을 보여 준다", revision: 1 },
  b: { id: "card_s2", kind: "constraint", text: "서버가 결제 상태를 확인하기 전에는 재시도를 허용하지 않는다(이중 결제 위험)", revision: 2 },
  dg: { id: "card_s3", kind: "goal", text: "사용자가 결제가 됐는지 몰라 헤매지 않게 한다", revision: 1 },
  bg: { id: "card_s4", kind: "goal", text: "돈이 두 번 빠지는 일이 없게 한다", revision: 1 },
};

const inputs: StageInput[] = [
  {
    stage: "extract",
    input: buildExtractInput(purpose, [agenda], { participantId: "par_s2", roleLabel: "백엔드" }, [{
      id: "art_s1", name: "가상_결제메모.md", kind: "doc",
      content: ["# 가상 결제 메모", "", "결제 요청 뒤 응답이 없으면 상태 조회 API를 3번까지 부른다.", "상태가 확인되기 전 재시도는 이중 결제를 만든다.", "대기 화면은 최대 30초까지 둔다."].join("\n"),
    }]),
  },
  {
    stage: "cases",
    input: { purpose, agenda, participants: [{ ...people[0], cards: [cards.d], goalCards: [cards.dg] }, { ...people[1], cards: [cards.b], goalCards: [cards.bg] }] },
  },
  {
    stage: "compare",
    input: {
      scope: "agenda", purpose, agenda,
      participants: [{ ...people[0], cards: [cards.d] }, { ...people[1], cards: [cards.b] }],
      cases: [{ id: "case_s1", scenario: "지하철에서 결제 버튼을 누른 직후 신호가 끊겼고, 10초 뒤 다시 연결됐다.", question: "다시 연결되면 재시도 버튼을 바로 보여 줘도 되나요?", answers: [
        { id: "ans_s1", participantId: "par_s1", stance: "answer", answer: "예", reason: "사용자가 기다리지 않게", cardIds: ["card_s1"], revision: 1 },
        { id: "ans_s2", participantId: "par_s2", stance: "answer", answer: "아니오", reason: "상태 확인 전 재시도는 이중 결제", cardIds: ["card_s2"], revision: 1 },
      ] }],
      rejectedParaphrases: [{ id: "para_s1", cardId: "card_s2", authorId: "par_s1", text: "재시도 버튼을 늦게 보여 주자는 뜻", reason: "버튼 시점이 아니라 서버 확인이 조건이다" }],
    },
  },
  {
    stage: "decision-draft",
    input: {
      agenda: { ...agenda, ownerId: "par_s2" },
      divergences: [{ id: "div_s1", category: "constraint", route: "inform", summary: "디자인은 즉시 재시도, 백엔드는 상태 확인 뒤 재시도", participantIds: ["par_s1", "par_s2"], citationIds: ["card_s1", "card_s2", "ans_s1", "ans_s2"], inform: { fromId: "par_s2", toIds: ["par_s1"], what: "상태 확인 전 재시도는 이중 결제를 만든다" } }],
      participants: people,
      cards: [{ ...cards.d, participantId: "par_s1" }, { ...cards.b, participantId: "par_s2" }],
      answers: [
        { id: "ans_s1", participantId: "par_s1", stance: "answer", answer: "예", reason: "사용자가 기다리지 않게", revision: 1 },
        { id: "ans_s2", participantId: "par_s2", stance: "answer", answer: "아니오", reason: "상태 확인 전 재시도는 이중 결제", revision: 1 },
      ],
    },
  },
];

function count(si: StageInput["stage"], output: unknown): string {
  if (si === "decision-draft") return "결정 초안 1개";
  return `${Array.isArray(output) ? output.length : 0}개`;
}

async function main() {
  if (!readApiKey()) {
    console.error("키가 없습니다. LAB_API_KEY 또는 macOS 키체인(aitestbed-team-key)을 확인하세요.");
    process.exit(2);
  }
  console.log(`게이트웨이: ${gatewayBaseUrl()}`);
  const transport = new LabGatewayTransport();
  let failed = 0;
  for (const si of inputs) {
    const setting = STAGE_DEFAULTS[si.stage];
    const t0 = Date.now();
    try {
      const r = await runStage(transport, setting, si, { timeoutMs: 3 * 60 * 1000 });
      const s = ((Date.now() - t0) / 1000).toFixed(1);
      const cost = r.usage?.costUsd != null ? `$${r.usage.costUsd.toFixed(4)}` : "헤더 없음";
      console.log(`통과  ${si.stage.padEnd(15)} ${setting.model}/${setting.effort}  ${s}초  비용 ${cost}  토큰 ${r.usage?.inputTokens ?? "?"}→${r.usage?.outputTokens ?? "?"}  결과 ${count(si.stage, r.result.output)}  버린 근거 ${r.dropped}`);
    } catch (error) {
      failed++;
      const s = ((Date.now() - t0) / 1000).toFixed(1);
      const msg = error instanceof DomainError ? error.message : `${error instanceof Error ? error.name : "오류"}`;
      console.log(`실패  ${si.stage.padEnd(15)} ${setting.model}/${setting.effort}  ${s}초  ${msg}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

void main();
