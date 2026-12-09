import { PLANS } from "@/domain/plan";
// src/ui의 순수 함수: 날짜·시간·경로 표시, 한국어 이름, 링크 저장 목록, API 응답 해석.
import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  casebookPath, elapsedBetween, formatDate, formatDateTime, formatElapsed, formatLatency, formatLineRange, formatRefreshedAgo, formatRelative,
  formatTime, formatUsd, isValidCalendarDate, isoToLocalInput, latestRun, localInputToIso, meetingPath, participantIdFromToken, readinessLabel, headPhase,
  runFailureControls, runResultParts, runResultSummary, shortenPath, tokenFromLink, truncatedEvidenceNote,
} from "@/ui/format";
import {
  ACTION_STATUS_LABEL, CARD_KIND_LABEL, CARD_ORIGIN_LABEL, CATEGORY_LABEL, DECISION_ORIGIN_LABEL, ROUTE_LABEL, TAB_LABEL, TAB_ORDER,
} from "@/ui/labels";
import {
  getIssuedLinks, hasActiveRun, IDLE_POLL_MS, isFatalViewError, isLoopbackHost, isOwnLinkNoticeDismissed, dismissOwnLinkNotice, issuedKey,
  issuedLinkStale, needsLanNotice, nextPollDelay, parseIssued, parseLinks, POLL_MS, removeIssuedLink, saveIssuedLinks, upsertLink, type SavedLink,
} from "@/ui/store";
import {
  ADMIN_TOKEN_KEY, ApiError, casebookQuery, createMeeting, filterByRole, getCasebook, getPrecedent, getSettings, getView, putSettings, sendCommand,
  setAdminToken, testClaudeAuth,
} from "@/ui/api";
import type { CreateMeetingInput } from "@/domain/commands";
import type { AiRunView, MeetingView, ParticipantView, PrecedentListItem, Readiness, Todo } from "@/domain/view-types";
import type { AiRun, Divergence, DomainEvent, StanceCard } from "@/domain/types";
import { actorName, describeEvent, systemActorName, timelineLines } from "@/ui/workspace/overview/timeline";
import { overviewLead } from "@/ui/workspace/overview/lead";
import { nextTodoText } from "@/ui/labels";
import { cardConfirmedBy, citedCard, divergenceConfirmedBy } from "@/ui/workspace/confirm";
import { liveOpenConcerns, notTargetReason, resolveFocusId, SUBMIT_LOCK_TEXT, unsubmittedParticipants } from "@/ui/workspace/lock";
import { termPrefill } from "@/ui/workspace/triage/prefill";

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
    for (const value of ["2027-02-29T10:00", "2100-02-29T10:00", "2026-04-31T09:00", "2026-13-01T10:00", "2026-01-00T10:00", "0000-01-01T10:00", "2026-01-01T24:00", "2026-01-01T10:60"]) assert.equal(localInputToIso(value), null, value);
    assert.equal(localInputToIso("2028-02-29T23:59"), "2028-02-29T23:59:00+09:00");
    assert.equal(isValidCalendarDate("2000-02-29"), true);
    assert.equal(isValidCalendarDate("1900-02-29"), false);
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
    assert.deepEqual(TAB_ORDER.map((t) => TAB_LABEL[t]).join(" · "), "개요 · 내 입장 · 사례 · 분류함 · 정렬 · 브리프 · 결정");
    assert.ok(screens.includes("개요 · 내 입장 · 사례 · 분류함(여는 사람만) · 정렬 · 브리프 · 결정"));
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

  test("머리 칩: 서버가 완료여도 승인된 결정이 없는 안건(결정권자 없음 등)이 남으면 결정 중", () => {
    const r = base("done", ["approved", "none"]);
    r.agendas[1].hasOwner = false;
    assert.deepEqual(headPhase(r, true), { label: "결정 중", done: false });
    assert.deepEqual(headPhase(base("done", ["approved", "approved"]), true), { label: "완료", done: true });
  });

  test("머리 칩: 분류를 끝내고 게시 전이면 비교 중이 아니라 브리프 준비 중", () => {
    const triaged = base("comparing");
    triaged.agendas[0].accepted = 2;
    assert.deepEqual(headPhase(triaged, false), { label: "브리프 준비 중", done: false });
    // 남은 후보가 있으면(서버는 분류 중) 또는 수락한 항목이 없으면(비교 전·결과 없음) 그대로
    const left = base("comparing");
    left.agendas[0].accepted = 1;
    left.agendas[1].candidates = 1;
    assert.equal(headPhase(left, false).label, "비교 중");
    assert.equal(headPhase(base("comparing"), false).label, "비교 중");
    assert.equal(headPhase(triaged, true).label, "비교 중");
    assert.equal(headPhase(base("triage"), false).label, "분류 중");
  });

  test("머리 칩: 정렬 경로도 같다(수락한 정렬 항목으로 게시할 차례면 브리프 준비 중, 제안이 남았거나 근거가 바뀐 항목만이면 비교 중)", () => {
    const aln = (status: "proposed" | "accepted" | "dismissed", evidenceChanged = false) => ({ status, evidenceChanged });
    assert.equal(headPhase(base("comparing"), false, [aln("accepted")]).label, "브리프 준비 중");
    assert.equal(headPhase(base("comparing"), false, [aln("accepted"), aln("dismissed")]).label, "브리프 준비 중");
    assert.equal(headPhase(base("comparing"), false, [aln("accepted"), aln("proposed")]).label, "비교 중", "제안이 남음");
    assert.equal(headPhase(base("comparing"), false, [aln("accepted", true)]).label, "비교 중", "근거가 바뀐 항목은 게시 할 일을 만들지 않는다");
    assert.equal(headPhase(base("comparing"), true, [aln("accepted")]).label, "비교 중", "게시 뒤");
  });

  test("회의 목록 배지는 머리 칩과 같은 말: 분류 끝·게시 전이면 비교 중이 아니라 브리프 준비 중(갈린 지점·정렬 둘 다)", () => {
    const triaged = base("comparing");
    triaged.agendas[0].accepted = 1;
    assert.equal(readinessLabel(triaged, null), "브리프 준비 중");
    assert.equal(readinessLabel(triaged, null), headPhase(triaged, false).label);
    assert.equal(readinessLabel(base("comparing"), null, [{ status: "accepted", evidenceChanged: false }]), "브리프 준비 중");
    assert.equal(readinessLabel(base("comparing"), null), "비교 중");
  });
});

