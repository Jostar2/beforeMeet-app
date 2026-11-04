// SQLite 열기와 스키마. 열 이름은 도메인 필드 이름(camelCase)과 같다.
// 배열·객체 필드는 JSON 문자열, boolean은 0/1로 저장한다(repo.ts가 변환).
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Db = DatabaseSync;

export const SCHEMA_VERSION = 3;

/** 버전 n → n+1 마이그레이션. 새 DB는 SCHEMA로 바로 최신 버전을 만든다. */
/**
 * v → v+1 단계. 열 추가는 있는지 먼저 보고 더한다(버전 1 안에서 열이 늘었던 개발 DB도 맞추기 위해).
 * 1 → 2: aiRuns.skipped. 2 → 3: aiRuns.request(버전 1 개발 중 추가됐지만 버전을 올리지 않아 빠진 DB가 있다).
 */
const MIGRATIONS: Record<number, (db: Db) => void> = {
  1: (db) => addColumnIfMissing(db, "aiRuns", "skipped", "INTEGER NOT NULL DEFAULT 0"),
  2: (db) => {
    addColumnIfMissing(db, "aiRuns", "request", "TEXT NOT NULL DEFAULT '{}'");
    addColumnIfMissing(db, "aiRuns", "skipped", "INTEGER NOT NULL DEFAULT 0");
  },
};

