// 날짜·시간·경로 표시. 순수 함수만 둔다(tests/ui-format.test.ts).
// 표시 시간대는 서울(UTC+9, 1988년 이후 일광절약 없음)로 고정한다. 서버 렌더와 브라우저 렌더가 같은 글자를 내야
// hydration이 어긋나지 않고, 참석자마다 다른 시각을 보지 않는다.
import type { Alignment } from "@/domain/types";
import type { BriefVersionView, Readiness, Todo } from "@/domain/view-types";
import { PHASE_BRIEF_PREPARING, PHASE_LABEL } from "./labels";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

interface KstParts { year: number; month: number; day: number; weekday: string; hour: number; minute: number; dayNumber: number }

function toDate(value: string | number | Date): Date | null {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function kst(value: string | number | Date): KstParts | null {
  const d = toDate(value);
  if (!d) return null;
  const shifted = new Date(d.getTime() + KST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: WEEKDAYS[shifted.getUTCDay()],
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    dayNumber: Math.floor(shifted.getTime() / 86_400_000), // 서울 기준 날짜 번호(달력 날 비교용)
  };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** "오후 3:05" */
export function formatTime(value: string | number | Date): string {
  const p = kst(value);
  if (!p) return "";
  const half = p.hour < 12 ? "오전" : "오후";
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${half} ${h12}:${pad2(p.minute)}`;
}

/**
 * "2026년 11월 1일 (일)". now를 주면 같은 해일 때 연도를 뺀다.
 * "YYYY-MM-DD"(재검토일처럼 시각 없는 날짜)는 시간대 이동 없이 그 날짜로 읽는다.
 */
export function formatDate(value: string | number | Date, now?: string | number | Date): string {
  const plain = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  const p = plain
    ? kst(Date.UTC(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3])) - KST_OFFSET_MS)
    : kst(value);
  if (!p) return "";
  const n = now === undefined ? null : kst(now);
  const yearPart = n && n.year === p.year ? "" : `${p.year}년 `;
  return `${yearPart}${p.month}월 ${p.day}일 (${p.weekday})`;
}

/** "12월 14일"(서울 기준). 읽지 못하는 값은 빈 문자열. */
export function formatMonthDay(value: string | number | Date): string {
  const p = kst(value);
  return p ? `${p.month}월 ${p.day}일` : "";
}

/** "2026년 11월 1일 (일) 오후 3:05". now를 주면 같은 해일 때 연도를 뺀다. */
export function formatDateTime(value: string | number | Date, now?: string | number | Date): string {
  const date = formatDate(value, now);
  return date ? `${date} ${formatTime(value)}` : "";
}

/** 경과 시간: "0초", "45초", "1분 5초", "2시간 3분". 음수·NaN은 0초. */
export function formatElapsed(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  if (m > 0) return s > 0 ? `${m}분 ${s}초` : `${m}분`;
  return `${s}초`;
}

/** 두 시각 사이 경과. end가 없으면 now까지. */
export function elapsedBetween(start: string, end: string | null, now: number): number {
  const s = toDate(start)?.getTime();
  if (s === undefined) return 0;
  const e = end ? toDate(end)?.getTime() ?? now : now;
  return Math.max(0, e - s);
}

/**
 * 상대 시각: "방금", "3분 전", "2시간 전", "어제 오후 3:05", 그보다 오래면 날짜.
 * 미래면 "5분 뒤", "내일 오전 10:00" 처럼.
 */
export function formatRelative(value: string | number | Date, now: string | number | Date): string {
  const d = toDate(value);
  const n = toDate(now);
  if (!d || !n) return "";
  const diff = n.getTime() - d.getTime();
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? "전" : "뒤";
  if (abs < 60_000) return diff >= 0 ? "방금" : "곧";
  if (abs < 3_600_000) return `${Math.floor(abs / 60_000)}분 ${suffix}`;
  const pd = kst(d)!;
  const pn = kst(n)!;
  const dayDiff = pn.dayNumber - pd.dayNumber;
  if (dayDiff === 0) return `${Math.floor(abs / 3_600_000)}시간 ${suffix}`;
  if (dayDiff === 1) return `어제 ${formatTime(d)}`;
  if (dayDiff === -1) return `내일 ${formatTime(d)}`;
  return formatDateTime(d, n);
}

/** 지연 시간: "850ms", "1.2초" */
export function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}초`;
}

/** 비용(USD): "$0.0123" */
export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  return `$${value < 1 ? value.toFixed(4) : value.toFixed(2)}`;
}

/** "3/5" */
export const formatRatio = (done: number, total: number) => `${done}/${total}`;

/** 원문 줄 범위: "spec.md:12", "spec.md:12–18" */
export function formatLineRange(name: string, startLine: number, endLine: number): string {
  return startLine === endLine ? `${name}:${startLine}` : `${name}:${startLine}–${endLine}`;
}

/** 긴 파일 경로를 앞부분 "…"로 줄인다. 파일 이름은 남긴다. "…/kit/AppShell.tsx" */
export function shortenPath(path: string, max = 40): string {
  if (path.length <= max) return path;
  const parts = path.split("/");
  let out = parts.pop() ?? path;
  while (parts.length > 0 && parts[parts.length - 1].length + out.length + 3 <= max) out = `${parts.pop()}/${out}`;
  return out.length + 2 <= max ? `…/${out}` : `…${out.slice(-(max - 1))}`;
}

/** Strict Gregorian calendar date; reject overflow instead of normalizing it. */
export function isValidCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [, y, m, d] = match;
  const year = Number(y), month = Number(m), day = Number(d);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

/** Canonical wall-clock input → Seoul ISO. Invalid or empty values return null. */
export function localInputToIso(value: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value.trim());
  return m && isValidCalendarDate(m[1]) ? `${m[1]}T${m[2]}:00+09:00` : null;
}

