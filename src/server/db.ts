// SQLite 열기와 스키마. 열 이름은 도메인 필드 이름(camelCase)과 같다.
// 배열·객체 필드는 JSON 문자열, boolean은 0/1로 저장한다(repo.ts가 변환).
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Db = DatabaseSync;

export const SCHEMA_VERSION = 11;

/** 버전 n → n+1 마이그레이션. 새 DB는 SCHEMA로 바로 최신 버전을 만든다. */
/**
 * v → v+1 단계. 열 추가는 있는지 먼저 보고 더한다(버전 1 안에서 열이 늘었던 개발 DB도 맞추기 위해).
 * 1 → 2: aiRuns.skipped. 2 → 3: aiRuns.request(버전 1 개발 중 추가됐지만 버전을 올리지 않아 빠진 DB가 있다).
 * 3 → 4: 회의 수집 창·정렬 상태와 안건 기반 수집 테이블(responses·pastes·summaries·alignments).
 * 4 → 5: 알림 발송 기록(collectNotifiedAt·reminderNotifiedAt)과 참석자 Slack 사용자 id.
 * 5 → 6: aiRuns.inputChars(처리량 = AI에 보낸 입력 글자 수, 요금제 계량).
 * 6 → 7: 과거에 제출된 직접 답변을 공유 카드 근거 경로에 연결한다. 미확인 요약·초안·원문은 제외한다.
 * 7 → 8: 회의 생성 전 초안 실행의 계량·중복 방지 메타데이터(원문·초안 미저장).
 * 8 → 9: 브리프 열람 계측(briefViews) + 작업물 원문 파기(artifacts.purgedAt) 및 기제출 참석자 백필 파기.
 * 9 → 10: 제출을 마친 참석자(submissions.submittedAt)에게 남은 붙여넣기 원문 백필 파기(제출 뒤 add-paste가 열려 있던 동안 붙인 것).
 * 10 → 11: 초대코드 합류(inviteCode·inviteOpen) 및 GitHub 저장소 연동(githubRepo·githubBaseBranch·githubDocsPath) 컬럼과 유니크 인덱스.
 */
const MEETING_DRAFT_RUNS = `
CREATE TABLE IF NOT EXISTS meetingDraftRuns (id TEXT PRIMARY KEY, inputHash TEXT NOT NULL, model TEXT NOT NULL, effort TEXT NOT NULL, status TEXT NOT NULL, inputChars INTEGER NOT NULL DEFAULT 0, usage TEXT, startedAt TEXT NOT NULL, finishedAt TEXT);
CREATE INDEX IF NOT EXISTS meetingDraftRuns_started ON meetingDraftRuns(startedAt);
`;

/** 브리프 열람 한 줄. 같은 사람이 같은 게시본을 같은 날 여러 번 열어도 하루 한 줄만 남긴다(brief-view.ts). */
const BRIEF_VIEWS_TABLE = `
CREATE TABLE IF NOT EXISTS briefViews (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, participantId TEXT NOT NULL, briefId TEXT NOT NULL, briefVersion INTEGER NOT NULL, viewedAt TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS briefViews_lookup ON briefViews(meetingId, participantId, viewedAt);
`;