describe("AI 실행", () => {
  const run = (over: Partial<AiRunView>): AiRunView => ({
    id: "run_1", meetingId: "mtg_1", stage: "extract", targetId: null, model: "gpt-6-sol", effort: "low", status: "succeeded",
    error: null, actorId: "par_1", privateTo: "par_1", inputHash: "h", staleInput: false, created: 3, dropped: 1, skipped: 0, inputChars: 0, usage: null,
    startedAt: "2026-11-01T00:00:00.000Z", finishedAt: "2026-11-01T00:00:10.000Z", retryable: true, ...over,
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

  test("Claude 구독 상태 확인: status에서 알려진 값만 꺼내고, 연결 실패도 결과로 받는다", async () => {
    stubFetch(200, {
      ok: true,
      status: { ok: true, loggedIn: true, authMethod: "claude.ai", subscriptionType: "max", planTier: "max_20x", email: "a@b.c", latencyMs: 120, error: null },
    });
    assert.deepEqual(await testClaudeAuth(), {
      ok: true, loggedIn: true, authMethod: "claude.ai", subscriptionType: "max", planTier: "max_20x", email: "a@b.c", latencyMs: 120, error: null,
    });
    stubFetch(200, {
      ok: true,
      status: { ok: false, loggedIn: false, authMethod: null, subscriptionType: null, planTier: null, email: null, latencyMs: 50, error: "로그인 필요" },
    });
    assert.deepEqual(await testClaudeAuth(), {
      ok: false, loggedIn: false, authMethod: null, subscriptionType: null, planTier: null, email: null, latencyMs: 50, error: "로그인 필요",
    });
  });

  test("연결 시험 provider: anthropic·openai만 받아 넘기고, 모르는 값·없음은 CLI 결과로 본다", async () => {
    const base = { ok: true, loggedIn: true, authMethod: "ANTHROPIC_API_KEY", subscriptionType: null, planTier: null, email: null, latencyMs: null, error: null };
    stubFetch(200, { ok: true, status: { ...base, provider: "anthropic" } });
    assert.deepEqual(await testClaudeAuth(), { ...base, provider: "anthropic" });
    stubFetch(200, { ok: true, status: { ...base, authMethod: "OPENAI_API_KEY", provider: "openai" } });
    assert.equal((await testClaudeAuth()).provider, "openai");
    stubFetch(200, { ok: true, status: { ...base, provider: "gemini" } });
    assert.deepEqual(await testClaudeAuth(), base);
  });
});

// ── 독립 검토 재현 결함의 회귀 테스트(F3) ─────────────────────

/** node에는 window가 없다. sessionStorage·localStorage만 흉내 낸다. */
function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}
function withWindow(hostname = "127.0.0.1") {
  const w = { sessionStorage: fakeStorage(), localStorage: fakeStorage(), location: { hostname, origin: `http://${hostname}:3010` } };
  (globalThis as { window?: unknown }).window = w;
  return w;
}
const dropWindow = () => { delete (globalThis as { window?: unknown }).window; };

describe("발급 링크 저장(#3): 링크는 발급 응답에서만, 이 탭에", () => {
  afterEach(dropWindow);

  test("회의별 키에 {participantId: token}. 추가·재발급은 그 참석자만 바꾼다", () => {
    const w = withWindow();
    assert.deepEqual(getIssuedLinks("mtg_1"), {});
    saveIssuedLinks("mtg_1", { par_a: "par_a.v1", par_b: "par_b.v1" });
    assert.equal(w.sessionStorage.getItem(issuedKey("mtg_1")), JSON.stringify({ par_a: "par_a.v1", par_b: "par_b.v1" }));
    assert.equal(issuedKey("mtg_1"), "beforemeet.issued.mtg_1");
    saveIssuedLinks("mtg_1", { par_b: "par_b.v2" });
    assert.deepEqual(getIssuedLinks("mtg_1"), { par_a: "par_a.v1", par_b: "par_b.v2" });
    assert.deepEqual(getIssuedLinks("mtg_2"), {}, "다른 회의와 섞이지 않는다");
    removeIssuedLink("mtg_1", "par_a");
    assert.deepEqual(getIssuedLinks("mtg_1"), { par_b: "par_b.v2" });
    assert.equal(w.localStorage.getItem(issuedKey("mtg_1")), null, "탭을 닫으면 잊도록 localStorage에는 두지 않는다");
  });

  test("깨진 저장값·문자열이 아닌 값은 버린다", () => {
    assert.deepEqual(parseIssued(null), {});
    assert.deepEqual(parseIssued("{깨짐"), {});
    assert.deepEqual(parseIssued("[1,2]"), {});
    assert.deepEqual(parseIssued(JSON.stringify({ par_a: "t", par_b: 3, par_c: "" })), { par_a: "t" });
  });

  test("본인이 링크를 새로 받았으면(마지막 재발급을 내가 하지 않음) 내가 가진 링크는 옛것", () => {
    const ev = (actorId: string | null, type = "participant.link-rotated") => ({ type, targetId: "par_b", actorId });
    assert.equal(issuedLinkStale([], "par_b", "par_org"), false);
    assert.equal(issuedLinkStale([ev("par_org")], "par_b", "par_org"), false);
    assert.equal(issuedLinkStale([ev("par_b", "participant.link-claimed")], "par_b", "par_org"), true);
    assert.equal(issuedLinkStale([{ type: "participant.updated", targetId: "par_b", actorId: "par_b" }], "par_b", "par_org"), false);
    // 최신순: 본인이 새로 받은 뒤 여는 사람이 다시 재발급하면 여는 사람 것이 쓰인다.
    assert.equal(issuedLinkStale([ev("par_org"), ev("par_b", "participant.link-claimed")], "par_b", "par_org"), false);
  });

  test("화면은 뷰의 participants[].link를 더 쓰지 않고 발급 저장소에서 읽는다", () => {
    for (const f of ["src/ui/workspace/overview/SendLinks.tsx", "src/ui/workspace/overview/ParticipantsSection.tsx"]) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
      assert.doesNotMatch(src, /\.link\b(?!s)/, `${f}가 p.link를 읽는다`);
      assert.match(src, /useIssuedUrl|useIssuedLinks/);
    }
    const created = readFileSync(new URL("../src/ui/new/NewMeetingPage.tsx", import.meta.url), "utf8");
    assert.match(created, /saveIssuedLinks\(created\.meetingId/);
  });
});

describe("본인 링크 새로 받기 안내 닫기", () => {
  afterEach(dropWindow);
  test("참석자별로 localStorage에 기억한다", () => {
    const w = withWindow();
    assert.equal(isOwnLinkNoticeDismissed("par_b"), false);
    dismissOwnLinkNotice("par_b");
    assert.equal(isOwnLinkNoticeDismissed("par_b"), true);
    assert.equal(isOwnLinkNoticeDismissed("par_c"), false);
    assert.equal(w.localStorage.getItem("beforemeet.ownLinkNotice.par_b"), "1");
  });
});

describe("관리자 토큰(#1·#4): 회의 만들기·설정 요청에 x-admin-token", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; dropWindow(); });
  const capture = (body: unknown) => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return calls;
  };

  test("저장된 토큰을 createMeeting·getSettings·putSettings·testClaudeAuth에 붙이고, 명령·뷰에는 붙이지 않는다", async () => {
    const w = withWindow();
    setAdminToken("  adm-123  ");
    assert.equal(w.sessionStorage.getItem(ADMIN_TOKEN_KEY), "adm-123");
    const calls = capture({ ok: true, settings: {}, meetingId: "m", organizerToken: null, participants: [], status: {}, view: {}, result: null });
    await createMeeting({} as CreateMeetingInput);
    await getSettings();
    await putSettings({ stages: [] });
    await testClaudeAuth();
    await getView("t.m");
    await sendCommand("t.m", { type: "submit-stance" });
    assert.deepEqual(calls.map((c) => c.headers["x-admin-token"] ?? null), ["adm-123", "adm-123", "adm-123", "adm-123", null, null]);
  });

  test("저장된 토큰이 없으면 헤더를 보내지 않는다. 빈 값 저장은 지우기", async () => {
    const w = withWindow();
    setAdminToken("x");
    setAdminToken("  ");
    assert.equal(w.sessionStorage.getItem(ADMIN_TOKEN_KEY), null);
    const calls = capture({ ok: true, settings: {} });
    await getSettings();
    assert.equal("x-admin-token" in calls[0].headers, false);
  });
});

