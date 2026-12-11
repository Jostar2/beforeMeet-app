// 초대코드 생성·정규화·사전 미리보기·합류 로직.
// 미리보기(lookupJoinPreview)는 회의·안건 질문·주관자 이름·참석자 수·요금제 상한만 돌려주며
// 입장 카드·답변·원문·토큰·참석자 세부 정보는 절대 포함하지 않는다.
import { randomBytes } from "node:crypto";
import { LIMITS } from "@/domain/commands";
import { conflict, forbidden, invalid, notFound } from "@/domain/errors";
import { participantLimitMessage } from "@/domain/plan";
import { issueToken } from "./auth";
import { emit, type Ctx } from "./context";
import { transaction, type Db } from "./db";
import { isDemoMeeting } from "./demo/marker";
import { insert, list, type ParticipantRow } from "./repo";
import { getPlan } from "./settings";

const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const INVITE_BODY_LENGTH = 6;

interface MeetingInviteRow {
  id: string;
  title: string;
  scheduledAt: string | null;
  goal: string | null;
  nonGoals: string | null;
  successCriteria: string | null;
  inviteCode: string | null;
  inviteOpen: number | boolean;
  githubRepo: string | null;
}

export interface JoinPreview {
  code: string;
  meeting: {
    title: string;
    goal: string | null;
    nonGoals: string | null;
    successCriteria: string | null;
    scheduledAt: string | null;
    organizerName: string;
    githubRepo: string | null;
  };
  agenda: { question: string }[];
  participantCount: number;
  plan: {
    label: string;
    maxParticipants: number | null;
    limitReached: boolean;
  };
}

export interface JoinMeetingInput {
  code: string;
  name: string;
  roleLabel: string;
}

export interface JoinMeetingResult {
  token: string;
  participantId: string;
  meetingId: string;
  title: string;
  roleLabel: string;
}

/** 혼동하기 쉬운 문자(I·O·0·1)를 뺀 32자 알파벳으로 "BM-XXXXXX" 초대코드를 만든다. */
export function generateInviteCode(): string {
  const bytes = randomBytes(INVITE_BODY_LENGTH);
  let body = "";
  for (let i = 0; i < INVITE_BODY_LENGTH; i++) {
    body += INVITE_ALPHABET[bytes[i] & 31];
  }
  return `BM-${body}`;
}

/** 공백·하이픈을 빼고 대문자 6자리(XXXXXX) 또는 BM+6자리(BMXXXXXX)를 "BM-XXXXXX"로 정규화한다. */
export function normalizeInviteCode(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const prefixMatch = /^\s*bm[\s-]+(.*)$/i.exec(raw);
  if (prefixMatch) {
    const body = prefixMatch[1].replace(/[\s-]+/g, "").toUpperCase();
    return /^[A-Z0-9]{6}$/.test(body) ? `BM-${body}` : null;
  }
  const compact = raw.replace(/[\s-]+/g, "").toUpperCase();
  if (/^[A-Z0-9]{6}$/.test(compact)) return `BM-${compact}`;
  if (/^BM[A-Z0-9]{6}$/.test(compact)) return `BM-${compact.slice(2)}`;
  return null;
}

