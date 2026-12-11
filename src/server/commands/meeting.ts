// 회의·안건·참석자 명령과 회의 생성. 담당: A1. 명세: docs/spec/domain.md, docs/spec/architecture.md
import { CreateMeetingSchema, LIMITS, type CreateMeetingInput } from "@/domain/commands";
import { DomainError, invalid, notFound } from "@/domain/errors";
import type { AgendaItem, Id } from "@/domain/types";
import { transaction, purgeVacuum } from "../db";
import { findMeetingByInviteCode, get, insert, list, query, remove, update, type ParticipantRow } from "../repo";
import { emit, type Ctx, type HandlerMap } from "../context";
import { issueToken } from "../auth";
import { generateInviteCode } from "../invite";
import { getPlan } from "../settings";
import { participantLimitMessage } from "@/domain/plan";

/** 빈 문자열은 값 없음으로 저장한다. */
const orNull = (value: string | null): string | null => (value === null || value === "" ? null : value);

const MAX_INVITE_CODE_ATTEMPTS = 5;
const GITHUB_REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** 중복 없는 회의 초대코드를 생성한다(최대 5회 재시도). */
function allocateInviteCode(db: Ctx["db"]): string {
  for (let i = 0; i < MAX_INVITE_CODE_ATTEMPTS; i++) {
    const code = generateInviteCode();
    if (!findMeetingByInviteCode(db, code)) return code;
  }
  throw new DomainError("internal", "초대코드를 생성하지 못했습니다. 잠시 후 다시 시도하세요.");
}

/** GitHub 저장소 입력을 "owner/repo"로 정규화한다. 비어 있으면 null, 형식 오류면 invalid. */
function normalizeGithubRepo(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw invalid("GitHub 저장소 형식이 올바르지 않습니다. owner/repo 또는 https://github.com/owner/repo 형식으로 입력하세요.");
    }
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || (host !== "github.com" && host !== "www.github.com") || url.search || url.hash) {
      throw invalid("GitHub 저장소 URL은 https://github.com/owner/repo 형식이어야 합니다.");
    }
    const parts = url.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
    if (parts.length !== 2) {
      throw invalid("GitHub 저장소 URL은 https://github.com/owner/repo 형식이어야 합니다.");
    }
    candidate = `${parts[0]}/${parts[1].replace(/\.git$/i, "")}`;
  } else {
    candidate = trimmed.replace(/\.git$/i, "");
  }
  if (!GITHUB_REPO_RE.test(candidate)) {
    throw invalid("GitHub 저장소 형식이 올바르지 않습니다. owner/repo 또는 https://github.com/owner/repo 형식으로 입력하세요.");
  }
  const [owner, repo] = candidate.split("/");
  if (owner === "." || owner === ".." || repo === "." || repo === ".." || owner.includes("..") || repo.includes("..")) {
    throw invalid("GitHub 저장소 형식이 올바르지 않습니다.");
  }
  return candidate;
}

/** GitHub 기본 브랜치 이름을 정규화한다. 연결 해제 시 null, 비어 있으면 "main". */
function normalizeGithubBaseBranch(raw: string | null | undefined, connected: boolean): string | null {
  if (!connected) return null;
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return "main";
  if (trimmed.includes("..") || trimmed.includes("\\") || /\s/.test(trimmed) || trimmed.startsWith("/") || trimmed.endsWith("/")) {
    throw invalid("GitHub 기준 브랜치 이름이 올바르지 않습니다.");
  }
  return trimmed;
}

/** GitHub 결정 문서 폴더 경로를 정규화하고 '..' 경로 탈출을 차단한다. */
function normalizeGithubDocsPath(raw: string | null | undefined, connected: boolean): string | null {
  if (raw !== undefined && raw !== null) {
    const trimmed = raw.trim();
    if (trimmed) {
      if (trimmed.includes("..") || trimmed.includes("\\") || trimmed.startsWith("/") || trimmed.includes("\0")) {
        throw invalid("문서 저장 경로에 '..' 또는 허용되지 않는 경로 표기를 쓸 수 없습니다.");
      }
      const cleaned = trimmed.replace(/\/+$/, "");
      const segments = cleaned.split("/");
      if (!cleaned || segments.some((s) => !s || s === "." || s === "..")) {
        throw invalid("문서 저장 경로에 '..' 또는 허용되지 않는 경로 표기를 쓸 수 없습니다.");
      }
      if (!connected) return null;
      return cleaned;
    }
  }
  return connected ? "docs/decisions" : null;
}