describe("LAN 안내(#30)", () => {
  test("이 컴퓨터 전용 주소", () => {
    for (const h of ["127.0.0.1", "localhost", "[::1]", "::1", "127.1.2.3", "app.localhost"]) assert.equal(isLoopbackHost(h), true, h);
    for (const h of ["192.168.0.10", "10.0.0.2", "my-mac.local", "127.0.0.1.example.com"]) assert.equal(isLoopbackHost(h), false, h);
  });
  test("LAN 실행이 아니고(lan false) 루프백으로 열었을 때만", () => {
    assert.equal(needsLanNotice(false, "127.0.0.1"), true);
    assert.equal(needsLanNotice(true, "127.0.0.1"), false);
    assert.equal(needsLanNotice(false, "192.168.0.10"), false);
    assert.equal(needsLanNotice(null, "127.0.0.1"), false, "설정을 받기 전에는 보이지 않는다");
    assert.equal(needsLanNotice(false, null), false, "서버 렌더");
  });
});

describe("기다리는 동안 갱신(#31)", () => {
  const view = (status: AiRun["status"] | null) => ({ runs: status ? [{ status } as AiRunView] : [] });
  const base = { hasToken: true, visible: true, sending: false, error: null };
  test("AI 실행이 없어도 탭이 보이면 10초마다, 실행 중이면 1.5초마다", () => {
    assert.equal(IDLE_POLL_MS, 10_000);
    assert.equal(nextPollDelay({ ...base, view: view(null) }), IDLE_POLL_MS);
    assert.equal(nextPollDelay({ ...base, view: view("succeeded") }), IDLE_POLL_MS);
    assert.equal(nextPollDelay({ ...base, view: view("running") }), POLL_MS);
  });
  test("숨긴 탭, 명령 보내는 중, 링크 무효, 첫 불러오기 중에는 걸지 않는다", () => {
    assert.equal(nextPollDelay({ ...base, visible: false, view: view(null) }), null);
    assert.equal(nextPollDelay({ ...base, sending: true, view: view(null) }), null);
    assert.equal(nextPollDelay({ ...base, view: null, error: new ApiError("unauthorized", "x", 401) }), null);
    assert.equal(nextPollDelay({ ...base, view: null }), null);
    assert.equal(nextPollDelay({ ...base, hasToken: false, view: view(null) }), null);
    assert.equal(nextPollDelay({ ...base, view: view(null), error: new ApiError("network", "x", 0) }), IDLE_POLL_MS, "네트워크 오류는 다시 시도");
  });
  test("갱신 n초 전", () => {
    assert.equal(formatRefreshedAgo(1_000, 1_400), "갱신 방금");
    assert.equal(formatRefreshedAgo(1_000, 8_000), "갱신 7초 전");
    assert.equal(formatRefreshedAgo(0, 125_000), "갱신 2분 전");
    assert.equal(formatRefreshedAgo(5_000, 1_000), "갱신 방금");
  });
});

