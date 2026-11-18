#!/usr/bin/env node
// SQLite 온라인 무중단 백업 스크립트 (Node 24 내장 node:sqlite VACUUM INTO 사용).
// 실행 중인 서버가 WAL 모드로 열려 있어도 일관된 단일 스냅샷 파일을 만들고 권한 0600과 무결성을 검증한다.
// 사용법: node scripts/backup-sqlite.mjs [출력파일경로]
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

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

const src = new DatabaseSync(srcPath);
try {
  src.exec("PRAGMA busy_timeout = 5000;");
  // SQLite VACUUM INTO는 트랜잭션 일관성을 유지한 채 파편 없는 단일 파일 복사본을 만든다.
  const escaped = destPath.replace(/'/g, "''");
  src.exec(`VACUUM INTO '${escaped}';`);
} finally {
  src.close();
}

chmodSync(destPath, 0o600);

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