/** 이 회의의 삭제되지 않은 참석자. 없으면 notFound. */
function requireActiveParticipant(ctx: Ctx, meetingId: Id, participantId: Id): ParticipantRow {
  const participant = get(ctx.db, "participants", { id: participantId });
  if (!participant || participant.meetingId !== meetingId || participant.removedAt !== null) throw notFound("참석자");
  return participant;
}

function requireAgenda(ctx: Ctx, meetingId: Id, agendaId: Id): AgendaItem {
  const agenda = get(ctx.db, "agenda", { id: agendaId });
  if (!agenda || agenda.meetingId !== meetingId) throw notFound("안건");
  return agenda;
}

/** 결정권자는 이 회의의 삭제되지 않은 참석자여야 한다. */
function checkOwner(ctx: Ctx, meetingId: Id, ownerId: Id | null): void {
  if (ownerId === null) return;
  const owner = get(ctx.db, "participants", { id: ownerId });
  if (!owner || owner.meetingId !== meetingId || owner.removedAt !== null) {
    throw invalid("결정권자는 이 회의의 참석자 중에서 골라야 합니다.");
  }
}

function activeParticipants(ctx: Ctx, meetingId: Id): ParticipantRow[] {
  return list(ctx.db, "participants", { meetingId, removedAt: null });
}

