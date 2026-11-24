// 결정문 초안. 입력은 안건, accepted 갈린 지점, 그 인용 카드·답뿐(권한 경계). 결과는 Decision draft(origin ai-draft).
import type { Id } from "@/domain/types";
import { isContentDecision } from "@/domain/decision-basis";
import { notFound } from "@/domain/errors";
import type { StageSetting } from "@/domain/view-types";
import type { AiTransport } from "../transport";
import { SCHEMAS } from "../schemas";
import { decisionDraftPrompt } from "../prompts/decision-draft";
import {
  callValidated, type AssertShared, type SharedAgenda, type SharedSnapshot, type StageOptions, type StageResult,
} from "./shared";

export interface DecisionDraftInput {
  agenda: SharedAgenda & { ownerId: Id | null };
  divergences: { id: Id; category: string; route: string; summary: string; participantIds: Id[]; citationIds: Id[]; inform: { fromId: Id; toIds: Id[]; what: string } | null }[];
  /** 인용된 카드·답을 쓴 참석자. */
  participants: { id: Id; name: string; roleLabel: string }[];
  cards: { id: Id; participantId: Id; kind: string; text: string; revision: number }[];
  answers: { id: Id; participantId: Id; stance: "answer" | "not-mine"; answer: string; reason: string; revision: number }[];
}
const decisionDraftInputIsShared: AssertShared<DecisionDraftInput> = true;
void decisionDraftInputIsShared;

export interface DraftDecision {
  agendaId: Id;
  divergenceIds: Id[];
  statement: string;
  rationale: string;
  dissent: string | null;
  consequences: string | null;
  confirmation: string | null;
}

/**
 * 입력은 내용 결정 항목만(알림·목적 명확화·결정권자 유형은 제외). divergenceIds가 있으면 그 가운데서만 고른다.
 * 알림 항목까지 한 결정에 섞으면 하나의 문장이 여러 쟁점을 한꺼번에 확정하거나, 결정권자가 정해지지 않은 쟁점의 내용을 확정하게 된다.
 */
export function buildDecisionDraftInput(snapshot: SharedSnapshot, agendaId: Id, divergenceIds?: readonly Id[]): DecisionDraftInput {
  const agenda = snapshot.agenda.find((a) => a.id === agendaId);
  if (!agenda) throw notFound("안건");
  const decideAlns = (snapshot.alignments ?? [])
    .filter((a) => a.agendaId === agendaId && a.bucket === "decide")
    .map((a) => ({
      id: a.id,
      agendaId: a.agendaId,
      category: a.category,
      route: a.route ?? "decide",
      summary: a.summary,
      participantIds: a.participantIds,
      citations: a.citations,
      inform: a.inform,
    }));
  const pick = divergenceIds ? new Set(divergenceIds) : null;
  const divs = [...snapshot.divergences.filter((d) => d.agendaId === agendaId), ...decideAlns]
    .filter((d) => isContentDecision(d) && (pick === null || pick.has(d.id)));
  const cited = new Set(divs.flatMap((d) => d.citations.map((r) => `${r.type}:${r.id}`)));
  const cards = snapshot.cards
    .filter((c) => cited.has(`card:${c.id}`))
    .map((c) => ({ id: c.id, participantId: c.participantId, kind: c.kind, text: c.text, revision: c.revision }));
  const answers = snapshot.answers
    .filter((a) => cited.has(`answer:${a.id}`))
    .map((a) => ({ id: a.id, participantId: a.participantId, stance: a.stance, answer: a.answer, reason: a.reason, revision: a.revision }));
  const authors = new Set([...cards.map((c) => c.participantId), ...answers.map((a) => a.participantId)]);
  return {
    agenda: { id: agenda.id, question: agenda.question, context: agenda.context, ownerId: agenda.ownerId },
    divergences: divs.map((d) => ({
      id: d.id, category: d.category, route: d.route, summary: d.summary, participantIds: d.participantIds,
      // 입력에 실린 카드·답만 가리키게 한다(철회된 카드 등은 빠진다).
      citationIds: d.citations.filter((r) => cards.some((c) => c.id === r.id) || answers.some((a) => a.id === r.id)).map((r) => r.id),
      inform: d.inform,
    })),
    participants: snapshot.participants.filter((p) => authors.has(p.id)).map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel })),
    cards, answers,
  };
}

const nullIfBlank = (v: string | null) => (v && v.trim() ? v : null);

// 모델이 문장 안에 입력의 카드·답 id를 그대로 적는 일이 있다(근거 표시는 앱이 따로 붙인다). 사람이 읽는 본문에서는 뺀다.
const ID_TOKEN = "(?:card|ans|div|case|par|art|agd|cand)_[0-9a-z]{6,}";
const ID_GROUP = new RegExp(`\\s*[(（\\[]\\s*${ID_TOKEN}(?:\\s*[,，、;]\\s*${ID_TOKEN})*\\s*[)）\\]]`, "g");
const ID_BARE = new RegExp(`\\s*${ID_TOKEN}`, "g");
export function stripIdRefs(text: string): string {
  const cleaned = text.replace(ID_GROUP, "").replace(ID_BARE, "").replace(/[ \t]{2,}/g, " ").replace(/\s+([.,。])/g, "$1").trim();
  return cleaned.length > 0 ? cleaned : text.trim();
}
const cleanOrNull = (v: string | null) => { const t = nullIfBlank(v); return t === null ? null : stripIdRefs(t); };

export async function runDecisionDraft(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  input: DecisionDraftInput,
  options: StageOptions = {},
): Promise<StageResult<DraftDecision>> {
  const { value, usage, model, calls } = await callValidated(transport, setting, decisionDraftPrompt(input), SCHEMAS["decision-draft"], input, options);
  // 모델은 id를 고르지 않는다. 초안이 다루는 갈린 지점은 입력 전체다.
  return {
    output: {
      agendaId: input.agenda.id,
      divergenceIds: input.divergences.map((d) => d.id),
      statement: stripIdRefs(value.statement),
      rationale: stripIdRefs(value.rationale),
      dissent: cleanOrNull(value.dissent),
      consequences: cleanOrNull(value.consequences),
      confirmation: cleanOrNull(value.confirmation),
    },
    dropped: 0,
    usage,
    model,
    calls,
  };
}
