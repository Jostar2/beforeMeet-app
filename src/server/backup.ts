// 판례집·회의 JSON 내보내기·가져오기(복원).
// 사적 원문(작업물·후보·붙여넣기·미제출 답변·초안 카드·예상 답)은 내보내기에도 가져오기에도 들어가지 않는다.
import {
  MEETING_EXPORT_FORMAT, MeetingExportBundleSchema, PrecedentImportSchema,
  type MeetingExportBundle,
} from "@/domain/backup";
import { forbidden, invalid, notFound } from "@/domain/errors";
import { precedentCode } from "@/domain/ids";
import { participantLimitMessage } from "@/domain/plan";
import type { Decision, Id, InformSpec, Ref } from "@/domain/types";
import { issueToken } from "./auth";
import { computeDraftBrief } from "./brief-input";
import { emit, type Actor, type Ctx } from "./context";
import { transaction } from "./db";
import { buildPrecedentSnapshot } from "./precedent-snapshot";
import { get, insert, list, nextSeq, query, update } from "./repo";
import { getPlan } from "./settings";
import { DEMO_UNSUPPORTED_MESSAGE, isDemoMeeting, rejectDemoActor } from "./demo/marker";

export function exportMeetingBundle(ctx: Ctx, actor: Actor): MeetingExportBundle {
  if (!actor.isOrganizer) throw forbidden("회의를 연 사람만 백업을 내보낼 수 있습니다.");
  // 체험 회의의 재생 결과가 가져오기로 체험이 아닌 회의에 들어가지 않게 한다.
  if (isDemoMeeting(ctx.db, actor.meetingId)) throw invalid(DEMO_UNSUPPORTED_MESSAGE);
  const meeting = get(ctx.db, "meetings", { id: actor.meetingId });
  if (!meeting) throw notFound("회의");

  const activeParticipants = list(ctx.db, "participants", { meetingId: meeting.id, removedAt: null })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const pids = new Set(activeParticipants.map((p) => p.id));

  const submissions = list(ctx.db, "submissions")
    .filter((s) => pids.has(s.participantId));
  const submittedByPid = new Map(submissions.map((s) => [s.participantId, s.submittedAt]));
  const iSubmitted = Boolean(submittedByPid.get(actor.participantId));
  const othersSubmitted = activeParticipants.some((p) => p.id !== actor.participantId && Boolean(submittedByPid.get(p.id)));
  if (!iSubmitted && othersSubmitted) {
    throw forbidden("내 입장을 먼저 제출해야 공유 산출물이 포함된 회의 백업을 내보낼 수 있습니다.");
  }

  const agenda = list(ctx.db, "agenda", { meetingId: meeting.id }, "position");
  const agendaIds = new Set(agenda.map((a) => a.id));

  // 공유된 카드만 내보낸다(draft·withdrawn 제외).
  const cards = iSubmitted
    ? list(ctx.db, "cards", { meetingId: meeting.id, status: "shared" }).filter((c) => pids.has(c.participantId))
    : [];
  const cardIds = new Set(cards.map((c) => c.id));

  const responses = iSubmitted
    ? list(ctx.db, "responses", { meetingId: meeting.id, state: "submitted" })
      .filter((r) => pids.has(r.participantId) && agendaIds.has(r.agendaId) && r.submittedAt !== null)
    : [];

  const paraphrases = iSubmitted
    ? list(ctx.db, "paraphrases", { meetingId: meeting.id })
      .filter((p) => pids.has(p.authorId) && cardIds.has(p.cardId))
    : [];

  // draft 사례와 predicted(AI 예상 답)는 내보내지 않는다.
  const cases = iSubmitted
    ? query(ctx.db, "cases", `meetingId = ? AND status IN ('open', 'revealed')`, [meeting.id], "ORDER BY createdAt")
    : [];
  const revealedCaseIds = new Set(cases.filter((c) => c.status === "revealed").map((c) => c.id));
  const answers = iSubmitted
    ? cases
      .filter((c) => revealedCaseIds.has(c.id))
      .flatMap((c) => list(ctx.db, "answers", { caseId: c.id }))
      .filter((a) => pids.has(a.participantId))
    : [];

  const divergences = iSubmitted ? list(ctx.db, "divergences", { meetingId: meeting.id }) : [];
  const alignments = iSubmitted ? list(ctx.db, "alignments", { meetingId: meeting.id }) : [];
  const concerns = iSubmitted ? list(ctx.db, "concerns", { meetingId: meeting.id }) : [];
  const decisions = iSubmitted ? list(ctx.db, "decisions", { meetingId: meeting.id }) : [];
  const decisionIds = new Set(decisions.map((d) => d.id));
  const actions = iSubmitted
    ? query(ctx.db, "actions", "meetingId = ?", [meeting.id], "ORDER BY rowid")
      .filter((a) => decisionIds.has(a.decisionId) && pids.has(a.assigneeId))
    : [];
  const briefs = iSubmitted ? list(ctx.db, "briefs", { meetingId: meeting.id }, "version") : [];

  return {
    format: MEETING_EXPORT_FORMAT,
    exportedAt: ctx.now(),
    meeting: {
      id: meeting.id,
      title: meeting.title,
      scheduledAt: meeting.scheduledAt,
      goal: meeting.goal,
      nonGoals: meeting.nonGoals,
      successCriteria: meeting.successCriteria,
      collectionOpensAt: meeting.collectionOpensAt ?? null,
      collectionClosesAt: meeting.collectionClosesAt ?? null,
      alignState: meeting.alignState ?? "manual",
      createdAt: meeting.createdAt,
    },
    participants: activeParticipants.map((p) => ({
      id: p.id,
      name: p.name,
      roleLabel: p.roleLabel,
      isOrganizer: p.isOrganizer,
      submittedAt: submittedByPid.get(p.id) ?? null,
      createdAt: p.createdAt,
    })),
    agenda: agenda.map((a) => ({
      id: a.id,
      position: a.position,
      question: a.question,
      context: a.context,
      ownerId: a.ownerId && pids.has(a.ownerId) ? a.ownerId : null,
      reversibility: a.reversibility,
    })),
    cards: cards.map((c) => ({
      id: c.id,
      participantId: c.participantId,
      agendaId: c.agendaId,
      kind: c.kind,
      text: c.text,
      origin: c.origin,
      revision: c.revision,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    })),
    responses: responses.map((r) => ({
      id: r.id,
      agendaId: r.agendaId,
      participantId: r.participantId,
      thought: r.thought,
      blocker: r.blocker,
      submittedAt: r.submittedAt!,
      revision: r.revision,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    })),
    paraphrases: paraphrases.map((p) => ({
      id: p.id,
      cardId: p.cardId,
      cardRevision: p.cardRevision,
      authorId: p.authorId,
      text: p.text,
      status: p.status,
      reason: p.reason,
      createdAt: p.createdAt,
      respondedAt: p.respondedAt,
    })),
    cases: cases.map((c) => ({
      id: c.id,
      agendaId: c.agendaId,
      scenario: c.scenario,
      question: c.question,
      rationale: c.rationale,
      discriminating: c.discriminating,
      origin: c.origin,
      revision: c.revision,
      status: c.status as "open" | "revealed",
      outcome: c.outcome,
      answerTargets: c.answerTargets.filter((id) => pids.has(id)),
      revealedAt: c.revealedAt,
      missingAtReveal: c.missingAtReveal.filter((id) => pids.has(id)),
      createdAt: c.createdAt,
    })),
    answers: answers.map((a) => ({
      id: a.id,
      caseId: a.caseId,
      participantId: a.participantId,
      stance: a.stance,
      answer: a.answer,
      reason: a.reason,
      cardIds: a.cardIds.filter((id) => cardIds.has(id)),
      revision: a.revision,
      submittedAt: a.submittedAt,
    })),
    divergences: divergences.map((d) => ({
      id: d.id,
      agendaId: d.agendaId,
      caseIds: d.caseIds,
      category: d.category,
      summary: d.summary,
      participantIds: d.participantIds.filter((id) => pids.has(id)),
      citations: d.citations,
      route: d.route,
      inform: d.inform,
      origin: d.origin,
      status: d.status,
      declineReason: d.declineReason,
      mergedInto: d.mergedInto,
      evidenceChanged: d.evidenceChanged,
      createdAt: d.createdAt,
      triagedBy: d.triagedBy && pids.has(d.triagedBy) ? d.triagedBy : null,
      triagedAt: d.triagedAt,
    })),
    alignments: alignments.map((a) => ({
      id: a.id,
      agendaId: a.agendaId,
      bucket: a.bucket,
      category: a.category,
      summary: a.summary,
      participantIds: a.participantIds.filter((id) => pids.has(id)),
      citations: a.citations,
      route: a.route,
      inform: a.inform,
      origin: a.origin,
      status: a.status,
      confidence: a.confidence,
      note: a.note,
      declineReason: a.declineReason,
      evidenceChanged: a.evidenceChanged,
      createdAt: a.createdAt,
      acceptedBy: a.acceptedBy && pids.has(a.acceptedBy) ? a.acceptedBy : null,
      acceptedAt: a.acceptedAt,
    })),
    concerns: concerns.map((c) => ({
      id: c.id,
      targetType: c.targetType,
      targetId: c.targetId,
      raiserId: c.raiserId,
      text: c.text,
      status: c.status,
      resolvedBy: c.resolvedBy && pids.has(c.resolvedBy) ? c.resolvedBy : null,
      reason: c.reason,
      createdAt: c.createdAt,
      resolvedAt: c.resolvedAt,
    })),
    decisions: decisions.map((d) => ({
      id: d.id,
      agendaId: d.agendaId,
      divergenceIds: d.divergenceIds,
      ownerId: d.ownerId,
      statement: d.statement,
      rationale: d.rationale,
      dissent: d.dissent,
      consequences: d.consequences,
      confirmation: d.confirmation,
      reviewAt: d.reviewAt,
      appliesWhen: d.appliesWhen,
      origin: d.origin,
      revision: d.revision,
      status: d.status,
      evidenceChanged: d.evidenceChanged,
      approvedRevision: d.approvedRevision,
      approvedAt: d.approvedAt,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    })),
    actions: actions.map((a) => ({
      id: a.id,
      decisionId: a.decisionId,
      assigneeId: a.assigneeId,
      text: a.text,
      status: a.status,
      link: a.link,
      updatedAt: a.updatedAt,
    })),
    briefs: briefs.map((b) => ({
      version: b.version,
      organizerNote: b.organizerNote,
      publishedBy: b.publishedBy,
      publishedAt: b.publishedAt,
    })),
  };
}