export const meetingHandlers: HandlerMap = {
  "update-meeting": (ctx, actor, cmd) => {
    const meeting = get(ctx.db, "meetings", { id: actor.meetingId });
    if (!meeting) throw notFound("회의");
    update(ctx.db, "meetings", { id: meeting.id }, {
      title: cmd.title,
      scheduledAt: cmd.scheduledAt,
      goal: orNull(cmd.goal),
      nonGoals: orNull(cmd.nonGoals),
      successCriteria: orNull(cmd.successCriteria),
    });
    emit(ctx, { meetingId: meeting.id, actorId: actor.participantId, type: "meeting.updated", targetType: "meeting", targetId: meeting.id });
    return { result: { meetingId: meeting.id } };
  },

  "add-agenda": (ctx, actor, cmd) => {
    const existing = list(ctx.db, "agenda", { meetingId: actor.meetingId });
    if (existing.length >= LIMITS.agenda) throw invalid(`안건은 ${LIMITS.agenda}개까지 만들 수 있습니다.`);
    checkOwner(ctx, actor.meetingId, cmd.ownerId);
    const position = existing.reduce((max, a) => Math.max(max, a.position), -1) + 1;
    const agenda: AgendaItem = {
      id: ctx.newId("agenda"),
      meetingId: actor.meetingId,
      position,
      question: cmd.question,
      context: orNull(cmd.context),
      ownerId: cmd.ownerId,
      reversibility: cmd.reversibility,
    };
    insert(ctx.db, "agenda", agenda);
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "agenda.added", targetType: "agenda", targetId: agenda.id });
    return { result: { agendaId: agenda.id } };
  },

  "update-agenda": (ctx, actor, cmd) => {
    const agenda = requireAgenda(ctx, actor.meetingId, cmd.agendaId);
    checkOwner(ctx, actor.meetingId, cmd.ownerId);
    update(ctx.db, "agenda", { id: agenda.id }, {
      question: cmd.question,
      context: orNull(cmd.context),
      ownerId: cmd.ownerId,
      reversibility: cmd.reversibility,
    });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "agenda.updated", targetType: "agenda", targetId: agenda.id,
      payload: agenda.ownerId !== cmd.ownerId ? { ownerChanged: true, ownerId: cmd.ownerId } : {},
    });
    return { result: { agendaId: agenda.id } };
  },

  "remove-agenda": (ctx, actor, cmd) => {
    const agenda = requireAgenda(ctx, actor.meetingId, cmd.agendaId);
    const linked =
      query(ctx.db, "cards", "agendaId = ? LIMIT 1", [agenda.id]).length > 0 ||
      query(ctx.db, "cases", "agendaId = ? LIMIT 1", [agenda.id]).length > 0 ||
      query(ctx.db, "decisions", "agendaId = ? LIMIT 1", [agenda.id]).length > 0 ||
      query(ctx.db, "divergences", "agendaId = ? LIMIT 1", [agenda.id]).length > 0;
    if (linked) throw invalid("이미 입장이나 사례가 연결된 안건은 지울 수 없습니다.");
    remove(ctx.db, "agenda", { id: agenda.id });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "agenda.removed", targetType: "agenda", targetId: agenda.id,
      payload: { question: agenda.question },
    });
    return { result: { agendaId: agenda.id } };
  },
  "reorder-agenda": (ctx, actor, cmd) => {
    const current = list(ctx.db, "agenda", { meetingId: actor.meetingId });
    const currentIds = new Set(current.map((a) => a.id));
    const given = new Set(cmd.agendaIds);
    const exact =
      given.size === cmd.agendaIds.length &&
      given.size === currentIds.size &&
      cmd.agendaIds.every((agendaId) => currentIds.has(agendaId));
    if (!exact) throw invalid("이 회의의 안건을 빠짐없이 한 번씩 보내야 순서를 바꿀 수 있습니다.");
    cmd.agendaIds.forEach((agendaId, index) => {
      update(ctx.db, "agenda", { id: agendaId }, { position: index });
    });
    emit(ctx, {
      meetingId: actor.meetingId, actorId: actor.participantId, type: "agenda.reordered", targetType: "meeting", targetId: actor.meetingId,
      payload: { agendaIds: cmd.agendaIds },
    });
    return { result: { agendaIds: cmd.agendaIds } };
  },

  "add-participant": (ctx, actor, cmd) => {
    if (activeParticipants(ctx, actor.meetingId).length >= LIMITS.participants) {
      throw invalid(`참석자는 ${LIMITS.participants}명까지 넣을 수 있습니다.`);
    }
    const overPlan = participantLimitMessage(getPlan(ctx.db), activeParticipants(ctx, actor.meetingId).length + 1);
    if (overPlan) throw invalid(overPlan);
    const participant: ParticipantRow = {
      id: ctx.newId("participant"),
      meetingId: actor.meetingId,
      name: cmd.name,
      roleLabel: cmd.roleLabel,
      isOrganizer: false,
      tokenVersion: 1,
      createdAt: ctx.now(),
      removedAt: null,
    };
    insert(ctx.db, "participants", participant);
    insert(ctx.db, "submissions", { participantId: participant.id, submittedAt: null });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "participant.added", targetType: "participant", targetId: participant.id });
    // 여는 사람만 부를 수 있는 명령이므로 새 링크를 바로 돌려준다.
    return { result: { participantId: participant.id, token: issueToken(ctx.secret, participant.id, participant.tokenVersion) } };
  },

  "update-participant": (ctx, actor, cmd) => {
    const participant = requireActiveParticipant(ctx, actor.meetingId, cmd.participantId);
    update(ctx.db, "participants", { id: participant.id }, { name: cmd.name, roleLabel: cmd.roleLabel });
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "participant.updated", targetType: "participant", targetId: participant.id });
    return { result: { participantId: participant.id } };
  },

  "remove-participant": (ctx, actor, cmd) => {
    const participant = requireActiveParticipant(ctx, actor.meetingId, cmd.participantId);
    if (participant.id === actor.participantId) throw invalid("자기 자신은 참석자에서 뺄 수 없습니다.");
    if (participant.isOrganizer) throw invalid("회의를 연 사람은 참석자에서 뺄 수 없습니다.");
    const owned = list(ctx.db, "agenda", { meetingId: actor.meetingId, ownerId: participant.id });
    if (owned.length > 0) {
      throw invalid(`이 참석자가 결정권자인 안건이 ${owned.length}개 있습니다. 먼저 그 안건의 결정권자를 바꾸세요.`);
    }
    const now = ctx.now();
    update(ctx.db, "participants", { id: participant.id }, { removedAt: now });

    // 제외된 참석자는 더 이상 본인 원문을 지울 수 없으므로 같은 트랜잭션에서 비공개 원문·초안을 파기한다.
    let purgedRaw = false;
    for (const a of list(ctx.db, "artifacts", { participantId: participant.id })) {
      if (a.purgedAt === null || a.content !== "") {
        update(ctx.db, "artifacts", { id: a.id }, { content: "", purgedAt: now });
        purgedRaw = true;
      }
    }
    for (const p of list(ctx.db, "pastes", { participantId: participant.id })) {
      if (p.content !== null || p.purgedAt === null) {
        update(ctx.db, "pastes", { id: p.id }, { content: null, purgedAt: now });
        purgedRaw = true;
      }
    }
    for (const c of list(ctx.db, "candidates", { participantId: participant.id })) {
      remove(ctx.db, "candidates", { id: c.id });
      purgedRaw = true;
    }
    for (const r of list(ctx.db, "responses", { participantId: participant.id })) {
      if (r.state !== "submitted") {
        for (const s of list(ctx.db, "summaries", { responseId: r.id })) {
          remove(ctx.db, "summaries", { id: s.id });
        }
        remove(ctx.db, "responses", { id: r.id });
        purgedRaw = true;
      }
    }
    for (const run of query(ctx.db, "aiRuns", "actorId = ? AND stage IN ('extract', 'compress') AND status IN ('queued', 'running')", [participant.id])) {
      update(ctx.db, "aiRuns", { id: run.id }, { status: "failed", error: "참석자가 회의에서 제외되어 중단되었습니다.", finishedAt: now });
    }

    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "participant.removed", targetType: "participant", targetId: participant.id });
    const revealedCaseIds = revealCasesWaitingOnly(ctx, actor.meetingId, participant.id);
    return {
      result: { participantId: participant.id, revealedCaseIds },
      ...(purgedRaw ? { afterCommit: [() => purgeVacuum(ctx.db)] } : {}),
    };
  },

  "rotate-link": (ctx, actor, cmd) => {
    const participant = requireActiveParticipant(ctx, actor.meetingId, cmd.participantId);
    const tokenVersion = participant.tokenVersion + 1;
    update(ctx.db, "participants", { id: participant.id }, { tokenVersion });
    // 새 링크는 여는 사람에게 돌아간다. 그 링크로 당사자의 비공개 자료(원문·후보 인용·초안)를 열지 못하도록 같은 트랜잭션에서 파기한다.
    // 자기 링크를 이 명령으로 다시 받는 경우는 본인 자료이므로 두지만, 그 경우는 rotate-own-link를 쓴다.
    const purged = participant.id === actor.participantId
      ? 0
      : purgePrivateDrafts(ctx, participant.id, ctx.now(), "링크가 재발급되어 중단되었습니다.");
    // 공유 이벤트로 남겨 당사자가 링크가 바뀐 것을 안다(제출 전에도 participant.* 이벤트는 보인다). 링크 값은 넣지 않는다.
    emit(ctx, { meetingId: actor.meetingId, actorId: actor.participantId, type: "participant.link-rotated", targetType: "participant", targetId: participant.id });
    return {
      result: { participantId: participant.id, token: issueToken(ctx.secret, participant.id, tokenVersion) },
      ...(purged > 0 ? { afterCommit: [() => purgeVacuum(ctx.db)] } : {}),
    };
  },

  // 본인만: 여는 사람이 처음 받은 링크 사본을 무효로 만든다. 새 링크는 이 응답에서 한 번만 보인다.
  "rotate-own-link": (ctx, actor) => {
    const me = requireActiveParticipant(ctx, actor.meetingId, actor.participantId);
    const tokenVersion = me.tokenVersion + 1;
    update(ctx.db, "participants", { id: me.id }, { tokenVersion });
    emit(ctx, { meetingId: actor.meetingId, actorId: me.id, type: "participant.link-claimed", targetType: "participant", targetId: me.id });
    return { result: { token: issueToken(ctx.secret, me.id, tokenVersion) } };
  },

  "rotate-invite-code": (ctx, actor) => {
    const meeting = get(ctx.db, "meetings", { id: actor.meetingId });
    if (!meeting) throw notFound("회의");
    const inviteCode = allocateInviteCode(ctx.db);
    update(ctx.db, "meetings", { id: meeting.id }, { inviteCode });
    emit(ctx, { meetingId: meeting.id, actorId: actor.participantId, type: "meeting.invite_rotated", targetType: "meeting", targetId: meeting.id });
    return { result: { meetingId: meeting.id, inviteCode } };
  },

  "set-invite-open": (ctx, actor, cmd) => {
    const meeting = get(ctx.db, "meetings", { id: actor.meetingId });
    if (!meeting) throw notFound("회의");
    update(ctx.db, "meetings", { id: meeting.id }, { inviteOpen: cmd.open });
    emit(ctx, {
      meetingId: meeting.id, actorId: actor.participantId, type: "meeting.invite_toggled", targetType: "meeting", targetId: meeting.id,
      payload: { open: cmd.open },
    });
    return { result: { meetingId: meeting.id, inviteOpen: cmd.open } };
  },

  "set-github-repo": (ctx, actor, cmd) => {
    const meeting = get(ctx.db, "meetings", { id: actor.meetingId });
    if (!meeting) throw notFound("회의");
    const githubRepo = normalizeGithubRepo(cmd.repo);
    const connected = githubRepo !== null;
    const githubBaseBranch = !connected
      ? null
      : cmd.baseBranch === undefined
        ? (meeting.githubBaseBranch ?? "main")
        : normalizeGithubBaseBranch(cmd.baseBranch, true);
    const githubDocsPath = !connected
      ? normalizeGithubDocsPath(cmd.docsPath, false)
      : cmd.docsPath === undefined
        ? (meeting.githubDocsPath ?? "docs/decisions")
        : normalizeGithubDocsPath(cmd.docsPath, true);
    update(ctx.db, "meetings", { id: meeting.id }, { githubRepo, githubBaseBranch, githubDocsPath });
    emit(ctx, {
      meetingId: meeting.id, actorId: actor.participantId, type: "meeting.github_updated", targetType: "meeting", targetId: meeting.id,
      payload: { githubRepo },
    });
    return { result: { meetingId: meeting.id, githubRepo, githubBaseBranch, githubDocsPath } };
  },
};