/** 테스트용 최소 뷰(필요한 칸만). */
function miniView(over: Partial<MeetingView> = {}): MeetingView {
  const person = (id: string, name: string, roleLabel: string, submittedAt: string | null, isOrganizer = false): ParticipantView => ({
    id, meetingId: "mtg_1", name, roleLabel, isOrganizer, tokenVersion: 1, createdAt: "2026-11-01T00:00:00.000Z",
    submittedAt, sharedCardCount: 0, answeredCaseCount: 0,
  });
  return {
    me: { participantId: "par_org", name: "가람", roleLabel: "PM", isOrganizer: true, submitted: true },
    meeting: { id: "mtg_1", title: "t", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: "2026-11-01T00:00:00.000Z" },
    participants: [
      person("par_org", "가람", "PM", "2026-11-01T01:00:00.000Z", true),
      person("par_d", "나래", "디자인", "2026-11-01T02:00:00.000Z"),
      person("par_b", "다온", "백엔드", null),
    ],
    agenda: [], artifacts: [], candidates: [], myCards: [], sharedCards: [], sharedCardsHidden: false, paraphrases: [], cases: [],
    divergences: [], concerns: [], decisions: [], actions: [],
    brief: { published: null, draft: null, draftDiffersFromPublished: false },
    precedentLinks: [], runs: [], refIndex: {}, timeline: [],
    readiness: { phase: "setup", submitted: 0, participants: 3, agendas: [] }, todos: [], testMode: true, demo: null,
    plan: { ...PLANS.team, formats: [...PLANS.team.formats], month: "2026-11", monthChars: 0, monthRemaining: PLANS.team.monthlyChars, monthOverageKRW: 0, meetingChars: 0, participants: 3, extraParticipants: 0, extraParticipantFeeKRW: 0 },
    collection: { alignState: "manual", opensAt: null, closesAt: null, agendas: [] },
    myResponses: [], myPastes: [], alignments: [],
    ...over,
  };
}
const event = (over: Partial<DomainEvent>): DomainEvent => ({
  id: "evt_1", meetingId: "mtg_1", actorId: null, type: "x", targetType: "case", targetId: "case_1", revision: null, payload: {}, privateTo: null,
  at: "2026-11-01T03:00:00.000Z", ...over,
});

