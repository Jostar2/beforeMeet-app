// 사례·답·비교·분류 명령. 담당: A2. 명세: docs/spec/domain.md "사례", "분류함"
// 여는 사람 전용 여부는 dispatch.ts가 ORGANIZER_COMMANDS로 먼저 막는다. 여기서는 대상·상태·불변 조건을 본다.
import type { Actor, Ctx, HandlerMap } from "../context";
import { emit } from "../context";
import { get, insert, list, remove, update, type CaseRow, type ParticipantRow } from "../repo";
import { createRun } from "@/ai/jobs";
import { conflict, forbidden, invalid, notFound } from "@/domain/errors";
import type { Divergence, Id, InformSpec, Ref } from "@/domain/types";

// ── 공통 조회 ──────────────────────────────────────────────

export function activeParticipants(ctx: Ctx, meetingId: Id): ParticipantRow[] {
  return list(ctx.db, "participants", { meetingId, removedAt: null }, "createdAt");
}

/** 입장을 제출한 활성 참석자(여는 사람 포함), 참석자 순서. */
export function submittedParticipants(ctx: Ctx, meetingId: Id): ParticipantRow[] {
  return activeParticipants(ctx, meetingId).filter((p) => get(ctx.db, "submissions", { participantId: p.id })?.submittedAt);
}

export function loadAgenda(ctx: Ctx, actor: Actor, agendaId: Id) {
  const agenda = get(ctx.db, "agenda", { id: agendaId });
  if (!agenda || agenda.meetingId !== actor.meetingId) throw notFound("안건");
  return agenda;
}

function loadCase(ctx: Ctx, actor: Actor, caseId: Id): CaseRow {
  const c = get(ctx.db, "cases", { id: caseId });
  if (!c || c.meetingId !== actor.meetingId) throw notFound("사례");
  return c;
}

function loadDivergence(ctx: Ctx, actor: Actor, divergenceId: Id): Divergence {
  const d = get(ctx.db, "divergences", { id: divergenceId });
  if (!d || d.meetingId !== actor.meetingId) throw notFound("갈린 지점");
  return d;
}

const names = (people: ParticipantRow[]) => people.map((p) => p.name).join(", ");
const uniq = <T>(xs: T[]) => [...new Set(xs)];

// ── 사례 결과(outcome) ────────────────────────────────────

function hasAcceptedDivergence(ctx: Ctx, meetingId: Id, caseId: Id): boolean {
  return list(ctx.db, "divergences", { meetingId, status: "accepted" }).some((d) => d.caseIds.includes(caseId));
}

/** 열린 Divergence(candidate·snoozed·accepted)가 이 사례에 연결돼 있는지. 있으면 '이미 맞음'으로 표시할 수 없다. */
function hasOpenDivergence(ctx: Ctx, meetingId: Id, caseId: Id): boolean {
  return list(ctx.db, "divergences", { meetingId })
    .some((d) => (d.status === "candidate" || d.status === "snoozed" || d.status === "accepted") && d.caseIds.includes(caseId));
}

/** 이 분류 항목들을 연결한 draft 결정에 근거 변경 표시. */
function markLinkedDraftDecisions(ctx: Ctx, meetingId: Id, divergenceIds: Id[]): void {
  const ids = new Set(divergenceIds);
  for (const dec of list(ctx.db, "decisions", { meetingId, status: "draft" })) {
    if (!dec.evidenceChanged && dec.divergenceIds.some((id) => ids.has(id))) update(ctx.db, "decisions", { id: dec.id }, { evidenceChanged: true });
  }
}

const sameInform = (a: InformSpec | null, b: InformSpec | null) => JSON.stringify(a) === JSON.stringify(b);

/** accepted 분류 항목이 연결되면 diverged. 빠지면 aligned 표시는 남기고, diverged였으면 비운다. */
function recomputeOutcome(ctx: Ctx, meetingId: Id, caseIds: Id[]): void {
  for (const caseId of uniq(caseIds)) {
    const c = get(ctx.db, "cases", { id: caseId });
    if (!c || c.meetingId !== meetingId) continue;
    const next = hasAcceptedDivergence(ctx, meetingId, caseId) ? "diverged" : c.outcome === "aligned" ? "aligned" : null;
    if (next !== c.outcome) update(ctx.db, "cases", { id: caseId }, { outcome: next });
  }
}