/**
 * 남이 재발급한 링크(rotate-link)로 당사자의 비공개 자료를 열람하지 못하도록 같은 트랜잭션에서 파기한다.
 * - 작업물·붙여넣기 원문: 행은 "원문 지움"으로 남긴다(artifacts.content = "", pastes.content = NULL, purgedAt).
 * - 입장 후보: 모두 지운다(후보와 근거 인용은 소유자만 보는 원문 조각이다. remove-participant와 같다).
 * - 답변: 제출 전 초안과 그 요약을 지운다. 제출한 답변의 확인하지 않은 요약(공유되지 않음)도 지운다.
 * - 카드: draft 카드와, 공유 전에 철회한 카드(card.withdrawn 이벤트가 본인 전용)를 지운다. 공유된 카드는 그대로 둔다.
 * - 진행 중인 본인 전용 실행(extract·compress)은 실패로 닫는다. 결과 저장 때 입력을 다시 읽으며 원문이 없으면 저장하지 않는다.
 * 지우거나 비운 행 수를 돌려준다. 0보다 크면 부르는 쪽이 커밋 뒤 purgeVacuum을 건다.
 */
function purgePrivateDrafts(ctx: Ctx, participantId: Id, now: string, reason: string): number {
  let purged = 0;
  for (const a of list(ctx.db, "artifacts", { participantId })) {
    if (a.purgedAt === null || a.content !== "") {
      update(ctx.db, "artifacts", { id: a.id }, { content: "", purgedAt: now });
      purged++;
    }
  }
  for (const p of list(ctx.db, "pastes", { participantId })) {
    if (p.content !== null || p.purgedAt === null) {
      update(ctx.db, "pastes", { id: p.id }, { content: null, purgedAt: now });
      purged++;
    }
  }
  for (const c of list(ctx.db, "candidates", { participantId })) {
    remove(ctx.db, "candidates", { id: c.id });
    purged++;
  }
  for (const r of list(ctx.db, "responses", { participantId })) {
    const draft = r.state !== "submitted";
    for (const s of list(ctx.db, "summaries", { responseId: r.id })) {
      if (draft || s.confirmedAt === null) {
        remove(ctx.db, "summaries", { id: s.id });
        purged++;
      }
    }
    if (draft) {
      remove(ctx.db, "responses", { id: r.id });
      purged++;
    }
  }
  for (const card of query(ctx.db, "cards", "participantId = ? AND status IN ('draft', 'withdrawn')", [participantId])) {
    const neverShared = card.status === "draft"
      || query(ctx.db, "events", "type = 'card.withdrawn' AND targetId = ? AND privateTo IS NOT NULL LIMIT 1", [card.id]).length > 0;
    if (!neverShared) continue;
    remove(ctx.db, "cards", { id: card.id });
    purged++;
  }
  for (const run of query(ctx.db, "aiRuns", "actorId = ? AND stage IN ('extract', 'compress') AND status IN ('queued', 'running')", [participantId])) {
    update(ctx.db, "aiRuns", { id: run.id }, { status: "failed", error: reason, finishedAt: now });
  }
  return purged;
}

