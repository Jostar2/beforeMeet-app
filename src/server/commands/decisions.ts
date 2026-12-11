// 브리프·이의·결정·후속 작업·판례 명령. 담당: A2. 명세: docs/spec/domain.md "브리프", "이의", "결정", "대체", "후속 작업"
// 결정권자 = 지금 그 안건의 ownerId. 결정을 저장하면 decision.ownerId도 저장한 결정권자로 맞춘다.
import type { Actor, Ctx, HandlerMap } from "../context";
import { emit } from "../context";
import { get, insert, list, nextSeq, remove, update, type ActionRow } from "../repo";
import { computeDraftBrief } from "../brief-input";
import { buildPrecedentSnapshot } from "../precedent-snapshot";
import { loadAgenda } from "./cases";
import { createRun } from "@/ai/jobs";
import { briefItemKeys } from "@/domain/brief";
import { contentTargetIds, freeTargetIds, overlappingLive } from "../decision-targets";
import { conflict, forbidden, invalid, notFound } from "@/domain/errors";
import { precedentCode } from "@/domain/ids";
import type { AgendaItem, Concern, Decision, Id } from "@/domain/types";

// ── 공통 조회 ──────────────────────────────────────────────

/** 행위자가 지금 이 안건의 결정권자인지 확인한다. */
function requireOwner(ctx: Ctx, actor: Actor, agendaId: Id): AgendaItem {
  const agenda = loadAgenda(ctx, actor, agendaId);
  if (agenda.ownerId === null) throw invalid("결정권자가 없는 안건입니다. 여는 사람이 결정권자를 지정해야 결정을 쓸 수 있습니다.");
  if (agenda.ownerId !== actor.participantId) throw forbidden("이 안건의 결정권자만 할 수 있습니다.");
  return agenda;
}

function loadDecision(ctx: Ctx, actor: Actor, decisionId: Id): Decision {
  const d = get(ctx.db, "decisions", { id: decisionId });
  if (!d || d.meetingId !== actor.meetingId) throw notFound("결정");
  return d;
}

function loadAction(ctx: Ctx, actor: Actor, actionId: Id): ActionRow {
  const a = get(ctx.db, "actions", { id: actionId });
  if (!a || a.meetingId !== actor.meetingId) throw notFound("후속 작업");
  return a;
}

function loadConcern(ctx: Ctx, actor: Actor, concernId: Id): Concern {
  const c = get(ctx.db, "concerns", { id: concernId });
  if (!c || c.meetingId !== actor.meetingId) throw notFound("이의");
  return c;
}

/**
 * 같은 근거(갈린 지점·정렬 항목)에 이미 작성 중인 결정이 있으면 막는다. 승인된 결정도 막되, supersedes가 그 승인된 결정의
 * 판례를 가리키면 대체하려는 새 결정이므로 허용한다(이미 대체된 옛 판례의 결정도 막지 않는다).
 * 한 안건에 결정을 여러 건 둘 수 있으므로 같은 안건이라는 이유만으로는 막지 않는다. 연결 대상이 비어 있는 결정은 안건 전체에 해당한다.
 */
function requireNoLiveDecision(ctx: Ctx, meetingId: Id, agendaId: Id, divergenceIds: readonly Id[], exceptId: Id | null = null, supersedes: Id | null = null): void {
  requireNoBlockingApproved(ctx, meetingId, agendaId, divergenceIds, exceptId, supersedes);
  if (overlappingLive(ctx.db, meetingId, agendaId, divergenceIds, exceptId).some((d) => d.status === "draft")) {
    throw invalid("이 안건의 같은 갈린 지점에 이미 작성 중인 결정이 있습니다. 그 결정을 고치거나, 다른 갈린 지점을 연결하세요.");
  }
}

function requireNoBlockingApproved(ctx: Ctx, meetingId: Id, agendaId: Id, divergenceIds: readonly Id[], exceptId: Id | null, supersedes: Id | null): void {
  const blocking = overlappingLive(ctx.db, meetingId, agendaId, divergenceIds, exceptId).filter((d) => {
    if (d.status !== "approved") return false;
    if (supersedes === null) return true;
    if (d.precedentId === supersedes) return false;
    const p = d.precedentId ? get(ctx.db, "precedents", { id: d.precedentId }) : null;
    return !(p && p.status === "superseded");
  });
  if (blocking.length > 0) throw invalid("같은 갈린 지점에 이미 승인된 결정이 있습니다. 바꾸려면 그 결정의 결정 노트를 대체하는 새 결정을 쓰세요.");
}

