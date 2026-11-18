// 사전 브리프 조립(순수, 결정적). 담당: A2. 명세: docs/spec/domain.md "브리프 조립"
// 시계·난수를 쓰지 않는다. 같은 입력이면 같은 BriefContent와 같은 inputHash를 낸다.
import { createHash } from "node:crypto";
import type {
  AgendaItem, Alignment, Case, CaseAnswer, Concern, Divergence, DivergenceCategory, Id, Meeting, Paraphrase, Participant, Ref,
  StanceCard, Submission,
} from "./types";
import type { BriefContent, BriefItem, BriefSection } from "./view-types";

export interface BriefInput {
  meeting: Meeting;
  participants: Participant[]; // 삭제되지 않은 참석자
  agenda: AgendaItem[]; // position 순
  submissions: Submission[];
  cards: StanceCard[]; // status "shared"만
  paraphrases: Paraphrase[];
  cases: (Case & { answerTargets: string[] })[]; // draft 제외(open, revealed)
  answers: CaseAnswer[]; // revealed 사례의 답만
  divergences: Divergence[]; // 전부(조립 때 accepted만 쓴다)
  /**
   * 정렬(alignments) 결과. 전부 넘기고 조립 때 accepted만 쓴다.
   * 정렬이 없는 회의(수집 창을 안 쓴 경우)에서는 비어 있고, 그때는 갈린 지점 경로로만 조립된다.
   */
  alignments?: Alignment[];
  concerns: Concern[]; // open만
  precedents: { id: string; code: string; statement: string; status: "active" | "superseded" }[]; // 이 회의에 연결된 것
}

/** 조립 규칙을 바꾸면 올린다. 규칙이 바뀌면 같은 입력이라도 hash가 달라져야 게시 충돌을 잡는다. */
const BRIEF_FORMAT = 3; // 3: alignments(수락·근거 변경 포함)를 hash에 포함

export const BRIEF_SECTIONS: BriefSection[] = ["goal", "owner", "aligned", "inform", "decide", "pending", "precedents"];
const CATEGORY_ORDER: DivergenceCategory[] = ["term", "constraint", "priority", "goal", "owner"];

/** 로캘과 무관한 문자열 비교(결정성). */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function item(base: Pick<BriefItem, "key" | "section" | "title" | "body"> & Partial<BriefItem>): BriefItem {
  return {
    agendaId: null, refs: [], participantIds: [], divergenceIds: [], caseIds: [], ownerId: null,
    reversibility: null, inform: null, categories: [], ...base,
  };
}

