// 혼자 체험 회의 만들기·정리. 명세: docs/spec/domain.md "혼자 체험 회의", architecture.md "체험".
// 만들 때 서버가 하는 일은 합성 참석자 3명의 카드 작성·제출과 방문자 카드 초안(제출 전)뿐이다.
// 그 뒤 확정 전이(제출·분류 수락·게시·승인)는 모두 방문자가 기존 명령으로 한다.
import { CommandSchema, type Command, type CreateMeetingInput } from "@/domain/commands";
import { DomainError, invalid } from "@/domain/errors";
import type { Id } from "@/domain/types";
import { issueToken } from "../auth";
import type { Actor, Ctx } from "../context";
import { transaction, type Db } from "../db";
import { getSetting, PRECEDENT_SEQ_FLOOR_KEY, setSetting } from "../repo";
import { applyCommand } from "../commands/dispatch";
import { insertMeetingRows, parseCreateMeeting } from "../commands/meeting";
import { isDemoMeeting, listDemoMarkers, removeDemoMarker, setDemoMarker, type DemoMarker } from "./marker";
import { DEFAULT_DEMO_SCENARIO, type DemoCardScript, type DemoScenario } from "./scenario";

export interface DemoLimits {
  /** 서버 전체, 최근 1시간에 만들 수 있는 체험 회의 수 */
  perHour: number;
  /** 서버 전체, 최근 24시간 */
  perDay: number;
  /** 보관 중인(정리되지 않은) 체험 회의 수 */
  stored: number;
  /** 보관 기간. 지나면 서버 시작·새 체험 생성 때 지운다. */
  retentionMs: number;
}

export const DEMO_LIMITS: DemoLimits = {
  perHour: 20,
  perDay: 150,
  stored: 300,
  retentionMs: 7 * 24 * 60 * 60 * 1000,
};

export const DEMO_RATE_LIMIT_MESSAGE = "체험 회의가 잠시 많이 만들어졌습니다. 잠시 뒤 다시 시도해 주세요.";
export const DEMO_DISABLED_MESSAGE = "이 서버에서는 혼자 체험하기를 쓸 수 없습니다.";

/** BM_DEMO=0이면 끈다. 그 밖에는 켜짐(BM_ADMIN 값과 무관). */
export function isDemoEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.BM_DEMO?.trim() !== "0";
}

export interface CreatedDemo {
  meetingId: Id;
  /** 방문자 링크 토큰. 합성 참석자의 토큰은 만들지도 내보내지도 않는다. */
  token: string;
  path: string;
}

function meetingInput(scenario: DemoScenario): CreateMeetingInput {
  return {
    title: scenario.meeting.title,
    scheduledAt: null,
    goal: scenario.meeting.goal,
    nonGoals: scenario.meeting.nonGoals,
    successCriteria: scenario.meeting.successCriteria,
    organizer: { name: scenario.visitor.name, roleLabel: scenario.visitor.roleLabel },
    participants: scenario.synthetic.map((p) => ({ name: p.name, roleLabel: p.roleLabel })),
    // 결정권자는 방문자(여는 사람, ownerIndex 0)
    agenda: scenario.agenda.map((a) => ({ question: a.question, context: a.context, ownerIndex: 0, reversibility: a.reversibility })),
  };
}

function checkLimits(ctx: Ctx, limits: DemoLimits): void {
  const now = Date.parse(ctx.now());
  const markers = listDemoMarkers(ctx.db);
  const createdWithin = (ms: number) => markers.filter((m) => m.marker && now - Date.parse(m.marker.createdAt) < ms).length;
  if (markers.length >= limits.stored || createdWithin(60 * 60 * 1000) >= limits.perHour || createdWithin(24 * 60 * 60 * 1000) >= limits.perDay) {
    throw new DomainError("rate_limited", DEMO_RATE_LIMIT_MESSAGE);
  }
}

/**
 * 체험 회의 하나를 만든다(한 트랜잭션: 회의·참석자·안건, 합성 참석자 카드와 제출, 방문자 카드 초안, 체험 표식).
 * 표식과 회의가 같은 트랜잭션이라 표식 없는 합성 회의가 남지 않는다. 요금제 참석자 한도는 보지 않는다(계량하지 않는 체험).
 */