const MIGRATIONS: Record<number, (db: Db) => void> = {
  1: (db) => addColumnIfMissing(db, "aiRuns", "skipped", "INTEGER NOT NULL DEFAULT 0"),
  2: (db) => {
    addColumnIfMissing(db, "aiRuns", "request", "TEXT NOT NULL DEFAULT '{}'");
    addColumnIfMissing(db, "aiRuns", "skipped", "INTEGER NOT NULL DEFAULT 0");
  },
  3: (db) => {
    addColumnIfMissing(db, "meetings", "collectionOpensAt", "TEXT");
    addColumnIfMissing(db, "meetings", "collectionClosesAt", "TEXT");
    addColumnIfMissing(db, "meetings", "alignState", "TEXT NOT NULL DEFAULT 'manual'");
    db.exec(COLLECTION_TABLES);
  },
  4: (db) => {
    addColumnIfMissing(db, "meetings", "collectNotifiedAt", "TEXT");
    addColumnIfMissing(db, "meetings", "reminderNotifiedAt", "TEXT");
    addColumnIfMissing(db, "participants", "slackUserId", "TEXT");
  },
  5: (db) => addColumnIfMissing(db, "aiRuns", "inputChars", "INTEGER NOT NULL DEFAULT 0"),
  6: (db) => {
    const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));
    if (!["responses", "cards", "events", "participants", "agenda", "submissions"].every((t) => tables.has(t))) return;
    // 새 경로가 이미 만든 카드는 card.shared 이벤트의 responseId로 구분한다. 재개방해도 중복되지 않는다.
    const source = `FROM responses r JOIN participants p ON p.id = r.participantId
      WHERE r.state = 'submitted' AND p.removedAt IS NULL
      AND NOT EXISTS (SELECT 1 FROM events e WHERE e.type = 'card.shared' AND json_extract(e.payload, '$.responseId') = r.id)`;
    db.exec(`INSERT OR IGNORE INTO cards (id, participantId, meetingId, agendaId, kind, text, origin, candidateId, revision, status, createdAt, updatedAt)
      SELECT 'card_response_' || r.id, r.participantId, r.meetingId, r.agendaId, 'assumption', trim(r.thought), 'manual', NULL, 1, 'shared', COALESCE(r.submittedAt, r.updatedAt), COALESCE(r.submittedAt, r.updatedAt)
      ${source} AND length(trim(r.thought)) > 0;
      INSERT OR IGNORE INTO cards (id, participantId, meetingId, agendaId, kind, text, origin, candidateId, revision, status, createdAt, updatedAt)
      SELECT 'card_blocker_' || r.id, r.participantId, r.meetingId, r.agendaId, 'question', trim(r.blocker), 'manual', NULL, 1, 'shared', COALESCE(r.submittedAt, r.updatedAt), COALESCE(r.submittedAt, r.updatedAt)
      ${source} AND length(trim(r.blocker)) > 0 AND trim(r.blocker) != trim(r.thought);
      UPDATE submissions SET submittedAt = NULL
      WHERE EXISTS (SELECT 1 FROM responses r WHERE r.participantId = submissions.participantId AND r.state = 'submitted')
      AND NOT EXISTS (SELECT 1 FROM events e WHERE e.type = 'stance.submitted' AND e.targetId = submissions.participantId)
      AND EXISTS (SELECT 1 FROM agenda a JOIN participants p ON p.meetingId = a.meetingId
        WHERE p.id = submissions.participantId AND NOT EXISTS
          (SELECT 1 FROM responses r WHERE r.agendaId = a.id AND r.participantId = p.id AND r.state = 'submitted'));
    `);
  },
  7: (db) => db.exec(MEETING_DRAFT_RUNS),
  8: (db) => {
    db.exec(BRIEF_VIEWS_TABLE);
    addColumnIfMissing(db, "artifacts", "purgedAt", "TEXT");
    // 이 코드보다 먼저 제출한 회의의 작업물 원문을 백필 파기한다.
    try {
      const submitted = db.prepare("SELECT participantId, submittedAt FROM submissions WHERE submittedAt IS NOT NULL").all() as { participantId: string; submittedAt: string }[];
      for (const s of submitted) {
        db.prepare("UPDATE artifacts SET content = '', purgedAt = ? WHERE participantId = ? AND purgedAt IS NULL AND content != ''").run(s.submittedAt, s.participantId);
      }
    } catch { /* submissions·artifacts 테이블이 없는 부분 개발 DB는 건너뛴다 */ }
    try {
      db.exec(`UPDATE pastes SET content = NULL, purgedAt = COALESCE(purgedAt, (SELECT COALESCE(r.submittedAt, r.updatedAt) FROM responses r WHERE r.agendaId = pastes.agendaId AND r.participantId = pastes.participantId AND r.state = 'submitted'))
        WHERE content IS NOT NULL AND EXISTS (SELECT 1 FROM responses r WHERE r.agendaId = pastes.agendaId AND r.participantId = pastes.participantId AND r.state = 'submitted')`);
    } catch { /* pastes·responses 테이블이 없는 부분 개발 DB는 건너뛴다 */ }
  },
  9: (db) => {
    // 제출 뒤에 붙였으므로 제출 시각이 아니라 지금 지운 시각을 남긴다. content IS NOT NULL 조건이라 다시 돌아도 바뀌지 않는다.
    try {
      db.prepare(`UPDATE pastes SET content = NULL, purgedAt = COALESCE(purgedAt, ?)
        WHERE content IS NOT NULL AND EXISTS (SELECT 1 FROM submissions s WHERE s.participantId = pastes.participantId AND s.submittedAt IS NOT NULL)`)
        .run(new Date().toISOString());
    } catch { /* pastes·submissions 테이블이 없는 부분 개발 DB는 건너뛴다 */ }
  },
  10: (db) => {
    addColumnIfMissing(db, "meetings", "inviteCode", "TEXT");
    addColumnIfMissing(db, "meetings", "inviteOpen", "INTEGER NOT NULL DEFAULT 1");
    addColumnIfMissing(db, "meetings", "githubRepo", "TEXT");
    addColumnIfMissing(db, "meetings", "githubBaseBranch", "TEXT");
    addColumnIfMissing(db, "meetings", "githubDocsPath", "TEXT");
    const hasMeetings = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meetings'").get();
    if (hasMeetings) {
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_meetings_invite_code ON meetings(inviteCode) WHERE inviteCode IS NOT NULL;");
    }
  },
};