/**
 * 참석자를 뺀 뒤, 그 사람이 답 대상이던 open 사례 중 남은 대상이 모두 답한 것을 공개한다(같은 트랜잭션).
 * 공개 규칙은 cases.ts reveal과 같다. 빠진 사람은 기다리지 않으므로 missingAtReveal은 비운다.
 */
function revealCasesWaitingOnly(ctx: Ctx, meetingId: Id, removedId: Id): Id[] {
  const active = new Set(activeParticipants(ctx, meetingId).map((p) => p.id));
  const revealed: Id[] = [];
  for (const c of list(ctx.db, "cases", { meetingId, status: "open" })) {
    if (!c.answerTargets.includes(removedId)) continue;
    const answered = new Set(list(ctx.db, "answers", { caseId: c.id }).map((a) => a.participantId));
    const waiting = c.answerTargets.filter((id) => active.has(id) && !answered.has(id));
    if (waiting.length > 0) continue;
    update(ctx.db, "cases", { id: c.id }, { status: "revealed", revealedAt: ctx.now(), missingAtReveal: [] });
    emit(ctx, {
      meetingId, actorId: null, type: "case.revealed", targetType: "case", targetId: c.id, revision: c.revision,
      payload: { reason: "participant-removed" },
    });
    revealed.push(c.id);
  }
  return revealed;
}

