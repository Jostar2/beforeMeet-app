// 테이블별 행 읽기·쓰기. 모든 SQL 식별자는 이 파일의 상수에서만 나온다(사용자 입력 금지).
import type { Db } from "./db";
import type {
  ActionItem, AgendaItem, AiRun, Alignment, Artifact, Case, CaseAnswer, Concern, Decision, Divergence, DomainEvent,
  Meeting, Paraphrase, Participant, Paste, Precedent, Response, StanceCandidate, StanceCard, Submission, Summary,
} from "@/domain/types";
import type { BriefContent } from "@/domain/view-types";

export interface ParticipantRow extends Participant { removedAt: string | null }
export interface CaseRow extends Case { answerTargets: string[] }
export interface ParaphraseRow extends Paraphrase { meetingId: string }
export interface ActionRow extends ActionItem { meetingId: string }
export interface PrecedentRow extends Precedent { seq: number }
export interface EventRow extends DomainEvent { seq: number }
/** request는 실행기가 다시 읽는 요청(extract의 작업물 id 등). 뷰로 내보내지 않는다. */
export interface AiRunRow extends AiRun { request: Record<string, unknown> }
export interface BriefRow { id: string; meetingId: string; version: number; content: BriefContent; organizerNote: string | null; publishedBy: string; publishedAt: string }
export interface PrecedentLinkRow { meetingId: string; precedentId: string; linkedBy: string; linkedAt: string }
/** 브리프 열람 기록 한 줄. 같은 사람·같은 게시본은 하루 한 줄만 남긴다(server/brief-view.ts). */
export interface BriefViewRow { id: string; meetingId: string; participantId: string; briefId: string; briefVersion: number; viewedAt: string }

export interface Tables {
  meetings: Meeting;
  participants: ParticipantRow;
  agenda: AgendaItem;
  artifacts: Artifact;
  candidates: StanceCandidate;
  cards: StanceCard;
  submissions: Submission;
  paraphrases: ParaphraseRow;
  cases: CaseRow;
  answers: CaseAnswer;
  divergences: Divergence;
  concerns: Concern;
  briefs: BriefRow;
  decisions: Decision;
  actions: ActionRow;
  precedents: PrecedentRow;
  precedentLinks: PrecedentLinkRow;
  briefViews: BriefViewRow;
  aiRuns: AiRunRow;
  events: EventRow;
  responses: Response;
  pastes: Paste;
  summaries: Summary;
  alignments: Alignment;
}
export type TableName = keyof Tables;

interface Spec { key: string[]; json: string[]; bool: string[] }
const SPECS: Record<TableName, Spec> = {
  meetings: { key: ["id"], json: [], bool: ["inviteOpen"] },
  participants: { key: ["id"], json: [], bool: ["isOrganizer"] },
  agenda: { key: ["id"], json: [], bool: [] },
  artifacts: { key: ["id"], json: [], bool: [] },
  candidates: { key: ["id"], json: ["evidence"], bool: ["needsConfirmation"] },
  cards: { key: ["id"], json: [], bool: [] },
  submissions: { key: ["participantId"], json: [], bool: [] },
  paraphrases: { key: ["id"], json: [], bool: [] },
  cases: { key: ["id"], json: ["predicted", "answerTargets", "missingAtReveal"], bool: ["discriminating"] },
  answers: { key: ["id"], json: ["cardIds"], bool: [] },
  divergences: { key: ["id"], json: ["caseIds", "participantIds", "citations", "inform"], bool: ["evidenceChanged"] },
  concerns: { key: ["id"], json: [], bool: [] },
  briefs: { key: ["id"], json: ["content"], bool: [] },
  decisions: { key: ["id"], json: ["divergenceIds"], bool: ["evidenceChanged"] },
  actions: { key: ["id"], json: [], bool: [] },
  precedents: { key: ["id"], json: ["snapshot"], bool: ["evidenceChanged"] },
  precedentLinks: { key: ["meetingId", "precedentId"], json: [], bool: [] },
  briefViews: { key: ["id"], json: [], bool: [] },
  aiRuns: { key: ["id"], json: ["usage", "request"], bool: ["staleInput"] },
  events: { key: ["id"], json: ["payload"], bool: [] },
  responses: { key: ["id"], json: [], bool: [] },
  pastes: { key: ["id"], json: [], bool: [] },
  summaries: { key: ["id"], json: [], bool: [] },
  alignments: { key: ["id"], json: ["participantIds", "citations", "inform"], bool: ["evidenceChanged"] },
};

const IDENT = /^[A-Za-z][A-Za-z0-9]*$/;
function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`허용되지 않은 식별자 ${name}`);
  return `"${name}"`;
}

type SqlValue = string | number | null;

function encode(table: TableName, column: string, value: unknown): SqlValue {
  const spec = SPECS[table];
  if (value === undefined) throw new Error(`${table}.${column} 값이 undefined`);
  if (spec.json.includes(column)) return value === null ? null : JSON.stringify(value);
  if (spec.bool.includes(column)) return value ? 1 : 0;
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  throw new Error(`${table}.${column}에 저장할 수 없는 값`);
}

function decode<T extends TableName>(table: T, row: Record<string, unknown>): Tables[T] {
  const spec = SPECS[table];
  const out: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(row)) {
    if (spec.json.includes(column)) out[column] = value === null ? null : JSON.parse(value as string);
    else if (spec.bool.includes(column)) out[column] = value === null && table === "meetings" && column === "inviteOpen" ? true : value === 1;
    else out[column] = value;
  }
  return out as unknown as Tables[T];
}

