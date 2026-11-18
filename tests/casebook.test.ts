// 판례집 목록·상세: 필터, 검색(LIKE 이스케이프), 대체 관계, 작업반영 수, route 인증.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCtx } from "./helpers";
import { get, insert } from "@/server/repo";
import type { Db } from "@/server/db";
import type { Ctx } from "@/server/context";
import { casebookScope, escapeLike, getPrecedent, listPrecedents } from "@/server/casebook";
import { issueToken } from "@/server/auth";
import { DomainError } from "@/domain/errors";
import type { DivergenceCategory, PrecedentSnapshot } from "@/domain/types";

function snapshot(o: { statement: string; scenario: string; question?: string; categories: DivergenceCategory[]; owner?: string }): PrecedentSnapshot {
  return {
    meetingTitle: "판례 회의", goal: null, agendaQuestion: `${o.statement}에 대한 안건?`, owner: { name: o.owner ?? "결정자", roleLabel: "PO" },
    cases: [{
      scenario: o.scenario, question: o.question ?? "어떻게 하나?",
      answers: [
        { name: "디", roleLabel: "디자인", stance: "answer", answer: "a", reason: "r" },
        { name: "백", roleLabel: "백엔드", stance: "not-mine", answer: "", reason: "" },
        { name: "결정자", roleLabel: "PO", stance: "answer", answer: "b", reason: "r" },
      ],
    }],
    divergences: o.categories.map((category) => ({ category, route: "decide" as const, summary: "요지" })),
    decision: { statement: o.statement, rationale: "이유", dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, origin: "manual" },
    actions: [], approvedAt: "2026-11-01T00:00:00.000Z",
  };
}

