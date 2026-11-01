// src/ui의 순수 함수: 날짜·시간·경로 표시, 한국어 이름, 링크 저장 목록, API 응답 해석.
import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  casebookPath, elapsedBetween, formatDate, formatDateTime, formatElapsed, formatLatency, formatLineRange, formatRelative,
  formatTime, formatUsd, isoToLocalInput, latestRun, localInputToIso, meetingPath, participantIdFromToken, readinessLabel,
  shortenPath, tokenFromLink,
} from "@/ui/format";
import {
  ACTION_STATUS_LABEL, CARD_KIND_LABEL, CARD_ORIGIN_LABEL, CATEGORY_LABEL, DECISION_ORIGIN_LABEL, ROUTE_LABEL, TAB_LABEL, TAB_ORDER,
} from "@/ui/labels";
import { hasActiveRun, isFatalViewError, parseLinks, upsertLink, type SavedLink } from "@/ui/store";
import { ApiError, casebookQuery, createMeeting, filterByRole, getCasebook, getPrecedent, getSettings, getView, sendCommand, testGateway } from "@/ui/api";
import type { CreateMeetingInput } from "@/domain/commands";
import type { PrecedentListItem, Readiness } from "@/domain/view-types";
import type { AiRun } from "@/domain/types";

describe("날짜·시간 (서울 기준)", () => {
  test("시각은 UTC를 서울 시각으로 바꿔 오전/오후로 쓴다", () => {
    assert.equal(formatTime("2026-11-01T06:05:00.000Z"), "오후 3:05");
    assert.equal(formatTime("2026-10-31T15:00:00.000Z"), "오전 12:00"); // 서울 11월 1일 0시
    assert.equal(formatTime("2026-11-01T03:00:00.000Z"), "오후 12:00");
  });

  test("날짜는 요일을 붙이고, 같은 해면 연도를 뺀다", () => {
    assert.equal(formatDate("2026-11-01T06:05:00.000Z"), "2026년 11월 1일 (일)");
    assert.equal(formatDate("2026-11-01T06:05:00.000Z", "2026-03-01T00:00:00Z"), "11월 1일 (일)");
    assert.equal(formatDate("2026-11-01T06:05:00.000Z", "2027-01-01T00:00:00Z"), "2026년 11월 1일 (일)");
  });

  test("UTC로는 전날이어도 서울 날짜로 쓴다", () => {
    assert.equal(formatDate("2026-10-31T16:00:00.000Z"), "2026년 11월 1일 (일)");
  });

  test("시각 없는 날짜(YYYY-MM-DD)는 그 날짜 그대로", () => {
    assert.equal(formatDate("2026-12-24"), "2026년 12월 24일 (목)");
  });

  test("날짜+시각, 잘못된 값은 빈 문자열", () => {
    assert.equal(formatDateTime("2026-11-01T06:05:00+00:00", "2026-11-01T00:00:00Z"), "11월 1일 (일) 오후 3:05");
    assert.equal(formatDateTime("아님"), "");
    assert.equal(formatTime("아님"), "");
  });

  test("경과 시간", () => {
    assert.equal(formatElapsed(0), "0초");
    assert.equal(formatElapsed(999), "0초");
    assert.equal(formatElapsed(45_000), "45초");
    assert.equal(formatElapsed(60_000), "1분");
    assert.equal(formatElapsed(65_400), "1분 5초");
    assert.equal(formatElapsed(2 * 3600_000 + 3 * 60_000 + 9_000), "2시간 3분");
    assert.equal(formatElapsed(3600_000), "1시간");
    assert.equal(formatElapsed(-5), "0초");
    assert.equal(formatElapsed(Number.NaN), "0초");
  });

  test("두 시각 사이 경과: 끝이 없으면 now까지, 음수는 0", () => {
    const start = "2026-11-01T00:00:00.000Z";
    assert.equal(elapsedBetween(start, "2026-11-01T00:00:12.000Z", 0), 12_000);
    assert.equal(elapsedBetween(start, null, Date.parse(start) + 7_000), 7_000);
    assert.equal(elapsedBetween(start, null, Date.parse(start) - 7_000), 0);
  });

  test("상대 시각", () => {
    const now = "2026-11-01T06:00:00.000Z"; // 서울 오후 3시
    assert.equal(formatRelative("2026-11-01T05:59:30.000Z", now), "방금");
    assert.equal(formatRelative("2026-11-01T05:57:00.000Z", now), "3분 전");
    assert.equal(formatRelative("2026-11-01T03:00:00.000Z", now), "3시간 전");
    assert.equal(formatRelative("2026-10-31T06:00:00.000Z", now), "어제 오후 3:00");
    assert.equal(formatRelative("2026-11-01T06:05:00.000Z", now), "5분 뒤");
    assert.equal(formatRelative("2026-11-02T01:00:00.000Z", now), "내일 오전 10:00");
    assert.equal(formatRelative("2026-10-20T06:00:00.000Z", now), "10월 20일 (화) 오후 3:00");
  });

  test("상대 시각의 '어제'는 24시간이 아니라 서울 달력 날짜로 판단한다", () => {
    // 서울 11월 1일 00:30 기준, 서울 10월 31일 23:30은 1시간 전이지만 다른 날이라 "어제"
    assert.equal(formatRelative("2026-10-31T14:30:00.000Z", "2026-10-31T15:30:00.000Z"), "어제 오후 11:30");
    // 서울 11월 1일 23:30 기준, 같은 날 01:30은 22시간 전
    assert.equal(formatRelative("2026-10-31T16:30:00.000Z", "2026-11-01T14:30:00.000Z"), "22시간 전");
    assert.equal(formatRelative("2026-10-31T13:00:00.000Z", "2026-10-31T15:30:00.000Z"), "어제 오후 10:00");
  });

  test("datetime-local 입력 ↔ 서울 ISO", () => {
    assert.equal(localInputToIso("2026-11-01T15:00"), "2026-11-01T15:00:00+09:00");
    assert.equal(localInputToIso(""), null);
    assert.equal(localInputToIso("2026-11-01"), null);
    assert.equal(isoToLocalInput("2026-11-01T06:00:00.000Z"), "2026-11-01T15:00");
    assert.equal(isoToLocalInput(localInputToIso("2026-12-31T23:59")), "2026-12-31T23:59");
    assert.equal(isoToLocalInput(null), "");
  });

  test("지연·비용", () => {
    assert.equal(formatLatency(850.4), "850ms");
    assert.equal(formatLatency(1234), "1.2초");
    assert.equal(formatUsd(0.01234), "$0.0123");
    assert.equal(formatUsd(12.5), "$12.50");
    assert.equal(formatUsd(null), "");
  });
});