/**
 * 대체할 판례. 이 회의의 판례이거나 이 회의에 연결된(precedentLinks) 판례만 고를 수 있다.
 * 그 밖의 판례는 있는지조차 알리지 않는다(not_found).
 */
function loadSupersedable(ctx: Ctx, meetingId: Id, precedentId: Id) {
  const p = get(ctx.db, "precedents", { id: precedentId });
  const linked = p ? get(ctx.db, "precedentLinks", { meetingId, precedentId: p.id }) : null;
  if (!p || (p.meetingId !== meetingId && !linked)) throw notFound("대체할 결정 노트");
  return p;
}

function acceptedDecisionBasisIds(ctx: Ctx, meetingId: Id, agendaId: Id): Set<Id> {
  const divIds = list(ctx.db, "divergences", { meetingId, agendaId, status: "accepted" }).map((d) => d.id);
  const alnIds = list(ctx.db, "alignments", { meetingId, agendaId, status: "accepted" })
    .filter((a) => a.bucket === "decide" && !a.evidenceChanged)
    .map((a) => a.id);
  return new Set([...divIds, ...alnIds]);
}

function latestBrief(ctx: Ctx, meetingId: Id) {
  const briefs = list(ctx.db, "briefs", { meetingId }, "version");
  return briefs.at(-1) ?? null;
}