// ── 공개 ──────────────────────────────────────────────────

/** 아직 답하지 않은 활성 답 대상. 대상에서 빠진(삭제된) 참석자는 기다리지 않는다. */
function missingAnswerers(ctx: Ctx, c: CaseRow): ParticipantRow[] {
  const answered = new Set(list(ctx.db, "answers", { caseId: c.id }).map((a) => a.participantId));
  const active = new Map(activeParticipants(ctx, c.meetingId).map((p) => [p.id, p]));
  return c.answerTargets.filter((id) => active.has(id) && !answered.has(id)).map((id) => active.get(id)!);
}

function reveal(ctx: Ctx, actorId: Id | null, c: CaseRow, missing: ParticipantRow[], forced: boolean): void {
  const missingIds = missing.map((p) => p.id);
  update(ctx.db, "cases", { id: c.id }, { status: "revealed", revealedAt: ctx.now(), missingAtReveal: missingIds });
  emit(ctx, {
    meetingId: c.meetingId, actorId, type: "case.revealed", targetType: "case", targetId: c.id, revision: c.revision,
    payload: { forced, missing: missingIds, missingNames: missing.map((p) => p.name) },
  });
}

// ── 인용 검증 ─────────────────────────────────────────────

/** 공유 산출물 인용: 이 회의의 shared 카드, revealed 사례의 답, 응답된 바꿔 말하기. revision은 현재 값이어야 한다. */
function validateCitations(ctx: Ctx, meetingId: Id, citations: Ref[]): Ref[] {
  const seen = new Set<string>();
  const out: Ref[] = [];
  for (const ref of citations) {
    const k = `${ref.type}:${ref.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (ref.type === "card") {
      const card = get(ctx.db, "cards", { id: ref.id });
      if (!card || card.meetingId !== meetingId || card.status !== "shared") throw invalid("인용한 입장 카드가 이 회의의 공유된 카드가 아닙니다.");
      if (card.revision !== ref.revision) throw conflict("인용한 입장 카드가 그 사이 바뀌었습니다. 새로 불러온 뒤 다시 고르세요.");
    } else if (ref.type === "answer") {
      const answer = get(ctx.db, "answers", { id: ref.id });
      const c = answer ? get(ctx.db, "cases", { id: answer.caseId }) : null;
      if (!answer || !c || c.meetingId !== meetingId || c.status !== "revealed") throw invalid("인용한 답이 이 회의의 공개된 사례 답이 아닙니다.");
      if (answer.revision !== ref.revision) throw conflict("인용한 답이 그 사이 바뀌었습니다. 새로 불러온 뒤 다시 고르세요.");
    } else {
      // 바꿔 말하기는 수정되지 않으므로 revision은 항상 1이다.
      const para = get(ctx.db, "paraphrases", { id: ref.id });
      if (!para || para.meetingId !== meetingId || (para.status !== "confirmed" && para.status !== "rejected")) {
        throw invalid("인용한 바꿔 말하기가 이 회의에서 응답된 것이 아닙니다.");
      }
      if (ref.revision !== 1) throw conflict("인용한 바꿔 말하기의 revision이 맞지 않습니다.");
    }
    out.push({ type: ref.type, id: ref.id, revision: ref.revision });
  }
  if (out.length === 0) throw invalid("근거로 인용할 카드·답·바꿔 말하기를 1개 이상 고르세요.");
  return out;
}

function validateInform(ctx: Ctx, meetingId: Id, inform: InformSpec | null): InformSpec {
  if (!inform) throw invalid("정보 공유 경로에는 누가 누구에게 무엇을 알릴지 적어야 합니다.");
  const active = new Set(activeParticipants(ctx, meetingId).map((p) => p.id));
  const toIds = uniq(inform.toIds);
  if (!active.has(inform.fromId) || toIds.some((id) => !active.has(id))) throw invalid("알리는 사람과 받는 사람은 이 회의의 참석자여야 합니다.");
  if (toIds.includes(inform.fromId)) throw invalid("알리는 사람을 받는 사람에 넣을 수 없습니다.");
  return { fromId: inform.fromId, toIds, what: inform.what };
}

// ── 처리기 ────────────────────────────────────────────────

const TRIAGE_EVENT = { accept: "accepted", edit: "edited", decline: "declined", merge: "merged", snooze: "snoozed", reopen: "reopened" } as const;

export const caseHandlers: HandlerMap = {
  "generate-cases": (ctx, actor, cmd) => {
    loadAgenda(ctx, actor, cmd.agendaId);
    const active = new Set(activeParticipants(ctx, actor.meetingId).map((p) => p.id));
    const cards = list(ctx.db, "cards", { meetingId: actor.meetingId, agendaId: cmd.agendaId, status: "shared" }).filter((c) => active.has(c.participantId));
    if (cards.length === 0) throw invalid("이 안건에 공유된 입장 카드가 없어 사례를 만들 수 없습니다. 참석자가 입장을 제출한 뒤 다시 시도하세요.");
    // 비교할 상대가 없으면 AI가 사례를 한 건도 만들지 못해 '형식 오류'로 실패한다. 호출하기 전에 이유를 알려 준다.
    if (new Set(cards.map((c) => c.participantId)).size < 2) throw invalid("이 안건에 입장 카드를 공유한 참석자가 1명뿐이라 비교할 사례를 만들 수 없습니다. 다른 참석자가 이 안건의 입장을 제출한 뒤 다시 시도하세요.");
    const runId = createRun(ctx, actor, { stage: "cases", agendaId: cmd.agendaId });
    return { result: { runId }, afterCommit: [() => ctx.ai.start(runId)] };
  },

  "create-case": (ctx, actor, cmd) => {
    loadAgenda(ctx, actor, cmd.agendaId);
    const row = insert(ctx.db, "cases", {
      id: ctx.newId("case"), meetingId: actor.meetingId, agendaId: cmd.agendaId,
      scenario: cmd.scenario, question: cmd.question, rationale: cmd.rationale ?? "",
      predicted: [], discriminating: true, origin: "manual", aiRunId: null, revision: 1, status: "draft",
      outcome: null, answerTargets: [], revealedAt: null, missingAtReveal: [], createdAt: ctx.now(),
    });
    // draft 사례는 여는 사람만 본다.
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "case.created", targetType: "case", targetId: row.id, revision: 1, privateTo: actor.participantId });
    return { result: { caseId: row.id } };
  },

  "update-case": (ctx, actor, cmd) => {
    const c = loadCase(ctx, actor, cmd.caseId);
    if (c.status !== "draft") throw invalid("초안 사례만 고칠 수 있습니다.");
    if (c.revision !== cmd.expectedRevision) throw conflict();
    const revision = c.revision + 1;
    update(ctx.db, "cases", { id: c.id }, { scenario: cmd.scenario, question: cmd.question, rationale: cmd.rationale ?? "", revision });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "case.updated", targetType: "case", targetId: c.id, revision, privateTo: actor.participantId });
    return { result: { caseId: c.id, revision } };
  },

  "delete-case": (ctx, actor, cmd) => {
    const c = loadCase(ctx, actor, cmd.caseId);
    if (c.status !== "draft") throw invalid("초안 사례만 지울 수 있습니다.");
    remove(ctx.db, "cases", { id: c.id });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "case.deleted", targetType: "case", targetId: c.id, revision: c.revision, privateTo: actor.participantId });
  },

  "open-case": (ctx, actor, cmd) => {
    const c = loadCase(ctx, actor, cmd.caseId);
    if (c.status !== "draft") throw invalid("초안 사례만 열 수 있습니다.");
    const eligible = submittedParticipants(ctx, actor.meetingId);
    let targets: ParticipantRow[];
    if (cmd.answerTargets === null) {
      targets = eligible;
    } else {
      const byId = new Map(eligible.map((p) => [p.id, p]));
      const ids = uniq(cmd.answerTargets);
      if (ids.some((id) => !byId.has(id))) throw invalid("답할 사람은 입장을 제출한 참석자 중에서만 고를 수 있습니다.");
      targets = eligible.filter((p) => ids.includes(p.id));
    }
    if (targets.length < 2) throw invalid("사례를 열려면 입장을 제출한 사람이 2명 이상이어야 합니다");
    const answerTargets = targets.map((p) => p.id);
    update(ctx.db, "cases", { id: c.id }, { status: "open", answerTargets });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "case.opened", targetType: "case", targetId: c.id, revision: c.revision, payload: { answerTargets } });
  },

  "answer-case": (ctx, actor, cmd) => {
    const c = loadCase(ctx, actor, cmd.caseId);
    if (c.status !== "open") throw invalid(c.status === "revealed" ? "공개된 사례의 답은 고칠 수 없습니다." : "아직 열리지 않은 사례입니다.");
    if (!c.answerTargets.includes(actor.participantId)) throw forbidden("이 사례의 답할 사람이 아닙니다.");
    if (cmd.stance === "answer" && (!cmd.answer || !cmd.reason)) throw invalid("답과 이유를 모두 적어야 합니다.");
    const cardIds = uniq(cmd.cardIds);
    for (const cardId of cardIds) {
      const card = get(ctx.db, "cards", { id: cardId });
      if (!card || card.meetingId !== actor.meetingId || card.participantId !== actor.participantId || card.status !== "shared") {
        throw invalid("근거로는 내가 공유한 입장 카드만 고를 수 있습니다.");
      }
    }
    const existing = get(ctx.db, "answers", { caseId: c.id, participantId: actor.participantId });
    const fields = { stance: cmd.stance, answer: cmd.answer, reason: cmd.reason, cardIds, submittedAt: ctx.now() };
    let answerId: Id;
    let revision: number;
    if (existing) {
      answerId = existing.id;
      revision = existing.revision + 1;
      update(ctx.db, "answers", { id: existing.id }, { ...fields, revision });
    } else {
      answerId = ctx.newId("answer");
      revision = 1;
      insert(ctx.db, "answers", { id: answerId, caseId: c.id, participantId: actor.participantId, ...fields, revision });
    }
    // 답 내용은 공개 전에는 본인만 본다. 공유 이벤트에는 "냈다"는 사실만 남긴다.
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "case.answered", targetType: "case", targetId: c.id, revision: c.revision });
    const missing = missingAnswerers(ctx, c);
    const revealed = missing.length === 0;
    if (revealed) reveal(ctx, null, c, [], false);
    return { result: { answerId, revision, revealed } };
  },

  "reveal-case": (ctx, actor, cmd) => {
    const c = loadCase(ctx, actor, cmd.caseId);
    if (c.status !== "open") throw invalid("열린 사례만 공개할 수 있습니다.");
    const missing = missingAnswerers(ctx, c);
    if (missing.length > 0 && !cmd.force) throw invalid(`아직 답하지 않은 사람이 있습니다: ${names(missing)}. 강제 공개하면 미제출로 기록됩니다.`);
    reveal(ctx, actor.participantId, c, missing, cmd.force);
  },

  "mark-case": (ctx, actor, cmd) => {
    const c = loadCase(ctx, actor, cmd.caseId);
    const diverged = hasAcceptedDivergence(ctx, actor.meetingId, c.id);
    let outcome: CaseRow["outcome"];
    if (cmd.outcome === "aligned") {
      if (c.status !== "revealed") throw invalid("공개된 사례만 '이미 맞음'으로 표시할 수 있습니다.");
      if (diverged) throw invalid("수락된 갈린 지점이 연결된 사례는 '이미 맞음'으로 표시할 수 없습니다.");
      if (hasOpenDivergence(ctx, actor.meetingId, c.id)) throw invalid("분류하지 않았거나 보류한 갈린 지점 후보가 연결된 사례는 '이미 맞음'으로 표시할 수 없습니다. 먼저 분류하세요.");
      outcome = "aligned";
    } else {
      outcome = diverged ? "diverged" : null;
    }
    if (outcome !== c.outcome) update(ctx.db, "cases", { id: c.id }, { outcome });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "case.marked", targetType: "case", targetId: c.id, revision: c.revision, payload: { outcome } });
    return { result: { outcome } };
  },

  "run-comparison": (ctx, actor, cmd) => {
    if (cmd.agendaId !== null) {
      loadAgenda(ctx, actor, cmd.agendaId);
      const revealed = list(ctx.db, "cases", { agendaId: cmd.agendaId, status: "revealed" }).filter((c) => c.meetingId === actor.meetingId);
      if (revealed.length === 0) throw invalid("이 안건에 공개된 사례가 없어 비교할 수 없습니다. 사례를 공개한 뒤 다시 시도하세요.");
    } else {
      const active = new Set(activeParticipants(ctx, actor.meetingId).map((p) => p.id));
      const owners = new Set(
        list(ctx.db, "cards", { meetingId: actor.meetingId, agendaId: null, kind: "goal", status: "shared" })
          .map((c) => c.participantId)
          .filter((id) => active.has(id)),
      );
      if (owners.size < 2) throw invalid("목적을 비교하려면 목적 카드를 공유한 사람이 2명 이상이어야 합니다.");
    }
    const runId = createRun(ctx, actor, { stage: "compare", agendaId: cmd.agendaId });
    return { result: { runId }, afterCommit: [() => ctx.ai.start(runId)] };
  },

  "triage-divergence": (ctx, actor, cmd) => {
    const d = loadDivergence(ctx, actor, cmd.divergenceId);
    const triaged = { triagedBy: actor.participantId, triagedAt: ctx.now() };
    const wasAccepted = d.status === "accepted";
    // 결과가 accepted가 아니면 참석자는 그 항목을 볼 수 없으므로 이벤트도 여는 사람에게만 남긴다.
    // accepted였다가 빠지면 공유 이벤트 divergence.unaccepted를 따로 남긴다(사유 없이).
    const ev = (to: Divergence["status"], payload: Record<string, unknown> = {}) => {
      emit(ctx, {
        meetingId: actor.meetingId, actorId: actor.participantId, type: `divergence.${TRIAGE_EVENT[cmd.action]}`, targetType: "divergence", targetId: d.id,
        payload: { from: d.status, to, ...payload }, privateTo: to === "accepted" ? null : actor.participantId,
      });
      if (wasAccepted && to !== "accepted") {
        emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "divergence.unaccepted", targetType: "divergence", targetId: d.id, payload: { to } });
      }
    };

    switch (cmd.action) {
      case "accept": {
        if (d.status !== "candidate" && d.status !== "snoozed") throw invalid("후보나 보류한 항목만 수락할 수 있습니다.");
        const category = cmd.category ?? d.category;
        const route = cmd.route ?? d.route;
        const summary = cmd.summary || d.summary;
        // 경로가 정보 공유가 아니면 전달 내용은 브리프에 쓰이지 않으므로 비운다.
        const inform = route === "inform" ? validateInform(ctx, actor.meetingId, cmd.inform ?? d.inform) : null;
        update(ctx.db, "divergences", { id: d.id }, { status: "accepted", category, route, summary, inform, declineReason: null, ...triaged });
        recomputeOutcome(ctx, actor.meetingId, d.caseIds);
        ev("accepted", { category, route });
        return;
      }
      case "edit": {
        // 수락한 항목의 분류·경로·요지·전달 내용만 고친다. 상태와 사례 outcome은 그대로다.
        if (d.status !== "accepted") throw invalid("수락한 항목만 고칠 수 있습니다.");
        const category = cmd.category ?? d.category;
        const route = cmd.route ?? d.route;
        const summary = cmd.summary || d.summary;
        const inform = route === "inform" ? validateInform(ctx, actor.meetingId, cmd.inform ?? d.inform) : null;
        update(ctx.db, "divergences", { id: d.id }, { category, route, summary, inform, ...triaged });
        // 내용이 바뀌면 이 항목을 연결한 draft 결정은 다시 확인해야 한다.
        if (category !== d.category || route !== d.route || summary !== d.summary || !sameInform(inform, d.inform)) {
          markLinkedDraftDecisions(ctx, actor.meetingId, [d.id]);
        }
        ev("accepted", { category, route });
        return;
      }
      case "decline": {
        if (d.status !== "candidate" && d.status !== "snoozed" && d.status !== "accepted") throw invalid("이미 기각했거나 병합한 항목입니다.");
        if (!cmd.reason) throw invalid("기각 사유를 적어야 합니다.");
        update(ctx.db, "divergences", { id: d.id }, { status: "declined", declineReason: cmd.reason, ...triaged });
        if (wasAccepted) recomputeOutcome(ctx, actor.meetingId, d.caseIds);
        ev("declined", { reason: cmd.reason }); // 사유는 여는 사람 전용 이벤트에만
        return;
      }
      case "merge": {
        if (d.status !== "candidate" && d.status !== "snoozed" && d.status !== "accepted") throw invalid("이미 기각했거나 병합한 항목은 병합할 수 없습니다.");
        if (!cmd.mergeInto) throw invalid("병합할 대상을 골라야 합니다.");
        if (cmd.mergeInto === d.id) throw invalid("자기 자신에게 병합할 수 없습니다.");
        const target = loadDivergence(ctx, actor, cmd.mergeInto);
        if (target.status !== "candidate" && target.status !== "accepted") throw invalid("후보나 수락된 항목에만 병합할 수 있습니다.");
        if (target.agendaId !== d.agendaId) throw invalid("다른 안건의 항목에는 병합할 수 없습니다.");
        const citations: Ref[] = [...target.citations];
        for (const r of d.citations) {
          if (!citations.some((x) => x.type === r.type && x.id === r.id && x.revision === r.revision)) citations.push(r);
        }
        update(ctx.db, "divergences", { id: target.id }, {
          caseIds: uniq([...target.caseIds, ...d.caseIds]),
          participantIds: uniq([...target.participantIds, ...d.participantIds]),
          citations,
          evidenceChanged: target.evidenceChanged || d.evidenceChanged,
        });
        update(ctx.db, "divergences", { id: d.id }, { status: "merged", mergedInto: target.id, ...triaged });
        // 대상의 인용이 늘었다. 원본 근거가 바뀌었으면 대상을 연결한 draft 결정도 다시 확인해야 한다.
        if (d.evidenceChanged) markLinkedDraftDecisions(ctx, actor.meetingId, [target.id]);
        recomputeOutcome(ctx, actor.meetingId, [...d.caseIds, ...target.caseIds]);
        ev("merged", { mergedInto: target.id });
        return;
      }
      case "snooze": {
        if (d.status !== "candidate") throw invalid("후보만 보류할 수 있습니다.");
        update(ctx.db, "divergences", { id: d.id }, { status: "snoozed", ...triaged });
        ev("snoozed");
        return;
      }
      case "reopen": {
        if (d.status !== "declined" && d.status !== "snoozed" && d.status !== "accepted") throw invalid("기각·보류·수락한 항목만 다시 후보로 돌릴 수 있습니다.");
        update(ctx.db, "divergences", { id: d.id }, { status: "candidate", declineReason: null, triagedBy: null, triagedAt: null });
        if (wasAccepted) recomputeOutcome(ctx, actor.meetingId, d.caseIds);
        ev("candidate");
        return;
      }
    }
  },

  "create-divergence": (ctx, actor, cmd) => {
    if (cmd.agendaId !== null) loadAgenda(ctx, actor, cmd.agendaId);
    const caseIds = uniq(cmd.caseIds);
    for (const caseId of caseIds) {
      const c = loadCase(ctx, actor, caseId);
      if (c.status !== "revealed") throw invalid("공개된 사례만 연결할 수 있습니다.");
      if (cmd.agendaId !== null && c.agendaId !== cmd.agendaId) throw invalid("연결한 사례가 이 안건의 사례가 아닙니다.");
    }
    const active = new Set(activeParticipants(ctx, actor.meetingId).map((p) => p.id));
    const participantIds = uniq(cmd.participantIds);
    if (participantIds.some((id) => !active.has(id))) throw invalid("관련 참석자는 이 회의의 참석자여야 합니다.");
    const citations = validateCitations(ctx, actor.meetingId, cmd.citations);
    const inform = cmd.route === "inform" ? validateInform(ctx, actor.meetingId, cmd.inform) : null;
    const now = ctx.now();
    const row = insert(ctx.db, "divergences", {
      id: ctx.newId("divergence"), meetingId: actor.meetingId, agendaId: cmd.agendaId, caseIds,
      category: cmd.category, summary: cmd.summary, participantIds, citations, route: cmd.route, inform,
      origin: "manual", aiRunId: null, status: "accepted", declineReason: null, mergedInto: null,
      evidenceChanged: false, createdAt: now, triagedBy: actor.participantId, triagedAt: now,
    });
    recomputeOutcome(ctx, actor.meetingId, caseIds);
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "divergence.created", targetType: "divergence", targetId: row.id, payload: { category: cmd.category, route: cmd.route } });
    return { result: { divergenceId: row.id } };
  },
};