function meetingColumns(db: Db): Set<string> {
  const rows = db.prepare("PRAGMA table_info(meetings)").all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

function findMeetingForInvite(db: Db, normalizedCode: string): MeetingInviteRow | null {
  const cols = meetingColumns(db);
  if (!cols.has("inviteCode")) return null;
  const inviteOpenExpr = cols.has("inviteOpen") ? "inviteOpen" : "1 AS inviteOpen";
  const githubRepoExpr = cols.has("githubRepo") ? "githubRepo" : "NULL AS githubRepo";
  const row = db.prepare(`
    SELECT id, title, scheduledAt, goal, nonGoals, successCriteria,
           inviteCode, ${inviteOpenExpr}, ${githubRepoExpr}
    FROM meetings
    WHERE UPPER(inviteCode) = ?
    LIMIT 1
  `).get(normalizedCode) as MeetingInviteRow | undefined;
  return row ?? null;
}

function requireOpenInviteMeeting(db: Db, rawCode: string): { code: string; meeting: MeetingInviteRow } {
  const code = normalizeInviteCode(rawCode);
  if (!code) throw invalid("초대코드 형식이 맞지 않습니다. 영문·숫자 6자리(예: BM-XXXXXX)로 입력하세요.");
  const meeting = findMeetingForInvite(db, code);
  if (!meeting || isDemoMeeting(db, meeting.id)) throw notFound("회의");
  const open = meeting.inviteOpen === 1 || meeting.inviteOpen === true;
  if (!open) throw forbidden("이 회의는 현재 초대코드 합류가 닫혀 있습니다.");
  return { code: meeting.inviteCode ?? code, meeting };
}

/** 합류 전 회의 미리보기. 비공개 원문·입장 카드·답변·토큰·참석자 목록은 내보내지 않는다. */
export function lookupJoinPreview(db: Db, rawCode: string): JoinPreview {
  const { code, meeting } = requireOpenInviteMeeting(db, rawCode);

  const organizer = db.prepare(
    "SELECT name FROM participants WHERE meetingId = ? AND isOrganizer = 1 AND removedAt IS NULL ORDER BY rowid LIMIT 1",
  ).get(meeting.id) as { name: string } | undefined;

  const agenda = (
    db.prepare("SELECT question FROM agenda WHERE meetingId = ? ORDER BY position, rowid").all(meeting.id) as { question: string }[]
  ).map((a) => ({ question: a.question }));

  const participantCount = (
    db.prepare("SELECT COUNT(*) AS n FROM participants WHERE meetingId = ? AND removedAt IS NULL").get(meeting.id) as { n: number }
  ).n;

  const plan = getPlan(db);
  const maxParticipants = plan.extraParticipantKRW === null ? plan.includedParticipants : null;
  const limitReached = (maxParticipants !== null && participantCount >= maxParticipants) || participantCount >= LIMITS.participants;

  return {
    code,
    meeting: {
      title: meeting.title,
      goal: meeting.goal ?? null,
      nonGoals: meeting.nonGoals ?? null,
      successCriteria: meeting.successCriteria ?? null,
      scheduledAt: meeting.scheduledAt ?? null,
      organizerName: organizer?.name ?? "주관자",
      githubRepo: meeting.githubRepo ?? null,
    },
    agenda,
    participantCount,
    plan: {
      label: plan.label,
      maxParticipants,
      limitReached,
    },
  };
}

/** 초대코드로 새 참석자를 등록하고 개인 서명 토큰을 발급한다. */
export function joinMeetingByCode(ctx: Ctx, input: JoinMeetingInput): JoinMeetingResult {
  const name = input.name.trim();
  const roleLabel = input.roleLabel.trim();
  if (!name || name.length > 60) throw invalid("이름은 1~60자로 입력하세요.");
  if (!roleLabel || roleLabel.length > 40) throw invalid("역할은 1~40자로 입력하세요.");

  return transaction(ctx.db, () => {
    const { meeting } = requireOpenInviteMeeting(ctx.db, input.code);
    const active = list(ctx.db, "participants", { meetingId: meeting.id, removedAt: null });

    if (active.length >= LIMITS.participants) {
      throw invalid(`참석자는 ${LIMITS.participants}명까지 넣을 수 있습니다.`);
    }
    const overPlan = participantLimitMessage(getPlan(ctx.db), active.length + 1);
    if (overPlan) throw invalid(overPlan);

    const lowerName = name.toLowerCase();
    if (active.some((p) => p.name.trim().toLowerCase() === lowerName)) {
      throw conflict(`"${name}" 이름은 이 회의에 이미 있습니다. 구분되는 이름(예: 이름·팀명)을 입력해 주세요.`);
    }

    const participant: ParticipantRow = {
      id: ctx.newId("participant"),
      meetingId: meeting.id,
      name,
      roleLabel,
      isOrganizer: false,
      tokenVersion: 1,
      createdAt: ctx.now(),
      removedAt: null,
    };
    insert(ctx.db, "participants", participant);
    insert(ctx.db, "submissions", { participantId: participant.id, submittedAt: null });

    emit(ctx, {
      meetingId: meeting.id,
      actorId: participant.id,
      type: "participant.joined",
      targetType: "participant",
      targetId: participant.id,
      payload: { name: participant.name, roleLabel: participant.roleLabel, via: "invite-code" },
    });

    const token = issueToken(ctx.secret, participant.id, participant.tokenVersion);
    return {
      token,
      participantId: participant.id,
      meetingId: meeting.id,
      title: meeting.title,
      roleLabel: participant.roleLabel,
    };
  });
}