function dedupeRefs(refs: Ref[]): Ref[] {
  const seen = new Set<string>();
  const out: Ref[] = [];
  for (const r of refs) {
    const k = `${r.type}:${r.id}:${r.revision}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ type: r.type, id: r.id, revision: r.revision });
  }
  return out;
}

const uniqSorted = (ids: Iterable<Id>) => [...new Set(ids)].sort(cmp);
const categoriesOf = (divs: Divergence[]) => CATEGORY_ORDER.filter((c) => divs.some((d) => d.category === c));

export function compileBrief(input: BriefInput): BriefContent {
  const people = [...input.participants].sort((a, b) => cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id));
  const personById = new Map(people.map((p) => [p.id, p]));
  const personOrder = new Map(people.map((p, i) => [p.id, i]));
  const byPerson = (a: Id, b: Id) => (personOrder.get(a) ?? Infinity) - (personOrder.get(b) ?? Infinity) || cmp(a, b);
  const peopleSorted = (ids: Iterable<Id>) => [...new Set(ids)].filter((id) => personById.has(id)).sort(byPerson);
  const who = (id: Id) => {
    const p = personById.get(id);
    return p ? `${p.name}(${p.roleLabel})` : "(빠진 참석자)";
  };

  const agenda = [...input.agenda].sort((a, b) => a.position - b.position || cmp(a.id, b.id));
  const agendaById = new Map(agenda.map((a) => [a.id, a]));
  // 회의 전체(안건 없음) 항목이 먼저, 알 수 없는 안건은 맨 뒤.
  const pos = (agendaId: Id | null) => (agendaId === null ? -1 : agendaById.get(agendaId)?.position ?? Number.MAX_SAFE_INTEGER);
  const hasOwner = (a: AgendaItem) => a.ownerId !== null && personById.has(a.ownerId);

  const cards = input.cards.filter((c) => c.status === "shared" && personById.has(c.participantId));
  const answers = input.answers.filter((a) => personById.has(a.participantId));
  const accepted = input.divergences.filter((d) => d.status === "accepted");

  // 분류 항목 하나는 한 섹션에만 들어간다. 우선순위: goal → owner → inform → decide.
  const isGoalDiv = (d: Divergence) =>
    d.category === "goal" || d.route === "clarify-goal" || (d.agendaId === null && d.route === "decide" && d.category !== "owner");
  // 입력 배열 순서와 무관하게 요지 줄 순서가 같도록 id로 정렬한다.
  const goalDivs = accepted.filter(isGoalDiv).sort((a, b) => cmp(a.id, b.id));
  const ownerDivs = accepted.filter((d) => !isGoalDiv(d) && d.category === "owner");
  const informDivs = accepted.filter((d) => !isGoalDiv(d) && d.category !== "owner" && d.route === "inform");
  const decideDivs = accepted.filter((d) => !isGoalDiv(d) && d.category !== "owner" && d.route === "decide");

  const sections: Record<BriefSection, BriefItem[]> = {
    goal: [], owner: [], aligned: [], inform: [], decide: [], pending: [], precedents: [],
  };
  const sortKey = new Map<string, [number, number, string]>();
  const push = (section: BriefSection, it: BriefItem, rank: number, id: string) => {
    sections[section].push(it);
    sortKey.set(it.key, [pos(it.agendaId), rank, id]);
  };

  // 1. 목적 블록
  const noGoal = !input.meeting.goal?.trim();
  if (noGoal || goalDivs.length > 0) {
    const goalCards = cards
      .filter((c) => c.agendaId === null && c.kind === "goal")
      .sort((a, b) => byPerson(a.participantId, b.participantId) || cmp(a.id, b.id));
    const refs = dedupeRefs([
      ...goalCards.map((c): Ref => ({ type: "card", id: c.id, revision: c.revision })),
      ...goalDivs.flatMap((d) => d.citations),
    ]);
    // 목적 미정은 구조 사실이라 인용 없이도 만든다. 목적 이해 차이는 인용이 있어야 한다.
    if (noGoal || refs.length > 0) {
      const lines: string[] = [];
      if (noGoal) lines.push("회의 목적이 정해지지 않았습니다. 참석자들이 이해한 목적의 차이가 첫 안건입니다.");
      for (const d of goalDivs) lines.push(d.summary);
      push("goal", item({
        key: "goal",
        section: "goal",
        title: noGoal ? "목적 미정" : "목적 이해 차이",
        body: lines.join("\n"),
        refs,
        participantIds: peopleSorted([...goalCards.map((c) => c.participantId), ...goalDivs.flatMap((d) => d.participantIds)]),
        divergenceIds: uniqSorted(goalDivs.map((d) => d.id)),
        caseIds: uniqSorted(goalDivs.flatMap((d) => d.caseIds)),
        categories: goalDivs.length > 0 ? categoriesOf(goalDivs) : ["goal"],
      }), 0, "goal");
    }
  }

  // 2. 결정권자 없음 블록
  for (const a of agenda) {
    if (hasOwner(a)) continue;
    push("owner", item({
      key: `owner:${a.id}`,
      section: "owner",
      title: a.question,
      body: a.ownerId === null
        ? "결정권자가 없습니다. 누가 정할지가 이 안건의 첫 질문입니다."
        : "지정된 결정권자가 회의에서 빠졌습니다. 누가 정할지가 이 안건의 첫 질문입니다.",
      agendaId: a.id,
      reversibility: a.reversibility,
      categories: ["owner"],
    }), 0, a.id);
  }
  for (const d of ownerDivs) {
    const a = d.agendaId ? agendaById.get(d.agendaId) : undefined;
    push("owner", item({
      key: `owner-div:${d.id}`,
      section: "owner",
      title: a?.question ?? "회의 전체",
      body: d.summary,
      agendaId: d.agendaId,
      refs: dedupeRefs(d.citations),
      participantIds: peopleSorted(d.participantIds),
      divergenceIds: [d.id],
      caseIds: uniqSorted(d.caseIds),
      ownerId: a && hasOwner(a) ? a.ownerId : null,
      reversibility: a?.reversibility ?? null,
      categories: ["owner"],
    }), 1, d.id);
  }

  // 3. 이미 맞는 것: 근거는 공개된 답과 수락된 정렬(agreed)
  // 정렬(alignments)에서 온 항목을 먼저 넣는다. 수락된 것만 브리프에 들어간다(AI 제안은 사람이 수락해야 한다).
  const acceptedAlignments = [...(input.alignments ?? [])]
    .filter((x) => x.status === "accepted" && !x.evidenceChanged)
    .sort((a, b) => cmp(a.id, b.id));

  for (const aln of acceptedAlignments) {
    if (aln.bucket !== "agreed") continue;
    const refs = dedupeRefs(aln.citations);
    if (refs.length === 0) continue; // 근거 없는 AI 문장은 공유 산출물에 못 들어간다
    const a = aln.agendaId ? agendaById.get(aln.agendaId) : undefined;
    push("aligned", item({
      key: `aligned-aln:${aln.id}`,
      section: "aligned",
      title: a?.question ?? "회의 전체",
      body: aln.summary,
      agendaId: aln.agendaId,
      refs,
      participantIds: peopleSorted(aln.participantIds),
      caseIds: [],
      alignmentIds: [aln.id],
      reversibility: a?.reversibility ?? null,
      categories: [aln.category],
    }), 0, aln.id);
  }

  for (const c of input.cases) {
    if (c.status !== "revealed" || c.outcome !== "aligned") continue;
    const caseAnswers = answers.filter((a) => a.caseId === c.id).sort((a, b) => byPerson(a.participantId, b.participantId) || cmp(a.id, b.id));
    if (caseAnswers.length === 0) continue;
    push("aligned", item({
      key: `aligned:${c.id}`,
      section: "aligned",
      title: c.question,
      body: c.scenario,
      agendaId: c.agendaId,
      refs: caseAnswers.map((a): Ref => ({ type: "answer", id: a.id, revision: a.revision })),
      participantIds: peopleSorted(caseAnswers.map((a) => a.participantId)),
      caseIds: [c.id],
      reversibility: agendaById.get(c.agendaId)?.reversibility ?? null,
    }), 0, c.id);
  }

  // 4. 정보 공유로 풀리는 것: 누가 → 누구에게: 무엇
  // 정렬(share)에서 온 것을 먼저 넣는다.
  for (const aln of acceptedAlignments) {
    if (aln.bucket !== "share") continue;
    const refs = dedupeRefs(aln.citations);
    if (refs.length === 0) continue;
    const inform = aln.inform ? { fromId: aln.inform.fromId, toIds: [...aln.inform.toIds], what: aln.inform.what } : null;
    push("inform", item({
      key: `inform-aln:${aln.id}`,
      section: "inform",
      title: aln.summary,
      body: inform ? `${who(inform.fromId)} → ${inform.toIds.map(who).join(", ")}: ${inform.what}` : aln.summary,
      agendaId: aln.agendaId,
      refs,
      participantIds: peopleSorted([...aln.participantIds, ...(inform ? [inform.fromId, ...inform.toIds] : [])]),
      caseIds: [],
      inform,
      alignmentIds: [aln.id],
      categories: [aln.category],
    }), 0, aln.id);
  }

  for (const d of informDivs) {
    const refs = dedupeRefs(d.citations);
    if (refs.length === 0) continue;
    const inform = d.inform ? { fromId: d.inform.fromId, toIds: [...d.inform.toIds], what: d.inform.what } : null;
    push("inform", item({
      key: `inform:${d.id}`,
      section: "inform",
      title: d.summary,
      body: inform ? `${who(inform.fromId)} → ${inform.toIds.map(who).join(", ")}: ${inform.what}` : d.summary,
      agendaId: d.agendaId,
      refs,
      participantIds: peopleSorted([...d.participantIds, ...(inform ? [inform.fromId, ...inform.toIds] : [])]),
      divergenceIds: [d.id],
      caseIds: uniqSorted(d.caseIds),
      inform,
      categories: [d.category],
    }), 0, d.id);
  }

  // 5. 회의에서 정할 것: 안건별로 묶는다
  // 정렬(decide)에서 온 항목을 함께 모아 안건별 한 항목으로 만든다.
  const decideByAgenda = new Map<Id, Divergence[]>();
  for (const d of decideDivs) {
    const k = d.agendaId as Id; // agendaId null인 decide는 목적 블록으로 갔다
    decideByAgenda.set(k, [...(decideByAgenda.get(k) ?? []), d]);
  }
  const decideAlnByAgenda = new Map<Id, Alignment[]>();
  for (const aln of acceptedAlignments) {
    if (aln.bucket !== "decide" || aln.agendaId === null) continue;
    decideAlnByAgenda.set(aln.agendaId, [...(decideAlnByAgenda.get(aln.agendaId) ?? []), aln]);
  }
  for (const [agendaId, alns] of decideAlnByAgenda) {
    alns.sort((a, b) => cmp(a.id, b.id));
    const refs = dedupeRefs(alns.flatMap((x) => x.citations));
    if (refs.length === 0) continue;
    const a = agendaById.get(agendaId);
    push("decide", item({
      key: `decide-aln:${agendaId}`,
      section: "decide",
      title: a?.question ?? "(없는 안건)",
      body: alns.map((x) => x.summary).join("\n"),
      agendaId,
      refs,
      participantIds: peopleSorted(alns.flatMap((x) => x.participantIds)),
      caseIds: [],
      ownerId: a && hasOwner(a) ? a.ownerId : null,
      reversibility: a?.reversibility ?? null,
      categories: [...new Set(alns.map((x) => x.category))].sort(cmp),
      alignmentIds: alns.map((x) => x.id),
    }), 0, agendaId);
  }
  for (const [agendaId, divs] of decideByAgenda) {
    divs.sort((a, b) => cmp(a.id, b.id));
    const refs = dedupeRefs(divs.flatMap((d) => d.citations));
    if (refs.length === 0) continue;
    const a = agendaById.get(agendaId);
    push("decide", item({
      key: `decide:${agendaId}`,
      section: "decide",
      title: a?.question ?? "(없는 안건)",
      body: divs.map((d) => d.summary).join("\n"),
      agendaId,
      refs,
      participantIds: peopleSorted(divs.flatMap((d) => d.participantIds)),
      divergenceIds: divs.map((d) => d.id),
      caseIds: uniqSorted(divs.flatMap((d) => d.caseIds)),
      ownerId: a && hasOwner(a) ? a.ownerId : null,
      reversibility: a?.reversibility ?? null,
      categories: categoriesOf(divs),
    }), 0, agendaId);
  }

  // 6. 아직 안 된 것
  const submitted = new Set(input.submissions.filter((s) => s.submittedAt !== null).map((s) => s.participantId));
  for (const p of people) {
    if (submitted.has(p.id)) continue;
    push("pending", item({
      key: `pending:submit:${p.id}`,
      section: "pending",
      title: `${who(p.id)} 입장 미제출`,
      body: "입장을 아직 제출하지 않았습니다.",
      participantIds: [p.id],
    }), 0, p.id);
  }
  for (const c of input.cases) {
    if (c.status !== "open") continue;
    push("pending", item({
      key: `pending:case:${c.id}`,
      section: "pending",
      title: c.question,
      body: "사례가 아직 공개되지 않았습니다.",
      agendaId: c.agendaId,
      participantIds: peopleSorted(c.answerTargets),
      caseIds: [c.id],
    }), 1, c.id);
  }
  for (const a of agenda) {
    // 비교하지 않은 안건: 이 안건에서 나온 분류 결과(수락된 divergence·alignment, 결과가 정해진 사례)가 하나도 없다.
    const agendaCases = input.cases.filter((c) => c.agendaId === a.id && c.status === "revealed");
    const compared = accepted.some((d) => d.agendaId === a.id)
      || acceptedAlignments.some((aln) => aln.agendaId === a.id)
      || agendaCases.some((c) => c.outcome !== null);
    if (compared) continue;
    push("pending", item({
      key: `pending:agenda:${a.id}`,
      section: "pending",
      title: a.question,
      body: agendaCases.length === 0
        ? "공개된 사례가 없어 아직 비교하지 않았습니다."
        : "공개된 사례를 아직 비교·분류하지 않았습니다.",
      agendaId: a.id,
      ownerId: hasOwner(a) ? a.ownerId : null,
      reversibility: a.reversibility,
    }), 2, a.id);
  }

  // 7. 관련 판례(active만)
  for (const p of input.precedents) {
    if (p.status !== "active") continue;
    push("precedents", item({
      key: `precedent:${p.id}`,
      section: "precedents",
      title: p.code,
      body: p.statement,
    }), 0, p.id);
  }

  // 정렬: 안건 position → 같은 섹션 안의 묶음 순서 → id
  for (const s of BRIEF_SECTIONS) {
    sections[s].sort((x, y) => {
      const [px, rx, ix] = sortKey.get(x.key)!;
      const [py, ry, iy] = sortKey.get(y.key)!;
      return px - py || rx - ry || cmp(ix, iy);
    });
  }

  const divergencesByCategory = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, 0])) as Record<DivergenceCategory, number>;
  for (const d of accepted) divergencesByCategory[d.category] += 1;

  return {
    meetingId: input.meeting.id,
    sections,
    metrics: {
      participants: people.length,
      submitted: people.filter((p) => submitted.has(p.id)).length,
      casesOpen: input.cases.filter((c) => c.status === "open").length,
      casesRevealed: input.cases.filter((c) => c.status === "revealed").length,
      divergencesByCategory,
      agendasWithoutOwner: agenda.filter((a) => !hasOwner(a)).length,
      openConcerns: input.concerns.filter((c) => c.status === "open").length,
      pendingCandidates: input.divergences.filter((d) => d.status === "candidate").length,
    },
    inputHash: briefInputHash(input),
  };
}

/** 정규 JSON: 객체 키를 정렬해 직렬화한다. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => cmp(a, b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => cmp(a.id, b.id));

/**
 * 조립 결과에 영향을 주는 필드만 모아 정렬한 정규 JSON의 sha256.
 * 이의(concerns)는 넣지 않는다. 이의는 뷰에서 key로 붙고, 이의만 바뀌어도 '게시 후 바뀜'이 되면 안 된다.
 * 그래서 metrics.openConcerns는 hash와 무관한 참고 값이다.
 */
export function briefInputHash(input: BriefInput): string {
  const projection = {
    format: BRIEF_FORMAT,
    meeting: { id: input.meeting.id, goal: input.meeting.goal },
    participants: byId(input.participants).map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel, createdAt: p.createdAt })),
    agenda: byId(input.agenda).map((a) => ({ id: a.id, position: a.position, question: a.question, ownerId: a.ownerId, reversibility: a.reversibility })),
    submitted: input.submissions.filter((s) => s.submittedAt !== null).map((s) => s.participantId).sort(cmp),
    cards: byId(input.cards).map((c) => ({ id: c.id, participantId: c.participantId, agendaId: c.agendaId, kind: c.kind, revision: c.revision, status: c.status })),
    cases: byId(input.cases).map((c) => ({
      id: c.id, agendaId: c.agendaId, question: c.question, scenario: c.scenario, status: c.status, outcome: c.outcome,
      answerTargets: [...c.answerTargets].sort(cmp),
    })),
    answers: byId(input.answers).map((a) => ({ id: a.id, caseId: a.caseId, participantId: a.participantId, revision: a.revision })),
    divergences: byId(input.divergences).map((d) => ({
      id: d.id, agendaId: d.agendaId, caseIds: d.caseIds, category: d.category, summary: d.summary,
      participantIds: d.participantIds, citations: d.citations, route: d.route, inform: d.inform, status: d.status,
    })),
    alignments: byId(input.alignments ?? []).map((a) => ({
      id: a.id, agendaId: a.agendaId, bucket: a.bucket, category: a.category, summary: a.summary,
      participantIds: a.participantIds, citations: a.citations, route: a.route, inform: a.inform,
      status: a.status, evidenceChanged: a.evidenceChanged,
    })),
    precedents: byId(input.precedents).map((p) => ({ id: p.id, code: p.code, statement: p.statement, status: p.status })),
  };
  return createHash("sha256").update(canonical(projection)).digest("hex");
}

/** 브리프의 모든 항목 key. 이의 대상 확인에 쓴다. */
export function briefItemKeys(content: BriefContent): Set<string> {
  return new Set(BRIEF_SECTIONS.flatMap((s) => content.sections[s]?.map((i) => i.key) ?? []));
}
