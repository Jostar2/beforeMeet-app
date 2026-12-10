// 안건별 답변·자료·요약·정렬 명령. 담당: 수집 흐름.
import { conflict, forbidden, invalid, notFound } from "@/domain/errors";
import { scanSensitiveContent } from "@/domain/sensitive";
import type { AlignmentStatus, Paste, Response, StanceCard, Summary } from "@/domain/types";
import { get, insert, list, remove, update } from "../repo";
import { emit, type Ctx, type HandlerMap } from "../context";
import { purgeVacuum } from "../db";
import { assertNoExtractionInFlight, clearExcludedQuotes } from "./stance";

function requireAgenda(ctx: Ctx, meetingId: string, agendaId: string) {
  const agenda = get(ctx.db, "agenda", { id: agendaId });
  if (!agenda || agenda.meetingId !== meetingId) throw invalid("이 회의의 안건이 아닙니다.");
  return agenda;
}

function collectionOpen(ctx: Ctx, meetingId: string): boolean {
  const meeting = get(ctx.db, "meetings", { id: meetingId });
  const state = meeting?.alignState ?? "manual";
  return state !== "closed" && state !== "aligned";
}

export const responseHandlers: HandlerMap = {
  "save-response": (ctx, actor, cmd) => {
    requireAgenda(ctx, actor.meetingId, cmd.agendaId);
    if (!collectionOpen(ctx, actor.meetingId)) {
      throw invalid("수집이 마감되어 답변을 고칠 수 없습니다.");
    }

    const existing = get(ctx.db, "responses", { agendaId: cmd.agendaId, participantId: actor.participantId });
    const now = ctx.now();

    if (!existing) {
      if (cmd.expectedRevision !== null) throw conflict("답변이 아직 없습니다. expectedRevision을 null로 보내세요.");
      const row: Response = {
        id: ctx.newId("response"),
        meetingId: actor.meetingId,
        agendaId: cmd.agendaId,
        participantId: actor.participantId,
        thought: cmd.thought,
        blocker: cmd.blocker,
        state: "draft",
        submittedAt: null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      };
      insert(ctx.db, "responses", row);
      emit(ctx, {
        meetingId: actor.meetingId, actorId: actor.participantId, type: "response.created",
        targetType: "response", targetId: row.id, revision: 1,
        payload: { agendaId: cmd.agendaId }, privateTo: actor.participantId,
      });
      return { result: { responseId: row.id, revision: 1 } };
    }

    if (existing.state === "submitted") throw invalid("이미 제출한 답변은 고칠 수 없습니다.");
    // 덮어쓰기 방지: 고칠 때는 반드시 지금 revision을 보내야 한다. null로 보내면 남의 편집을 지울 수 있다.
    if (cmd.expectedRevision === null) throw conflict("답변이 이미 있습니다. expectedRevision에 지금 revision을 넣으세요.");
    if (existing.revision !== cmd.expectedRevision) throw conflict();

    const nextRevision = existing.revision + 1;
    update(ctx.db, "responses", { id: existing.id }, {
      thought: cmd.thought, blocker: cmd.blocker, revision: nextRevision, updatedAt: now,
    });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "response.updated",
      targetType: "response", targetId: existing.id, revision: nextRevision,
      payload: { agendaId: cmd.agendaId }, privateTo: actor.participantId,
    });
    return { result: { responseId: existing.id, revision: nextRevision } };
  },

  "submit-response": (ctx, actor, cmd) => {
    requireAgenda(ctx, actor.meetingId, cmd.agendaId);

    const existing = get(ctx.db, "responses", { agendaId: cmd.agendaId, participantId: actor.participantId });
    if (!existing) throw notFound("답변");
    if (existing.state === "submitted") throw invalid("이미 제출된 답변입니다.");
    if (existing.revision !== cmd.expectedRevision) throw conflict("답변이 바뀌었습니다. 다시 확인한 뒤 제출해 주세요.");
    const currentSummary = get(ctx.db, "summaries", { responseId: existing.id });
    if (cmd.expectedSummaryRevision !== null && currentSummary?.revision !== cmd.expectedSummaryRevision) {
      throw conflict("압축문이 바뀌었습니다. 다시 확인한 뒤 제출해 주세요.");
    }
    const summary = cmd.expectedSummaryRevision === null ? null : currentSummary;
    if (!existing.thought.trim()) throw invalid("답변 내용이 비어 있습니다.");
    if (!collectionOpen(ctx, actor.meetingId)) throw invalid("수집이 마감되어 답변을 제출할 수 없습니다.");

    const now = ctx.now();
    update(ctx.db, "responses", { id: existing.id }, { state: "submitted", submittedAt: now, updatedAt: now });
    // 사람이 제출한 문장만 기존 공유 카드·근거 검증 경로에 연결한다. 초안과 paste 원문은 옮기지 않는다.
    const sentences: { text: string; kind: StanceCard["kind"]; origin: StanceCard["origin"] }[] = [
      { text: existing.thought, kind: "assumption", origin: "manual" },
      ...(existing.blocker?.trim() ? [{ text: existing.blocker, kind: "question" as const, origin: "manual" as const }] : []),
      ...(summary?.text.trim() ? [{ text: summary.text, kind: "assumption" as const, origin: summary.origin === "manual" ? "manual" as const : summary.origin === "ai-edited" ? "ai-edited" as const : "ai-verbatim" as const }] : []),
    ];
    const seen = new Set<string>();
    for (const sentence of sentences) {
      const text = sentence.text.trim();
      if (seen.has(text)) continue;
      seen.add(text);
      const card: StanceCard = {
        id: ctx.newId("card"), meetingId: actor.meetingId, participantId: actor.participantId,
        agendaId: cmd.agendaId, kind: sentence.kind, text, origin: sentence.origin, candidateId: null,
        revision: 1, status: "shared", createdAt: now, updatedAt: now,
      };
      insert(ctx.db, "cards", card);
      emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "card.shared", targetType: "card", targetId: card.id, revision: 1, payload: { responseId: existing.id } });
    }
    if (summary) update(ctx.db, "summaries", { id: summary.id }, { confirmedAt: now });

    // 안건 하나만 낸 뒤 남은 안건의 다른 답을 먼저 보지 않도록, 모든 안건을 제출해야 열람을 연다.
    const submittedAgendas = new Set(list(ctx.db, "responses", { participantId: actor.participantId, state: "submitted" }).map((r) => r.agendaId));
    const allSubmitted = list(ctx.db, "agenda", { meetingId: actor.meetingId }).every((a) => submittedAgendas.has(a.id));
    let purgedArtifacts = false;
    if (allSubmitted) {
      assertNoExtractionInFlight(ctx, actor.participantId, now);
      const submission = get(ctx.db, "submissions", { participantId: actor.participantId });
      if (submission) update(ctx.db, "submissions", { participantId: actor.participantId }, { submittedAt: submission.submittedAt ?? now });
      else insert(ctx.db, "submissions", { participantId: actor.participantId, submittedAt: now });
      for (const a of list(ctx.db, "artifacts", { participantId: actor.participantId })) {
        if (a.purgedAt === null && a.content !== "") {
          update(ctx.db, "artifacts", { id: a.id }, { content: "", purgedAt: now });
          purgedArtifacts = true;
        }
      }
      // submit-stance와 같다: 카드 근거가 아닌 제외 후보의 인용은 원문과 함께 비운다.
      if (clearExcludedQuotes(ctx, actor.participantId) > 0) purgedArtifacts = true;
    }

    // 해당 안건의 이 참석자 paste 파기 (content NULL, purgedAt 기록)
    const pastes = list(ctx.db, "pastes", { agendaId: cmd.agendaId, participantId: actor.participantId });
    let purgedPastes = 0;
    for (const p of pastes) {
      if (p.content !== null) {
        update(ctx.db, "pastes", { id: p.id }, { content: null, purgedAt: now });
        purgedPastes++;
      }
    }

    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "response.submitted",
      targetType: "response", targetId: existing.id,
      payload: { agendaId: cmd.agendaId, purged: pastes.length }, privateTo: actor.participantId,
    });
    // 실제로 지운 행이 있을 때만 VACUUM한다(안건마다 제출하므로 지울 것이 없는 제출이 많다).
    return {
      result: { responseId: existing.id, submittedAt: now },
      ...(purgedPastes > 0 || purgedArtifacts ? { afterCommit: [() => purgeVacuum(ctx.db)] } : {}),
    };
  },

  "add-paste": (ctx, actor, cmd) => {
    requireAgenda(ctx, actor.meetingId, cmd.agendaId);

    const existing = get(ctx.db, "responses", { agendaId: cmd.agendaId, participantId: actor.participantId });
    if (existing?.state === "submitted") throw invalid("제출 후에는 자료를 붙여넣을 수 없습니다.");
    // 제출(일괄 submit-stance 또는 모든 안건 제출)로 원문을 지운 뒤에 붙이면 지워지지 않은 채 남으므로 막는다(add-artifact와 같다).
    if (get(ctx.db, "submissions", { participantId: actor.participantId })?.submittedAt) {
      throw invalid("입장을 제출한 뒤에는 자료를 붙여넣을 수 없습니다. 답변은 직접 적어 주세요.");
    }
    if (cmd.content.length > 20000) throw invalid("자료는 20,000자를 넘을 수 없습니다.");
    const sensitiveReason = scanSensitiveContent(cmd.content);
    if (sensitiveReason) throw invalid(sensitiveReason);

    const now = ctx.now();
    const paste: Paste = {
      id: ctx.newId("paste"),
      meetingId: actor.meetingId,
      agendaId: cmd.agendaId,
      participantId: actor.participantId,
      label: cmd.label,
      content: cmd.content,
      purgedAt: null,
      charCount: cmd.content.length,
      createdAt: now,
    };
    insert(ctx.db, "pastes", paste);
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "paste.added",
      targetType: "paste", targetId: paste.id,
      payload: { agendaId: cmd.agendaId, label: paste.label, charCount: paste.charCount },
      privateTo: actor.participantId,
    });
    return { result: { pasteId: paste.id } };
  },

  "delete-paste": (ctx, actor, cmd) => {
    const paste = get(ctx.db, "pastes", { id: cmd.pasteId });
    if (!paste || paste.meetingId !== actor.meetingId) throw notFound("자료");
    if (paste.participantId !== actor.participantId) throw forbidden("자기 자료만 지울 수 있습니다.");

    remove(ctx.db, "pastes", { id: cmd.pasteId });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "paste.deleted",
      targetType: "paste", targetId: paste.id,
      payload: { agendaId: paste.agendaId }, privateTo: actor.participantId,
    });
    return { result: { pasteId: paste.id } };
  },

  "update-summary": (ctx, actor, cmd) => {
    const response = get(ctx.db, "responses", { id: cmd.responseId });
    if (!response || response.meetingId !== actor.meetingId) throw notFound("답변");
    if (response.participantId !== actor.participantId) throw forbidden("자기 답변의 요약만 고칠 수 있습니다.");
    if (response.state === "submitted") throw invalid("이미 제출한 답변의 요약은 고칠 수 없습니다.");

    const existing = get(ctx.db, "summaries", { responseId: cmd.responseId });
    const now = ctx.now();

    if (!existing) {
      if (cmd.expectedRevision !== 0) throw conflict("요약이 없습니다. expectedRevision을 0으로 보내세요.");
      const row: Summary = {
        id: ctx.newId("summary"),
        responseId: cmd.responseId,
        text: cmd.text,
        origin: "manual",
        confirmedAt: null,
        revision: 1,
        aiRunId: null,
        createdAt: now,
        updatedAt: now,
      };
      insert(ctx.db, "summaries", row);
      emit(ctx, {
        meetingId: actor.meetingId, actorId: actor.participantId, type: "summary.updated",
        targetType: "summary", targetId: row.id, revision: 1,
        payload: { responseId: cmd.responseId }, privateTo: actor.participantId,
      });
      return { result: { summaryId: row.id, revision: 1 } };
    }

    if (existing.revision !== cmd.expectedRevision) throw conflict();
    const nextRevision = existing.revision + 1;
    update(ctx.db, "summaries", { id: existing.id }, { text: cmd.text, origin: "manual", revision: nextRevision, updatedAt: now });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "summary.updated",
      targetType: "summary", targetId: existing.id, revision: nextRevision,
      payload: { responseId: cmd.responseId }, privateTo: actor.participantId,
    });
    return { result: { summaryId: existing.id, revision: nextRevision } };
  },

  "accept-alignment": (ctx, actor, cmd) => {
    const aln = get(ctx.db, "alignments", { id: cmd.alignmentId });
    if (!aln || aln.meetingId !== actor.meetingId) throw notFound("정렬 항목");
    if (aln.status !== "proposed") throw invalid("이미 처리된 정렬 항목입니다.");
    if (aln.evidenceChanged) throw invalid("근거가 바뀌었습니다. 다시 정렬한 뒤 확인해 주세요.");
    const now = ctx.now();
    update(ctx.db, "alignments", { id: aln.id }, {
      status: "accepted" as AlignmentStatus, acceptedBy: actor.participantId, acceptedAt: now,
    });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "alignment.accepted",
      targetType: "alignment", targetId: aln.id,
      payload: { agendaId: aln.agendaId, bucket: aln.bucket },
    });
    return { result: { alignmentId: aln.id } };
  },

  "dismiss-alignment": (ctx, actor, cmd) => {
    const aln = get(ctx.db, "alignments", { id: cmd.alignmentId });
    if (!aln || aln.meetingId !== actor.meetingId) throw notFound("정렬 항목");
    if (aln.status !== "proposed") throw invalid("이미 처리된 정렬 항목입니다.");
    update(ctx.db, "alignments", { id: aln.id }, {
      status: "dismissed" as AlignmentStatus, declineReason: cmd.reason,
    });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "alignment.dismissed",
      targetType: "alignment", targetId: aln.id,
      payload: { agendaId: aln.agendaId, reason: cmd.reason },
    });
    return { result: { alignmentId: aln.id } };
  },

  "close-collection": (ctx, actor, cmd) => {
    const meeting = get(ctx.db, "meetings", { id: cmd.meetingId });
    if (!meeting || meeting.id !== actor.meetingId) throw notFound("회의");
    const state = meeting.alignState ?? "manual";
    if (state === "closed" || state === "aligned") throw invalid("수집이 이미 마감되었습니다.");
    update(ctx.db, "meetings", { id: meeting.id }, { alignState: "closed" });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "collection.closed",
      targetType: "meeting", targetId: meeting.id, payload: {},
    });
    return { result: { meetingId: meeting.id } };
  },
};