describe("경로 표시", () => {
  test("원문 줄 범위", () => {
    assert.equal(formatLineRange("spec.md", 12, 12), "spec.md:12");
    assert.equal(formatLineRange("spec.md", 12, 18), "spec.md:12–18");
  });

  test("긴 파일 경로는 앞을 줄이고 파일 이름은 남긴다", () => {
    assert.equal(shortenPath("src/ui/kit/AppShell.tsx"), "src/ui/kit/AppShell.tsx");
    const p = "very/long/directory/name/that/goes/on/src/ui/kit/AppShell.tsx";
    const s = shortenPath(p, 24);
    assert.ok(s.length <= 24, s);
    assert.ok(s.startsWith("…"), s);
    assert.ok(s.endsWith("AppShell.tsx"), s);
    const longName = "a".repeat(60) + ".ts";
    assert.ok(shortenPath(longName, 20).length <= 20);
  });

  test("앱 안 경로: 회의 탭은 ?tab=, 개요는 생략", () => {
    assert.equal(meetingPath("par_1.abc"), "/p/par_1.abc");
    assert.equal(meetingPath("par_1.abc", "overview"), "/p/par_1.abc");
    assert.equal(meetingPath("par_1.abc", "triage"), "/p/par_1.abc?tab=triage");
    assert.equal(casebookPath(), "/casebook");
    assert.equal(casebookPath("BM-0001"), "/casebook/BM-0001");
  });

  test("붙여 넣은 링크에서 토큰 꺼내기", () => {
    assert.equal(tokenFromLink("http://127.0.0.1:3010/p/par_ab12.Zx-_9?tab=cases"), "par_ab12.Zx-_9");
    assert.equal(tokenFromLink("/p/par_ab12.Zx-_9"), "par_ab12.Zx-_9");
    assert.equal(tokenFromLink("  par_ab12.Zx-_9  "), "par_ab12.Zx-_9");
    assert.equal(tokenFromLink(""), null);
    assert.equal(tokenFromLink("http://127.0.0.1:3010/casebook"), null);
    assert.equal(tokenFromLink("par_1.<script>"), null);
    assert.equal(participantIdFromToken("par_ab12.Zx-_9"), "par_ab12");
  });
});

