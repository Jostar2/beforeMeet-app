// 판례집 목록·상세. 판례 스냅샷은 승인 때 고정된 것을 그대로 읽는다(고치지 않는다).
// 작업반영 수와 대체 관계는 스냅샷 밖의 현재 상태(actions, precedents)에서 읽는다.
// 열람 범위: 참석자 토큰은 본인이 속한 회의(제출 완료 시) 또는 해당 회의에 연결(precedentLinks)된 판례만 볼 수 있다.
// 관리자 권한은 서버 전체 판례를 열람한다(단 미제출 참석자 행위자로 조회할 때는 그 회의 판례를 숨긴다).
import type { Db } from "./db";
import type { Actor } from "./context";
import { get, list, query, type PrecedentRow } from "./repo";
import { notFound } from "@/domain/errors";
import { DEMO_MEETING_IDS_SQL, isDemoMeeting } from "./demo/marker";
import type { DivergenceCategory, Precedent, PrecedentStatus } from "@/domain/types";
import type { PrecedentDetail, PrecedentListItem } from "@/domain/view-types";

export interface PrecedentFilter {
  status?: PrecedentStatus | "all"; // 기본 "active"
  category?: DivergenceCategory | null;
  q?: string | null; // 사례(상황·질문)·결정문 부분 일치, 대소문자 무시
}

export interface CasebookScope {
  /** 관리자 전체 열람 여부. false이면 ownMeetingId·linkedMeetingId에 해당하는 판례만 허용한다. */
  allMeetings?: boolean;
  /** 입장을 제출한 참석자의 소속 회의 id. */
  ownMeetingId?: string | null;
  /** precedentLinks로 연결된 판례를 조회할 회의 id. */
  linkedMeetingId?: string | null;
  /** 미제출 상태에서 열람을 막을 자기 회의 id. */
  hiddenMeetingId: string | null;
}

export function casebookScope(db: Db, actor: Actor, options: { isAdmin?: boolean } = {}): CasebookScope {
  const submitted = Boolean(get(db, "submissions", { participantId: actor.participantId })?.submittedAt);
  return {
    allMeetings: Boolean(options.isAdmin),
    ownMeetingId: submitted ? actor.meetingId : null,
    linkedMeetingId: actor.meetingId,
    hiddenMeetingId: submitted ? null : actor.meetingId,
  };
}

/** 체험 회의의 판례는 그 체험 회의 안에서만 보인다(관리자 전체 열람·다른 회의의 연결 후보에도 나오지 않는다). */
function demoHidden(db: Db, row: Pick<Precedent, "meetingId">, scope: CasebookScope): boolean {
  return row.meetingId !== scope.linkedMeetingId && isDemoMeeting(db, row.meetingId);
}

function isInScope(db: Db, row: Pick<Precedent, "id" | "meetingId">, scope: CasebookScope): boolean {
  if (scope.hiddenMeetingId && row.meetingId === scope.hiddenMeetingId) return false;
  if (demoHidden(db, row, scope)) return false;
  if (scope.allMeetings !== false) return true;
  if (scope.ownMeetingId && row.meetingId === scope.ownMeetingId) return true;
  if (scope.linkedMeetingId && get(db, "precedentLinks", { meetingId: scope.linkedMeetingId, precedentId: row.id }) !== null) {
    return true;
  }
  return false;
}

const CATEGORY_ORDER: DivergenceCategory[] = ["goal", "owner", "term", "constraint", "priority"];
const SUMMARY_MAX = 120;

