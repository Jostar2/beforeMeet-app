// 안건별 답변·자료·요약·정렬 명령. 담당: 수집 흐름.
import { conflict, forbidden, invalid, notFound } from "@/domain/errors";
import type { AlignmentStatus, Paste, Response, Summary } from "@/domain/types";
import { get, insert, list, remove, update } from "../repo";
import { emit, type Actor, type Ctx, type HandlerMap } from "../context";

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
    if (!existing.thought.trim()) throw invalid("답변 내용이 비어 있습니다.");
    if (!collectionOpen(ctx, actor.meetingId)) throw invalid("수집이 마감되어 답변을 제출할 수 없습니다.");

    const now = ctx.now();
    update(ctx.db, "responses", { id: existing.id }, { state: "submitted", submittedAt: now, updatedAt: now });
    // 남의 입장 열람 게이트(제출 전 열람 금지)는 submissions 테이블을 본다. 답변 제출도 여기를 채워야 열린다.
    const submission = get(ctx.db, "submissions", { participantId: actor.participantId });
    if (submission) update(ctx.db, "submissions", { participantId: actor.participantId }, { submittedAt: submission.submittedAt ?? now });
    else insert(ctx.db, "submissions", { participantId: actor.participantId, submittedAt: now });

    // 해당 안건의 이 참석자 paste 파기 (content NULL, purgedAt 기록)
    const pastes = list(ctx.db, "pastes", { agendaId: cmd.agendaId, participantId: actor.participantId });
    for (const p of pastes) {
      if (p.content !== null) update(ctx.db, "pastes", { id: p.id }, { content: null, purgedAt: now });
    }

    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "response.submitted",
      targetType: "response", targetId: existing.id,
      payload: { agendaId: cmd.agendaId, purged: pastes.length }, privateTo: actor.participantId,
    });
    return { result: { responseId: existing.id, submittedAt: now } };
  },

  "add-paste": (ctx, actor, cmd) => {
    requireAgenda(ctx, actor.meetingId, cmd.agendaId);

    const existing = get(ctx.db, "responses", { agendaId: cmd.agendaId, participantId: actor.participantId });
    if (existing?.state === "submitted") throw invalid("제출 후에는 자료를 붙여넣을 수 없습니다.");
    if (cmd.content.length > 20000) throw invalid("자료는 20,000자를 넘을 수 없습니다.");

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