describe("한국어 이름", () => {
  const product = readFileSync(new URL("../docs/spec/product.md", import.meta.url), "utf8");
  const screens = readFileSync(new URL("../docs/spec/screens.md", import.meta.url), "utf8");

  test("갈린 지점 분류 이름은 product.md 표 용어 그대로", () => {
    assert.equal(CATEGORY_LABEL.term, "같은 말, 다른 뜻");
    assert.equal(CATEGORY_LABEL.constraint, "서로 모르는 제약");
    assert.equal(CATEGORY_LABEL.priority, "우선순위 충돌");
    for (const key of ["term", "constraint", "priority"] as const) {
      assert.ok(product.includes(`\`${key}\` ${CATEGORY_LABEL[key]}`), `product.md 표에 없음: ${CATEGORY_LABEL[key]}`);
    }
    assert.equal(CATEGORY_LABEL.goal, "목적 이해 차이");
    assert.equal(CATEGORY_LABEL.owner, "결정권자 없음");
    assert.ok(product.includes("목적 이해 차이") && product.includes("결정권자 없음"));
  });

  test("입장 종류는 요구·제약·우선순위·전제·질문, 목적 카드는 '목적 이해'", () => {
    assert.deepEqual(
      (["requirement", "constraint", "priority", "assumption", "question"] as const).map((k) => CARD_KIND_LABEL[k]).join("·"),
      "요구·제약·우선순위·전제·질문",
    );
    assert.ok(product.includes("요구·제약·우선순위·전제·질문"));
    assert.equal(CARD_KIND_LABEL.goal, "목적 이해");
  });

  test("출처 표시 문구는 screens.md 그대로", () => {
    for (const t of [CARD_ORIGIN_LABEL["ai-verbatim"], CARD_ORIGIN_LABEL["ai-edited"], CARD_ORIGIN_LABEL.manual]) {
      assert.ok(screens.includes(t), `screens.md에 없음: ${t}`);
    }
    assert.ok(screens.includes(DECISION_ORIGIN_LABEL["ai-draft"]));
  });

  test("작업반영·경로·탭 이름", () => {
    assert.equal(ACTION_STATUS_LABEL.reflected, "작업반영");
    assert.equal(ROUTE_LABEL.inform, "정보 공유");
    assert.deepEqual(TAB_ORDER.map((t) => TAB_LABEL[t]).join(" · "), "개요 · 내 입장 · 사례 · 분류함 · 브리프 · 결정");
    assert.ok(screens.includes("개요 · 내 입장 · 사례 · 분류함(여는 사람만) · 브리프 · 결정"));
  });
});

describe("준비도 배지", () => {
  const base = (phase: Readiness["phase"], decisions: ("none" | "draft" | "approved")[] = ["none", "none"]): Readiness => ({
    phase, submitted: 3, participants: 5,
    agendas: decisions.map((decision, i) => ({ agendaId: `agd_${i}`, sharedCards: 0, casesDraft: 0, casesOpen: 0, casesRevealed: 0, accepted: 0, candidates: 0, hasOwner: true, decision })),
  });

  test("단계별 글자", () => {
    assert.equal(readinessLabel(base("setup"), null), "준비 중");
    assert.equal(readinessLabel(base("collecting"), null), "입장 수집 중 3/5");
    assert.equal(readinessLabel(base("comparing"), null), "비교 중");
    assert.equal(readinessLabel(base("triage"), null), "분류 중");
    assert.equal(readinessLabel(base("briefed"), { version: 2 }), "브리프 v2 게시");
    assert.equal(readinessLabel(base("deciding", ["approved", "draft", "none"]), { version: 2 }), "결정 1/3");
  });
});

