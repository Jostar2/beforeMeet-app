// 체험 회의 전용 재생 전송. 실제 AI를 부르지 않고 합성 시나리오에 미리 써 둔 결과를 돌려준다.
// 고르는 곳은 jobs.ts transportForRun 한 곳뿐이며, 체험 표식이 있는 회의의 실행에만 쓴다.
// 결과는 모델 출력과 같은 형태라 실제 경로와 똑같이 zod 검증·근거 검증(src/ai/stages/*)·저장을 거친다.
// 인용(카드·답 id)은 합성 참석자의 것만 단계 입력에서 찾아 넣는다. 방문자의 카드·답 id에는 기대지 않는다.
import type { Id } from "@/domain/types";
import { DEMO_NOT_PREPARED_MESSAGE, DEMO_UNSUPPORTED_MESSAGE, type DemoMarker } from "@/server/demo/marker";
import { getDemoScenario, syntheticCardByKey, type DemoAgendaScript, type DemoDivergenceScript, type DemoScenario } from "@/server/demo/scenario";
import { AiCallError, type AiCallRequest, type AiCallResult, type AiTransport } from "./transport";
import type { CasesInput } from "./stages/cases";
import type { CompareInput } from "./stages/compare";
import type { DecisionDraftInput } from "./stages/decision-draft";

/** 재생한 실행의 모델 이름(aiRuns.model, ai.succeeded 이벤트). 화면이 실제 모델과 구분한다. */
export const DEMO_REPLAY_MODEL = "demo-replay";

/** 재생할 수 없을 때의 안내. 앱이 만든 문장이라 kind "app"으로 화면에 그대로 보인다(src/ai/failure.ts). */
const fail = (message: string) => new AiCallError(message, "app");

export class DemoReplayTransport implements AiTransport {
  /** 처리량 계량에 넣지 않는다(jobs.ts execute). */
  readonly unmetered = true;

  constructor(private readonly marker: DemoMarker | null) {}

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    if (!this.marker) throw fail("체험 회의 정보를 읽지 못해 예시 결과를 재생하지 못했습니다.");
    const scenario = getDemoScenario(this.marker.scenarioId);
    if (!scenario) throw fail("체험 회의의 예시 시나리오를 찾지 못했습니다.");
    let output: unknown;
    switch (req.schemaName) {
      case "cases":
        output = replayCases(scenario, this.marker, req.input as CasesInput);
        break;
      case "compare":
        output = replayCompare(scenario, this.marker, req.input as CompareInput);
        break;
      case "decision-draft":
        output = replayDecisionDraft(scenario, this.marker, req.input as DecisionDraftInput);
        break;
      default:
        throw fail(DEMO_UNSUPPORTED_MESSAGE);
    }
    return { output, usage: null, model: DEMO_REPLAY_MODEL };
  }
}

function agendaScript(scenario: DemoScenario, marker: DemoMarker, agendaId: Id): DemoAgendaScript {
  const index = marker.agendaIds.indexOf(agendaId);
  const script = index >= 0 ? scenario.agenda[index] : undefined;
  if (!script) throw fail(DEMO_NOT_PREPARED_MESSAGE);
  return script;
}

export function replayCases(scenario: DemoScenario, marker: DemoMarker, input: CasesInput) {
  const script = agendaScript(scenario, marker, input.agenda.id);
  const cardsOf = new Map(input.participants.map((p) => [p.id, p.cards.map((c) => c.id)]));
  return {
    cases: script.cases.map((c) => ({
      scenario: c.scenario,
      question: c.question,
      rationale: c.rationale,
      predicted: c.predicted.flatMap((p) => {
        const participantId = marker.syntheticParticipantIds[p.synthetic];
        const cardIds = participantId ? (cardsOf.get(participantId) ?? []).slice(0, 3) : [];
        return participantId && cardIds.length > 0 ? [{ participantId, answer: p.answer, cardIds }] : [];
      }),
      distinctGroups: c.distinctGroups,
    })),
  };
}