export interface CreatedMeeting {
  meetingId: string;
  inviteCode: string | null;
  participants: { participantId: string; name: string; roleLabel: string; isOrganizer: boolean; token: string }[];
}

/** 회의 생성 입력 검증(형식, 결정권자 위치). 요금제 참석자 한도는 부르는 쪽이 본다. */
export function parseCreateMeeting(input: CreateMeetingInput): CreateMeetingInput {
  // 신뢰 경계: route가 검증하지 않았어도 여기서 다시 막는다.
  const parsed = CreateMeetingSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw invalid(`요청 형식이 맞지 않습니다: ${issue ? `${issue.path.join(".") || "(본문)"} ${issue.message}` : "알 수 없는 오류"}`);
  }
  const data = parsed.data;
  const count = 1 + data.participants.length;
  for (const item of data.agenda) {
    if (item.ownerIndex !== null && item.ownerIndex >= count) {
      throw invalid("결정권자는 이 회의의 참석자 중에서 골라야 합니다.");
    }
  }
  return data;
}

/** 명령이 아닌 진입점(행위자 없음). 회의·참석자·안건·제출 행·이벤트를 한 트랜잭션에 만든다. */
export function createMeeting(ctx: Ctx, input: CreateMeetingInput): CreatedMeeting {
  const data = parseCreateMeeting(input);
  const overPlan = participantLimitMessage(getPlan(ctx.db), 1 + data.participants.length);
  if (overPlan) throw invalid(overPlan);

  return transaction(ctx.db, () => {
    const rows = insertMeetingRows(ctx, data, { isDemo: false });
    const meetingId = rows[0].meetingId;
    const meeting = get(ctx.db, "meetings", { id: meetingId });
    return {
      meetingId,
      inviteCode: meeting?.inviteCode ?? null,
      participants: rows.map((row) => ({
        participantId: row.id,
        name: row.name,
        roleLabel: row.roleLabel,
        isOrganizer: row.isOrganizer,
        token: issueToken(ctx.secret, row.id, row.tokenVersion),
      })),
    };
  });
}