export function insert<T extends TableName>(db: Db, table: T, row: Tables[T]): Tables[T] {
  const normalized = table === "meetings"
    ? ({
        inviteCode: null,
        inviteOpen: true,
        githubRepo: null,
        githubBaseBranch: null,
        githubDocsPath: null,
        ...Object.fromEntries(Object.entries(row as unknown as Record<string, unknown>).filter(([, v]) => v !== undefined)),
      } as unknown as Tables[T])
    : row;
  const columns = Object.keys(normalized);
  const sql = `INSERT INTO ${ident(table)} (${columns.map(ident).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
  db.prepare(sql).run(...columns.map((c) => encode(table, c, (normalized as unknown as Record<string, unknown>)[c])));
  return normalized;
}

/** 키 열로 한 행을 고친다. 바뀐 행이 없으면 오류. */
export function update<T extends TableName>(db: Db, table: T, key: Partial<Tables[T]>, patch: Partial<Tables[T]>): void {
  const sets = Object.keys(patch);
  if (sets.length === 0) return;
  const keys = SPECS[table].key;
  const sql = `UPDATE ${ident(table)} SET ${sets.map((c) => `${ident(c)} = ?`).join(", ")} WHERE ${keys.map((k) => `${ident(k)} = ?`).join(" AND ")}`;
  const values = [
    ...sets.map((c) => encode(table, c, (patch as unknown as Record<string, unknown>)[c])),
    ...keys.map((k) => encode(table, k, (key as unknown as Record<string, unknown>)[k])),
  ];
  const result = db.prepare(sql).run(...values);
  if (result.changes !== 1) throw new Error(`${table} 행을 찾지 못해 고치지 못함`);
}

export function remove<T extends TableName>(db: Db, table: T, where: Partial<Tables[T]>): number {
  const columns = Object.keys(where);
  if (columns.length === 0) throw new Error("조건 없는 삭제 금지");
  const sql = `DELETE FROM ${ident(table)} WHERE ${columns.map((c) => `${ident(c)} = ?`).join(" AND ")}`;
  return Number(db.prepare(sql).run(...columns.map((c) => encode(table, c, (where as unknown as Record<string, unknown>)[c]))).changes);
}

/** 같음 조건 목록으로 찾는다. orderBy는 열 이름. */
export function list<T extends TableName>(db: Db, table: T, where: Partial<Tables[T]> = {}, orderBy?: keyof Tables[T] & string): Tables[T][] {
  const columns = Object.keys(where);
  const clause = columns.length ? ` WHERE ${columns.map((c) => (where as unknown as Record<string, unknown>)[c] === null ? `${ident(c)} IS NULL` : `${ident(c)} = ?`).join(" AND ")}` : "";
  const order = orderBy ? ` ORDER BY ${ident(orderBy)}` : "";
  const values = columns.filter((c) => (where as unknown as Record<string, unknown>)[c] !== null).map((c) => encode(table, c, (where as unknown as Record<string, unknown>)[c]));
  const rows = db.prepare(`SELECT * FROM ${ident(table)}${clause}${order}`).all(...values) as Record<string, unknown>[];
  return rows.map((r) => decode(table, r));
}

export function get<T extends TableName>(db: Db, table: T, where: Partial<Tables[T]>): Tables[T] | null {
  const rows = list(db, table, where);
  if (rows.length > 1) throw new Error(`${table}에서 한 행을 기대했지만 ${rows.length}행`);
  return rows[0] ?? null;
}

/** 임의 조건이 필요할 때. sql 조각은 코드 상수만 넣고 값은 params로. */
export function query<T extends TableName>(db: Db, table: T, whereSql: string, params: SqlValue[], orderSql = ""): Tables[T][] {
  const rows = db.prepare(`SELECT * FROM ${ident(table)} WHERE ${whereSql} ${orderSql}`).all(...params) as Record<string, unknown>[];
  return rows.map((r) => decode(table, r));
}

/**
 * 지금까지 쓴 판례 번호의 최댓값. 판례 행을 지우면(체험 회의 정리) MAX(seq)가 줄어 같은 코드가 다시 나올 수 있으므로,
 * 지우기 전에 이 값을 올려 두고 nextSeq가 그보다 큰 번호만 쓰게 한다(코드는 재사용하지 않는다).
 */
export const PRECEDENT_SEQ_FLOOR_KEY = "precedent.seqFloor";

export function nextSeq(db: Db, table: "precedents" | "events"): number {
  const row = db.prepare(`SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM ${ident(table)}`).get() as { n: number };
  if (table !== "precedents") return row.n;
  const floor = Number(getSetting(db, PRECEDENT_SEQ_FLOOR_KEY) ?? 0);
  return Number.isSafeInteger(floor) && floor >= row.n ? floor + 1 : row.n;
}

export function getSetting(db: Db, key: string): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(db: Db, key: string, value: string): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

/** 초대코드(대소문자 무시, 공백 제거)로 회의를 찾는다. 없으면 null. */
export function findMeetingByInviteCode(db: Db, code: string): Meeting | null {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;
  const row = db.prepare("SELECT * FROM meetings WHERE UPPER(inviteCode) = ?").get(normalized) as Record<string, unknown> | undefined;
  return row ? decode("meetings", row) : null;
}
