// --dry 전용 transport. 게이트웨이를 부르지 않는다. 제품 단계는 테스트용 고정 응답(FixtureTransport)을,
// 시뮬레이션 참석자·판정기는 입력에서 기계적으로 만든 응답을 쓴다. 품질 지표로 읽지 않는다(파이프라인 확인용).
import { resolve } from "node:path";
import { FixtureTransport, type AiCallRequest, type AiCallResult, type AiTransport } from "@/ai/transport";
import { SIM_SCHEMA_NAME, type SimInput, type SimOutput } from "./sim";
import { JUDGE_SCHEMA_NAME, type JudgeInput, type JudgeOutput } from "./judge";

export class DryTransport implements AiTransport {
  private readonly fixtures: FixtureTransport;

  constructor(fixtureDir: string = resolve("e2e/fixtures/ai")) {
    this.fixtures = new FixtureTransport(fixtureDir);
  }

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    if (req.schemaName === SIM_SCHEMA_NAME) return { output: drySim(req.input as SimInput), usage: null, model: "dry" };
    if (req.schemaName === JUDGE_SCHEMA_NAME) return { output: dryJudge(req.input as JudgeInput), usage: null, model: "dry" };
    return this.fixtures.callStructured(req);
  }
}

export function drySim(input: SimInput): SimOutput {
  return {
    answers: input.cases.map((c, i) => ({
      caseId: c.caseId,
      stance: "answer",
      basis: "evidence",
      answer: `[dry] ${input.me.role}: ${i % 2 === 0 ? "예" : "아니오"}`,
      reason: `[dry] ${input.me.role}의 기준`,
      cardIds: input.myCards.slice(0, 1).map((x) => x.cardId),
    })),
  };
}

export function dryJudge(input: JudgeInput): JudgeOutput {
  const first = input.candidates[0]?.key ?? null;
  return {
    planted: input.planted.map((p, i) => ({
      plantedId: p.id,
      candidateKey: i === 0 ? first : null,
      partial: false,
      missStage: i === 0 && first ? null : "unclear",
      reason: "[dry] 기계 판정",
    })),
    candidates: input.candidates.map((c, i) => ({
      candidateKey: c.key,
      verdict: i === 0 && input.planted.length > 0 ? "matched" : "extra-noise",
      plantedId: i === 0 ? (input.planted[0]?.id ?? null) : null,
      reason: "[dry] 기계 판정",
    })),
  };
}