export interface ImportedMeetingResult {
  meetingId: Id;
  organizerToken: string | null;
  participants: { participantId: Id; name: string; roleLabel: string; isOrganizer: boolean; token: string }[];
}

export function importMeetingBundle(ctx: Ctx, raw: unknown): ImportedMeetingResult {
  const parsed = MeetingExportBundleSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw invalid(`회의 백업 JSON 형식이 올바르지 않습니다(${first ? `${first.path.join(".")}: ${first.message}` : "스키마 불일치"}).`);
  }
  const b = parsed.data;
  const organizers = b.participants.filter((p) => p.isOrganizer);
  if (organizers.length !== 1) throw invalid("회의 백업에는 여는 사람(isOrganizer)이 정확히 1명이어야 합니다.");

  const limitMsg = participantLimitMessage(getPlan(ctx.db), b.participants.length);
  if (limitMsg) throw invalid(limitMsg);

  return transaction(ctx.db, () => {
    const now = ctx.now();
    const meetingId = ctx.newId("meeting");
    const pMap = new Map<Id, Id>();
    const aMap = new Map<Id, Id>();
    const cardMap = new Map<Id, Id>();
    const paraMap = new Map<Id, Id>();
    const caseMap = new Map<Id, Id>();
    const ansMap = new Map<Id, Id>();
    const divMap = new Map<Id, Id>();
    const alnMap = new Map<Id, Id>();
    const decMap = new Map<Id, Id>();

    insert(ctx.db, "meetings", {
      id: meetingId,
      title: b.meeting.title,
      scheduledAt: b.meeting.scheduledAt,
      goal: b.meeting.goal,
      nonGoals: b.meeting.nonGoals,
      successCriteria: b.meeting.successCriteria,
      collectionOpensAt: b.meeting.collectionOpensAt ?? null,
      collectionClosesAt: b.meeting.collectionClosesAt ?? null,
      alignState: b.meeting.alignState,
      collectNotifiedAt: null,
      reminderNotifiedAt: null,
      createdAt: b.meeting.createdAt,
    });

    const issued: ImportedMeetingResult["participants"] = [];
    for (const p of b.participants) {
      if (pMap.has(p.id)) throw invalid("중복된 참석자 ID가 있습니다.");
      const newPid = ctx.newId("participant");
      pMap.set(p.id, newPid);
      insert(ctx.db, "participants", {
        id: newPid,
        meetingId,
        name: p.name,
        roleLabel: p.roleLabel,
        isOrganizer: p.isOrganizer,
        tokenVersion: 1,
        slackUserId: null,
        createdAt: p.createdAt,
        removedAt: null,
      });
      insert(ctx.db, "submissions", { participantId: newPid, submittedAt: p.submittedAt });
      issued.push({
        participantId: newPid,
        name: p.name,
        roleLabel: p.roleLabel,
        isOrganizer: p.isOrganizer,
        token: issueToken(ctx.secret, newPid, 1),
      });
    }

    const sortedAgenda = [...b.agenda].sort((x, y) => x.position - y.position);
    sortedAgenda.forEach((ag, index) => {
      if (aMap.has(ag.id)) throw invalid("중복된 안건 ID가 있습니다.");
      const newAid = ctx.newId("agenda");
      aMap.set(ag.id, newAid);
      const ownerId = ag.ownerId ? (pMap.get(ag.ownerId) ?? null) : null;
      insert(ctx.db, "agenda", {
        id: newAid,
        meetingId,
        position: index,
        question: ag.question,
        context: ag.context,
        ownerId,
        reversibility: ag.reversibility,
      });
    });

    for (const c of b.cards) {
      const pid = pMap.get(c.participantId);
      if (!pid) throw invalid("카드의 참석자 참조가 유효하지 않습니다.");
      const aid = c.agendaId ? aMap.get(c.agendaId) ?? null : null;
      if (c.agendaId && !aid) throw invalid("카드의 안건 참조가 유효하지 않습니다.");
      const newCid = ctx.newId("card");
      cardMap.set(c.id, newCid);
      insert(ctx.db, "cards", {
        id: newCid,
        participantId: pid,
        meetingId,
        agendaId: aid,
        kind: c.kind,
        text: c.text,
        origin: c.origin,
        candidateId: null,
        revision: c.revision,
        status: "shared",
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      });
    }

    for (const r of b.responses) {
      const pid = pMap.get(r.participantId);
      const aid = aMap.get(r.agendaId);
      if (!pid || !aid) continue;
      insert(ctx.db, "responses", {
        id: ctx.newId("response"),
        meetingId,
        agendaId: aid,
        participantId: pid,
        thought: r.thought,
        blocker: r.blocker,
        state: "submitted",
        submittedAt: r.submittedAt,
        revision: r.revision,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      });
    }

    for (const pp of b.paraphrases) {
      const cid = cardMap.get(pp.cardId);
      const authorId = pMap.get(pp.authorId);
      if (!cid || !authorId) continue;
      const newId = ctx.newId("paraphrase");
      paraMap.set(pp.id, newId);
      insert(ctx.db, "paraphrases", {
        id: newId,
        meetingId,
        cardId: cid,
        cardRevision: pp.cardRevision,
        authorId,
        text: pp.text,
        status: pp.status,
        reason: pp.reason,
        createdAt: pp.createdAt,
        respondedAt: pp.respondedAt,
      });
    }

    for (const cs of b.cases) {
      const aid = aMap.get(cs.agendaId);
      if (!aid) throw invalid("사례의 안건 참조가 유효하지 않습니다.");
      const newCaseId = ctx.newId("case");
      caseMap.set(cs.id, newCaseId);
      insert(ctx.db, "cases", {
        id: newCaseId,
        meetingId,
        agendaId: aid,
        scenario: cs.scenario,
        question: cs.question,
        rationale: cs.rationale,
        predicted: [],
        discriminating: cs.discriminating,
        origin: cs.origin,
        aiRunId: null,
        revision: cs.revision,
        status: cs.status,
        outcome: cs.outcome,
        answerTargets: cs.answerTargets.map((id) => pMap.get(id)).filter((x): x is Id => Boolean(x)),
        revealedAt: cs.revealedAt,
        missingAtReveal: cs.missingAtReveal.map((id) => pMap.get(id)).filter((x): x is Id => Boolean(x)),
        createdAt: cs.createdAt,
      });
    }

    for (const ans of b.answers) {
      const cid = caseMap.get(ans.caseId);
      const pid = pMap.get(ans.participantId);
      if (!cid || !pid) continue;
      const newAnsId = ctx.newId("answer");
      ansMap.set(ans.id, newAnsId);
      insert(ctx.db, "answers", {
        id: newAnsId,
        caseId: cid,
        participantId: pid,
        stance: ans.stance,
        answer: ans.answer,
        reason: ans.reason,
        cardIds: ans.cardIds.map((id) => cardMap.get(id)).filter((x): x is Id => Boolean(x)),
        revision: ans.revision,
        submittedAt: ans.submittedAt,
      });
    }

    const remapRef = (r: Ref): Ref | null => {
      if (r.type === "card") {
        const id = cardMap.get(r.id);
        return id ? { type: "card", id, revision: r.revision } : null;
      }
      if (r.type === "answer") {
        const id = ansMap.get(r.id);
        return id ? { type: "answer", id, revision: r.revision } : null;
      }
      const id = paraMap.get(r.id);
      return id ? { type: "paraphrase", id, revision: r.revision } : null;
    };

    const remapInform = (inf: InformSpec | null): InformSpec | null => {
      if (!inf) return null;
      const fromId = pMap.get(inf.fromId);
      const toIds = inf.toIds.map((id) => pMap.get(id)).filter((x): x is Id => Boolean(x));
      if (!fromId || toIds.length === 0) return null;
      return { fromId, toIds, what: inf.what };
    };

    for (const d of b.divergences) divMap.set(d.id, ctx.newId("divergence"));
    for (const d of b.divergences) {
      const newDivId = divMap.get(d.id)!;
      const aid = d.agendaId ? (aMap.get(d.agendaId) ?? null) : null;
      insert(ctx.db, "divergences", {
        id: newDivId,
        meetingId,
        agendaId: aid,
        caseIds: d.caseIds.map((id) => caseMap.get(id)).filter((x): x is Id => Boolean(x)),
        category: d.category,
        summary: d.summary,
        participantIds: d.participantIds.map((id) => pMap.get(id)).filter((x): x is Id => Boolean(x)),
        citations: d.citations.map(remapRef).filter((x): x is Ref => x !== null),
        route: d.route,
        inform: remapInform(d.inform),
        origin: d.origin,
        aiRunId: null,
        status: d.status,
        declineReason: d.declineReason,
        mergedInto: d.mergedInto ? (divMap.get(d.mergedInto) ?? null) : null,
        evidenceChanged: d.evidenceChanged,
        createdAt: d.createdAt,
        triagedBy: d.triagedBy ? (pMap.get(d.triagedBy) ?? null) : null,
        triagedAt: d.triagedAt,
      });
    }

    for (const aln of b.alignments) {
      const aid = aMap.get(aln.agendaId);
      if (!aid) continue;
      const newAlnId = ctx.newId("alignment");
      alnMap.set(aln.id, newAlnId);
      insert(ctx.db, "alignments", {
        id: newAlnId,
        meetingId,
        agendaId: aid,
        bucket: aln.bucket,
        category: aln.category,
        summary: aln.summary,
        participantIds: aln.participantIds.map((id) => pMap.get(id)).filter((x): x is Id => Boolean(x)),
        citations: aln.citations.map(remapRef).filter((x): x is Ref => x !== null),
        route: aln.route,
        inform: remapInform(aln.inform),
        origin: aln.origin,
        aiRunId: null,
        status: aln.status,
        confidence: aln.confidence,
        note: aln.note,
        declineReason: aln.declineReason,
        evidenceChanged: aln.evidenceChanged,
        createdAt: aln.createdAt,
        acceptedBy: aln.acceptedBy ? (pMap.get(aln.acceptedBy) ?? null) : null,
        acceptedAt: aln.acceptedAt,
      });
    }

    for (const dec of b.decisions) {
      const aid = aMap.get(dec.agendaId);
      const ownerId = pMap.get(dec.ownerId);
      if (!aid || !ownerId) continue;
      const newDecId = ctx.newId("decision");
      decMap.set(dec.id, newDecId);
      const divergenceIds = dec.divergenceIds
        .map((id) => divMap.get(id) ?? alnMap.get(id))
        .filter((x): x is Id => Boolean(x));
      insert(ctx.db, "decisions", {
        id: newDecId,
        meetingId,
        agendaId: aid,
        divergenceIds,
        ownerId,
        statement: dec.statement,
        rationale: dec.rationale,
        dissent: dec.dissent,
        consequences: dec.consequences,
        confirmation: dec.confirmation,
        reviewAt: dec.reviewAt,
        appliesWhen: dec.appliesWhen,
        supersedes: null,
        origin: dec.origin,
        aiRunId: null,
        revision: dec.revision,
        status: dec.status,
        evidenceChanged: dec.evidenceChanged,
        approvedRevision: dec.approvedRevision,
        approvedAt: dec.approvedAt,
        precedentId: null,
        createdAt: dec.createdAt,
        updatedAt: dec.updatedAt,
      });
    }

    for (const act of b.actions) {
      const did = decMap.get(act.decisionId);
      const pid = pMap.get(act.assigneeId);
      if (!did || !pid) continue;
      insert(ctx.db, "actions", {
        id: ctx.newId("action"),
        meetingId,
        decisionId: did,
        assigneeId: pid,
        text: act.text,
        status: act.status,
        link: act.link,
        updatedAt: act.updatedAt,
      });
    }

    // 승인된 결정들은 복원된 회의 행 기준으로 판례 스냅샷을 재조립한다.
    for (const dec of list(ctx.db, "decisions", { meetingId, status: "approved" })) {
      const approvedAt = dec.approvedAt ?? dec.updatedAt;
      const withAt: Decision = { ...dec, approvedAt };
      const seq = nextSeq(ctx.db, "precedents");
      const precedentId = ctx.newId("precedent");
      const code = precedentCode(seq);
      insert(ctx.db, "precedents", {
        id: precedentId,
        seq,
        code,
        decisionId: dec.id,
        meetingId,
        snapshot: buildPrecedentSnapshot(ctx.db, withAt),
        status: "active",
        supersededBy: null,
        supersedes: null,
        evidenceChanged: dec.evidenceChanged,
        createdAt: approvedAt,
      });
      update(ctx.db, "decisions", { id: dec.id }, { precedentId, approvedAt });
    }

    const remapBriefKey = (key: string): string => {
      const idx = key.indexOf(":");
      if (idx < 0) return key;
      const prefix = key.slice(0, idx);
      const rest = key.slice(idx + 1);
      if (prefix === "decide" || prefix === "decide-aln" || prefix === "owner") {
        return `${prefix}:${aMap.get(rest) ?? rest}`;
      }
      if (prefix === "inform" || prefix === "owner-div") {
        return `${prefix}:${divMap.get(rest) ?? rest}`;
      }
      if (prefix === "inform-aln" || prefix === "aligned-aln") {
        return `${prefix}:${alnMap.get(rest) ?? rest}`;
      }
      if (prefix === "aligned") {
        return `${prefix}:${caseMap.get(rest) ?? rest}`;
      }
      return key;
    };

    for (const c of b.concerns) {
      const raiserId = pMap.get(c.raiserId);
      if (!raiserId) continue;
      let targetId: string | null = c.targetId;
      if (c.targetType === "decision") targetId = decMap.get(c.targetId) ?? null;
      else if (c.targetType === "divergence") targetId = divMap.get(c.targetId) ?? null;
      else targetId = remapBriefKey(c.targetId);
      if (!targetId) continue;
      insert(ctx.db, "concerns", {
        id: ctx.newId("concern"),
        meetingId,
        targetType: c.targetType,
        targetId,
        raiserId,
        text: c.text,
        status: c.status,
        resolvedBy: c.resolvedBy ? (pMap.get(c.resolvedBy) ?? null) : null,
        reason: c.reason,
        createdAt: c.createdAt,
        resolvedAt: c.resolvedAt,
      });
    }

    const sortedBriefs = [...b.briefs].sort((x, y) => x.version - y.version);
    if (sortedBriefs.length > 0) {
      const content = computeDraftBrief(ctx.db, meetingId);
      const organizerId = issued.find((x) => x.isOrganizer)!.participantId;
      sortedBriefs.forEach((br, idx) => {
        insert(ctx.db, "briefs", {
          id: ctx.newId("brief"),
          meetingId,
          version: idx + 1,
          content,
          organizerNote: br.organizerNote,
          publishedBy: pMap.get(br.publishedBy) ?? organizerId,
          publishedAt: br.publishedAt,
        });
      });
    }

    const organizer = issued.find((p) => p.isOrganizer) ?? null;
    emit(ctx, {
      meetingId,
      actorId: organizer?.participantId ?? null,
      type: "meeting.imported",
      targetType: "meeting",
      targetId: meetingId,
      payload: { title: b.meeting.title, participants: issued.length, restoredAt: now },
    });

    return {
      meetingId,
      organizerToken: organizer?.token ?? null,
      participants: issued,
    };
  });
}

