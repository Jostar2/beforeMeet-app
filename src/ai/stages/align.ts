// 정렬. 한 안건에 대한 참석자 답변을 세 덩어리(agreed/share/decide)로 나눈다. 입력은 공개된 카드, 사례 답, 거절된 바꿔 말하기뿐(권한 경계).
import type { z } from "zod";
import type { DivergenceCategory, DivergenceRoute, Id, InformSpec, Ref } from "@/domain/types";
import { applyConflictGuard } from "@/domain/conflict-guard";
import { notFound } from "@/domain/errors";
import type { StageSetting } from "@/domain/view-types";
import type { AiTransport } from "../transport";
import { OUTPUT_LIMITS, SCHEMAS, cleanText } from "../schemas";
import { alignPrompt } from "../prompts/align";
import {
  callValidated, normalizeText, participantIndex, type AssertShared, type MeetingPurpose, type SharedAgenda,
  type SharedSnapshot, type StageOptions, type StageResult,
} from "./shared";

export interface AlignStatement {
  id: Id;
  type: Ref["type"];
  kind: "current-thought" | "decision-need" | "summary";
  text: string;
  revision: number;
}

export interface AlignInput {
  purpose: MeetingPurpose;
  agenda: SharedAgenda;
  owner: { id: Id; name: string } | null;
  participants: { id: Id; name: string; roleLabel: string; statements: AlignStatement[] }[];
  missing: { name: string }[];
}

export type AlignBucket = "agreed" | "share" | "decide";

export interface Alignment {
  agendaId: Id;
  bucket: AlignBucket;
  category: DivergenceCategory;
  summary: string;
  participantIds: Id[];
  citations: Ref[];
  route: DivergenceRoute | null;
  inform: InformSpec | null;
}

const alignInputIsShared: AssertShared<AlignInput> = true;
void alignInputIsShared;

/** SharedSnapshot에서 한 안건의 정렬 입력을 만든다. 카드·사례 답·거절된 바꿔 말하기를 모두 statements로 넣는다. */
export function buildAlignInput(snapshot: SharedSnapshot, agendaId: Id): AlignInput {
  const agenda = snapshot.agenda.find((a) => a.id === agendaId);
  if (!agenda) throw notFound("안건");

  const pIndex = participantIndex(snapshot);
  const owner = agenda.ownerId !== null
    ? (() => { const p = pIndex.get(agenda.ownerId); return p ? { id: p.id, name: p.name } : null; })()
    : null;

  const agendaCards = snapshot.cards.filter((c) => c.agendaId === agendaId);
  const cardIds = new Set(agendaCards.map((c) => c.id));
  const caseIds = new Set(snapshot.cases.filter((c) => c.agendaId === agendaId).map((c) => c.id));
  const agendaAnswers = snapshot.answers.filter((a) => caseIds.has(a.caseId));
  const agendaParaphrases = snapshot.rejectedParaphrases.filter((p) => cardIds.has(p.cardId));

  // 답을 낸 참석자: 카드·사례 답·바꿔 말하기 중 하나라도 낸 사람.
  const involved = new Set<Id>([
    ...agendaCards.map((c) => c.participantId),
    ...agendaAnswers.map((a) => a.participantId),
    ...agendaParaphrases.map((p) => p.authorId),
  ]);

  const participants = snapshot.participants
    .filter((p) => involved.has(p.id))
    .map((p) => {
      const statements: AlignStatement[] = [];
      for (const c of agendaCards.filter((c) => c.participantId === p.id))
        statements.push({ id: c.id, type: "card", kind: c.kind === "question" ? "decision-need" : "current-thought", text: c.text, revision: c.revision });
      for (const a of agendaAnswers.filter((a) => a.participantId === p.id))
        statements.push({ id: a.id, type: "answer", kind: "decision-need", text: a.answer, revision: a.revision });
      // 바꿔 말하기는 고칠 수 없으므로 그 Ref의 revision은 항상 1이다(domain.md Ref).
      for (const pp of agendaParaphrases.filter((pp) => pp.authorId === p.id))
        statements.push({ id: pp.id, type: "paraphrase", kind: "summary", text: pp.text, revision: 1 });
      return { id: p.id, name: p.name, roleLabel: p.roleLabel, statements };
    });

  const missing = snapshot.participants
    .filter((p) => !involved.has(p.id))
    .map((p) => ({ name: p.name }));

  return {
    purpose: snapshot.purpose,
    agenda: { id: agenda.id, question: agenda.question, context: agenda.context },
    owner, participants, missing,
  };
}