export function createDemoMeeting(ctx: Ctx, options: { limits?: Partial<DemoLimits>; scenario?: DemoScenario } = {}): CreatedDemo {
  const limits = { ...DEMO_LIMITS, ...options.limits };
  const scenario = options.scenario ?? DEFAULT_DEMO_SCENARIO;
  cleanupExpiredDemos(ctx);
  const data = parseCreateMeeting(meetingInput(scenario));

  const { meetingId, visitor } = transaction(ctx.db, () => {
    checkLimits(ctx, limits);
    const rows = insertMeetingRows(ctx, data);
    const meetingId = rows[0].meetingId;
    const visitor = rows[0];
    const synthetic = rows.slice(1);
    const agendaIds = (ctx.db.prepare("SELECT id FROM agenda WHERE meetingId = ? ORDER BY position").all(meetingId) as { id: string }[]).map((r) => r.id);
    const actorOf = (participantId: Id, isOrganizer = false): Actor => ({ participantId, meetingId, isOrganizer });
    const run = (actor: Actor, command: Command) => applyCommand(ctx, actor, CommandSchema.parse(command));
    const card = (c: DemoCardScript): Command => ({ type: "create-card", agendaId: c.agenda === null ? null : agendaIds[c.agenda], kind: c.kind, text: c.text });

    // 합성 참석자: 카드를 쓰고 제출까지. 작업물·붙여넣기를 올리지 않으므로 제출 명령의 커밋 뒤 처리(afterCommit)는 돌리지 않는다.
    scenario.synthetic.forEach((persona, i) => {
      const actor = actorOf(synthetic[i].id);
      for (const c of persona.cards) run(actor, card(c));
      run(actor, { type: "submit-stance" });
    });
    // 방문자: 카드 초안만(제출 전이라 남의 카드가 보이지 않는다). 고치거나 지울 수 있다.
    for (const c of scenario.visitor.cards) run(actorOf(visitor.id, true), card(c));

    const createdAt = ctx.now();
    const marker: DemoMarker = {
      v: 1, scenarioId: scenario.id, visitorId: visitor.id, syntheticParticipantIds: synthetic.map((p) => p.id), agendaIds,
      createdAt, expiresAt: new Date(Date.parse(createdAt) + limits.retentionMs).toISOString(),
    };
    setDemoMarker(ctx.db, meetingId, marker);
    return { meetingId, visitor };
  });

  const token = issueToken(ctx.secret, visitor.id, visitor.tokenVersion);
  return { meetingId, token, path: `/p/${token}` };
}

/**
 * 체험 표식이 있는 회의와 그 회의의 모든 행(판례 포함)을 지운다. 표식이 없으면 아무것도 지우지 않고 거부한다.
 * 지운 판례의 번호는 다시 쓰지 않는다(repo.ts PRECEDENT_SEQ_FLOOR_KEY).
 */
export function deleteDemoMeeting(db: Db, meetingId: Id): void {
  transaction(db, () => {
    if (!isDemoMeeting(db, meetingId)) throw invalid("체험 회의가 아니라서 지우지 않습니다.");
    const maxSeq = (db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM precedents").get() as { n: number }).n;
    const floor = Number(getSetting(db, PRECEDENT_SEQ_FLOOR_KEY) ?? 0);
    if (maxSeq > (Number.isSafeInteger(floor) ? floor : 0)) setSetting(db, PRECEDENT_SEQ_FLOOR_KEY, String(maxSeq));

    const participants = "SELECT id FROM participants WHERE meetingId = ?";
    const steps: [string, number][] = [
      ["DELETE FROM summaries WHERE responseId IN (SELECT id FROM responses WHERE meetingId = ?)", 1],
      ["DELETE FROM pastes WHERE meetingId = ?", 1],
      ["DELETE FROM responses WHERE meetingId = ?", 1],
      ["DELETE FROM alignments WHERE meetingId = ?", 1],
      ["DELETE FROM briefViews WHERE meetingId = ?", 1],
      ["DELETE FROM actions WHERE meetingId = ?", 1],
      ["DELETE FROM precedentLinks WHERE meetingId = ? OR precedentId IN (SELECT id FROM precedents WHERE meetingId = ?)", 2],
      ["DELETE FROM precedents WHERE meetingId = ?", 1],
      ["DELETE FROM decisions WHERE meetingId = ?", 1],
      ["DELETE FROM briefs WHERE meetingId = ?", 1],
      ["DELETE FROM concerns WHERE meetingId = ?", 1],
      ["DELETE FROM divergences WHERE meetingId = ?", 1],
      ["DELETE FROM answers WHERE caseId IN (SELECT id FROM cases WHERE meetingId = ?)", 1],
      ["DELETE FROM cases WHERE meetingId = ?", 1],
      ["DELETE FROM paraphrases WHERE meetingId = ?", 1],
      ["DELETE FROM cards WHERE meetingId = ?", 1],
      [`DELETE FROM candidates WHERE participantId IN (${participants})`, 1],
      [`DELETE FROM artifacts WHERE participantId IN (${participants})`, 1],
      [`DELETE FROM submissions WHERE participantId IN (${participants})`, 1],
      ["DELETE FROM aiRuns WHERE meetingId = ?", 1],
      ["DELETE FROM events WHERE meetingId = ?", 1],
      ["DELETE FROM agenda WHERE meetingId = ?", 1],
      ["DELETE FROM participants WHERE meetingId = ?", 1],
      ["DELETE FROM meetings WHERE id = ?", 1],
    ];
    for (const [sql, n] of steps) db.prepare(sql).run(...Array<string>(n).fill(meetingId));
    removeDemoMarker(db, meetingId);
  });
}

/** 보관 기간이 지난 체험 회의를 지운다(서버 시작 때, 새 체험 생성 때). 지운 회의 id를 돌려준다. */
export function cleanupExpiredDemos(ctx: Ctx): Id[] {
  const now = Date.parse(ctx.now());
  const removed: Id[] = [];
  for (const { meetingId, marker } of listDemoMarkers(ctx.db)) {
    // 값이 깨진 표식은 만료 시각을 알 수 없으므로 지우지 않고 남긴다(재생·계량 제외는 그대로 적용된다).
    if (!marker || Date.parse(marker.expiresAt) > now) continue;
    try {
      deleteDemoMeeting(ctx.db, meetingId);
      removed.push(meetingId);
    } catch (error) {
      console.error(`[demo] ${meetingId} 정리 실패: ${error instanceof Error ? error.message : "알 수 없는 오류"}`);
    }
  }
  return removed;
}