function seed(ctx: Ctx) {
  const db = ctx.db;
  insert(db, "meetings", { id: "mtg_c", title: "판례 회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: ctx.now() });
  insert(db, "participants", { id: "par_c", meetingId: "mtg_c", name: "담당", roleLabel: "프론트", isOrganizer: true, tokenVersion: 1, createdAt: ctx.now(), removedAt: null });
  for (const n of [1, 2, 3]) {
    insert(db, "decisions", {
      id: `dec_${n}`, meetingId: "mtg_c", agendaId: "agd_c", divergenceIds: [], ownerId: "par_c", statement: "s", rationale: "r", dissent: null, consequences: null,
      confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null, origin: "manual", aiRunId: null, revision: 1, status: "approved", evidenceChanged: false,
      approvedRevision: 1, approvedAt: ctx.now(), precedentId: `prc_${n}`, createdAt: ctx.now(), updatedAt: ctx.now(),
    });
  }
  const base = { meetingId: "mtg_c", evidenceChanged: false, createdAt: ctx.now() };
  insert(db, "precedents", { ...base, id: "prc_1", seq: 1, code: "BM-0001", decisionId: "dec_1", status: "superseded", supersededBy: "prc_2", supersedes: null,
    snapshot: snapshot({ statement: "Release는 배포 완료로 본다", scenario: "QA가 끝났지만 배포 전인 상황\n둘째 줄", categories: ["term"] }) });
  insert(db, "precedents", { ...base, id: "prc_2", seq: 2, code: "BM-0002", decisionId: "dec_2", status: "active", supersededBy: null, supersedes: "prc_1", evidenceChanged: true,
    snapshot: snapshot({ statement: "출시 기준 100%_완료 정의", scenario: "애니메이션이 성능 한도를 넘는 상황", categories: ["priority", "constraint", "priority"] }) });
  insert(db, "precedents", { ...base, id: "prc_3", seq: 3, code: "BM-0003", decisionId: "dec_3", status: "active", supersededBy: null, supersedes: null,
    snapshot: snapshot({ statement: "목적을 먼저 정한다", scenario: "x".repeat(300), question: "RELEASE 범위는?", categories: ["goal"], owner: "검색되면안됨" }) });
  insert(db, "actions", { id: "act_1", meetingId: "mtg_c", decisionId: "dec_2", assigneeId: "par_c", text: "성능 예산 문서화", status: "reflected", link: "https://example.test/pr/1", updatedAt: ctx.now() });
  insert(db, "actions", { id: "act_2", meetingId: "mtg_c", decisionId: "dec_2", assigneeId: "par_gone", text: "QA 체크리스트", status: "proposed", link: null, updatedAt: ctx.now() });
}

const codes = (db: Db, filter: Parameters<typeof listPrecedents>[1] = {}) => listPrecedents(db, filter).map((p) => p.code);

test("목록: 기본은 active만 최신순, status·category 필터", () => {
  const ctx = makeTestCtx();
  seed(ctx);
  assert.deepEqual(codes(ctx.db), ["BM-0003", "BM-0002"]);
  assert.deepEqual(codes(ctx.db, { status: "superseded" }), ["BM-0001"]);
  assert.deepEqual(codes(ctx.db, { status: "all" }), ["BM-0003", "BM-0002", "BM-0001"]);
  assert.deepEqual(codes(ctx.db, { status: "all", category: "term" }), ["BM-0001"]);
  assert.deepEqual(codes(ctx.db, { category: "constraint" }), ["BM-0002"]);
  assert.deepEqual(codes(ctx.db, { category: "owner" }), []);
});

test("검색: 사례·결정문 부분 일치, 대소문자 무시, %·_·\\는 글자 그대로, 다른 필드는 안 찾음", () => {
  const ctx = makeTestCtx();
  seed(ctx);
  assert.deepEqual(codes(ctx.db, { status: "all", q: "release" }), ["BM-0003", "BM-0001"], "결정문(Release)과 사례 질문(RELEASE)");
  assert.deepEqual(codes(ctx.db, { q: "성능 한도" }), ["BM-0002"], "사례 상황");
  assert.deepEqual(codes(ctx.db, { q: "%" }), ["BM-0002"]);
  assert.deepEqual(codes(ctx.db, { q: "100%_완" }), ["BM-0002"]);
  assert.deepEqual(codes(ctx.db, { q: "_" }), ["BM-0002"]);
  assert.deepEqual(codes(ctx.db, { q: "출시_기준" }), [], "_가 아무 글자 하나로 해석되지 않는다");
  assert.deepEqual(codes(ctx.db, { q: "\\" }), []);
  assert.deepEqual(codes(ctx.db, { q: "검색되면안됨" }), [], "결정권자 이름은 검색 대상이 아니다");
  assert.deepEqual(codes(ctx.db, { q: "   " }), ["BM-0003", "BM-0002"], "공백만이면 검색하지 않는다");
  assert.equal(escapeLike("a%b_c\\d"), "a\\%b\\_c\\\\d");
});

test("목록 항목: 분류 중복 제거·고정 순서, 역할, 요약, 대체 코드, 작업반영 수", () => {
  const ctx = makeTestCtx();
  seed(ctx);
  const items = listPrecedents(ctx.db, { status: "all" });
  const p2 = items.find((p) => p.code === "BM-0002");
  assert.deepEqual(p2?.categories, ["constraint", "priority"]);
  assert.deepEqual(p2?.roles, ["PO", "디자인", "백엔드"]);
  assert.equal(p2?.actionsReflected, 1);
  assert.equal(p2?.actionsTotal, 2);
  assert.equal(p2?.evidenceChanged, true);
  assert.equal(p2?.statement, "출시 기준 100%_완료 정의");
  const p1 = items.find((p) => p.code === "BM-0001");
  assert.equal(p1?.supersededByCode, "BM-0002");
  assert.equal(p1?.caseSummary, "QA가 끝났지만 배포 전인 상황", "첫 줄만");
  const p3 = items.find((p) => p.code === "BM-0003");
  assert.equal(Array.from(p3?.caseSummary ?? "").length, 120);
  assert.ok(p3?.caseSummary.endsWith("…"));
});

test("상세: 스냅샷 그대로, 대체 관계 코드, 후속 작업 현재 상태, 없는 코드는 not_found", () => {
  const ctx = makeTestCtx();
  seed(ctx);
  const before = JSON.stringify(get(ctx.db, "precedents", { id: "prc_2" })?.snapshot);
  const d = getPrecedent(ctx.db, "BM-0002");
  assert.equal(d.supersedesCode, "BM-0001");
  assert.equal(d.supersededByCode, null);
  assert.deepEqual(d.snapshot, JSON.parse(before));
  assert.deepEqual(d.actions, [
    { assignee: "담당", text: "성능 예산 문서화", status: "reflected", link: "https://example.test/pr/1" },
    { assignee: "알 수 없음", text: "QA 체크리스트", status: "proposed", link: null },
  ]);
  assert.equal(JSON.stringify(get(ctx.db, "precedents", { id: "prc_2" })?.snapshot), before, "조회가 스냅샷을 바꾸지 않는다");
  assert.equal(getPrecedent(ctx.db, "BM-0001").supersededByCode, "BM-0002");
  assert.throws(() => getPrecedent(ctx.db, "BM-9999"), (e: unknown) => e instanceof DomainError && e.code === "not_found");
});

test("route: 유효한 링크가 있어야 하고, ?format=md는 Markdown, 잘못된 쿼리는 422", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-casebook-"));
  const prev = process.env.BM_DATA_DIR;
  process.env.BM_DATA_DIR = dir;
  try {
    const { getRuntime } = await import("@/server/runtime");
    const listRoute = await import("@/app/api/casebook/route");
    const detailRoute = await import("@/app/api/casebook/[code]/route");
    const ctx = getRuntime();
    seed(ctx);
    insert(ctx.db, "submissions", { participantId: "par_c", submittedAt: ctx.now() }); // 제출했으니 내 회의 판례가 보인다
    const auth = { authorization: `Bearer ${issueToken(ctx.secret, "par_c", 1)}` };
    const params = (code: string) => ({ params: Promise.resolve({ code }) });

    assert.equal((await listRoute.GET(new Request("http://127.0.0.1/api/casebook"))).status, 401);
    assert.equal((await detailRoute.GET(new Request("http://127.0.0.1/api/casebook/BM-0002"), params("BM-0002"))).status, 401);

    const res = await listRoute.GET(new Request("http://127.0.0.1/api/casebook?status=all&q=RELEASE", { headers: auth }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = await res.json() as { ok: boolean; items: { code: string }[] };
    assert.deepEqual(body.items.map((i) => i.code), ["BM-0003", "BM-0001"]);
    assert.equal((await listRoute.GET(new Request("http://127.0.0.1/api/casebook?status=bogus", { headers: auth }))).status, 422);

    const detail = await detailRoute.GET(new Request("http://127.0.0.1/api/casebook/BM-0002", { headers: auth }), params("BM-0002"));
    assert.equal(detail.status, 200);
    assert.equal(((await detail.json()) as { detail: { code: string } }).detail.code, "BM-0002");

    const md = await detailRoute.GET(new Request("http://127.0.0.1/api/casebook/BM-0002?format=md", { headers: auth }), params("BM-0002"));
    assert.equal(md.status, 200);
    assert.match(md.headers.get("content-type") ?? "", /^text\/markdown/);
    assert.ok((await md.text()).includes("BM-0002"));

    assert.equal((await detailRoute.GET(new Request("http://127.0.0.1/api/casebook/x", { headers: auth }), params("../etc"))).status, 404);
    assert.equal((await detailRoute.GET(new Request("http://127.0.0.1/api/casebook/BM-0002?format=pdf", { headers: auth }), params("BM-0002"))).status, 422);
    ctx.db.close();
  } finally {
    if (prev === undefined) delete process.env.BM_DATA_DIR; else process.env.BM_DATA_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

/** mtg_c(판례 3개) 말고 판례 하나가 있는 다른 회의 mtg_t와, 두 회의의 참석자. */
function seedScope(ctx: Ctx) {
  seed(ctx);
  const db = ctx.db;
  insert(db, "submissions", { participantId: "par_c", submittedAt: null });
  insert(db, "participants", { id: "par_c2", meetingId: "mtg_c", name: "제출함", roleLabel: "디자인", isOrganizer: false, tokenVersion: 1, createdAt: ctx.now(), removedAt: null });
  insert(db, "submissions", { participantId: "par_c2", submittedAt: ctx.now() });
  insert(db, "meetings", { id: "mtg_t", title: "팀 회의", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: ctx.now() });
  insert(db, "participants", { id: "par_t", meetingId: "mtg_t", name: "팀원", roleLabel: "백엔드", isOrganizer: true, tokenVersion: 1, createdAt: ctx.now(), removedAt: null });
  insert(db, "submissions", { participantId: "par_t", submittedAt: null });
  insert(db, "decisions", {
    id: "dec_t", meetingId: "mtg_t", agendaId: "agd_t", divergenceIds: [], ownerId: "par_t", statement: "s", rationale: "r", dissent: null, consequences: null,
    confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null, origin: "manual", aiRunId: null, revision: 1, status: "approved", evidenceChanged: false,
    approvedRevision: 1, approvedAt: ctx.now(), precedentId: "prc_t", createdAt: ctx.now(), updatedAt: ctx.now(),
  });
  insert(db, "precedents", { id: "prc_t", seq: 4, code: "BM-0004", decisionId: "dec_t", meetingId: "mtg_t", status: "active", supersededBy: null, supersedes: "prc_2", evidenceChanged: false, createdAt: ctx.now(),
    snapshot: snapshot({ statement: "팀 결정", scenario: "다른 회의 상황", categories: ["term"] }) });
}

test("열람 범위: 참석자는 본인 회의(제출 후) 및 연결된(precedentLinks) 판례만 보고, 관리자는 전체 열람한다", () => {
  const ctx = makeTestCtx();
  seedScope(ctx);
  const actor = (participantId: string, meetingId: string) => ({ participantId, meetingId, isOrganizer: true });

  // 1) mtg_c 미제출 참석자: 내 회의 판례도 숨기고, 연결되지 않은 다른 회의(mtg_t)의 BM-0004도 보이지 않는다.
  const before = casebookScope(ctx.db, actor("par_c", "mtg_c"));
  assert.equal(before.allMeetings, false);
  assert.equal(before.hiddenMeetingId, "mtg_c");
  assert.deepEqual(listPrecedents(ctx.db, { status: "all" }, before).map((p) => p.code), []);
  for (const code of ["BM-0001", "BM-0002", "BM-0003", "BM-0004"]) {
    assert.throws(() => getPrecedent(ctx.db, code, before), (e: unknown) => e instanceof DomainError && e.code === "not_found", code);
  }

  // 2) mtg_c 제출 완료 참석자(par_c2): 자기 회의 판례(BM-0001..0003)만 보이고, 연결 안 된 BM-0004는 보이지 않는다.
  const submitted = casebookScope(ctx.db, actor("par_c2", "mtg_c"));
  assert.deepEqual(listPrecedents(ctx.db, { status: "all" }, submitted).map((p) => p.code), ["BM-0003", "BM-0002", "BM-0001"]);
  assert.throws(() => getPrecedent(ctx.db, "BM-0004", submitted), (e: unknown) => e instanceof DomainError && e.code === "not_found");
  assert.equal(getPrecedent(ctx.db, "BM-0002", submitted).supersededByCode, null, "범위 밖 BM-0004 코드는 대체 관계로도 노출되지 않는다");

  // 3) precedentLinks로 BM-0004를 mtg_c에 연결하면 mtg_c 참석자에게도 보인다.
  insert(ctx.db, "precedentLinks", { meetingId: "mtg_c", precedentId: "prc_t", linkedBy: "par_c", linkedAt: ctx.now() });
  assert.deepEqual(listPrecedents(ctx.db, { status: "all" }, submitted).map((p) => p.code), ["BM-0004", "BM-0003", "BM-0002", "BM-0001"]);
  assert.equal(getPrecedent(ctx.db, "BM-0004", submitted).supersedesCode, "BM-0002");

  // 4) mtg_t(연결 없음, 미제출) 참석자는 아무 판례도 볼 수 없고, 관리자(isAdmin: true)는 미제출 회의 외 전체를 본다.
  const other = casebookScope(ctx.db, actor("par_t", "mtg_t"));
  assert.deepEqual(listPrecedents(ctx.db, { status: "all" }, other).map((p) => p.code), []);
  const admin = casebookScope(ctx.db, actor("par_c2", "mtg_c"), { isAdmin: true });
  assert.deepEqual(listPrecedents(ctx.db, { status: "all" }, admin).map((p) => p.code), ["BM-0004", "BM-0003", "BM-0002", "BM-0001"]);
});

test("route 열람 범위: 비관리자 참석자 토큰은 소속 회의(제출 후)·연결 판례만 보고, 관리자 토큰은 전체를 본다", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-casebook-scope-"));
  const prev = process.env.BM_DATA_DIR;
  const prevAdmin = process.env.BM_ADMIN;
  process.env.BM_DATA_DIR = dir;
  process.env.BM_ADMIN = "0";
  const runtimeKey = Symbol.for("beforemeet.runtime");
  const g = globalThis as Record<symbol, unknown>;
  delete g[runtimeKey]; // 앞 테스트가 닫은 런타임을 버린다
  try {
    const { getRuntime, getAdminToken } = await import("@/server/runtime");
    const listRoute = await import("@/app/api/casebook/route");
    const detailRoute = await import("@/app/api/casebook/[code]/route");
    const ctx = getRuntime();
    seedScope(ctx);
    const auth = (pid: string) => ({ authorization: `Bearer ${issueToken(ctx.secret, pid, 1)}` });
    const params = (code: string) => ({ params: Promise.resolve({ code }) });
    const listCodes = async (headers: Record<string, string>) =>
      ((await (await listRoute.GET(new Request("http://127.0.0.1/api/casebook?status=all", { headers }))).json()) as { items: { code: string }[] }).items.map((i) => i.code);

    // 미제출 par_c: 아무것도 못 봄
    assert.deepEqual(await listCodes(auth("par_c")), []);
    assert.equal((await detailRoute.GET(new Request("http://127.0.0.1/api/casebook/BM-0002", { headers: auth("par_c") }), params("BM-0002"))).status, 404);
    const md = await detailRoute.GET(new Request("http://127.0.0.1/api/casebook/BM-0002?format=md", { headers: auth("par_c") }), params("BM-0002"));
    assert.equal(md.status, 404);
    assert.ok(!(await md.text()).includes("출시 기준"));

    // 제출한 par_c2: 자기 회의 판례만 보고, 다른 회의 BM-0004는 404
    assert.deepEqual(await listCodes(auth("par_c2")), ["BM-0003", "BM-0002", "BM-0001"]);
    assert.equal((await detailRoute.GET(new Request("http://127.0.0.1/api/casebook/BM-0002", { headers: auth("par_c2") }), params("BM-0002"))).status, 200);
    assert.equal((await detailRoute.GET(new Request("http://127.0.0.1/api/casebook/BM-0004", { headers: auth("par_c2") }), params("BM-0004"))).status, 404);

    // 다른 회의 미제출 par_t: []
    assert.deepEqual(await listCodes(auth("par_t")), []);

    // 관리자 헤더(x-admin-token): 서버 전체 열람 유지
    assert.deepEqual(await listCodes({ "x-admin-token": getAdminToken() }), ["BM-0004", "BM-0003", "BM-0002", "BM-0001"]);
    ctx.db.close();
  } finally {
    delete g[runtimeKey];
    if (prev === undefined) delete process.env.BM_DATA_DIR; else process.env.BM_DATA_DIR = prev;
    if (prevAdmin === undefined) delete process.env.BM_ADMIN; else process.env.BM_ADMIN = prevAdmin;
    rmSync(dir, { recursive: true, force: true });
  }
});