function groundAlignModelItems(
  value: z.infer<typeof SCHEMAS.align.zod>,
  input: AlignInput,
): { items: Alignment[]; dropped: number; domainFiltered: number } {
  // 1. 인용할 수 있는 것: 입력에 있던 카드·답·바꿔 말하기. revision은 입력에 있던 현재 값.
  const refs = new Map<Id, Ref>();
  const authorOf = new Map<Id, Id>();
  for (const p of input.participants) for (const s of p.statements) {
    refs.set(s.id, { type: s.type, id: s.id, revision: s.revision });
    authorOf.set(s.id, p.id);
  }
  const people = new Set(input.participants.map((p) => p.id));

  // 2. 상한 넘김
  let dropped = Math.max(0, value.alignments.length - OUTPUT_LIMITS.alignments);
  let domainFiltered = 0;
  const items: Alignment[] = [];

  const keep = <T>(list: T[], ok: (x: T) => boolean, max: number): T[] => {
    const unique = [...new Set(list)];
    const kept = unique.filter(ok).slice(0, max);
    dropped += list.length - kept.length;
    return kept;
  };

  for (const a of value.alignments.slice(0, OUTPUT_LIMITS.alignments)) {
    // 3. 요지·근거
    const summary = cleanText(a.summary, OUTPUT_LIMITS.textChars);
    const citationIds = keep(a.citationIds, (id) => refs.has(id), OUTPUT_LIMITS.ids);
    if (summary === null || citationIds.length === 0) { dropped++; continue; }
    const citations = citationIds.map((id) => refs.get(id)!);

    // 4. 참석자: 이 항목이 인용한 답을 쓴 사람만
    const evidenced = new Set(citations.map((r) => authorOf.get(r.id)!));
    const participantIds = keep(a.participantIds, (id) => people.has(id) && evidenced.has(id), OUTPUT_LIMITS.ids);
    if (participantIds.length === 0) { dropped++; continue; }
    if (a.bucket === "agreed" && participantIds.length <= 1) { dropped++; domainFiltered++; continue; }

    // 5. bucket·route 정합
    let bucket: AlignBucket = a.bucket;
    let route: DivergenceRoute | null = a.route;
    let inform: InformSpec | null = null;

    if (bucket === "agreed") {
      route = null;
    } else if (bucket === "share") {
      const what = a.inform ? cleanText(a.inform.what, OUTPUT_LIMITS.textChars) : null;
      const fromId = a.inform?.fromId ?? null;
      const toIds = a.inform ? [...new Set(a.inform.toIds)].filter((id) => people.has(id) && id !== fromId).slice(0, OUTPUT_LIMITS.ids) : [];
      if (fromId !== null && people.has(fromId) && evidenced.has(fromId) && toIds.length > 0 && what !== null) {
        inform = { fromId, toIds, what };
        route = "inform";
      } else {
        bucket = "decide";
        route = "decide";
        dropped++;
      }
    } else {
      if (route === "inform") route = "decide";
      if (route === null) route = a.category === "goal" ? "clarify-goal" : "decide";
    }

    // 6. owner 규칙: 결정권자가 있는데 owner 항목이 나오면 버린다.
    if (input.owner !== null && a.category === "owner") { dropped++; domainFiltered++; continue; }

    items.push({
      agendaId: input.agenda.id, bucket, category: a.category, summary,
      participantIds, citations, route, inform,
    });
  }

  return { items, dropped, domainFiltered };
}

export async function runAlign(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  input: AlignInput,
  options: StageOptions = {},
): Promise<StageResult<Alignment[]>> {
  let modelGrounded: { items: Alignment[]; dropped: number; domainFiltered: number } = { items: [], dropped: 0, domainFiltered: 0 };
  const validIds = input.participants.flatMap((p) => p.statements.map((s) => s.id));
  const validParticipantIds = input.participants.map((p) => p.id);
  const { value, usage, model, calls } = await callValidated(
    transport,
    setting,
    alignPrompt(input),
    SCHEMAS.align,
    input,
    options,
    (v) => {
      modelGrounded = groundAlignModelItems(v, input);
      if (v.alignments.length > 0 && modelGrounded.items.length === 0 && modelGrounded.domainFiltered === 0) {
        return [
          `생성한 정렬 항목 ${v.alignments.length}건이 근거 검증에서 모두 탈락했습니다. citationIds에는 입력 statements[].id(${validIds.slice(0, 12).join(", ") || "없음"})만 넣고, participantIds에는 인용한 발언의 작성자 ID(${validParticipantIds.join(", ")})만 넣으세요.`,
        ];
      }
      return [];
    },
  );

  const output = [...modelGrounded.items];
  let dropped = modelGrounded.dropped;

  // 6. 결정권자가 없는데 owner 항목이 없으면 코드가 직접 만든다.
  if (input.owner === null && !output.some((o) => o.category === "owner")) {
    const allParticipantIds = input.participants.map((p) => p.id).slice(0, OUTPUT_LIMITS.ids);
    const firstStmtRefs: Ref[] = input.participants
      .map((p) => p.statements[0])
      .filter((s): s is AlignStatement => s !== undefined)
      .map((s) => ({ type: s.type, id: s.id, revision: s.revision }))
      .slice(0, OUTPUT_LIMITS.ids);
    output.push({
      agendaId: input.agenda.id, bucket: "decide", category: "owner",
      summary: "이 안건의 결정권자가 정해져 있지 않다.",
      participantIds: allParticipantIds, citations: firstStmtRefs,
      route: "decide", inform: null,
    });
  }

  // 6.5. 결정론적 충돌 가드: 수치+단위 불일치 또는 긍정/부정 극성 충돌이 있는 agreed를 decide로 승격한다.
  const guarded = applyConflictGuard(input, output);

  // 7. 중복 제거: bucket + 정규화한 summary가 같으면 앞의 것만
  const seen = new Set<string>();
  const deduped: Alignment[] = [];
  for (const item of guarded) {
    const key = `${item.bucket}|${normalizeText(item.summary)}`;
    if (seen.has(key)) { dropped++; continue; }
    seen.add(key);
    deduped.push(item);
  }

  // 8. coverageNote는 결과 전체에 한 번
  let note: string | null;
  if (input.missing.length === 0) {
    note = null;
  } else {
    note = cleanText(value.coverageNote ?? "", OUTPUT_LIMITS.textChars);
    if (note === null) note = `제출하지 않은 참석자 ${input.missing.length}명은 정렬에 넣지 않았다.`;
  }

  return { output: deduped, dropped, usage, model, calls, note };
}