/** ISO → datetime-local 값(서울 기준). */
export function isoToLocalInput(value: string | null): string {
  if (!value) return "";
  const p = kst(value);
  if (!p) return "";
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}`;
}

// ── 사람 표기 ───────────────────────────────────────────

/**
 * 역할 머리글자(상태판의 원 안 글자). 규칙 하나: 역할 이름의 첫 한글 글자, 한글이 없으면 첫 글자(대문자),
 * 역할이 비었으면 이름의 첫 글자. "CS 운영" → "운", "기획(PM)" → "기", "QA" → "Q". 한 줄에 한글과 영문 머리글자가 섞이지 않게 한다.
 */
export function roleInitial(roleLabel: string, name: string): string {
  const role = roleLabel.trim();
  const hangul = role.match(/[가-힣]/u)?.[0];
  if (hangul) return hangul;
  const first = Array.from(role || name.trim())[0];
  return first ? first.toUpperCase() : "?";
}

/** "이름(역할)". 역할에 이미 괄호가 있으면 겹괄호 대신 안쪽 괄호를 띄어쓰기로 바꾼다: "체험자(기획 PM)". */
export function personShort(name: string, roleLabel: string): string {
  const role = roleLabel.replace(/\s*\(([^()]*)\)/g, " $1").replace(/\s+/g, " ").trim();
  return role ? `${name}(${role})` : name;
}

// ── 앱 안 경로 ──────────────────────────────────────────

export type WorkspaceTab = Todo["tab"];

/** 회의 작업공간 경로. 탭은 ?tab= 검색 파라미터(개요는 생략). */
export function meetingPath(token: string, tab?: WorkspaceTab): string {
  const base = `/p/${encodeURIComponent(token)}`;
  return tab && tab !== "overview" ? `${base}?tab=${tab}` : base;
}

export const casebookPath = (code?: string) => (code ? `/casebook/${encodeURIComponent(code)}` : "/casebook");

/** 전체 링크 문자열이나 "/p/<token>" 경로, 토큰 자체에서 토큰을 꺼낸다. 못 찾으면 null. */
export function tokenFromLink(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const m = /\/p\/([^/?#\s]+)/.exec(s);
  const raw = m ? m[1] : s;
  let token: string;
  try { token = decodeURIComponent(raw); } catch { return null; }
  // 토큰 형식: <participantId>.<base64url mac>
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) ? token : null;
}

/** 토큰 앞부분(participantId). 같은 참석자의 재발급 링크를 한 줄로 묶을 때 쓴다. */
export const participantIdFromToken = (token: string) => token.split(".")[0] ?? token;

// ── 준비도 배지 ─────────────────────────────────────────

/**
 * 작업공간 머리의 회의 단계 칩(회의 단계를 말하는 유일한 자리, ui-rules 13절). 서버 단계(readiness.phase)를 그대로 쓰되
 * 뷰의 값으로 사실과 어긋나는 두 경우만 고친다(서버 규칙은 바꾸지 않는다).
 * - 서버는 결정권자가 있는 안건이 모두 승인되면 "완료"다. 결정권자 없는 안건처럼 승인된 결정이 없는 안건이 남았으면 "결정 중".
 * - 분류를 끝내고 게시 전이면 서버 단계는 "비교 중"으로 돌아간다. 수락한 항목이 있고 남은 후보가 없으며 게시 전이면 "브리프 준비 중".
 *   수락한 항목은 갈린 지점(readiness.agendas[].accepted)과 뷰의 정렬 항목(근거가 바뀌지 않은 accepted) 둘 다 센다:
 *   서버의 게시 할 일과 같은 조건이다. 남은 후보도 둘 다 본다(갈린 지점 후보, 정렬 proposed).
 *   참석자의 뷰에는 후보 수와 제안된 정렬 항목이 없다(여는 사람만). 그래서 참석자에게는 수락한 항목만으로 정한다.
 */
export function headPhase(readiness: Readiness, published: boolean, alignments: readonly Pick<Alignment, "status" | "evidenceChanged">[] = []): { label: string; done: boolean } {
  const undecided = readiness.agendas.some((a) => a.decision !== "approved");
  if (readiness.phase === "done" && undecided) return { label: PHASE_LABEL.deciding, done: false };
  const accepted = readiness.agendas.some((a) => a.accepted > 0) || alignments.some((a) => a.status === "accepted" && !a.evidenceChanged);
  const left = readiness.agendas.some((a) => a.candidates > 0) || alignments.some((a) => a.status === "proposed");
  if (readiness.phase === "comparing" && !published && accepted && !left) {
    return { label: PHASE_BRIEF_PREPARING, done: false };
  }
  return { label: PHASE_LABEL[readiness.phase], done: readiness.phase === "done" };
}

/**
 * 회의 목록·속성줄의 준비도 배지 글자(screens.md):
 * "입장 수집 중 n/m" · "비교 중"(분류 끝·게시 전이면 머리 칩과 같은 "브리프 준비 중") · "브리프 vN 게시" · "결정 n/m".
 */
export function readinessLabel(readiness: Readiness, published: Pick<BriefVersionView, "version"> | null, alignments: readonly Pick<Alignment, "status" | "evidenceChanged">[] = []): string {
  const decided = readiness.agendas.filter((a) => a.decision === "approved").length;
  const total = readiness.agendas.length;
  switch (readiness.phase) {
    case "setup":
      return PHASE_LABEL.setup;
    case "collecting":
      return `${PHASE_LABEL.collecting} ${formatRatio(readiness.submitted, readiness.participants)}`;
    case "comparing":
      // 머리 칩과 같은 판정(분류 끝·게시 전이면 "브리프 준비 중")
      return headPhase(readiness, !!published, alignments).label;
    case "triage":
      return PHASE_LABEL[readiness.phase];
    case "briefed":
      return published ? `브리프 v${published.version} 게시` : PHASE_LABEL.briefed;
    case "deciding":
    case "done":
      return `결정 ${formatRatio(decided, total)}`;
  }
}

// ── AI 실행 ────────────────────────────────────────────

/** 단계(와 대상)별 가장 최근 실행. 화면에 RunStatus로 하나만 보일 때 쓴다. */
export function latestRun<R extends { stage: string; targetId: string | null; startedAt: string; id: string }>(
  runs: readonly R[], stage: R["stage"], targetId?: string | null,
): R | null {
  let best: R | null = null;
  for (const r of runs) {
    if (r.stage !== stage) continue;
    if (targetId !== undefined && r.targetId !== targetId) continue;
    if (!best || r.startedAt > best.startedAt || (r.startedAt === best.startedAt && r.id > best.id)) best = r;
  }
  return best;
}

/**
 * 실패 한 줄의 버튼(RunStatus). 서버가 다시 시도 불가(retryable false, 운영자 조치)로 준 실패는 "다시 시도"를 그리지 않고
 * 닫기를 둔다(호출한 쪽이 닫기를 넘기지 않았어도). 문장은 비교하지 않는다. 필드가 없으면 다시 시도 가능으로 본다.
 */
export function runFailureControls(run: { retryable?: boolean }, given: { retry: boolean; dismiss: boolean }): { retry: boolean; dismiss: boolean } {
  const retryable = run.retryable !== false;
  return { retry: given.retry && retryable, dismiss: given.dismiss || !retryable };
}

/** 성공한 실행의 결과 한 줄: "만든 3개 · 근거 검증에서 버린 1개 · 이미 있는 것과 같아 건너뜀 2개". 버린 것·건너뜀은 있을 때만. */
export function runResultSummary(run: { created: number; dropped: number; skipped?: number }): string {
  const { created, extra } = runResultParts(run);
  return [created, ...extra].join(" · ");
}

/** runResultSummary의 조각: 만든 수와 덧붙는 수(버린 근거·건너뛴 것, 0이면 없음). 문장을 다시 쪼개지 않고 조각을 쓰는 곳용. */
export function runResultParts(run: { created: number; dropped: number; skipped?: number }): { created: string; extra: string[] } {
  // 0은 표시하지 않는다(ui-rules 5절): 버린 근거·건너뛴 것은 있을 때만.
  const extra: string[] = [];
  if (run.dropped > 0) extra.push(`근거 검증에서 버린 ${run.dropped}개`);
  if ((run.skipped ?? 0) > 0) extra.push(`이미 있는 것과 같아 건너뜀 ${run.skipped}개`);
  return { created: `만든 ${run.created}개`, extra };
}

/**
 * 근거 줄 범위가 길이 제한으로 줄었을 때 안내: "원래 3~40줄 중 3~22줄만 보입니다".
 * requestedEndLine이 없거나 실제 끝 줄보다 크지 않으면 null.
 */
export function truncatedEvidenceNote(ev: { startLine: number; endLine: number; requestedEndLine?: number }): string | null {
  if (ev.requestedEndLine === undefined || ev.requestedEndLine <= ev.endLine) return null;
  return `원래 ${ev.startLine}~${ev.requestedEndLine}줄 중 ${ev.startLine}~${ev.endLine}줄만 보입니다`;
}

/** 마지막 갱신 뒤 경과: "갱신 방금", "갱신 7초 전", "갱신 2분 전". */
export function formatRefreshedAgo(loadedAt: number, now: number): string {
  const s = Math.max(0, Math.floor((now - loadedAt) / 1000));
  if (s < 1) return "갱신 방금";
  if (s < 60) return `갱신 ${s}초 전`;
  return `갱신 ${Math.floor(s / 60)}분 전`;
}

const RAW_INTERNAL_ID = /\b(?:ans|card|para|div|case|dec|par|mtg|ag|al|res|pst|art|cand|prec)_[a-f0-9_-]{8,}\b/gi;
const PAREN_ONLY_IDS = /\s*\(\s*(?:(?:ans|card|para|div|case|dec|par|mtg|ag|al|res|pst|art|cand|prec)_[a-f0-9_-]{8,}\s*(?:[,·/]\s*)?)+\)/gi;

/**
 * 결정 이유·기록 등 사용자에게 보여 주는 문장에서 옛 AI 초안에 섞인 내부 DB 식별자(ans_..., card_...)를 걷어낸다.
 * 원본 데이터는 건드리지 않고 화면 표시 문장만 사람이 읽기 좋게 정돈한다.
 */
export function cleanDisplayProse(raw: string): string {
  if (!raw) return raw;
  return raw
    .replace(PAREN_ONLY_IDS, "")
    .replace(RAW_INTERNAL_ID, "")
    .replace(/\(\s*[,·/\s]*\)/g, "")
    .replace(/합성\s*예시\s*수치\s*:/g, "예시 수치:")
    .replace(/합성\s*예시\s*:/g, "체험 예시:")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .trim();
}

/** 옛 체험·샘플 제목의 "[합성]" / "[합성 예시]" 말머리를 자연스러운 "[체험 예시]"로 표기한다. */
export function cleanDisplayTitle(raw: string): string {
  return raw.replace(/^\[합성(?:\s*예시)?\]\s*/, "[체험 예시] ");
}