/** 테이블이 없으면(마이그레이션 테스트가 일부 테이블만 만든 DB) 그대로 둔다. */
function addColumnIfMissing(db: Db, table: string, column: string, definition: string): void {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  if (!exists) return;
  const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/** 기존 회의·안건·참석자에 붙는 수집 데이터. 새 DB의 SCHEMA와 3 → 4 마이그레이션이 같이 쓴다. */
const COLLECTION_TABLES = `
CREATE TABLE IF NOT EXISTS responses (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL REFERENCES meetings(id), agendaId TEXT NOT NULL REFERENCES agenda(id), participantId TEXT NOT NULL REFERENCES participants(id), thought TEXT NOT NULL, blocker TEXT, state TEXT NOT NULL, submittedAt TEXT, revision INTEGER NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, UNIQUE(agendaId, participantId));
CREATE INDEX IF NOT EXISTS responses_meeting ON responses(meetingId);
CREATE TABLE IF NOT EXISTS pastes (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL REFERENCES meetings(id), agendaId TEXT NOT NULL REFERENCES agenda(id), participantId TEXT NOT NULL REFERENCES participants(id), label TEXT NOT NULL, content TEXT, purgedAt TEXT, charCount INTEGER NOT NULL, createdAt TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS pastes_agenda ON pastes(agendaId, participantId);
CREATE INDEX IF NOT EXISTS pastes_meeting ON pastes(meetingId);
CREATE TABLE IF NOT EXISTS summaries (id TEXT PRIMARY KEY, responseId TEXT NOT NULL REFERENCES responses(id), text TEXT NOT NULL, origin TEXT NOT NULL, confirmedAt TEXT, revision INTEGER NOT NULL, aiRunId TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS summaries_response ON summaries(responseId);
CREATE TABLE IF NOT EXISTS alignments (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL REFERENCES meetings(id), agendaId TEXT NOT NULL REFERENCES agenda(id), bucket TEXT NOT NULL, category TEXT NOT NULL, summary TEXT NOT NULL, participantIds TEXT NOT NULL, citations TEXT NOT NULL, route TEXT, inform TEXT, origin TEXT NOT NULL, aiRunId TEXT, status TEXT NOT NULL, confidence TEXT NOT NULL, note TEXT, declineReason TEXT, evidenceChanged INTEGER NOT NULL, createdAt TEXT NOT NULL, acceptedBy TEXT, acceptedAt TEXT);
CREATE INDEX IF NOT EXISTS alignments_agenda ON alignments(agendaId);
CREATE INDEX IF NOT EXISTS alignments_meeting ON alignments(meetingId);
`;

const SCHEMA = `
CREATE TABLE meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, scheduledAt TEXT, goal TEXT, nonGoals TEXT, successCriteria TEXT, collectionOpensAt TEXT, collectionClosesAt TEXT, alignState TEXT NOT NULL DEFAULT 'manual', collectNotifiedAt TEXT, reminderNotifiedAt TEXT, inviteCode TEXT, inviteOpen INTEGER NOT NULL DEFAULT 1, githubRepo TEXT, githubBaseBranch TEXT, githubDocsPath TEXT, createdAt TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS idx_meetings_invite_code ON meetings(inviteCode) WHERE inviteCode IS NOT NULL;
CREATE TABLE participants (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL REFERENCES meetings(id), name TEXT NOT NULL, roleLabel TEXT NOT NULL, isOrganizer INTEGER NOT NULL, tokenVersion INTEGER NOT NULL, slackUserId TEXT, createdAt TEXT NOT NULL, removedAt TEXT);
CREATE INDEX participants_meeting ON participants(meetingId);
CREATE TABLE agenda (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL REFERENCES meetings(id), position INTEGER NOT NULL, question TEXT NOT NULL, context TEXT, ownerId TEXT, reversibility TEXT NOT NULL);
CREATE INDEX agenda_meeting ON agenda(meetingId);
CREATE TABLE artifacts (id TEXT PRIMARY KEY, participantId TEXT NOT NULL REFERENCES participants(id), kind TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL, sha256 TEXT NOT NULL, lineCount INTEGER NOT NULL, createdAt TEXT NOT NULL, purgedAt TEXT);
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
CREATE INDEX actions_meeting ON actions(meetingId);
CREATE TABLE precedents (id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE, decisionId TEXT NOT NULL UNIQUE, meetingId TEXT NOT NULL, snapshot TEXT NOT NULL, status TEXT NOT NULL, supersededBy TEXT, supersedes TEXT, evidenceChanged INTEGER NOT NULL, createdAt TEXT NOT NULL);
CREATE TABLE precedentLinks (meetingId TEXT NOT NULL, precedentId TEXT NOT NULL, linkedBy TEXT NOT NULL, linkedAt TEXT NOT NULL, PRIMARY KEY(meetingId, precedentId));
CREATE TABLE aiRuns (id TEXT PRIMARY KEY, meetingId TEXT NOT NULL, stage TEXT NOT NULL, targetId TEXT, model TEXT NOT NULL, effort TEXT NOT NULL, status TEXT NOT NULL, error TEXT, actorId TEXT NOT NULL, privateTo TEXT, inputHash TEXT NOT NULL, request TEXT NOT NULL, staleInput INTEGER NOT NULL, created INTEGER NOT NULL, dropped INTEGER NOT NULL, skipped INTEGER NOT NULL DEFAULT 0, inputChars INTEGER NOT NULL DEFAULT 0, usage TEXT, startedAt TEXT NOT NULL, finishedAt TEXT);
CREATE INDEX aiRuns_meeting ON aiRuns(meetingId);
CREATE INDEX aiRuns_started ON aiRuns(startedAt);
CREATE TABLE events (id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, meetingId TEXT NOT NULL, actorId TEXT, type TEXT NOT NULL, targetType TEXT NOT NULL, targetId TEXT NOT NULL, revision INTEGER, payload TEXT NOT NULL, privateTo TEXT, at TEXT NOT NULL);
CREATE INDEX events_meeting ON events(meetingId);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
${COLLECTION_TABLES}
${MEETING_DRAFT_RUNS}
${BRIEF_VIEWS_TABLE}
`;

/** DB 본 파일과 WAL·SHM 보조 파일 권한을 0600으로 잠근다. */
export function secureDbPermissions(path: string): void {
  if (path === ":memory:") return;
  for (const file of [path, `${path}-wal`, `${path}-shm`]) {
    try {
      if (existsSync(/*turbopackIgnore: true*/ file)) chmodSync(/*turbopackIgnore: true*/ file, 0o600);
    } catch { /* 파일시스템이 POSIX 권한을 지원하지 않으면 건너뛴다 */ }
  }
}

const VACUUM_COOLDOWN_MS = 30_000;
const vacuumState = new WeakMap<Db, { lastVacuumAt: number; timer: ReturnType<typeof setTimeout> | null }>();

function getVacuumState(db: Db) {
  let state = vacuumState.get(db);
  if (!state) {
    state = { lastVacuumAt: 0, timer: null };
    vacuumState.set(db, state);
  }
  return state;
}

function runFullVacuum(db: Db, state: { lastVacuumAt: number; timer: ReturnType<typeof setTimeout> | null }): void {
  state.lastVacuumAt = Date.now();
  try {
    db.exec("VACUUM;");
  } catch (error) {
    console.error("[db] VACUUM 실패:", error instanceof Error ? error.message : String(error));
  }
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  } catch (error) {
    console.error("[db] wal_checkpoint(TRUNCATE) 실패:", error instanceof Error ? error.message : String(error));
  }
}

