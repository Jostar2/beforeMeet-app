// 사례 생성. 입력은 그 안건의 shared 카드와 shared 목적 카드뿐(권한 경계). 결과는 Case draft.
import type { z } from "zod";
import type { Id, PredictedAnswer } from "@/domain/types";
import { notFound } from "@/domain/errors";
import type { StageSetting } from "@/domain/view-types";
import type { AiTransport } from "../transport";
import { OUTPUT_LIMITS, SCHEMAS, cleanText } from "../schemas";
import { casesPrompt } from "../prompts/cases";
import {
  callValidated, type AssertShared, type MeetingPurpose, type SharedAgenda, type SharedCard, type SharedSnapshot,
  type StageOptions, type StageResult, normalizeText,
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

function groundCases(
  value: z.infer<typeof SCHEMAS.cases.zod>,
  input: CasesInput,
): { output: DraftCase[]; dropped: number } {
  // 참석자마다 인용할 수 있는 카드는 그 사람의 카드뿐이다.
  const cardsOf = new Map(input.participants.map((p) => [p.id, new Set([...p.cards, ...p.goalCards].map((c) => c.id))]));
  let dropped = Math.max(0, value.cases.length - OUTPUT_LIMITS.cases);
  const output: DraftCase[] = [];
  for (const c of value.cases.slice(0, OUTPUT_LIMITS.cases)) {
    const scenario = cleanText(c.scenario, OUTPUT_LIMITS.longChars);
    const question = cleanText(c.question, OUTPUT_LIMITS.questionChars);
    const rationale = cleanText(c.rationale, OUTPUT_LIMITS.textChars);
    if (scenario === null || question === null || rationale === null) {
      dropped++; // 빈 문장·너무 긴 문장
      continue;
    }
    const predicted: PredictedAnswer[] = [];
    dropped += Math.max(0, c.predicted.length - OUTPUT_LIMITS.predicted);
    for (const p of c.predicted.slice(0, OUTPUT_LIMITS.predicted)) {
      const own = cardsOf.get(p.participantId);
      const answer = cleanText(p.answer, OUTPUT_LIMITS.longChars);
      if (!own || answer === null || predicted.some((x) => x.participantId === p.participantId)) {
        dropped++; // 입력에 없는 참석자, 빈 답, 같은 참석자 중복
        continue;
      }
      const unique = [...new Set(p.cardIds)];
      const cardIds = unique.filter((id) => own.has(id)).slice(0, OUTPUT_LIMITS.cardIds);
      dropped += p.cardIds.length - cardIds.length;
      if (cardIds.length === 0) {
        dropped++; // 근거 카드가 하나도 없는 예상 답은 버린다
        continue;
      }
      predicted.push({ participantId: p.participantId, answer, cardIds });
    }
    if (predicted.length === 0) {
      dropped++; // 근거가 남지 않은 사례
      continue;
    }
    // 판별력: 남은 예상 답을 앱이 정규화해 센 서로 다른 답 수 ≥ 2, 그리고 모델이 센 묶음 수 ≥ 2.
    const distinctAnswers = new Set(predicted.map((p) => normalizeText(p.answer))).size;
    const discriminating = distinctAnswers >= 2 && c.distinctGroups >= 2;
    output.push({ agendaId: input.agenda.id, scenario, question, rationale, predicted, discriminating });
  }
  return { output, dropped };
}

export async function runCases(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  input: CasesInput,
  options: StageOptions = {},
): Promise<StageResult<DraftCase[]>> {
  let grounded: { output: DraftCase[]; dropped: number } = { output: [], dropped: 0 };
  const ownCardHints = input.participants
    .map((p) => `${p.id}:[${[...p.cards, ...p.goalCards].map((c) => c.id).slice(0, 6).join(",")}]`)
    .slice(0, 8)
    .join(", ");
  const { usage, model, calls } = await callValidated(
    transport,
    setting,
    casesPrompt(input),
    SCHEMAS.cases,
    input,
    options,
    (v) => {
      grounded = groundCases(v, input);
      if (v.cases.length > 0 && grounded.output.length === 0) {
        return [
          `생성한 사례 ${v.cases.length}건이 근거 검증에서 모두 탈락했습니다. predicted[].participantId와 cardIds에는 반드시 해당 참석자 본인의 카드 ID(${ownCardHints || "없음"})만 인용하세요.`,
        ];
      }
      return [];
    },
  );
  return { output: grounded.output, dropped: grounded.dropped, usage, model, calls };
}
