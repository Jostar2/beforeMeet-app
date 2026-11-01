// 사례 생성. 입력은 그 안건의 shared 카드와 shared 목적 카드뿐(권한 경계). 결과는 Case draft.
import type { Id, PredictedAnswer } from "@/domain/types";
import { notFound } from "@/domain/errors";
import type { StageSetting } from "@/domain/view-types";
import type { AiTransport } from "../transport";
import { SCHEMAS } from "../schemas";
import { casesPrompt } from "../prompts/cases";
import {
  callValidated, type AssertShared, type MeetingPurpose, type SharedAgenda, type SharedCard, type SharedSnapshot,
  type StageOptions, type StageResult,
} from "./shared";

export interface CasesInput {
  purpose: MeetingPurpose;
  agenda: SharedAgenda;
  /** 이 안건에 shared 카드가 있는 참석자. cards = 이 안건 카드, goalCards = 목적 이해 카드. */
  participants: { id: Id; name: string; roleLabel: string; cards: SharedCard[]; goalCards: SharedCard[] }[];
}
const casesInputIsShared: AssertShared<CasesInput> = true;
void casesInputIsShared;

export interface DraftCase {
  agendaId: Id;
  scenario: string;
  question: string;
  rationale: string;
  predicted: PredictedAnswer[];
  discriminating: boolean;
}

const card = (c: SharedCard): SharedCard => ({ id: c.id, kind: c.kind, text: c.text, revision: c.revision });

export function buildCasesInput(snapshot: SharedSnapshot, agendaId: Id): CasesInput {
  const agenda = snapshot.agenda.find((a) => a.id === agendaId);
  if (!agenda) throw notFound("안건");
  const participants = snapshot.participants
    .map((p) => ({
      id: p.id, name: p.name, roleLabel: p.roleLabel,
      cards: snapshot.cards.filter((c) => c.participantId === p.id && c.agendaId === agendaId).map(card),
      goalCards: snapshot.cards.filter((c) => c.participantId === p.id && c.agendaId === null && c.kind === "goal").map(card),
    }))
    .filter((p) => p.cards.length > 0);
  return { purpose: snapshot.purpose, agenda: { id: agenda.id, question: agenda.question, context: agenda.context }, participants };
}

export async function runCases(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  input: CasesInput,
  options: StageOptions = {},
): Promise<StageResult<DraftCase[]>> {
  const { value, usage, model } = await callValidated(transport, setting, casesPrompt(input), SCHEMAS.cases, input, options);
  // 참석자마다 인용할 수 있는 카드는 그 사람의 카드뿐이다.
  const cardsOf = new Map(input.participants.map((p) => [p.id, new Set([...p.cards, ...p.goalCards].map((c) => c.id))]));
  let dropped = 0;
  const output: DraftCase[] = [];
  for (const c of value.cases) {
    const predicted: PredictedAnswer[] = [];
    for (const p of c.predicted) {
      const own = cardsOf.get(p.participantId);
      if (!own || predicted.some((x) => x.participantId === p.participantId)) {
        dropped++; // 입력에 없는 참석자, 같은 참석자 중복
        continue;
      }
      const cardIds = [...new Set(p.cardIds)].filter((id) => own.has(id));
      dropped += p.cardIds.length - cardIds.length;
      if (cardIds.length === 0) {
        dropped++; // 근거 카드가 하나도 없는 예상 답은 버린다
        continue;
      }
      predicted.push({ participantId: p.participantId, answer: p.answer, cardIds });
    }
    if (predicted.length === 0) {
      dropped++; // 근거가 남지 않은 사례
      continue;
    }
    // 모델이 센 답 묶음 수를 쓰되, 남은 예상 답 수보다 클 수는 없다.
    const groups = Math.min(c.distinctGroups, predicted.length);
    output.push({ agendaId: input.agenda.id, scenario: c.scenario, question: c.question, rationale: c.rationale, predicted, discriminating: groups >= 2 });
  }
  return { output, dropped, usage, model };
}