/**
 * 파기 트랜잭션 커밋 직후 SQLite free page와 WAL의 원문 바이트를 덮어쓴다.
 * - `PRAGMA secure_delete = ON`이 UPDATE/DELETE 시 본문 페이지를 이미 0으로 덮어쓴다.
 * - 짧은 쿨다운(30초) 내 연쇄 제출에서는 논블로킹 `wal_checkpoint(PASSIVE)`만 수행하고
 *   유휴 타이머로 풀 `VACUUM`을 1회로 병합해 동시 접속 이벤트 루프 정지를 방지한다.
 * - 마이그레이션 등 즉시 전체 정리가 필요할 때는 `{ force: true }`를 넘긴다.
 */
export function purgeVacuum(db: Db, options: { force?: boolean } = {}): void {
  const state = getVacuumState(db);
  const now = Date.now();
  const elapsed = now - state.lastVacuumAt;
  if (options.force || state.lastVacuumAt === 0 || elapsed >= VACUUM_COOLDOWN_MS) {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    runFullVacuum(db, state);
    return;
  }

  try {
    db.exec("PRAGMA wal_checkpoint(PASSIVE);");
  } catch (error) {
    console.error("[db] wal_checkpoint(PASSIVE) 실패:", error instanceof Error ? error.message : String(error));
  }

  if (!state.timer) {
    const delay = Math.max(100, VACUUM_COOLDOWN_MS - elapsed);
    state.timer = setTimeout(() => {
      state.timer = null;
      try {
        db.prepare("SELECT 1").get();
      } catch {
        return; // 이미 닫힌 DB는 건너뛴다
      }
      runFullVacuum(db, state);
    }, delay);
    state.timer.unref?.();
  }
}