/** 이 갈린 지점들과, mergedInto로 거기에 (여러 단계로) 합쳐진 항목들. */
function withMergedSources(ctx: Ctx, meetingId: Id, ids: Id[]): Set<Id> {
  const out = new Set(ids);
  const merged = list(ctx.db, "divergences", { meetingId, status: "merged" });
  for (let grew = true; grew;) {
    grew = false;
    for (const m of merged) {
      if (m.mergedInto && out.has(m.mergedInto) && !out.has(m.id)) {
        out.add(m.id);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * 결정 승인을 막는 열린 이의: 이 결정, 그 갈린 지점(병합돼 들어온 항목 포함),
 * 브리프의 "decide:<agendaId>" / "decide-aln:<agendaId>" 항목과
 * 그 갈린 지점의 inform·owner-div 및 해당 안건 정렬의 inform-aln 항목.
 */
function blockingConcerns(ctx: Ctx, d: Decision): Concern[] {
  const divs = withMergedSources(ctx, d.meetingId, d.divergenceIds);
  const agendaAlnIds = new Set(list(ctx.db, "alignments", { meetingId: d.meetingId, agendaId: d.agendaId }).map((a) => a.id));
  for (const id of d.divergenceIds) {
    if (get(ctx.db, "alignments", { id })) agendaAlnIds.add(id);
  }
  return list(ctx.db, "concerns", { meetingId: d.meetingId, status: "open" }).filter((c) =>
    (c.targetType === "decision" && c.targetId === d.id)
    || (c.targetType === "divergence" && divs.has(c.targetId))
    || (c.targetType === "brief-item" && (
      c.targetId === `decide:${d.agendaId}`
      || c.targetId === `decide-aln:${d.agendaId}`
      || [...divs].some((id) => c.targetId === `inform:${id}` || c.targetId === `owner-div:${id}`)
      || [...agendaAlnIds].some((id) => c.targetId === `inform-aln:${id}`)
    )));
}

const UNSAFE_LINK = /^\s*(javascript|data|vbscript|file):/i;

export const decisionHandlers: HandlerMap = {
  // ── 브리프·판례 연결 (여는 사람: dispatch가 확인) ──────────

  "publish-brief": (ctx, actor, cmd) => {
    const content = computeDraftBrief(ctx.db, actor.meetingId);
    if (content.inputHash !== cmd.expectedInputHash) throw conflict("브리프가 그 사이 바뀌었습니다. 다시 확인한 뒤 게시하세요.");
    const version = (latestBrief(ctx, actor.meetingId)?.version ?? 0) + 1;
    const id = ctx.newId("brief");
    insert(ctx.db, "briefs", {
      id, meetingId: actor.meetingId, version, content, organizerNote: cmd.organizerNote,
      publishedBy: actor.participantId, publishedAt: ctx.now(),
    });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "brief.published", targetType: "brief", targetId: id, revision: version, payload: { version, inputHash: content.inputHash } });
    return { result: { briefId: id, version } };
  },

  "link-precedent": (ctx, actor, cmd) => {
    const p = get(ctx.db, "precedents", { id: cmd.precedentId });
    if (!p) throw notFound("결정 노트");
    const link = get(ctx.db, "precedentLinks", { meetingId: actor.meetingId, precedentId: p.id });
    if (cmd.linked) {
      if (link) throw invalid("이미 이 회의에 연결된 결정 노트입니다.");
      if (p.status !== "active") throw invalid("대체된 결정 노트는 연결할 수 없습니다. 대체한 결정 노트를 연결하세요.");
      insert(ctx.db, "precedentLinks", { meetingId: actor.meetingId, precedentId: p.id, linkedBy: actor.participantId, linkedAt: ctx.now() });
    } else {
      if (!link) throw invalid("이 회의에 연결되지 않은 결정 노트입니다.");
      remove(ctx.db, "precedentLinks", { meetingId: actor.meetingId, precedentId: p.id });
    }
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: cmd.linked ? "precedent.linked" : "precedent.unlinked", targetType: "precedent", targetId: p.id, payload: { code: p.code } });
  },

  // ── 이의 ──────────────────────────────────────────────────

  "raise-concern": (ctx, actor, cmd) => {
    if (cmd.targetType === "decision") {
      const d = loadDecision(ctx, actor, cmd.targetId);
      if (d.status === "approved") throw invalid("승인된 결정에는 이의를 걸 수 없습니다. 새 결정 노트로 대체하세요.");
    } else if (cmd.targetType === "divergence") {
      const d = get(ctx.db, "divergences", { id: cmd.targetId });
      // 일반 참석자는 accepted 항목만 본다. 볼 수 없는 항목은 없는 것과 같은 문장으로 답한다.
      if (!d || d.meetingId !== actor.meetingId || (!actor.isOrganizer && d.status !== "accepted")) throw notFound("갈린 지점");
      if (d.status !== "accepted") throw invalid("수락된 갈린 지점에만 이의를 걸 수 있습니다.");
    } else {
      // 초안 브리프는 여는 사람만 본다. 일반 참석자는 최신 게시본의 항목에만 걸 수 있다.
      const published = latestBrief(ctx, actor.meetingId);
      const keys = actor.isOrganizer ? briefItemKeys(computeDraftBrief(ctx.db, actor.meetingId)) : new Set<string>();
      if (published) for (const k of briefItemKeys(published.content)) keys.add(k);
      if (!keys.has(cmd.targetId)) throw notFound("브리프 항목");
    }
    const id = ctx.newId("concern");
    insert(ctx.db, "concerns", {
      id, meetingId: actor.meetingId, targetType: cmd.targetType, targetId: cmd.targetId, raiserId: actor.participantId,
      text: cmd.text, status: "open", resolvedBy: null, reason: null, createdAt: ctx.now(), resolvedAt: null,
    });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "concern.raised", targetType: "concern", targetId: id, payload: { targetType: cmd.targetType, targetId: cmd.targetId } });
    return { result: { concernId: id } };
  },

  "resolve-concern": (ctx, actor, cmd) => {
    const c = loadConcern(ctx, actor, cmd.concernId);
    if (c.raiserId !== actor.participantId) throw forbidden("이의는 건 사람만 해결할 수 있습니다.");
    if (c.status !== "open") throw invalid("열린 이의만 해결할 수 있습니다.");
    update(ctx.db, "concerns", { id: c.id }, { status: "resolved", resolvedBy: actor.participantId, resolvedAt: ctx.now() });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "concern.resolved", targetType: "concern", targetId: c.id, payload: { targetType: c.targetType, targetId: c.targetId } });
  },

  "dismiss-concern": (ctx, actor, cmd) => {
    const c = loadConcern(ctx, actor, cmd.concernId);
    if (c.targetType === "decision") {
      const d = loadDecision(ctx, actor, c.targetId);
      const agenda = loadAgenda(ctx, actor, d.agendaId);
      if (agenda.ownerId !== actor.participantId) throw forbidden("결정에 걸린 이의는 그 안건의 결정권자만 기각할 수 있습니다.");
    } else if (!actor.isOrganizer) {
      throw forbidden("브리프 항목·갈린 지점에 걸린 이의는 회의를 연 사람만 기각할 수 있습니다.");
    }
    if (c.status !== "open") throw invalid("열린 이의만 기각할 수 있습니다.");
    update(ctx.db, "concerns", { id: c.id }, { status: "dismissed", resolvedBy: actor.participantId, reason: cmd.reason, resolvedAt: ctx.now() });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "concern.dismissed", targetType: "concern", targetId: c.id, payload: { targetType: c.targetType, targetId: c.targetId, reason: cmd.reason } });
  },

  // ── 결정 (결정권자) ───────────────────────────────────────

  "draft-decision": (ctx, actor, cmd) => {
    requireOwner(ctx, actor, cmd.agendaId);
    const targets = contentTargetIds(ctx.db, actor.meetingId, cmd.agendaId);
    const free = freeTargetIds(ctx.db, actor.meetingId, cmd.agendaId);
    if (targets.length === 0) {
      const ownerItems = list(ctx.db, "divergences", { meetingId: actor.meetingId, agendaId: cmd.agendaId, status: "accepted" }).filter((d) => d.category === "owner").length;
      throw invalid(ownerItems > 0
        ? `이 안건에는 결정할 내용 항목이 없고, 결정권자가 정해지지 않았다는 항목 ${ownerItems}개가 있습니다. 먼저 누가 정할지부터 정하세요.`
        : "이 안건에는 결정할 내용 항목(처리 경로가 결정인 갈린 지점)이 없어 AI 초안을 만들 수 없습니다. 알릴 항목은 알리면 풀립니다.");
    }
    const chosen = cmd.divergenceIds ? [...new Set(cmd.divergenceIds)] : free;
    if (chosen.length === 0) throw invalid("이 안건의 결정할 내용 항목이 모두 이미 결정에 연결돼 있습니다.");
    if (chosen.some((id) => !targets.includes(id))) throw invalid("AI 초안은 이 안건의 수락된 내용 결정 항목에 대해서만 만들 수 있습니다.");
    if (chosen.some((id) => !free.includes(id))) throw invalid("고른 항목 중 이미 다른 결정에 연결된 것이 있습니다.");
    const runId = createRun(ctx, actor, { stage: "decision-draft", agendaId: cmd.agendaId, divergenceIds: chosen });
    return { result: { runId }, afterCommit: [() => ctx.ai.start(runId)] };
  },

  "save-decision": (ctx, actor, cmd) => {
    requireOwner(ctx, actor, cmd.agendaId);
    const accepted = acceptedDecisionBasisIds(ctx, actor.meetingId, cmd.agendaId);
    const divergenceIds = [...new Set(cmd.divergenceIds)];
    if (divergenceIds.some((id) => !accepted.has(id))) throw invalid("결정에는 이 안건의 수락된 갈린 지점만 연결할 수 있습니다.");
    if (cmd.supersedes !== null) {
      const p = loadSupersedable(ctx, actor.meetingId, cmd.supersedes);
      if (p.status !== "active") throw invalid("이미 대체된 결정 노트는 다시 대체할 수 없습니다.");
    }
    const fields = {
      divergenceIds, ownerId: actor.participantId, statement: cmd.statement, rationale: cmd.rationale,
      dissent: cmd.dissent, consequences: cmd.consequences, confirmation: cmd.confirmation, reviewAt: cmd.reviewAt,
      appliesWhen: cmd.appliesWhen, supersedes: cmd.supersedes,
    };
    const now = ctx.now();

    if (cmd.decisionId === null) {
      requireNoLiveDecision(ctx, actor.meetingId, cmd.agendaId, divergenceIds, null, cmd.supersedes);
      const id = ctx.newId("decision");
      insert(ctx.db, "decisions", {
        id, meetingId: actor.meetingId, agendaId: cmd.agendaId, ...fields, origin: "manual", aiRunId: null,
        revision: 1, status: "draft", evidenceChanged: false, approvedRevision: null, approvedAt: null,
        precedentId: null, createdAt: now, updatedAt: now,
      });
      emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "decision.saved", targetType: "decision", targetId: id, revision: 1 });
      return { result: { decisionId: id, revision: 1 } };
    }

    const d = loadDecision(ctx, actor, cmd.decisionId);
    if (d.agendaId !== cmd.agendaId) throw invalid("결정의 안건이 맞지 않습니다.");
    if (d.status === "approved") throw invalid("승인된 결정은 고칠 수 없습니다. 새 결정으로 결정 노트를 대체하세요.");
    if (cmd.expectedRevision === null || d.revision !== cmd.expectedRevision) throw conflict();
    if (d.status !== "draft") requireNoLiveDecision(ctx, actor.meetingId, cmd.agendaId, divergenceIds, d.id, cmd.supersedes);
    // draft를 고칠 때도 대체 대상을 빼면 승인된 결정과 겹치므로 막는다.
    else requireNoBlockingApproved(ctx, actor.meetingId, cmd.agendaId, divergenceIds, d.id, cmd.supersedes);
    const revision = d.revision + 1;
    update(ctx.db, "decisions", { id: d.id }, {
      ...fields, status: "draft", revision, origin: d.origin === "ai-draft" ? "ai-edited" : d.origin,
      evidenceChanged: false, updatedAt: now,
    });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "decision.saved", targetType: "decision", targetId: d.id, revision });
    return { result: { decisionId: d.id, revision } };
  },

  "set-decision-status": (ctx, actor, cmd) => {
    const d = loadDecision(ctx, actor, cmd.decisionId);
    requireOwner(ctx, actor, d.agendaId);
    if (d.status === "approved") throw invalid("승인된 결정의 상태는 바꿀 수 없습니다.");
    if (d.revision !== cmd.expectedRevision) throw conflict();
    if (d.status === cmd.status) throw invalid("이미 그 상태입니다.");
    if (cmd.status === "draft") requireNoLiveDecision(ctx, actor.meetingId, d.agendaId, d.divergenceIds, d.id, d.supersedes);
    // 내용이 바뀌지 않으므로 revision은 그대로 둔다.
    update(ctx.db, "decisions", { id: d.id }, { status: cmd.status, updatedAt: ctx.now() });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "decision.status-changed", targetType: "decision", targetId: d.id, revision: d.revision, payload: { from: d.status, to: cmd.status } });
  },

  "approve-decision": (ctx, actor, cmd) => {
    const d = loadDecision(ctx, actor, cmd.decisionId);
    requireOwner(ctx, actor, d.agendaId);
    if (d.ownerId !== actor.participantId) throw forbidden("결정권자가 바뀌었습니다. 새 결정권자가 결정을 다시 저장한 뒤 승인하세요.");
    if (d.status !== "draft") throw invalid("작성 중인 결정만 승인할 수 있습니다.");
    if (d.revision !== cmd.expectedRevision) throw conflict();
    if (!d.statement.trim() || !d.rationale.trim()) throw invalid("결정과 이유를 모두 적어야 승인할 수 있습니다.");
    if (d.evidenceChanged) throw invalid("결정의 근거가 바뀌었습니다. 다시 확인하고 저장한 뒤 승인하세요.");
    const open = blockingConcerns(ctx, d);
    if (open.length > 0) throw invalid(`열린 이의가 ${open.length}개 있어 승인할 수 없습니다.`);
    const accepted = acceptedDecisionBasisIds(ctx, d.meetingId, d.agendaId);
    if (d.divergenceIds.some((id) => !accepted.has(id))) throw invalid("연결한 갈린 지점 중 수락 상태가 아닌 것이 있습니다. 결정을 다시 저장하세요.");
    // 저장 뒤 연결이 풀렸을 수 있으므로 승인할 때도 범위를 다시 본다.
    const old = d.supersedes ? loadSupersedable(ctx, d.meetingId, d.supersedes) : null;
    if (old && old.status !== "active") throw invalid("대체할 결정 노트가 이미 대체되었습니다. 결정을 다시 저장하세요.");
    requireNoBlockingApproved(ctx, d.meetingId, d.agendaId, d.divergenceIds, d.id, d.supersedes);

    const now = ctx.now();
    const approved: Decision = { ...d, status: "approved", approvedRevision: d.revision, approvedAt: now };
    const seq = nextSeq(ctx.db, "precedents");
    const precedentId = ctx.newId("precedent");
    const code = precedentCode(seq);
    insert(ctx.db, "precedents", {
      id: precedentId, seq, code, decisionId: d.id, meetingId: d.meetingId,
      snapshot: buildPrecedentSnapshot(ctx.db, approved), status: "active", supersededBy: null,
      supersedes: old?.id ?? null, evidenceChanged: false, createdAt: now,
    });
    update(ctx.db, "decisions", { id: d.id }, { status: "approved", approvedRevision: d.revision, approvedAt: now, precedentId, updatedAt: now });
    emit(ctx, { meetingId: d.meetingId, actorId: actor.participantId, type: "decision.approved", targetType: "decision", targetId: d.id, revision: d.revision, payload: { precedentId, code } });
    emit(ctx, { meetingId: d.meetingId, actorId: actor.participantId, type: "precedent.created", targetType: "precedent", targetId: precedentId, payload: { code, decisionId: d.id, supersedes: old?.id ?? null } });
    if (old) {
      update(ctx.db, "precedents", { id: old.id }, { status: "superseded", supersededBy: precedentId });
      emit(ctx, { meetingId: d.meetingId, actorId: actor.participantId, type: "precedent.superseded", targetType: "precedent", targetId: old.id, payload: { code: old.code, supersededBy: precedentId, supersededByCode: code } });
    }
    return { result: { precedentId, code } };
  },

  // ── 후속 작업 ─────────────────────────────────────────────

  "add-action": (ctx, actor, cmd) => {
    const d = loadDecision(ctx, actor, cmd.decisionId);
    requireOwner(ctx, actor, d.agendaId);
    const assignee = get(ctx.db, "participants", { id: cmd.assigneeId });
    if (!assignee || assignee.meetingId !== actor.meetingId || assignee.removedAt) throw invalid("담당자는 이 회의의 참석자여야 합니다.");
    const id = ctx.newId("action");
    insert(ctx.db, "actions", { id, meetingId: actor.meetingId, decisionId: d.id, assigneeId: assignee.id, text: cmd.text, status: "proposed", link: null, updatedAt: ctx.now() });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "action.added", targetType: "action", targetId: id, payload: { decisionId: d.id, assigneeId: assignee.id } });
    return { result: { actionId: id } };
  },

  "remove-action": (ctx, actor, cmd) => {
    const a = loadAction(ctx, actor, cmd.actionId);
    const d = loadDecision(ctx, actor, a.decisionId);
    requireOwner(ctx, actor, d.agendaId);
    if (a.status !== "proposed") throw invalid("담당자가 수락한 후속 작업은 지울 수 없습니다.");
    remove(ctx.db, "actions", { id: a.id });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "action.removed", targetType: "action", targetId: a.id, payload: { decisionId: d.id } });
  },

  "accept-action": (ctx, actor, cmd) => {
    const a = loadAction(ctx, actor, cmd.actionId);
    if (a.assigneeId !== actor.participantId) throw forbidden("후속 작업은 담당자만 수락할 수 있습니다.");
    if (a.status !== "proposed") throw invalid("제안된 후속 작업만 수락할 수 있습니다.");
    update(ctx.db, "actions", { id: a.id }, { status: "accepted", updatedAt: ctx.now() });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "action.accepted", targetType: "action", targetId: a.id, payload: { decisionId: a.decisionId } });
  },

  "reflect-action": (ctx, actor, cmd) => {
    const a = loadAction(ctx, actor, cmd.actionId);
    if (a.assigneeId !== actor.participantId) throw forbidden("후속 작업은 담당자만 반영할 수 있습니다.");
    if (a.status !== "accepted") throw invalid("수락한 후속 작업만 반영함으로 표시할 수 있습니다.");
    if (!cmd.link) throw invalid("반영한 작업물 링크를 남겨야 합니다.");
    if (UNSAFE_LINK.test(cmd.link)) throw invalid("이 형식의 링크는 남길 수 없습니다. 웹 주소나 경로를 적으세요.");
    update(ctx.db, "actions", { id: a.id }, { status: "reflected", link: cmd.link, updatedAt: ctx.now() });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "action.reflected", targetType: "action", targetId: a.id, payload: { decisionId: a.decisionId, link: cmd.link } });
  },
};
