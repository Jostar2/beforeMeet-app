// 갈린 지점 비교. 입력은 공개된 사례·답, shared 카드, 거절된 바꿔 말하기뿐(권한 경계). 결과는 Divergence candidate.
import type { z } from "zod";
import type { DivergenceCategory, DivergenceRoute, Id, InformSpec, Ref } from "@/domain/types";
import { notFound } from "@/domain/errors";
import type { StageSetting } from "@/domain/view-types";
import type { AiTransport } from "../transport";
import { OUTPUT_LIMITS, SCHEMAS, cleanText } from "../schemas";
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

function groundCompare(
  value: z.infer<typeof SCHEMAS.compare.zod>,
  input: CompareInput,
): { output: DivergenceCandidate[]; dropped: number } {
  // 인용할 수 있는 것: 입력에 있던 카드와 답. revision은 입력에 있던 현재 값으로 앱이 붙인다.
  const refs = new Map<Id, Ref>();
  const authorOf = new Map<Id, Id>(); // 카드·답 id → 쓴 사람
  for (const p of input.participants) for (const c of p.cards) {
    refs.set(c.id, { type: "card", id: c.id, revision: c.revision });
    authorOf.set(c.id, p.id);
  }
  for (const c of input.cases) for (const a of c.answers) {
    refs.set(a.id, { type: "answer", id: a.id, revision: a.revision });
    authorOf.set(a.id, a.participantId);
  }
  const people = new Set(input.participants.map((p) => p.id));
  const caseIds = new Set(input.cases.map((c) => c.id));
  let dropped = Math.max(0, value.divergences.length - OUTPUT_LIMITS.divergences);
  const output: DivergenceCandidate[] = [];
  const keep = <T>(items: T[], ok: (x: T) => boolean, max: number): T[] => {
    const unique = [...new Set(items)];
    const kept = unique.filter(ok).slice(0, max);
    dropped += items.length - kept.length;
    return kept;
  };
  for (const d of value.divergences.slice(0, OUTPUT_LIMITS.divergences)) {
    const summary = cleanText(d.summary, OUTPUT_LIMITS.textChars);
    const citations = keep(d.citationIds, (id) => refs.has(id), OUTPUT_LIMITS.ids).map((id) => refs.get(id)!);
    // 관련 참석자는 이 항목이 인용한 카드·답을 쓴 사람이어야 한다(근거 없는 사람을 갈림에 넣지 않는다).
    const evidenced = new Set(citations.map((r) => authorOf.get(r.id)!));
    const participantIds = keep(d.participantIds, (id) => people.has(id) && evidenced.has(id), OUTPUT_LIMITS.ids);
    const cases = keep(d.caseIds, (id) => caseIds.has(id), OUTPUT_LIMITS.caseIds);
    if (summary === null || citations.length === 0 || participantIds.length === 0) {
      dropped++; // 빈 요지, 근거 없는 AI 문장은 공유 산출물에 못 들어간다
      continue;
    }
    let route = d.route;
    let inform: InformSpec | null = null;
    if (route === "inform") {
      // 알리는 사람도 이 항목에 자기 근거가 있어야 한다. 유효하지 않으면 결정 경로로 바꾼다.
      const what = d.inform ? cleanText(d.inform.what, OUTPUT_LIMITS.textChars) : null;
      const fromId = d.inform?.fromId ?? null;
      const toIds = d.inform ? [...new Set(d.inform.toIds)].filter((id) => people.has(id) && id !== fromId).slice(0, OUTPUT_LIMITS.ids) : [];
      if (fromId !== null && people.has(fromId) && evidenced.has(fromId) && toIds.length > 0 && what !== null) {
        inform = { fromId, toIds, what };
      } else {
        route = "decide";
        dropped++;
      }
    }
    output.push({
      agendaId: input.agenda?.id ?? null, caseIds: cases, category: d.category, summary,
      participantIds, citations, route, inform,
    });
  }
  return { output, dropped };
}

export async function runCompare(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  input: CompareInput,
  options: StageOptions = {},
): Promise<StageResult<DivergenceCandidate[]>> {
  let grounded: { output: DivergenceCandidate[]; dropped: number } = { output: [], dropped: 0 };
  const validIds = [
    ...input.participants.flatMap((p) => p.cards.map((c) => c.id)),
    ...input.cases.flatMap((c) => c.answers.map((a) => a.id)),
  ];
  const validParticipantIds = input.participants.map((p) => p.id);
  const { usage, model, calls } = await callValidated(
    transport,
    setting,
    comparePrompt(input),
    SCHEMAS.compare,
    input,
    options,
    (v) => {
      grounded = groundCompare(v, input);
      if (v.divergences.length > 0 && grounded.output.length === 0) {
        return [
          `생성한 갈린 지점 ${v.divergences.length}건이 근거 검증에서 모두 탈락했습니다. citationIds에는 입력에 실제 존재하는 카드·답 ID(${validIds.slice(0, 12).join(", ") || "없음"})만 넣고, participantIds에는 인용한 카드·답의 작성자 ID(${validParticipantIds.join(", ")})만 넣으세요.`,
        ];
      }
      return [];
    },
  );
  return { output: grounded.output, dropped: grounded.dropped, usage, model, calls };
}