/** 기존 DB를 포함한 모든 DB에 누락 인덱스를 안전하게 보강한다(부분 테이블 테스트 DB에서는 존재하는 테이블만 생성). */
function ensureIndexes(db: Db): void {
  const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));
  const specs: readonly [string, string][] = [
    ["meetings", "CREATE UNIQUE INDEX IF NOT EXISTS idx_meetings_invite_code ON meetings(inviteCode) WHERE inviteCode IS NOT NULL;"],
    ["actions", "CREATE INDEX IF NOT EXISTS actions_meeting ON actions(meetingId);"],
    ["pastes", "CREATE INDEX IF NOT EXISTS pastes_meeting ON pastes(meetingId);"],
    ["alignments", "CREATE INDEX IF NOT EXISTS alignments_meeting ON alignments(meetingId);"],
    ["summaries", "CREATE INDEX IF NOT EXISTS summaries_response ON summaries(responseId);"],
  ];
  for (const [table, sql] of specs) {
    if (tables.has(table)) db.exec(sql);
  }
}

/** path가 ":memory:"면 테스트용 메모리 DB. */
export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 2000; PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY;");
  migrate(db);
  ensureIndexes(db);
  secureDbPermissions(path);
  return db;
}

function migrate(db: Db) {
  const preRow = db.prepare("PRAGMA user_version").get() as { user_version: number };
  const preFrom = preRow.user_version;
  if (preFrom === SCHEMA_VERSION) return;
  if (preFrom > SCHEMA_VERSION || (preFrom !== 0 && !MIGRATIONS[preFrom])) throw new Error(`알 수 없는 DB 스키마 버전 ${preFrom}`);
  db.exec("BEGIN IMMEDIATE");
  let from = preFrom;
  try {
    const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
    from = row.user_version;
    if (from >= SCHEMA_VERSION) {
      db.exec("COMMIT");
      return;
    }
    if (from !== 0 && !MIGRATIONS[from]) throw new Error(`알 수 없는 DB 스키마 버전 ${from}`);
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
    try {
      db.exec("ROLLBACK");
    } catch { /* 이미 닫힘 */ }
    throw error;
  }
  if (from > 0) purgeVacuum(db, { force: true });
}

/** 동기 트랜잭션. fn 안에서 await를 쓰지 않는다(AI 호출은 커밋 뒤에). */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch { /* 이미 닫힘 */ }
    throw error;
  }
}
