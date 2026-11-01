// 판례집 목록·상세. 판례 스냅샷은 승인 때 고정된 것을 그대로 읽는다(고치지 않는다).
// 작업반영 수와 대체 관계는 스냅샷 밖의 현재 상태(actions, precedents)에서 읽는다.
import type { Db } from "./db";
import { get, list, query, type PrecedentRow } from "./repo";
import { notFound } from "@/domain/errors";
import type { DivergenceCategory, Precedent, PrecedentStatus } from "@/domain/types";
import type { PrecedentDetail, PrecedentListItem } from "@/domain/view-types";

export interface PrecedentFilter {
  status?: PrecedentStatus | "all"; // 기본 "active"
  category?: DivergenceCategory | null;
  q?: string | null; // 사례(상황·질문)·결정문 부분 일치, 대소문자 무시
}

const CATEGORY_ORDER: DivergenceCategory[] = ["goal", "owner", "term", "constraint", "priority"];
const SUMMARY_MAX = 120;

/** LIKE 패턴 안의 %, _, \ 를 글자 그대로 찾게 한다(ESCAPE '\'). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function listPrecedents(db: Db, filter: PrecedentFilter = {}): PrecedentListItem[] {
  const where: string[] = [];
  const params: string[] = [];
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
  const codes = codeLookup(db);
  return rows.map((row) => toListItem(db, row, codes));
}

/** code(BM-0001)로 찾는다. 대체된 판례도 돌려준다. */
export function getPrecedent(db: Db, code: string): PrecedentDetail {
  const row = get(db, "precedents", { code });
  if (!row) throw notFound(`판례 ${code}`);
  const codes = codeLookup(db);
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

function codeLookup(db: Db): (precedentId: string) => string | null {
  const cache = new Map<string, string | null>();
  return (id) => {
    if (!cache.has(id)) cache.set(id, get(db, "precedents", { id })?.code ?? null);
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