describe("AI 실행", () => {
  const run = (over: Partial<AiRun>): AiRun => ({
    id: "run_1", meetingId: "mtg_1", stage: "extract", targetId: null, model: "gpt-6-sol", effort: "low", status: "succeeded",
    error: null, actorId: "par_1", privateTo: "par_1", inputHash: "h", staleInput: false, created: 3, dropped: 1, usage: null,
    startedAt: "2026-11-01T00:00:00.000Z", finishedAt: "2026-11-01T00:00:10.000Z", ...over,
  });

  test("대기·실행 중이 있으면 다시 불러온다", () => {
    assert.equal(hasActiveRun(null), false);
    assert.equal(hasActiveRun({ runs: [run({})] }), false);
    assert.equal(hasActiveRun({ runs: [run({}), run({ id: "run_2", status: "queued" })] }), true);
    assert.equal(hasActiveRun({ runs: [run({ status: "running" })] }), true);
    assert.equal(hasActiveRun({ runs: [run({ status: "failed", error: "x" })] }), false);
  });

  test("단계·대상별 가장 최근 실행", () => {
    const runs = [
      run({ id: "run_1", stage: "cases", targetId: "agd_1", startedAt: "2026-11-01T00:00:00.000Z" }),
      run({ id: "run_2", stage: "cases", targetId: "agd_1", startedAt: "2026-11-01T00:01:00.000Z" }),
      run({ id: "run_3", stage: "cases", targetId: "agd_2", startedAt: "2026-11-01T00:02:00.000Z" }),
      run({ id: "run_4", stage: "extract", startedAt: "2026-11-01T00:03:00.000Z" }),
    ];
    assert.equal(latestRun(runs, "cases", "agd_1")?.id, "run_2");
    assert.equal(latestRun(runs, "cases")?.id, "run_3");
    assert.equal(latestRun(runs, "compare"), null);
  });

  test("링크 무효·없음 오류는 다시 불러오지 않는다", () => {
    assert.equal(isFatalViewError(new ApiError("forbidden", "x", 403)), true);
    assert.equal(isFatalViewError(new ApiError("unauthorized", "x", 401)), true);
    assert.equal(isFatalViewError(new ApiError("network", "x", 0)), false);
    assert.equal(isFatalViewError(null), false);
  });
});

describe("저장된 내 회의 링크", () => {
  const link = (token: string, title = "t"): SavedLink => ({ token, meetingId: "mtg_1", title, roleLabel: "디자인", savedAt: "2026-11-01T00:00:00.000Z" });

  test("형식이 틀린 저장값은 버린다", () => {
    assert.deepEqual(parseLinks(null), []);
    assert.deepEqual(parseLinks("{깨짐"), []);
    assert.deepEqual(parseLinks(JSON.stringify({ token: "a" })), []);
    const ok = link("par_1.a");
    assert.deepEqual(parseLinks(JSON.stringify([ok, { token: 1 }, null, { ...ok, token: "" }])), [ok]);
  });

  test("새 링크를 맨 앞에 넣고, 같은 참석자의 옛(재발급 전) 링크는 바꾼다", () => {
    const list = [link("par_1.old"), link("par_2.b")];
    const next = upsertLink(list, link("par_1.new", "새 제목"));
    assert.deepEqual(next.map((l) => l.token), ["par_1.new", "par_2.b"]);
    assert.deepEqual(upsertLink(next, link("par_2.b")).map((l) => l.token), ["par_2.b", "par_1.new"]);
  });
});