function addColumnIfMissing(db: Db, table: "aiRuns", column: "request" | "skipped", definition: string): void {
  const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

const SCHEMA = `
CREATE TABLE meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, scheduledAt TEXT, goal TEXT, nonGoals TEXT, successCriteria TEXT, createdAt TEXT NOT NULL);
CREATE TABLE participants (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL REFERENCES meetings(id), name TEXT NOT NULL, roleLabel TEXT NOT NULL, isOrganizer INTEGER NOT NULL, tokenVersion INTEGER NOT NULL, createdAt TEXT NOT NULL, removedAt TEXT);
CREATE INDEX participants_meeting ON participants(meetingId);
CREATE TABLE agenda (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL REFERENCES meetings(id), position INTEGER NOT NULL, question TEXT NOT NULL, context TEXT, ownerId TEXT, reversibility TEXT NOT NULL);
CREATE INDEX agenda_meeting ON agenda(meetingId);
CREATE TABLE artifacts (id TEXT PRIMARY KEY, participantId TEXT NOT NULL REFERENCES participants(id), kind TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL, sha256 TEXT NOT NULL, lineCount INTEGER NOT NULL, createdAt TEXT NOT NULL);
CREATE INDEX artifacts_participant ON artifacts(participantId);
CREATE TABLE candidates (id TEXT PRIMARY KEY, participantId TEXT NOT NULL REFERENCES participants(id), agendaId TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, evidence TEXT NOT NULL, needsConfirmation INTEGER NOT NULL, status TEXT NOT NULL, aiRunId TEXT NOT NULL, createdAt TEXT NOT NULL);
CREATE INDEX candidates_participant ON candidates(participantId);
CREATE TABLE cards (id TEXT PRIMARY KEY, participantId TEXT NOT NULL REFERENCES participants(id), meetingId TEXT NOT NULL, agendaId TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, origin TEXT NOT NULL, candidateId TEXT, revision INTEGER NOT NULL, status TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE INDEX cards_meeting ON cards(meetingId);
CREATE TABLE submissions (participantId TEXT PRIMARY KEY REFERENCES participants(id), submittedAt TEXT);
CREATE TABLE paraphrases (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, cardId TEXT NOT NULL REFERENCES cards(id), cardRevision INTEGER NOT NULL, authorId TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, createdAt TEXT NOT NULL, respondedAt TEXT);
CREATE INDEX paraphrases_meeting ON paraphrases(meetingId);
CREATE TABLE cases (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, agendaId TEXT NOT NULL, scenario TEXT NOT NULL, question TEXT NOT NULL, rationale TEXT NOT NULL, predicted TEXT NOT NULL, discriminating INTEGER NOT NULL, origin TEXT NOT NULL, aiRunId TEXT, revision INTEGER NOT NULL, status TEXT NOT NULL, outcome TEXT, answerTargets TEXT NOT NULL, revealedAt TEXT, missingAtReveal TEXT NOT NULL, createdAt TEXT NOT NULL);
CREATE INDEX cases_meeting ON cases(meetingId);
CREATE TABLE answers (id TEXT PRIMARY KEY, caseId TEXT NOT NULL REFERENCES cases(id), participantId TEXT NOT NULL, stance TEXT NOT NULL, answer TEXT NOT NULL, reason TEXT NOT NULL, cardIds TEXT NOT NULL, revision INTEGER NOT NULL, submittedAt TEXT NOT NULL, UNIQUE(caseId, participantId));
CREATE TABLE divergences (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, agendaId TEXT, caseIds TEXT NOT NULL, category TEXT NOT NULL, summary TEXT NOT NULL, participantIds TEXT NOT NULL, citations TEXT NOT NULL, route TEXT NOT NULL, inform TEXT, origin TEXT NOT NULL, aiRunId TEXT, status TEXT NOT NULL, declineReason TEXT, mergedInto TEXT, evidenceChanged INTEGER NOT NULL, createdAt TEXT NOT NULL, triagedBy TEXT, triagedAt TEXT);
CREATE INDEX divergences_meeting ON divergences(meetingId);
CREATE TABLE concerns (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, targetType TEXT NOT NULL, targetId TEXT NOT NULL, raiserId TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, resolvedBy TEXT, reason TEXT, createdAt TEXT NOT NULL, resolvedAt TEXT);
CREATE INDEX concerns_meeting ON concerns(meetingId);
CREATE TABLE briefs (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, version INTEGER NOT NULL, content TEXT NOT NULL, organizerNote TEXT, publishedBy TEXT NOT NULL, publishedAt TEXT NOT NULL, UNIQUE(meetingId, version));
CREATE TABLE decisions (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, agendaId TEXT NOT NULL, divergenceIds TEXT NOT NULL, ownerId TEXT NOT NULL, statement TEXT NOT NULL, rationale TEXT NOT NULL, dissent TEXT, consequences TEXT, confirmation TEXT, reviewAt TEXT, appliesWhen TEXT, supersedes TEXT, origin TEXT NOT NULL, aiRunId TEXT, revision INTEGER NOT NULL, status TEXT NOT NULL, evidenceChanged INTEGER NOT NULL, approvedRevision INTEGER, approvedAt TEXT, precedentId TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE INDEX decisions_meeting ON decisions(meetingId);
CREATE TABLE actions (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, decisionId TEXT NOT NULL REFERENCES decisions(id), assigneeId TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, link TEXT, updatedAt TEXT NOT NULL);
CREATE TABLE precedents (id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE, decisionId TEXT NOT NULL UNIQUE, meetingId TEXT NOT NULL, snapshot TEXT NOT NULL, status TEXT NOT NULL, supersededBy TEXT, supersedes TEXT, evidenceChanged INTEGER NOT NULL, createdAt TEXT NOT NULL);
CREATE TABLE precedentLinks (meetingId TEXT NOT NULL, precedentId TEXT NOT NULL, linkedBy TEXT NOT NULL, linkedAt TEXT NOT NULL, PRIMARY KEY(meetingId, precedentId));
CREATE TABLE aiRuns (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, stage TEXT NOT NULL, targetId TEXT, model TEXT NOT NULL, effort TEXT NOT NULL, status TEXT NOT NULL, error TEXT, actorId TEXT NOT NULL, privateTo TEXT, inputHash TEXT NOT NULL, request TEXT NOT NULL, staleInput INTEGER NOT NULL, created INTEGER NOT NULL, dropped INTEGER NOT NULL, skipped INTEGER NOT NULL DEFAULT 0, usage TEXT, startedAt TEXT NOT NULL, finishedAt TEXT);
CREATE INDEX aiRuns_meeting ON aiRuns(meetingId);
CREATE TABLE events (id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, meetingId TEXT NOT NULL, actorId TEXT, type TEXT NOT NULL, targetType TEXT NOT NULL, targetId TEXT NOT NULL, revision INTEGER, payload TEXT NOT NULL, privateTo TEXT, at TEXT NOT NULL);
CREATE INDEX events_meeting ON events(meetingId);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

/** path가 ":memory:"면 테스트용 메모리 DB. */
export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

function migrate(db: Db) {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  const from = row.user_version;
  if (from === SCHEMA_VERSION) return;
  if (from > SCHEMA_VERSION || (from !== 0 && !MIGRATIONS[from])) throw new Error(`알 수 없는 DB 스키마 버전 ${from}`);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (from === 0) {
      db.exec(SCHEMA);
    } else {
      for (let v = from; v < SCHEMA_VERSION; v++) {
        const step = MIGRATIONS[v];
        if (!step) throw new Error(`DB 스키마 ${v} → ${v + 1} 마이그레이션이 없습니다`);
        step(db);
      }
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** 동기 트랜잭션. fn 안에서 await를 쓰지 않는다(AI 호출은 커밋 뒤에). */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