/**
 * 트랜잭션 안에서 부른다. 검증을 마친 입력으로 회의·참석자·안건·제출 행·이벤트를 넣고 참석자 행(여는 사람 먼저)을 돌려준다.
 * 링크는 만들지 않는다(부르는 쪽이 내보낼 링크만 발급한다).
 * options.isDemo 기본값은 true(체험 회의 생성 경로 호환)이며, 일반 회의 생성(createMeeting)은 false를 넘긴다.
 */
export function insertMeetingRows(ctx: Ctx, data: CreateMeetingInput, options: { isDemo?: boolean } = {}): ParticipantRow[] {
  const isDemo = options.isDemo ?? true;
  const people = [{ ...data.organizer, isOrganizer: true }, ...data.participants.map((p) => ({ ...p, isOrganizer: false }))];
  const createdAt = ctx.now();
  const meetingId = ctx.newId("meeting");
  const inviteCode = isDemo ? null : allocateInviteCode(ctx.db);
  const inviteOpen = !isDemo;
  const githubRepo = isDemo ? null : normalizeGithubRepo(data.githubRepo);
  const githubBaseBranch = githubRepo ? normalizeGithubBaseBranch(data.githubBaseBranch, true) : null;
  const githubDocsPath = isDemo ? null : normalizeGithubDocsPath(data.githubDocsPath, githubRepo !== null);
  insert(ctx.db, "meetings", {
    id: meetingId,
    title: data.title,
    scheduledAt: data.scheduledAt,
    goal: orNull(data.goal),
    nonGoals: orNull(data.nonGoals),
    successCriteria: orNull(data.successCriteria),
    collectionOpensAt: data.collectionOpensAt ?? null,
    collectionClosesAt: data.collectionClosesAt ?? null,
    inviteCode,
    inviteOpen,
    githubRepo,
    githubBaseBranch,
    githubDocsPath,
    createdAt,
  });

  // 참석자 순서는 createdAt·id 순이다(AI 입력, 브리프, 사례 대상, 백업). 한 시각을 같이 쓰면 무작위 id가 순서를 정하므로
  // 입력 순서(여는 사람 먼저)대로 1ms씩 늘린다. 최대 LIMITS.participants - 1ms 차이다.
  const base = Date.parse(createdAt);
  const rows: ParticipantRow[] = people.map((person, index) => ({
    id: ctx.newId("participant"),
    meetingId,
    name: person.name,
    roleLabel: person.roleLabel,
    isOrganizer: person.isOrganizer,
    tokenVersion: 1,
    createdAt: index === 0 ? createdAt : new Date(base + index).toISOString(),
    removedAt: null,
  }));
  for (const row of rows) {
    insert(ctx.db, "participants", row);
    insert(ctx.db, "submissions", { participantId: row.id, submittedAt: null });
  }

  data.agenda.forEach((item, position) => {
    insert(ctx.db, "agenda", {
      id: ctx.newId("agenda"),
      meetingId,
      position,
      question: item.question,
      context: orNull(item.context),
      ownerId: item.ownerIndex === null ? null : rows[item.ownerIndex].id,
      reversibility: item.reversibility,
    });
  });

  const organizer = rows[0];
  emit(ctx, {
    meetingId, actorId: organizer.id, type: "meeting.created", targetType: "meeting", targetId: meetingId,
    payload: { participants: rows.length, agenda: data.agenda.length },
  });
  return rows;
}

