// 갈린 지점 비교. 입력은 공개된 사례·답, shared 카드, 거절된 바꿔 말하기뿐(권한 경계). 결과는 Divergence candidate.
import type { DivergenceCategory, DivergenceRoute, Id, InformSpec, Ref } from "@/domain/types";
import { notFound } from "@/domain/errors";
import type { StageSetting } from "@/domain/view-types";
import type { AiTransport } from "../transport";
import { SCHEMAS } from "../schemas";
import { comparePrompt } from "../prompts/compare";
import {
  callValidated, type AssertShared, type MeetingPurpose, type SharedAgenda, type SharedCard, type SharedSnapshot,
  type StageOptions, type StageResult,
} from "./shared";

export interface CompareInput {
  scope: "agenda" | "goal";
  purpose: MeetingPurpose;
  agenda: SharedAgenda | null; // scope "goal"이면 null
  /** scope "agenda": 그 안건 카드, "goal": 목적 이해 카드. */
  participants: { id: Id; name: string; roleLabel: string; cards: SharedCard[] }[];
  cases: {
    id: Id; scenario: string; question: string;
    answers: { id: Id; participantId: Id; stance: "answer" | "not-mine"; answer: string; reason: string; cardIds: Id[]; revision: number }[];
  }[];
  rejectedParaphrases: { id: Id; cardId: Id; authorId: Id; text: string; reason: string | null }[];
}
const compareInputIsShared: AssertShared<CompareInput> = true;
void compareInputIsShared;

export interface DivergenceCandidate {
  agendaId: Id | null;
  caseIds: Id[];
  category: DivergenceCategory;
  summary: string;
  participantIds: Id[];
  citations: Ref[];
  route: DivergenceRoute;
  inform: InformSpec | null;
}

const card = (c: SharedCard): SharedCard => ({ id: c.id, kind: c.kind, text: c.text, revision: c.revision });

/** agendaId가 null이면 회의 목적 비교. */
export function buildCompareInput(snapshot: SharedSnapshot, agendaId: Id | null): CompareInput {
  if (agendaId === null) {
    const participants = snapshot.participants
      .map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel, cards: snapshot.cards.filter((c) => c.participantId === p.id && c.agendaId === null && c.kind === "goal").map(card) }))
      .filter((p) => p.cards.length > 0);
    return { scope: "goal", purpose: snapshot.purpose, agenda: null, participants, cases: [], rejectedParaphrases: [] };
  }
  const agenda = snapshot.agenda.find((a) => a.id === agendaId);
  if (!agenda) throw notFound("안건");
  const agendaCards = snapshot.cards.filter((c) => c.agendaId === agendaId);
  const cardIds = new Set(agendaCards.map((c) => c.id));
  const cases = snapshot.cases
    .filter((c) => c.agendaId === agendaId)
    .map((c) => ({
      id: c.id, scenario: c.scenario, question: c.question,
      answers: snapshot.answers.filter((a) => a.caseId === c.id).map((a) => ({
        id: a.id, participantId: a.participantId, stance: a.stance, answer: a.answer, reason: a.reason,
        cardIds: a.cardIds.filter((id) => cardIds.has(id)), revision: a.revision,
      })),
    }));
  const rejectedParaphrases = snapshot.rejectedParaphrases
    .filter((p) => cardIds.has(p.cardId))
    .map((p) => ({ id: p.id, cardId: p.cardId, authorId: p.authorId, text: p.text, reason: p.reason }));
  const involved = new Set<Id>([
    ...agendaCards.map((c) => c.participantId),
    ...cases.flatMap((c) => c.answers.map((a) => a.participantId)),
    ...rejectedParaphrases.map((p) => p.authorId),
  ]);
  const participants = snapshot.participants
    .filter((p) => involved.has(p.id))
    .map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel, cards: agendaCards.filter((c) => c.participantId === p.id).map(card) }));
  return {
    scope: "agenda", purpose: snapshot.purpose,
    agenda: { id: agenda.id, question: agenda.question, context: agenda.context },
    participants, cases, rejectedParaphrases,
  };
}

export async function runCompare(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  input: CompareInput,
  options: StageOptions = {},
): Promise<StageResult<DivergenceCandidate[]>> {
  const { value, usage, model } = await callValidated(transport, setting, comparePrompt(input), SCHEMAS.compare, input, options);
  // 인용할 수 있는 것: 입력에 있던 카드와 답. revision은 입력에 있던 현재 값으로 앱이 붙인다.
  const refs = new Map<Id, Ref>();
  for (const p of input.participants) for (const c of p.cards) refs.set(c.id, { type: "card", id: c.id, revision: c.revision });
  for (const c of input.cases) for (const a of c.answers) refs.set(a.id, { type: "answer", id: a.id, revision: a.revision });
  const people = new Set(input.participants.map((p) => p.id));
  const caseIds = new Set(input.cases.map((c) => c.id));
  let dropped = 0;
  const output: DivergenceCandidate[] = [];
  const keep = <T>(items: T[], ok: (x: T) => boolean): T[] => {
    const unique = [...new Set(items)];
    const kept = unique.filter(ok);
    dropped += items.length - kept.length;
    return kept;
  };
  for (const d of value.divergences) {
    const citations = keep(d.citationIds, (id) => refs.has(id)).map((id) => refs.get(id)!);
    const participantIds = keep(d.participantIds, (id) => people.has(id));
    const cases = keep(d.caseIds, (id) => caseIds.has(id));
    if (citations.length === 0 || participantIds.length === 0) {
      dropped++; // 근거 없는 AI 문장은 공유 산출물에 못 들어간다
      continue;
    }
    let inform: InformSpec | null = null;
    if (d.inform) {
      const toIds = [...new Set(d.inform.toIds)].filter((id) => people.has(id) && id !== d.inform!.fromId);
      if (people.has(d.inform.fromId) && toIds.length > 0) inform = { fromId: d.inform.fromId, toIds, what: d.inform.what };
      else dropped++;
    }
    output.push({
      agendaId: input.agenda?.id ?? null, caseIds: cases, category: d.category, summary: d.summary,
      participantIds, citations, route: d.route, inform,
    });
  }
  return { output, dropped, usage, model };
}
