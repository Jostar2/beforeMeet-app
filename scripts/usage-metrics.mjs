#!/usr/bin/env node
// 사용 기록 집계(읽기 전용). 본문은 읽지 않고 건수만 센다.
// 사용: node scripts/usage-metrics.mjs <sqlite 파일> [--since 2026-11-26] [--exclude-title 시험,테스트]
// 사본(pull-vm-backup.sh로 받은 파일)에 쓰는 것을 권한다. 결과를 결과보고서에 그대로 옮길 수 있게 표로 낸다.
import { DatabaseSync } from "node:sqlite";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
if (!file) { console.error("사용: node scripts/usage-metrics.mjs <sqlite 파일> [--since YYYY-MM-DD] [--exclude-title 단어,단어]"); process.exit(2); }

const since = opt("since") ?? "0000-01-01";
const excluded = (opt("exclude-title") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const db = new DatabaseSync(file, { readOnly: true });
const one = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);

const meetings = all("SELECT id, title, createdAt FROM meetings WHERE createdAt >= ?", since)
  .filter((m) => !excluded.some((w) => m.title.includes(w)));
const ids = meetings.map((m) => m.id);
if (ids.length === 0) { console.log("집계할 회의가 없습니다."); process.exit(0); }
const inList = `(${ids.map(() => "?").join(",")})`;

const participants = one(`SELECT COUNT(*) n FROM participants WHERE meetingId IN ${inList} AND removedAt IS NULL`, ...ids).n;
const organizers = one(`SELECT COUNT(*) n FROM participants WHERE meetingId IN ${inList} AND removedAt IS NULL AND isOrganizer = 1`, ...ids).n;
const submitted = one(`SELECT COUNT(*) n FROM submissions s JOIN participants p ON p.id = s.participantId WHERE p.meetingId IN ${inList} AND p.removedAt IS NULL AND s.submittedAt IS NOT NULL`, ...ids).n;
const cases = one(`SELECT COUNT(*) n, SUM(revealedAt IS NOT NULL) revealed FROM cases WHERE meetingId IN ${inList}`, ...ids);
const answers = one(`SELECT COUNT(*) n FROM answers a JOIN cases c ON c.id = a.caseId WHERE c.meetingId IN ${inList}`, ...ids).n;
const divergences = all(`SELECT status, COUNT(*) n FROM divergences WHERE meetingId IN ${inList} GROUP BY status`, ...ids);
const divergenceTotal = divergences.reduce((s, r) => s + r.n, 0);
const decisions = one(`SELECT COUNT(*) n, SUM(approvedAt IS NOT NULL) approved FROM decisions WHERE meetingId IN ${inList}`, ...ids);
const aiRuns = all(`SELECT stage, model, status, COUNT(*) n FROM aiRuns WHERE meetingId IN ${inList} GROUP BY stage, model, status`, ...ids);
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(0)}%` : "-");

console.log(`# 사용 기록 집계 (${since} 이후, 시험 회의 제외: ${excluded.join(", ") || "없음"})\n`);
console.log("| 항목 | 값 |\n|---|---|");
console.log(`| 회의 수 | ${meetings.length} |`);
console.log(`| 참석자 수(여는 사람 ${organizers}명 포함) | ${participants} |`);
console.log(`| 입장 제출을 마친 참석자 | ${submitted} (${pct(submitted, participants)}) |`);
console.log(`| 만든 경계 사례 / 공개된 사례 | ${cases.n} / ${cases.revealed ?? 0} |`);
console.log(`| 사례 응답 수 | ${answers} |`);
console.log(`| 갈린 지점 후보 수 | ${divergenceTotal} |`);
for (const r of divergences) console.log(`| └ 상태 ${r.status} | ${r.n} |`);
console.log(`| 결정 초안 / 승인된 결정 | ${decisions.n} / ${decisions.approved ?? 0} |`);
// aiRuns.model은 단계 설정에서 요청한 모델(요금 가중치의 기준)이다. 실제로 호출한 모델은 성공 이벤트(ai.succeeded)의 payload.model에 남는다.
const actual = {};
for (const e of all(`SELECT payload FROM events WHERE type = 'ai.succeeded' AND meetingId IN ${inList}`, ...ids)) {
  try { const p = JSON.parse(e.payload); const k = `${p.stage}\t${p.model}`; actual[k] = (actual[k] ?? 0) + 1; } catch { /* 형식이 다른 이벤트는 건너뛴다 */ }
}
console.log("\n## AI 실행\n\n| 단계 | 요청 설정 모델 | 상태 | 건수 |\n|---|---|---|---|");
for (const r of aiRuns) console.log(`| ${r.stage} | ${r.model} | ${r.status} | ${r.n} |`);
console.log("\n## 실제 호출한 모델 (성공 이벤트 기준)\n\n| 단계 | 실제 모델 | 성공 건수 |\n|---|---|---|");
for (const [k, n] of Object.entries(actual).sort()) { const [stage, model] = k.split("\t"); console.log(`| ${stage} | ${model} | ${n} |`); }
console.log("\n회의 목록(제목은 참고용, 보고서에는 익명 번호로 쓸 것):");
meetings.forEach((m, i) => console.log(`  회의 ${i + 1}: ${m.createdAt}`));
