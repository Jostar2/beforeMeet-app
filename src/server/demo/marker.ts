// 혼자 체험 회의 표식. 명세: docs/spec/domain.md "혼자 체험 회의", architecture.md "체험".
// 12/11 전 배포본 DB에 마이그레이션을 걸지 않으려고 스키마를 바꾸지 않는다. 표식은 settings 테이블에
// 회의마다 한 줄(key "demo.meeting:<meetingId>", value JSON)로 둔다. 이 줄이 있는 회의만 체험 회의다.
// 표식에는 토큰을 넣지 않는다(링크는 DB에 저장하지 않는다).
import type { Command } from "@/domain/commands";
import { invalid } from "@/domain/errors";
import type { AiStage, Id, IsoTime } from "@/domain/types";
import type { DemoView } from "@/domain/view-types";
import type { Actor } from "../context";
import type { Db } from "../db";
import { get, getSetting, setSetting } from "../repo";

export const DEMO_MARKER_PREFIX = "demo.meeting:";

/** 체험 회의 id 목록을 내는 SQL 조각(상수만 들어간다). `meetingId NOT IN (${DEMO_MEETING_IDS_SQL})`처럼 쓴다. */
export const DEMO_MEETING_IDS_SQL =
  `SELECT substr(key, ${DEMO_MARKER_PREFIX.length + 1}) FROM settings WHERE substr(key, 1, ${DEMO_MARKER_PREFIX.length}) = '${DEMO_MARKER_PREFIX}'`;

/** 체험 회의에서 미리 만든 결과를 재생하는 AI 단계. 나머지 AI 명령은 422로 거부한다. */
export const DEMO_REPLAYABLE_STAGES: ReadonlySet<AiStage> = new Set<AiStage>(["cases", "compare", "decision-draft"]);

export const DEMO_UNSUPPORTED_MESSAGE = "체험 회의에서는 이 기능을 쓸 수 없습니다. 새 회의에서 사용해 주세요.";
export const DEMO_NOT_PREPARED_MESSAGE = "체험 회의에서는 처음 준비된 안건에서만 AI 예시를 재생합니다. 새 회의에서 사용해 주세요.";

export interface DemoMarker {
  v: 1;
  scenarioId: string;
  visitorId: Id;
  /** 합성 참석자 id. 순서는 시나리오의 합성 참석자 순서와 같다(재생이 이 순서로 사람을 찾는다). */
  syntheticParticipantIds: Id[];
  /** 시나리오 안건 순서대로 만든 안건 id. 재생은 이 안건에서만 된다. */
  agendaIds: Id[];
  createdAt: IsoTime;
  expiresAt: IsoTime;
}

export const demoMarkerKey = (meetingId: Id) => `${DEMO_MARKER_PREFIX}${meetingId}`;

const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

function parseMarker(raw: string): DemoMarker | null {
  try {
    const m = JSON.parse(raw) as Record<string, unknown>;
    if (m.v !== 1 || typeof m.scenarioId !== "string" || typeof m.visitorId !== "string") return null;
    if (!isIdList(m.syntheticParticipantIds) || !isIdList(m.agendaIds)) return null;
    if (typeof m.createdAt !== "string" || typeof m.expiresAt !== "string") return null;
    if (!Number.isFinite(Date.parse(m.createdAt)) || !Number.isFinite(Date.parse(m.expiresAt))) return null;
    return {
      v: 1, scenarioId: m.scenarioId, visitorId: m.visitorId, syntheticParticipantIds: m.syntheticParticipantIds,
      agendaIds: m.agendaIds, createdAt: m.createdAt, expiresAt: m.expiresAt,
    };
  } catch {
    return null;
  }
}

/** 표식 줄이 있으면 체험 회의다(값을 읽지 못해도 체험으로 본다: 실제 AI로 넘어가지 않게). */
export function isDemoMeeting(db: Db, meetingId: Id): boolean {
  return getSetting(db, demoMarkerKey(meetingId)) !== null;
}

/** 표식 값. 체험 회의가 아니거나 값이 깨졌으면 null. */
export function getDemoMarker(db: Db, meetingId: Id): DemoMarker | null {
  const raw = getSetting(db, demoMarkerKey(meetingId));
  return raw === null ? null : parseMarker(raw);
}

export function setDemoMarker(db: Db, meetingId: Id, marker: DemoMarker): void {
  setSetting(db, demoMarkerKey(meetingId), JSON.stringify(marker));
}

export function removeDemoMarker(db: Db, meetingId: Id): void {
  db.prepare("DELETE FROM settings WHERE key = ?").run(demoMarkerKey(meetingId));
}

/** 모든 체험 표식(깨진 값은 marker null). */
export function listDemoMarkers(db: Db): { meetingId: Id; marker: DemoMarker | null }[] {
  const rows = db.prepare(`SELECT key, value FROM settings WHERE substr(key, 1, ${DEMO_MARKER_PREFIX.length}) = ? ORDER BY key`)
    .all(DEMO_MARKER_PREFIX) as { key: string; value: string }[];
  return rows.map((r) => ({ meetingId: r.key.slice(DEMO_MARKER_PREFIX.length), marker: parseMarker(r.value) }));
}

/** 뷰의 demo 필드. 모든 참석자에게 같은 값이며 토큰·비공개 내용이 없다. 체험이 아닌 회의는 null. */
export function demoView(db: Db, meetingId: Id): DemoView | null {
  if (!isDemoMeeting(db, meetingId)) return null;
  const marker = getDemoMarker(db, meetingId);
  return {
    syntheticParticipantIds: marker ? [...marker.syntheticParticipantIds] : [],
    aiReplayed: true,
    expiresAt: marker?.expiresAt ?? new Date(0).toISOString(),
  };
}

/**
 * dispatch 트랜잭션 안에서 처리기보다 먼저 부른다. 체험이 아닌 회의에서는 체험 판례를 연결하려 할 때만 막는다.
 * - 체험 회의: 재생할 수 없는 AI 명령(추출·압축·정렬)은 422. 합성 참석자의 링크 발급·정보 변경·제외는 422
 *   (합성 참석자의 링크는 어떤 응답에도 나가지 않는다).
 * - 체험 회의와 다른 회의 사이의 판례 연결은 양쪽 모두 422(체험 판례는 정리 때 지워진다).
 */
export function guardDemoCommand(db: Db, actor: Actor, command: Command): void {
  if (command.type === "link-precedent" && command.linked) {
    const p = get(db, "precedents", { id: command.precedentId });
    if (p && p.meetingId !== actor.meetingId && (isDemoMeeting(db, actor.meetingId) || isDemoMeeting(db, p.meetingId))) {
      throw invalid("체험 회의의 판례는 다른 회의와 연결할 수 없습니다.");
    }
  }
  if (!isDemoMeeting(db, actor.meetingId)) return;
  switch (command.type) {
    case "run-extraction":
    case "run-compress":
    case "run-align":
      throw invalid(DEMO_UNSUPPORTED_MESSAGE);
    case "rotate-link":
    case "update-participant":
    case "remove-participant": {
      const marker = getDemoMarker(db, actor.meetingId);
      if (!marker || marker.syntheticParticipantIds.includes(command.participantId)) {
        throw invalid("체험 회의의 합성 참석자는 바꾸거나 빼거나 링크를 발급할 수 없습니다.");
      }
      return;
    }
    default:
      return;
  }
}