describe("API 래퍼", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  function stubFetch(status: number, body: unknown, calls: { url: string; init: RequestInit }[] = []) {
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return calls;
  }

  test("판례집 필터 쿼리: 서버가 받는 status·category·q만", () => {
    assert.equal(casebookQuery(), "");
    assert.equal(casebookQuery({ status: "active", category: "priority", role: " 디자인 ", q: " 완료 " }), "?status=active&category=priority&q=%EC%99%84%EB%A3%8C");
  });

  test("판례집 역할 필터는 받은 목록에서 거른다", async () => {
    const item = (code: string, roles: string[], ownerRole = "PO") => ({ code, roles, owner: { name: "a", roleLabel: ownerRole } }) as unknown as PrecedentListItem;
    const items = [item("BM-0001", ["디자인", "프론트"]), item("BM-0002", ["백엔드"]), item("BM-0003", [], "QA")];
    assert.deepEqual(filterByRole(items, " 프론트 ").map((p) => p.code), ["BM-0001"]);
    assert.deepEqual(filterByRole(items, "qa").map((p) => p.code), ["BM-0003"]);
    assert.equal(filterByRole(items, "").length, 3);
    const calls = stubFetch(200, { ok: true, items });
    assert.deepEqual((await getCasebook("t.m", { role: "백엔드", status: "all" })).map((p) => p.code), ["BM-0002"]);
    assert.equal(calls[0].url, "/api/casebook?status=all");
  });

  test("판례 상세·설정 응답 봉투", async () => {
    stubFetch(200, { ok: true, detail: { code: "BM-0001" } });
    assert.deepEqual(await getPrecedent("t.m", "BM-0001"), { code: "BM-0001" });
    stubFetch(200, { ok: true, settings: { testMode: true } });
    assert.deepEqual(await getSettings(), { testMode: true });
    stubFetch(200, { ok: true, meetingId: "mtg_1", organizerToken: "par_1.a", participants: [] });
    assert.deepEqual(await createMeeting({} as CreateMeetingInput), { meetingId: "mtg_1", organizerToken: "par_1.a", participants: [] });
  });

  test("명령은 Bearer 토큰과 함께 보내고 view·result를 돌려준다", async () => {
    const calls = stubFetch(200, { ok: true, result: { runId: "run_1" }, view: { testMode: false } });
    const res = await sendCommand("par_1.mac", { type: "submit-stance" });
    assert.deepEqual(res.result, { runId: "run_1" });
    assert.deepEqual(res.view, { testMode: false });
    assert.equal(calls[0].url, "/api/command");
    assert.equal(calls[0].init.method, "POST");
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, "Bearer par_1.mac");
    assert.equal(calls[0].init.body, JSON.stringify({ type: "submit-stance" }));
    assert.ok(!calls[0].url.includes("par_1.mac"), "토큰을 URL에 넣지 않는다");
  });

  test("오류 응답은 서버 문장 그대로 ApiError(code, message)", async () => {
    stubFetch(409, { ok: false, error: { code: "conflict", message: "다른 곳에서 먼저 바뀌었습니다." } });
    await assert.rejects(sendCommand("t.m", { type: "submit-stance" }), (e: unknown) => {
      assert.ok(e instanceof ApiError);
      assert.equal(e.code, "conflict");
      assert.equal(e.message, "다른 곳에서 먼저 바뀌었습니다.");
      assert.equal(e.status, 409);
      return true;
    });
  });

  test("본문 없는 오류는 HTTP 상태로 코드를 정한다", async () => {
    globalThis.fetch = (async () => new Response("x", { status: 403 })) as typeof fetch;
    await assert.rejects(getView("t.m"), (e: unknown) => e instanceof ApiError && e.code === "forbidden");
  });

  test("200 안의 {ok:false}도 오류", async () => {
    stubFetch(200, { ok: false, error: { code: "invalid", message: "제출할 수 없습니다." } });
    await assert.rejects(sendCommand("t.m", { type: "submit-stance" }), (e: unknown) => e instanceof ApiError && e.code === "invalid" && e.message === "제출할 수 없습니다.");
  });

  test("연결 실패는 network 오류", async () => {
    globalThis.fetch = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
    await assert.rejects(getView("t.m"), (e: unknown) => e instanceof ApiError && e.code === "network");
  });

  test("뷰는 {ok:true, view} 봉투에서 꺼내고, 봉투가 틀리면 오류", async () => {
    stubFetch(200, { ok: true, view: { testMode: true } });
    assert.deepEqual(await getView("t.m"), { testMode: true });
    stubFetch(200, { ok: true, something: 1 });
    await assert.rejects(getView("t.m"), (e: unknown) => e instanceof ApiError && e.code === "network");
  });

  test("게이트웨이 시험: ping에서 알려진 값만 꺼내고, 연결 실패도 결과로 받는다", async () => {
    stubFetch(200, { ok: true, ping: { ok: true, latencyMs: 420, models: ["gpt-6-sol", 3], spendUsd: 1.5, error: null } });
    assert.deepEqual(await testGateway(), { ok: true, latencyMs: 420, spendUsd: 1.5, models: ["gpt-6-sol"], error: null });
    stubFetch(200, { ok: true, ping: { ok: false, latencyMs: 15000, spendUsd: null, models: [], error: "키가 없습니다." } });
    assert.deepEqual(await testGateway(), { ok: false, latencyMs: 15000, spendUsd: null, models: [], error: "키가 없습니다." });
  });
});