export function replayCompare(scenario: DemoScenario, marker: DemoMarker, input: CompareInput) {
  if (input.scope === "goal" || input.agenda === null) {
    return { divergences: scenario.goalDivergences.map((d) => resolveDivergence(scenario, marker, input, d)) };
  }
  const script = agendaScript(scenario, marker, input.agenda.id);
  return { divergences: script.divergences.map((d) => resolveDivergence(scenario, marker, input, d)) };
}

/**
 * 대본의 합성 참석자 번호·카드 key를 이 회의의 실제 id로 바꾼다. 입력에 없는 것은 넣지 않는다(근거 검증이 버린다).
 * 답은 대본 사례(answerCase)의 대본 답과 문장이 같은 공개 답만 인용한다. 그런 답이 없으면 카드만 인용한다.
 */
function resolveDivergence(scenario: DemoScenario, marker: DemoMarker, input: CompareInput, d: DemoDivergenceScript) {
  const synthetic = (n: number): Id | null => marker.syntheticParticipantIds[n] ?? null;
  const citationIds: Id[] = [];
  const caseIds: Id[] = [];
  for (const key of d.cards) {
    const found = syntheticCardByKey(scenario, key);
    const owner = found ? synthetic(found.synthetic) : null;
    const card = owner ? input.participants.find((p) => p.id === owner)?.cards.find((c) => c.text === found!.card.text) : undefined;
    if (card) citationIds.push(card.id);
  }
  const agendaIndex = input.agenda ? marker.agendaIds.indexOf(input.agenda.id) : -1;
  const scriptedCase = agendaIndex >= 0 ? scenario.agenda[agendaIndex]?.cases[d.answerCase] : undefined;
  for (const n of d.answersOf) {
    const owner = synthetic(n);
    const scripted = scriptedCase?.answers[n];
    if (!owner || !scripted) continue;
    for (const c of input.cases) {
      const answer = c.answers.find((a) => a.participantId === owner && a.stance === scripted.stance && a.answer === scripted.answer);
      if (!answer) continue;
      citationIds.push(answer.id);
      if (!caseIds.includes(c.id)) caseIds.push(c.id);
      break;
    }
  }
  const ids = (ns: number[]) => ns.map(synthetic).filter((id): id is Id => id !== null);
  return {
    category: d.category,
    summary: d.summary,
    participantIds: ids(d.participants),
    citationIds,
    caseIds,
    route: d.route,
    inform: d.inform && synthetic(d.inform.from) ? { fromId: synthetic(d.inform.from)!, toIds: ids(d.inform.to), what: d.inform.what } : null,
  };
}

export const DEMO_DECISION_NOT_PREPARED_MESSAGE =
  "체험 회의의 예시 결정 초안은 미리 준비한 결정 항목(갈린 지점)이 있을 때만 재생합니다. 결정을 직접 써 주세요.";

/**
 * 대본 결정은 대본의 결정 항목(route decide)이 인용하는 합성 카드를 입력의 결정 항목이 모두 인용할 때만 낸다.
 * 방문자가 그 항목을 기각하고 다른 항목을 결정 항목으로 바꿔 고른 경우처럼 대본과 다른 입력에는 대본 결정을 붙이지 않는다.
 */
export function replayDecisionDraft(scenario: DemoScenario, marker: DemoMarker, input: DecisionDraftInput) {
  const script = agendaScript(scenario, marker, input.agenda.id);
  const cardId = (key: string): Id | null => {
    const found = syntheticCardByKey(scenario, key);
    const owner = found ? marker.syntheticParticipantIds[found.synthetic] : undefined;
    return input.cards.find((c) => c.participantId === owner && c.text === found?.card.text)?.id ?? null;
  };
  const prepared = script.divergences.filter((d) => d.route === "decide").some((d) => {
    const ids = d.cards.map(cardId);
    return ids.length > 0 && ids.every((id) => id !== null) && input.divergences.some((x) => ids.every((id) => x.citationIds.includes(id!)));
  });
  if (!prepared) throw fail(DEMO_DECISION_NOT_PREPARED_MESSAGE);
  return { ...script.decision };
}
