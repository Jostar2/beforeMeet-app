#!/usr/bin/env node
// SQLite 온라인 무중단 백업 스크립트 (Node 24 내장 node:sqlite VACUUM INTO 사용).
// 실행 중인 서버가 WAL 모드로 열려 있어도 일관된 단일 스냅샷 파일을 만들고 권한 0600과 무결성을 검증한다.
// 원칙(docs/spec/domain.md "제출과 원문 파기"): 사본에서는 작업물·붙여넣기 원문 본문을 비운 뒤 VACUUM한다.
// 아직 제출하지 않은 참석자의 원문이 보관 기간 동안 백업에 남지 않게 하려는 것이다. 그래서 복원하면 제출 전 원문은 돌아오지 않는다.
// 제외(excluded)한 입장 후보의 근거 인용도 비운다(원본 DB에서도 제출할 때 비우는 것과 같다. src/server/commands/stance.ts clearExcludedQuotes).
// 사용법: node scripts/backup-sqlite.mjs [출력파일경로]
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// 원문이 든 임시 사본(VACUUM INTO)이 만들어지는 순간부터 소유자만 읽게 한다. chmod 전까지 0644로 열려 있는 틈을 없앤다.
process.umask(0o077);

const dataDir = process.env.BM_DATA_DIR || ".data";
const srcPath = resolve(join(dataDir, "beforemeet.sqlite"));

if (!existsSync(srcPath)) {
  console.error(`[backup] 원본 DB 파일이 없습니다: ${srcPath}`);
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const destPath = resolve(process.argv[2] || join(dataDir, "backups", `beforemeet-${stamp}.sqlite`));

if (destPath === srcPath) {
  console.error("[backup] 출력 경로가 원본 DB와 같을 수 없습니다.");
  process.exit(1);
}

mkdirSync(dirname(destPath), { recursive: true, mode: 0o700 });
if (existsSync(destPath)) rmSync(destPath);

// 원문을 비우기 전의 사본은 임시 이름에만 둔다. 비우기에 실패하면 지우고 끝내 원문이 든 백업 파일을 남기지 않는다.
const tmpPath = `${destPath}.tmp`;
const removeTmp = () => { for (const f of [tmpPath, `${tmpPath}-journal`, `${tmpPath}-wal`, `${tmpPath}-shm`]) rmSync(f, { force: true }); };
removeTmp();

try {
  const src = new DatabaseSync(srcPath);
  try {
    src.exec("PRAGMA busy_timeout = 5000;");
    // SQLite VACUUM INTO는 트랜잭션 일관성을 유지한 채 파편 없는 단일 파일 복사본을 만든다.
    const escaped = tmpPath.replace(/'/g, "''");
    src.exec(`VACUUM INTO '${escaped}';`);
  } finally {
    src.close();
  }
  chmodSync(tmpPath, 0o600);

  const copy = new DatabaseSync(tmpPath);
  try {
    // 되돌림 저널·VACUUM 임시 DB를 메모리에 두어 원문 페이지 사본을 디스크에 새로 쓰지 않고, 지운 칸은 0으로 덮는다.
    copy.exec("PRAGMA journal_mode = MEMORY; PRAGMA temp_store = MEMORY; PRAGMA secure_delete = ON;");
    const at = new Date().toISOString();
    // 원본 DB의 제출 파기와 같은 꼴(artifacts.content = "", pastes.content = NULL, purgedAt)로 둔다. 복원하면 "원문 지움"으로 보인다.
    copy.prepare("UPDATE artifacts SET content = '', purgedAt = COALESCE(purgedAt, ?)").run(at);
    copy.prepare("UPDATE pastes SET content = NULL, purgedAt = COALESCE(purgedAt, ?)").run(at);
    // 제외한 후보의 근거 인용만 비운다. 위치(artifactId·startLine·endLine)와 후보 문장은 남긴다.
    copy.exec(`UPDATE candidates
      SET evidence = (SELECT json_group_array(json_set(e.value, '$.quote', '')) FROM json_each(candidates.evidence) AS e)
      WHERE status = 'excluded' AND json_valid(evidence) AND json_array_length(evidence) > 0;`);
    // 비우기가 실제로 됐는지 확인한다. 하나라도 남으면 원문이 든 사본을 백업 이름으로 옮기지 않는다.
    const left = copy.prepare(`SELECT
      (SELECT COUNT(*) FROM artifacts WHERE content <> '') AS artifacts,
      (SELECT COUNT(*) FROM pastes WHERE content IS NOT NULL) AS pastes`).get();
    if (!left || left.artifacts !== 0 || left.pastes !== 0) {
      throw new Error(`[backup] 원문 비우기 확인 실패: ${JSON.stringify(left)}`);
    }
    copy.exec("VACUUM;");
  } finally {
    copy.close();
  }
  renameSync(tmpPath, destPath);
} catch (error) {
  removeTmp();
  throw error;
}

const verify = new DatabaseSync(destPath, { readOnly: true });
try {
  const check = verify.prepare("PRAGMA integrity_check").get();
  if (!check || check.integrity_check !== "ok") {
    throw new Error(`무결성 검사 실패: ${JSON.stringify(check)}`);
  }
  const version = verify.prepare("PRAGMA user_version").get();
  const bytes = statSync(destPath).size;
  console.log(`[backup] 완료: ${destPath} (${bytes.toLocaleString("en-US")} bytes, schema v${version?.user_version ?? "?"})`);
} finally {
  verify.close();
}