/** LIKE 패턴 안의 %, _, \ 를 글자 그대로 찾게 한다(ESCAPE '\'). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function listPrecedents(
  db: Db,
  filter: PrecedentFilter = {},
  scope: CasebookScope = { allMeetings: true, hiddenMeetingId: null },
): PrecedentListItem[] {
  const where: string[] = [];
  const params: string[] = [];
  if (scope.hiddenMeetingId) {
    where.push("meetingId != ?");
    params.push(scope.hiddenMeetingId);
  }
  // 체험 회의의 판례는 그 회의의 참석자에게만 보인다.
  where.push(`(meetingId = ? OR meetingId NOT IN (${DEMO_MEETING_IDS_SQL}))`);
  params.push(scope.linkedMeetingId ?? "");
  if (scope.allMeetings === false) {
    if (scope.ownMeetingId && scope.linkedMeetingId) {
      where.push("(meetingId = ? OR EXISTS (SELECT 1 FROM precedentLinks pl WHERE pl.meetingId = ? AND pl.precedentId = precedents.id))");
      params.push(scope.ownMeetingId, scope.linkedMeetingId);
    } else if (scope.ownMeetingId) {
      where.push("meetingId = ?");
      params.push(scope.ownMeetingId);
    } else if (scope.linkedMeetingId) {
      where.push("EXISTS (SELECT 1 FROM precedentLinks pl WHERE pl.meetingId = ? AND pl.precedentId = precedents.id)");
      params.push(scope.linkedMeetingId);
    } else {
      where.push("1 = 0");
    }
  }
  const status = filter.status ?? "active";
  if (status !== "all") {
    where.push("status = ?");
    params.push(status);
  }
  if (filter.category) {
    where.push("EXISTS (SELECT 1 FROM json_each(snapshot, '$.divergences') d WHERE json_extract(d.value, '$.category') = ?)");
    params.push(filter.category);
  }
  const q = filter.q?.trim();
  if (q) {
    // SQLite LIKE·lower()의 대소문자 무시는 ASCII 글자만 다룬다(한글은 대소문자가 없다). 검색어도 소문자로 맞춘다.
    const pattern = `%${escapeLike(q.toLowerCase())}%`;
    where.push(`(lower(json_extract(snapshot, '$.decision.statement')) LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM json_each(snapshot, '$.cases') c
        WHERE lower(json_extract(c.value, '$.scenario')) LIKE ? ESCAPE '\\'
           OR lower(json_extract(c.value, '$.question')) LIKE ? ESCAPE '\\'))`);
    params.push(pattern, pattern, pattern);
  }
  const rows = query(db, "precedents", where.length ? where.join(" AND ") : "1 = 1", params, "ORDER BY seq DESC");
  const codes = codeLookup(db, scope);
  return rows.map((row) => toListItem(db, row, codes));
}

/** code(BM-0001)로 찾는다. 대체된 판례도 돌려준다. 범위 밖이면 없는 것과 같게 not_found. */
export function getPrecedent(
  db: Db,
  code: string,
  scope: CasebookScope = { allMeetings: true, hiddenMeetingId: null },
): PrecedentDetail {
  const row = get(db, "precedents", { code });
  if (!row || !isInScope(db, row, scope)) throw notFound(`결정 노트 ${code}`);
  const codes = codeLookup(db, scope);
  const item = toListItem(db, row, codes);
  const actions = query(db, "actions", "decisionId = ?", [row.decisionId], "ORDER BY rowid");
  const names = new Map(query(db, "participants", "meetingId = ?", [row.meetingId]).map((p) => [p.id, p.name]));
  return {
    ...item,
    snapshot: row.snapshot,
    supersedesCode: row.supersedes ? codes(row.supersedes) : null,
    actions: actions.map((a) => ({ assignee: names.get(a.assigneeId) ?? "알 수 없음", text: a.text, status: a.status, link: a.link })),
  };
}

/** 대체 관계 코드. 범위 밖 판례의 코드는 내보내지 않는다. */
function codeLookup(db: Db, scope: CasebookScope): (precedentId: string) => string | null {
  const cache = new Map<string, string | null>();
  return (id) => {
    if (!cache.has(id)) {
      const p = get(db, "precedents", { id });
      cache.set(id, p && isInScope(db, p, scope) ? p.code : null);
    }
    return cache.get(id) ?? null;
  };
}

function toListItem(db: Db, row: PrecedentRow | Precedent, codes: (id: string) => string | null): PrecedentListItem {
  const s = row.snapshot;
  const actions = list(db, "actions", { decisionId: row.decisionId });
  const categories = CATEGORY_ORDER.filter((c) => s.divergences.some((d) => d.category === c));
  const roles: string[] = [];
  for (const role of [s.owner.roleLabel, ...s.cases.flatMap((c) => c.answers.map((a) => a.roleLabel))]) {
    if (!roles.includes(role)) roles.push(role);
  }
  return {
    id: row.id,
    code: row.code,
    agendaQuestion: s.agendaQuestion,
    caseSummary: summarize(s.cases[0]?.scenario ?? ""),
    statement: s.decision.statement,
    categories,
    owner: { name: s.owner.name, roleLabel: s.owner.roleLabel },
    roles,
    status: row.status,
    supersededByCode: row.supersededBy ? codes(row.supersededBy) : null,
    actionsReflected: actions.filter((a) => a.status === "reflected").length,
    actionsTotal: actions.length,
    evidenceChanged: row.evidenceChanged,
    createdAt: row.createdAt,
  };
}

/** 첫 줄만, 너무 길면 자른다(코드 포인트 기준). */
function summarize(text: string): string {
  const firstLine = text.trim().split(/\r?\n/, 1)[0] ?? "";
  const chars = Array.from(firstLine);
  return chars.length > SUMMARY_MAX ? `${chars.slice(0, SUMMARY_MAX - 1).join("")}…` : firstLine;
}