describe("타임라인 행위자(#33): actorId null을 종류별로", () => {
  test("ai.*는 AI, 자동 공개는 이유와 함께, 그 밖은 시스템", () => {
    assert.equal(systemActorName({ type: "ai.succeeded", payload: {} }), "AI");
    assert.equal(systemActorName({ type: "case.revealed", payload: {} }), "자동 공개(모두 답함)");
    assert.equal(systemActorName({ type: "case.revealed", payload: { reason: "participant-removed" } }), "자동 공개(답할 사람이 빠짐)");
    assert.equal(systemActorName({ type: "participant.removed", payload: {} }), "시스템");
  });
  test("타임라인 줄의 행위자", () => {
    const v = miniView({
      timeline: [
        event({ id: "e1", type: "case.revealed", payload: {} }),
        event({ id: "e2", type: "case.revealed", payload: { reason: "participant-removed" } }),
        event({ id: "e3", type: "ai.failed", payload: { stage: "cases" } }),
        event({ id: "e4", type: "case.revealed", actorId: "par_org", payload: { forced: true } }),
      ],
    });
    assert.deepEqual(timelineLines(v).map((l) => l.actor), ["자동 공개(모두 답함)", "자동 공개(답할 사람이 빠짐)", "AI", "가람(나)"]);
    assert.equal(actorName(v, null), "시스템");
  });
  test("끝난 AI 실행은 요청 줄을 빼고 끝 줄 하나(행위자는 요청한 사람), 진행 중인 실행은 요청 줄을 남긴다", () => {
    const v = miniView({
      timeline: [
        event({ id: "e4", type: "ai.queued", actorId: "par_org", targetType: "aiRun", targetId: "run_2", payload: { stage: "compare" } }),
        event({ id: "e3", type: "ai.succeeded", targetType: "aiRun", targetId: "run_1", payload: { stage: "cases", created: 2 } }),
        event({ id: "e2", type: "ai.queued", actorId: "par_org", targetType: "aiRun", targetId: "run_1", payload: { stage: "cases" } }),
        event({ id: "e1", type: "ai.failed", targetType: "aiRun", targetId: "run_0", payload: { stage: "cases" } }),
      ],
    });
    const lines = timelineLines(v);
    assert.deepEqual(lines.map((l) => l.id), ["e4", "e3", "e1"]);
    assert.deepEqual(lines.map((l) => l.actor), ["가람(나)", "가람(나)", "AI"]);
    // 사람 말로(E4 4차 후속): 행위자가 요청한 사람이면 "AI로 …", 행위자가 AI면 주어 없이
    assert.deepEqual(lines.map((l) => l.text), ["AI에게 갈린 지점 찾기를 맡겼습니다", "AI로 사례 초안 2개를 만들었습니다", "사례 만들기를 마치지 못했습니다"]);
  });
  test("AI 실행 끝 문장: 단계마다 무엇을 몇 개 만들었는지", () => {
    const v = miniView();
    const done = (stage: string, created?: number, byPerson = false) =>
      describeEvent(event({ type: "ai.succeeded", targetType: "aiRun", payload: created === undefined ? { stage } : { stage, created } }), v, byPerson);
    assert.equal(done("compare", 1, true), "AI로 갈린 지점 후보 1개를 찾았습니다");
    assert.equal(done("compare", 0), "갈린 지점 후보 없이 비교를 마쳤습니다");
    assert.equal(done("extract", 3), "입장 후보 3개를 뽑았습니다");
    assert.equal(done("decision-draft", 1, true), "AI로 결정 초안을 썼습니다");
    assert.equal(done("cases"), "사례 만들기를 마쳤습니다");
    assert.equal(done("unknown-stage", 2), "작업을 마쳤습니다");
    assert.doesNotMatch(done("cases", 2), /만듦|AI 작업을/);
  });
  test("서버가 남기는 모든 이벤트 종류에 사람 문장이 있다(내부 이름·\"기록:\"을 화면에 내지 않는다). 모르는 접두어·조립 이름이 생기면 실패한다", () => {
    // 이벤트를 남기는 자리(type: …, emitCard(…))의 이름 글자를 접두어와 상관없이 모은다. 이름을 조립하는 곳(`divergence.${…}`)은 아래 값 목록으로 펼친다.
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
      .flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith(".ts") ? [join(dir, d.name)] : []));
    const expand: Record<string, string[]> = {
      divergence: ["accepted", "edited", "declined", "merged", "snoozed", "reopened"], // cases.ts TRIAGE_EVENT
      candidate: ["excluded", "deferred"], // stance.ts resolve-candidate
      paraphrase: ["confirmed", "rejected"], // stance.ts respond-paraphrase
    };
    const known = new Set(["meeting", "agenda", "participant", "artifact", "ai", "candidate", "card", "stance", "paraphrase", "case", "divergence",
      "brief", "precedent", "concern", "decision", "action", "response", "alignment", "collection", "paste", "summary"]);
    const found = new Set<string>();
    const assembled = new Set<string>();
    for (const f of [...files("src/server"), ...files("src/ai")]) {
      for (const line of readFileSync(f, "utf8").split("\n")) {
        if (!/\btype:|emitCard\(/.test(line)) continue;
        for (const m of line.matchAll(/"([a-z]+\.[a-z][a-z-]*)"/g)) found.add(m[1]);
        for (const m of line.matchAll(/type: `([a-z]+)\.\$\{/g)) assembled.add(m[1]);
      }
    }
    assert.deepEqual([...assembled].filter((p) => !(p in expand)), [], "조립하는 이벤트 이름의 값 목록을 이 테스트에 적어야 한다");
    for (const [prefix, values] of Object.entries(expand)) for (const v of values) found.add(`${prefix}.${v}`);
    assert.ok(found.size >= 50, `이벤트 종류를 모으지 못했다(${found.size})`);
    const unknown = [...found].filter((t) => !known.has(t.split(".")[0]));
    assert.deepEqual(unknown, [], "모르는 접두어의 이벤트: 타임라인 문장을 붙이고 이 목록에 접두어를 더한다");
    const v = miniView();
    const bad = [...found].map((type) => [type, describeEvent(event({ type, payload: {} }), v)] as const)
      .filter(([, text]) => text.startsWith("기록") || /\b[a-z]+\.[a-z-]+\b/.test(text));
    assert.deepEqual(bad, [], `문장이 없거나 내부 이름이 보이는 종류: ${bad.map(([t]) => t).join(", ")}`);
    assert.equal(describeEvent(event({ type: "brand.new-event", payload: {} }), v), "기록을 남겼습니다");
  });
  test("참석자 화면의 AI 실행 줄에는 만든 수를 쓰지 않는다(뷰는 후보·초안 수를 여는 사람에게만 준다). 내 비공개 실행은 쓴다", () => {
    const participant = miniView({ me: { participantId: "par_d", name: "나래", roleLabel: "디자인", isOrganizer: false, submitted: true } });
    const done = (stage: string, privateTo: string | null = null) =>
      describeEvent(event({ type: "ai.succeeded", targetType: "aiRun", privateTo, payload: { stage, created: 2 } }), participant, true);
    assert.equal(done("compare"), "AI로 갈린 지점 찾기를 마쳤습니다");
    assert.equal(done("cases"), "AI로 사례 만들기를 마쳤습니다");
    assert.equal(done("extract", "par_d"), "AI로 입장 후보 2개를 뽑았습니다");
    assert.equal(describeEvent(event({ type: "ai.succeeded", targetType: "aiRun", payload: { stage: "align", created: 3 } }), miniView()), "정렬 제안 3개를 만들었습니다");
  });
  test("본인이 링크를 새로 받은 기록", () => {
    const v = miniView();
    assert.equal(describeEvent(event({ type: "participant.link-claimed", actorId: "par_d", targetId: "par_d" }), v), "자기 링크를 새로 받았습니다(이전 링크는 열리지 않음)");
    assert.equal(describeEvent(event({ type: "participant.link-rotated", actorId: "par_org", targetId: "par_d" }), v), "참석자 링크를 재발급했습니다: 나래");
  });
});

describe("개요 탭 머리(#44 2차 검토 M1·M2·M3): 큰 문장·설명·주 버튼은 첫 할 일 하나에서", () => {
  type RA = MeetingView["readiness"]["agendas"][number];
  const ra = (agendaId: string, over: Partial<RA> = {}): RA => ({
    agendaId, sharedCards: 2, casesDraft: 0, casesOpen: 0, casesRevealed: 0, accepted: 0, candidates: 0, hasOwner: true, decision: "none", ...over,
  });
  const todo = (kind: Todo["kind"], label: string, tab: Todo["tab"], targetId: string | null = null): Todo => ({ kind, label, tab, targetId });
  const comparing = (agendas: RA[], over: Partial<MeetingView> = {}, organizer = true) => miniView({
    me: { participantId: organizer ? "par_org" : "par_d", name: organizer ? "가람" : "나래", roleLabel: organizer ? "PM" : "디자인", isOrganizer: organizer, submitted: true },
    readiness: { phase: "comparing", submitted: 3, participants: 3, agendas },
    collection: { alignState: "manual", opensAt: null, closesAt: null, agendas: agendas.map((a) => ({ agendaId: a.agendaId, submitterCount: 0, participantCount: 3, missingNames: [], mode: "insufficient", canRunAlign: false, message: null })) },
    ...over,
  });

  test("M1: 초안만 있고 할 일이 없으면 여는 사람은 '사례 초안을 열 차례' + 사례 탭으로 가는 버튼, 설명은 두지 않는다", () => {
    const lead = overviewLead(comparing([ra("ag_1", { casesDraft: 2 }), ra("ag_2", { casesDraft: 1 })]));
    assert.equal(lead.title, "사례 초안을 열 차례입니다");
    assert.equal(lead.description, null, "'~할 차례' 아래 '지금 할 일이 없습니다'를 두지 않는다");
    assert.deepEqual(lead.action, { text: "사례 탭으로 가기", tab: "cases", targetId: null });
  });
  test("M1: 같은 상태의 참석자에게는 초안 수가 오지 않는다: 여는 사람 일을 시키지 않고 상태 + 할 일 없음", () => {
    const lead = overviewLead(comparing([ra("ag_1"), ra("ag_2")], {}, false));
    assert.equal(lead.title, "입장이 모두 모였습니다");
    assert.equal(lead.action, null);
    assert.equal(lead.description, "지금 할 일이 없습니다. 다른 사람이 움직이면 여기에 생깁니다.");
  });
  test("M1: 한 안건만 초안이고 다른 안건의 사례 만들기가 첫 할 일이면 큰 문장도 그 할 일", () => {
    const lead = overviewLead(comparing([ra("ag_1", { casesDraft: 2 }), ra("ag_2")], {
      cases: [{ id: "case_1", agendaId: "ag_1", status: "draft" } as MeetingView["cases"][number]],
      todos: [todo("generate-cases", "사례 만들기: 재시도는 몇 번, 어떤 간격으로 하나?", "cases", "ag_2")],
    }));
    assert.equal(lead.title, "사례를 만들 차례입니다");
    assert.equal(lead.description, "안건 “재시도는 몇 번, 어떤 간격으로 하나?”");
    assert.deepEqual(lead.action, { text: "사례 만들기", ariaLabel: "사례 만들기: 재시도는 몇 번, 어떤 간격으로 하나?", tab: "cases", targetId: "ag_2" });
  });
  test("M2: 답할 사례와 게시가 함께 있으면 서버 순서 첫 할 일(답하기)이 큰 문장과 버튼 둘 다", () => {
    const open = { id: "case_1", agendaId: "ag_1", status: "open", answerTargets: ["par_org"], answeredIds: [], myAnswer: null } as unknown as MeetingView["cases"][number];
    const lead = overviewLead(comparing([ra("ag_1", { casesOpen: 1, accepted: 1 })], {
      cases: [open],
      todos: [todo("answer-case", "사례에 답하기: 12초 시점에 무엇이 보여야 하나?", "cases", "case_1"), todo("publish-brief", "사전 브리프 게시", "brief")],
    }));
    assert.equal(lead.title, "사례에 답할 차례입니다");
    assert.equal(lead.action?.text, "사례에 답하기");
    assert.equal(lead.description, "사례 “12초 시점에 무엇이 보여야 하나?”");
  });
  test("게시가 첫 할 일이면 큰 문장·버튼이 같은 낱말(게시). 다시 게시는 그 말로. 대상이 없으면 설명 줄 없음", () => {
    const first = overviewLead(comparing([ra("ag_1", { accepted: 1 })], { todos: [todo("publish-brief", "사전 브리프 게시", "brief")] }));
    assert.equal(first.title, "브리프를 게시할 차례입니다");
    assert.equal(first.action?.text, "게시하러 가기");
    assert.equal(first.description, null);
    const again = overviewLead(comparing([ra("ag_1", { accepted: 1 })], {
      brief: { published: { version: 1 } as unknown as MeetingView["brief"]["published"], draft: null, draftDiffersFromPublished: true },
      todos: [todo("publish-brief", "게시 뒤 바뀐 브리프를 다시 게시", "brief")],
    }));
    assert.equal(again.title, "바뀐 브리프를 다시 게시할 차례입니다");
  });
  test("정렬은 내 입장 탭과 같은 버튼 글자(정렬 실행), 다시 정렬은 큰 문장으로 가른다", () => {
    const collection = { alignState: "manual" as const, opensAt: null, closesAt: null, agendas: [{ agendaId: "ag_1", submitterCount: 3, participantCount: 3, missingNames: [], mode: "full" as const, canRunAlign: true, message: null }] };
    const run = overviewLead(comparing([ra("ag_1")], { collection, todos: [todo("run-align", "정렬을 실행하세요: 범위를 줄일까?", "align", "ag_1")] }));
    assert.equal(run.title, "정렬을 실행할 차례입니다");
    assert.deepEqual(run.action, { text: "정렬 실행", ariaLabel: "정렬 실행: 범위를 줄일까?", tab: "align", targetId: "ag_1" });
  });
  test("할 일이 없을 때 비교 단계 상태(역할별): 수락 → 공개 → 열림 → 초안 → 사례 없음", () => {
    const title = (agendas: RA[], organizer: boolean) => overviewLead(comparing(agendas, {}, organizer)).title;
    assert.equal(title([ra("a", { accepted: 1, casesRevealed: 1 })], false), "브리프 게시를 기다리는 중");
    assert.equal(title([ra("a", { accepted: 1, casesRevealed: 1 })], true), "사례 답이 열렸습니다", "여는 사람의 게시는 할 일이 말한다");
    assert.equal(title([ra("a", { casesRevealed: 1, casesOpen: 1 })], false), "사례 답이 열렸습니다");
    assert.equal(title([ra("a", { casesOpen: 1 })], false), "사례 답을 기다리는 중");
    assert.equal(title([ra("a", { casesDraft: 1 })], true), "사례 초안을 열 차례입니다");
    assert.equal(title([ra("a")], true), "입장이 모두 모였습니다");
  });
  test("회의를 마쳤으면 큰 문장만, 승인 안 된 안건이 남았으면 그 상태 + 할 일 없음", () => {
    const done = (decision: RA["decision"]) => overviewLead(miniView({ readiness: { phase: "done", submitted: 3, participants: 3, agendas: [ra("a", { decision })] } }));
    assert.deepEqual([done("approved").title, done("approved").description], ["모든 안건을 결정했습니다", null]);
    assert.equal(done("none").title, "결정하지 않은 안건이 남았습니다");
  });
  test("nextTodoText: 대상이 무엇인지(안건·사례·후속 작업)만, 대상이 없으면 null", () => {
    assert.equal(nextTodoText("generate-cases", "재시도는?"), "안건 “재시도는?”");
    assert.equal(nextTodoText("answer-case", "12초 시점?"), "사례 “12초 시점?”");
    assert.equal(nextTodoText("accept-action", "문구를 고친다"), "후속 작업 “문구를 고친다”");
    assert.equal(nextTodoText("publish-brief", null), null);
  });
});

describe("브리프 '열린 이의'(#34): 뷰의 실시간 concerns로 센다", () => {
  test("열린 것만", () => {
    assert.equal(liveOpenConcerns([{ status: "open" }, { status: "resolved" }, { status: "open" }, { status: "dismissed" }]), 2);
    assert.equal(liveOpenConcerns([]), 0);
  });
  test("브리프 지표가 게시 시점 값(content.metrics.openConcerns)을 쓰지 않는다", () => {
    const src = readFileSync(new URL("../src/ui/workspace/BriefTab.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(src, /m\.openConcerns/);
    assert.match(src, /liveOpenConcerns\(view\.concerns\)/);
  });
});

describe("공유 카드·요지의 확정 표시(#35)", () => {
  const card = (over: Partial<StanceCard>): StanceCard => ({
    id: "card_1", participantId: "par_d", meetingId: "mtg_1", agendaId: null, kind: "goal", text: "목적", origin: "ai-verbatim",
    candidateId: null, revision: 1, status: "shared", createdAt: "2026-11-01T01:30:00.000Z", updatedAt: "2026-11-01T01:30:00.000Z", ...over,
  });
  test("카드 주인 이름 + 제출 시각(제출 뒤 고쳤으면 고친 시각), role 본인", () => {
    const v = miniView();
    const by = cardConfirmedBy(v, card({}))!;
    assert.equal(by.role, "본인");
    assert.equal(by.name, "나래");
    assert.equal(by.iso, "2026-11-01T02:00:00.000Z");
    assert.equal(by.at, formatDateTime("2026-11-01T02:00:00.000Z", v.meeting.createdAt));
    assert.equal(cardConfirmedBy(v, card({ updatedAt: "2026-11-01T05:00:00.000Z" }))!.iso, "2026-11-01T05:00:00.000Z");
    assert.equal(cardConfirmedBy(v, card({ status: "draft" })), null);
    assert.equal(cardConfirmedBy(v, card({ participantId: "par_gone" })), null);
  });
  test("수락한 갈린 지점: 수락한 사람과 시각(triagedBy/At), role 여는 사람", () => {
    const v = miniView();
    const d = { status: "accepted", triagedBy: "par_org", triagedAt: "2026-11-01T04:00:00.000Z" } as Divergence;
    assert.deepEqual(divergenceConfirmedBy(v, d), { role: "여는 사람", name: "가람", at: formatDateTime(d.triagedAt!, v.meeting.createdAt), iso: d.triagedAt });
    assert.equal(divergenceConfirmedBy(v, { ...d, status: "candidate" }), null);
  });
  test("인용이 가리키는 카드(남의 shared, 내 카드)", () => {
    const v = miniView({ sharedCards: [card({})], myCards: [card({ id: "card_m", participantId: "par_org" })] });
    assert.equal(citedCard(v, { type: "card", id: "card_1" })?.participantId, "par_d");
    assert.equal(citedCard(v, { type: "card", id: "card_m" })?.participantId, "par_org");
    assert.equal(citedCard(v, { type: "answer", id: "card_1" }), null);
  });
  test("공유 카드·브리프 인용·분류 인용 화면이 confirmedBy를 넘긴다", () => {
    for (const f of ["src/ui/workspace/stance/OthersCards.tsx", "src/ui/workspace/brief/BriefItemView.tsx", "src/ui/workspace/CardCitation.tsx", "src/ui/workspace/cases/AgendaBoard.tsx"]) {
      assert.match(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), /confirmedBy=\{(cardConfirmedBy|divergenceConfirmedBy|card\.participantId)/, f);
    }
    // 분류함의 근거 인용(갈린 지점 카드의 인용 카드)은 인용한 공유 카드의 출처·본인 확정·시각을 그린다("근거 출처 보기"를 펼쳤을 때).
    const divergenceCard = readFileSync(new URL("../src/ui/workspace/triage/DivergenceCard.tsx", import.meta.url), "utf8");
    assert.match(divergenceCard, /cardConfirmedBy\(view, card\)/);
    assert.match(divergenceCard, /\$\{CARD_ORIGIN_LABEL\[card\.origin\]\} · \$\{confirmed\.role\} 확정 · \$\{confirmed\.at\}/);
    assert.match(readFileSync(new URL("../src/ui/workspace/triage/Detail.tsx", import.meta.url), "utf8"), /<DivergenceCard /);
  });
});

describe("사례 답 대상(#36)", () => {
  const opened = [event({ type: "case.opened", targetId: "case_1", at: "2026-11-01T03:00:00.000Z" })];
  test("사례를 연 뒤에 제출해 빠진 사람과 여는 사람이 뺀 사람의 문장이 다르다", () => {
    assert.match(notTargetReason({ id: "case_1" }, "2026-11-01T04:00:00.000Z", opened), /제출하기 전에 열려/);
    assert.match(notTargetReason({ id: "case_1" }, "2026-11-01T02:00:00.000Z", opened), /여는 사람이 이 사례의 답할 사람에서 나를 뺐습니다/);
    assert.match(notTargetReason({ id: "case_1" }, "2026-11-01T04:00:00.000Z", []), /여는 사람이/, "열린 시각을 모르면 뺀 것으로");
  });
  test("열기 대화상자: 입장 미제출자", () => {
    assert.deepEqual(unsubmittedParticipants(miniView().participants).map((p) => p.name), ["다온"]);
    const src = readFileSync(new URL("../src/ui/workspace/cases/CaseCard.tsx", import.meta.url), "utf8");
    assert.match(src, /이 사람들은 이 사례에 답할 수 없습니다\. 모두 제출한 뒤 열면 전원이 답합니다\./);
  });
  test("판별력 낮음 권유는 여는 사람·초안일 때만(#38)", () => {
    const src = readFileSync(new URL("../src/ui/workspace/cases/CaseCard.tsx", import.meta.url), "utf8");
    assert.match(src, /!c\.discriminating && org && c\.status === "draft" \? <p[^>]*>판별력 낮음: .*고치거나 지우세요/);
  });
});

describe("바꿔 말하기 거절 → 같은 말, 다른 뜻 초안(#37)", () => {
  test("분류 term, 안건, 카드 인용, 관련 참석자 두 명, 요지 초안", () => {
    const d = termPrefill(
      { id: "para_1", authorId: "par_b", text: "배포까지 끝난 상태", reason: "시안 확정을 뜻했다" },
      { id: "card_1", agendaId: "agd_1", participantId: "par_d", text: "완료" },
      { owner: "나래", author: "다온" },
    );
    assert.equal(d.category, "term");
    assert.equal(d.agendaId, "agd_1");
    assert.deepEqual(d.picked, ["card:card_1"]);
    assert.deepEqual(d.participantIds, ["par_d", "par_b"]);
    assert.match(d.summary, /다온.*나래.*“완료”.*“배포까지 끝난 상태”.*“시안 확정을 뜻했다”/);
  });
  test("신호 옆 문장", () => {
    const src = readFileSync(new URL("../src/ui/workspace/triage/Queue.tsx", import.meta.url), "utf8");
    assert.match(src, /같은 말, 다른 뜻으로 추가/);
    assert.match(src, /갈린 지점 찾기를 다시 돌리면 이 신호도 반영됩니다\./);
  });
  test("옛 판 카드에 대한 거절 신호는 숨기지 않고 '판 N에 씀'을 붙인다", () => {
    const src = readFileSync(new URL("../src/ui/workspace/triage/Queue.tsx", import.meta.url), "utf8");
    assert.match(src, /const signals = view\.paraphrases\.filter\(\(p\) => p\.status === "rejected"\);/, "거절 신호는 판과 상관없이 목록에 둔다");
    assert.match(src, /card && p\.cardRevision !== card\.revision \? `판 \$\{p\.cardRevision\}에 씀` : null/);
    assert.match(src, /판 \$\{p\.cardRevision\}에 쓴 거절이라 카드가 고쳐진 뒤의 갈린 지점 찾기에는 반영되지 않습니다\./, "옛 판 거절 상세는 다시 돌려도 반영된다고 말하지 않는다");
  });
});

describe("제출 전 잠금 문장 통일(#39)", () => {
  test("한 문장을 사례·분류함·브리프·결정 탭이 같이 쓴다", () => {
    assert.equal(SUBMIT_LOCK_TEXT, "남의 입장을 먼저 보면 내 답이 그쪽으로 끌려갈 수 있어, 내 입장을 제출한 뒤에 보입니다.");
    // 탭 이름을 넘긴다: 체험 안내가 같은 곳(내 입장 탭)으로 옮기는 주 버튼을 들고 있으면 잠금의 버튼을 빼려고(ui-rules 13절).
    for (const [f, tab] of [["CasesTab", "cases"], ["TriageTab", "triage"], ["BriefTab", "brief"], ["DecisionsTab", "decisions"]]) {
      const src = readFileSync(new URL(`../src/ui/workspace/${f}.tsx`, import.meta.url), "utf8");
      assert.ok(src.includes(`<SubmitLock view={view} tab="${tab}" navigate={navigate} />`), f);
      assert.doesNotMatch(src, /입장을 제출하면 .*볼 수 있습니다/, f);
    }
  });
});

describe("할 일 이동(#32)", () => {
  test("새 할 일 3종의 탭 이름, 결정 id는 그 안건 카드로", () => {
    assert.equal(TAB_LABEL.cases, "사례");
    assert.equal(TAB_LABEL.decisions, "결정");
    const v = miniView({ decisions: [{ id: "dec_1", agendaId: "agd_1" } as MeetingView["decisions"][number]] });
    assert.equal(resolveFocusId(v, "decisions", "dec_1"), "agd_1");
    assert.equal(resolveFocusId(v, "decisions", "agd_1"), "agd_1");
    assert.equal(resolveFocusId(v, "cases", "agd_2"), "agd_2");
    assert.equal(resolveFocusId(v, "cases", null), null);
  });
});

describe("AI 실행 결과·근거 표시(#28·#29)", () => {
  test("건너뜀이 있으면 함께 쓴다", () => {
    assert.equal(runResultSummary({ created: 3, dropped: 1, skipped: 0 }), "만든 3개 · 근거 검증에서 버린 1개");
    assert.equal(runResultSummary({ created: 0, dropped: 0, skipped: 2 }), "만든 0개 · 이미 있는 것과 같아 건너뜀 2개", "버린 0개는 쓰지 않는다");
    assert.equal(runResultSummary({ created: 2, dropped: 0 }), "만든 2개");
    assert.deepEqual(runResultParts({ created: 3, dropped: 1, skipped: 2 }), { created: "만든 3개", extra: ["근거 검증에서 버린 1개", "이미 있는 것과 같아 건너뜀 2개"] }, "조각: 만든 수와 덧붙는 수");
    assert.deepEqual(runResultParts({ created: 2, dropped: 0 }), { created: "만든 2개", extra: [] });
  });
  test("실패 한 줄의 버튼: 다시 시도 불가(retryable false)면 다시 시도 없이 닫기만, 아니면 넘긴 대로", () => {
    const both = { retry: true, dismiss: true };
    const retryOnly = { retry: true, dismiss: false };
    assert.deepEqual(runFailureControls({ retryable: false }, retryOnly), { retry: false, dismiss: true }, "닫기를 넘기지 않았어도 닫기를 둔다");
    assert.deepEqual(runFailureControls({ retryable: false }, both), { retry: false, dismiss: true });
    assert.deepEqual(runFailureControls({ retryable: false }, { retry: false, dismiss: false }), { retry: false, dismiss: true });
    assert.deepEqual(runFailureControls({ retryable: true }, retryOnly), retryOnly);
    assert.deepEqual(runFailureControls({ retryable: true }, both), both);
    assert.deepEqual(runFailureControls({}, retryOnly), retryOnly, "필드가 없으면 다시 시도 가능");
    // 실패 안내 부품은 문장을 비교하지 않고 이 함수로 버튼을 정한다.
    const src = readFileSync(new URL("../src/ui/kit/RunStatus.tsx", import.meta.url), "utf8");
    assert.match(src, /runFailureControls\(run,/);
    assert.match(src, /controls\.retry \?/);
    assert.match(src, /controls\.dismiss \?/);
    assert.doesNotMatch(src, /운영자에게|includes\(/, "문구 비교 없음");
  });
  test("길이 제한으로 줄인 근거", () => {
    assert.equal(truncatedEvidenceNote({ startLine: 3, endLine: 22, requestedEndLine: 40 }), "원래 3~40줄 중 3~22줄만 보입니다");
    assert.equal(truncatedEvidenceNote({ startLine: 3, endLine: 22 }), null);
    assert.equal(truncatedEvidenceNote({ startLine: 3, endLine: 22, requestedEndLine: 22 }), null);
  });
});