export interface ImportedPrecedentSummary {
  id: Id;
  code: string;
  statement: string;
  linkedToMeetingId: Id | null;
}

/**
 * 판례 JSON 가져오기.
 * - 관리자(actor === null) 또는 회의를 연 사람(actor.isOrganizer === true)이 실행한다.
 * - 별도 보관 회의 행을 만들어 현재 진행 중인 회의의 안건·결정 탭을 오염시키지 않으면서 외래키 무결성을 지킨다.
 * - 여는 사람이 가져온 active 판례는 해당 회의에 자동으로 precedentLinks로 연결해 즉시 열람·참조되게 한다.
 */
export function importPrecedents(ctx: Ctx, raw: unknown, actor: Actor | null): ImportedPrecedentSummary[] {
  // 체험 회의 참석자는 가져오지 못한다(가져온 판례·보관 회의 행에는 체험 표식이 없어 정리되지 않는다).
  rejectDemoActor(ctx.db, actor);
  if (actor && !actor.isOrganizer) {
    throw forbidden("회의를 연 사람이나 관리자만 결정 노트 JSON을 가져올 수 있습니다.");
  }
  const parsed = PrecedentImportSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw invalid(`결정 노트 JSON 형식이 올바르지 않습니다(${first ? `${first.path.join(".")}: ${first.message}` : "스키마 불일치"}).`);
  }

  return transaction(ctx.db, () => {
    const now = ctx.now();
    const out: ImportedPrecedentSummary[] = [];

    for (const item of parsed.data.precedents) {
      const s = item.snapshot;
      const archiveMeetingId = ctx.newId("meeting");
      insert(ctx.db, "meetings", {
        id: archiveMeetingId,
        title: s.meetingTitle,
        scheduledAt: null,
        goal: s.goal,
        nonGoals: null,
        successCriteria: null,
        collectionOpensAt: null,
        collectionClosesAt: null,
        alignState: "closed",
        collectNotifiedAt: null,
        reminderNotifiedAt: null,
        createdAt: item.createdAt ?? s.approvedAt,
      });

      const participantByName = new Map<string, Id>();
      const ensureParticipant = (name: string, roleLabel: string, isOrganizer: boolean): Id => {
        const key = `${name}\u0000${roleLabel}`;
        const found = participantByName.get(key);
        if (found) return found;
        const pid = ctx.newId("participant");
        insert(ctx.db, "participants", {
          id: pid,
          meetingId: archiveMeetingId,
          name,
          roleLabel: roleLabel || "참석자",
          isOrganizer,
          tokenVersion: 1,
          slackUserId: null,
          createdAt: s.approvedAt,
          removedAt: null,
        });
        participantByName.set(key, pid);
        return pid;
      };

      const ownerId = ensureParticipant(s.owner.name, s.owner.roleLabel || "결정권자", true);
      const agendaId = ctx.newId("agenda");
      insert(ctx.db, "agenda", {
        id: agendaId,
        meetingId: archiveMeetingId,
        position: 0,
        question: s.agendaQuestion,
        context: null,
        ownerId,
        reversibility: "two-way",
      });

      const decisionId = ctx.newId("decision");
      const seq = nextSeq(ctx.db, "precedents");
      const precedentId = ctx.newId("precedent");
      const code = precedentCode(seq);

      insert(ctx.db, "decisions", {
        id: decisionId,
        meetingId: archiveMeetingId,
        agendaId,
        divergenceIds: [],
        ownerId,
        statement: s.decision.statement,
        rationale: s.decision.rationale,
        dissent: s.decision.dissent,
        consequences: s.decision.consequences,
        confirmation: s.decision.confirmation,
        reviewAt: s.decision.reviewAt,
        appliesWhen: s.decision.appliesWhen,
        supersedes: null,
        origin: s.decision.origin,
        aiRunId: null,
        revision: 1,
        status: "approved",
        evidenceChanged: item.evidenceChanged,
        approvedRevision: 1,
        approvedAt: s.approvedAt,
        precedentId,
        createdAt: item.createdAt ?? s.approvedAt,
        updatedAt: s.approvedAt,
      });

      const actionItems = item.actions ?? s.actions.map((a) => ({ assignee: a.assignee, text: a.text, status: "proposed" as const, link: null }));
      for (const act of actionItems) {
        const assigneeId = ensureParticipant(act.assignee, "담당", false);
        insert(ctx.db, "actions", {
          id: ctx.newId("action"),
          meetingId: archiveMeetingId,
          decisionId,
          assigneeId,
          text: act.text,
          status: act.status,
          link: act.link,
          updatedAt: s.approvedAt,
        });
      }

      insert(ctx.db, "precedents", {
        id: precedentId,
        seq,
        code,
        decisionId,
        meetingId: archiveMeetingId,
        snapshot: s,
        status: item.status,
        supersededBy: null,
        supersedes: null,
        evidenceChanged: item.evidenceChanged,
        createdAt: item.createdAt ?? s.approvedAt,
      });

      let linkedToMeetingId: Id | null = null;
      if (actor && item.status === "active") {
        insert(ctx.db, "precedentLinks", {
          meetingId: actor.meetingId,
          precedentId,
          linkedBy: actor.participantId,
          linkedAt: now,
        });
        emit(ctx, {
          meetingId: actor.meetingId,
          actorId: actor.participantId,
          type: "precedent.linked",
          targetType: "precedent",
          targetId: precedentId,
          payload: { code, imported: true },
        });
        linkedToMeetingId = actor.meetingId;
      }

      out.push({ id: precedentId, code, statement: s.decision.statement, linkedToMeetingId });
    }

    return out;
  });
}
