// 혼자 체험 화면의 순수 함수(src/ui/demo/model.ts)와 사례 탭 AI 실행 표시 조건(src/ui/workspace/cases/runs.ts).
// 체험 단계는 뷰의 실제 상태로만 정한다. 저장된 체험 링크는 보관 기한으로 유효/만료를 나눈다.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { MeetingView } from "@/domain/view-types";
import {
  demoProgress, homeDemoAction, isReplayedRun, isSynthetic, resumableDemo, savedDemoState,
} from "@/ui/demo/model";
import { runDismissible, runVisible } from "@/ui/workspace/cases/runs";
import { agendaStep, caseLockEntries, initialOf } from "@/ui/workspace/cases/model";
import { personShort, roleInitial } from "@/ui/format";
import { ApiError } from "@/ui/api";
import { firstAcceptedToken, preferToken, withSavedToken } from "@/ui/casebook/access";
import { timelineLines } from "@/ui/workspace/overview/timeline";
import { CASES_LEAD_TEXT, DEMO_TEXT, LOCK_TEXT } from "@/ui/labels";
import { parseLinks } from "@/ui/store";

const ME = "par_me";
const SYN = ["par_de", "par_be", "par_cs"];
const AGENDA = "agd_1";
const NOW = Date.parse("2026-12-07T12:00:00Z");

type Over = Partial<Omit<MeetingView, "me">> & { me?: Partial<MeetingView["me"]> };

/** 체험 회의 뷰(방문자 = 여는 사람, 제출 전). over로 단계를 바꾼다. */
function demoView(over: Over = {}): MeetingView {
  const { me, ...rest } = over;
  return {
    me: { participantId: ME, name: "체험자", roleLabel: "기획(PM)", isOrganizer: true, submitted: false, ...me },
    meeting: { id: "mtg_1", title: "[합성 예시] 결제", goal: "목표" },
    participants: [
      { id: ME, name: "체험자", roleLabel: "기획(PM)", isOrganizer: true },
      { id: "par_de", name: "나래", roleLabel: "디자인", isOrganizer: false },
      { id: "par_be", name: "다온", roleLabel: "백엔드", isOrganizer: false },
      { id: "par_cs", name: "라온", roleLabel: "CS 운영", isOrganizer: false },
    ],
    agenda: [{ id: AGENDA, question: "질문", ownerId: ME }],
    myCards: [
      { id: "card_1", status: "draft", agendaId: null },
      { id: "card_2", status: "draft", agendaId: AGENDA },
    ],
    cases: [],
    divergences: [],
    decisions: [],
    concerns: [],
    alignments: [],
    todos: [],
    runs: [],
    timeline: [],
    brief: { published: null, draft: null, draftDiffersFromPublished: false },
    readiness: { phase: "collecting", submitted: 3, participants: 4, agendas: [{ agendaId: AGENDA, decision: "none" }] },
    demo: { syntheticParticipantIds: SYN, aiReplayed: true, expiresAt: "2026-12-14T12:00:00Z" },
    ...rest,
  } as unknown as MeetingView;
}

const openCase = (answeredIds: string[], myAnswer: unknown = null) => ({
  id: "case_1", agendaId: AGENDA, status: "open", answerTargets: [ME, ...SYN], answeredIds, myAnswer, answers: null,
});
const revealedCase = { id: "case_1", agendaId: AGENDA, status: "revealed", answerTargets: [ME, ...SYN], answeredIds: [ME, ...SYN], myAnswer: {}, answers: [] };
const draftCase = { id: "case_2", agendaId: AGENDA, status: "draft", answerTargets: [], answeredIds: [], myAnswer: null, answers: null };
const div = (id: string, status: string, route = "decide", category = "priority") => ({ id, agendaId: AGENDA, status, route, category, caseIds: ["case_1"], citations: [] });

describe("체험 단계 판정(view → n/5와 다음 행동)", () => {
  test("체험이 아니거나 여는 사람이 아니면 없다", () => {
    assert.equal(demoProgress(demoView({ demo: null })), null);
    assert.equal(demoProgress(demoView({ me: { isOrganizer: false } })), null);
  });

  test("1/5: 제출 전이면 내 입장 탭(초안 카드 수는 뷰에서 센다)", () => {
    const p = demoProgress(demoView())!;
    assert.equal(p.step, 1);
    assert.equal(p.key, "submit");
    assert.equal(p.tab, "stance");
    assert.equal(p.counts.cards, 2);
    assert.match(DEMO_TEXT.detail.submit(p.counts.cards), /카드 2장/);
  });

  test("2/5: 사례 없음 → 만들기, 초안 → 열기, 열림(합성 3명 냄) → 내 답, 내가 낸 뒤 남은 사람 → 기다림", () => {
    const submitted = { me: { submitted: true } };
    assert.deepEqual(pick(demoProgress(demoView({ ...submitted }))!), { step: 2, key: "generate", tab: "cases", targetId: AGENDA });
    assert.deepEqual(pick(demoProgress(demoView({ ...submitted, cases: [draftCase] as never }))!), { step: 2, key: "open", tab: "cases", targetId: "case_2" });
    const answer = demoProgress(demoView({ ...submitted, cases: [openCase(SYN)] as never }))!;
    assert.deepEqual(pick(answer), { step: 2, key: "answer", tab: "cases", targetId: "case_1" });
    assert.deepEqual([answer.counts.answered, answer.counts.targets], [3, 4], "뷰에서 센 수");
    assert.match(DEMO_TEXT.detail.answer(3, 4), /내 답만 남았습니다/);
    assert.doesNotMatch(DEMO_TEXT.detail.answer(3, 4), /3\/4/, "n/m은 상태판이 보인다(같은 수를 세 번 쓰지 않는다)");
    assert.doesNotMatch(DEMO_TEXT.detail.answer(2, 4), /내 답만 남았습니다/, "남은 사람이 더 있으면 다른 문장");
    const wait = demoProgress(demoView({ ...submitted, cases: [openCase([ME, "par_de"], { id: "ans" })] as never }))!;
    assert.equal(wait.key, "wait");
  });

  test("3/5: 공개된 사례가 있고 갈린 지점 찾기 전이면 비교(남은 초안이 있어도)", () => {
    const p = demoProgress(demoView({ me: { submitted: true }, cases: [revealedCase, draftCase] as never }))!;
    assert.deepEqual(pick(p), { step: 3, key: "compare", tab: "cases", targetId: AGENDA });
    // 안내 줄은 무엇을 볼지만: 열렸다는 상태는 바로 아래 사례 탭 머리가 말한다(위아래로 같은 문장 금지)
    const leadTail = CASES_LEAD_TEXT.revealed("", 1).replace(/^사례 1개의 /, ""); // "답이 한꺼번에 열렸습니다"
    assert.ok(!DEMO_TEXT.detail.compare.includes(leadTail), "체험 3/5 안내가 사례 탭 머리 문장과 겹치지 않는다");
  });

  test("4/5: 후보가 있으면 첫 후보를 대상으로 분류함, 결정 항목을 수락했으면 브리프 게시", () => {
    const base = { me: { submitted: true }, cases: [revealedCase] as never };
    const triage = demoProgress(demoView({ ...base, divergences: [div("d1", "candidate"), div("d2", "candidate"), div("d3", "accepted")] as never }))!;
    assert.deepEqual(pick(triage), { step: 4, key: "triage", tab: "triage", targetId: "d1" }, "좁은 화면에서 상세를 열 대상(바로 가기)");
    assert.equal(triage.counts.candidates, 2);
    assert.equal(demoProgress(demoView({ ...base, divergences: [div("d1", "accepted"), div("d2", "declined", "inform")] as never }))!.key, "publish");
    assert.deepEqual(pick(demoProgress(demoView({ ...base, divergences: [div("d1", "snoozed")] as never }))!), { step: 4, key: "triage", tab: "triage", targetId: "d1" }, "보류만 남으면 분류함");
  });

  test("4/5 막다른 길 없음: 결정 항목을 기각하면 되돌리기, 수락한 것이 알림뿐이면 경로 고치기(분류함 처리됨)", () => {
    const base = { me: { submitted: true }, cases: [revealedCase] as never };
    const declinedDecide = demoProgress(demoView({ ...base, divergences: [div("d1", "accepted", "inform", "constraint"), div("d2", "declined"), div("d3", "accepted", "inform", "term")] as never }))!;
    assert.deepEqual(pick(declinedDecide), { step: 4, key: "reopen", tab: "triage", targetId: "d2" });
    const onlyInform = demoProgress(demoView({ ...base, divergences: [div("d1", "accepted", "inform", "constraint"), div("d2", "merged")] as never }))!;
    assert.deepEqual(pick(onlyInform), { step: 4, key: "reroute", tab: "triage", targetId: "d1" });
    const allDeclined = demoProgress(demoView({ ...base, divergences: [div("d1", "declined", "inform"), div("d2", "declined")] as never }))!;
    assert.deepEqual(pick(allDeclined), { step: 4, key: "reopen", tab: "triage", targetId: "d2" }, "결정 항목을 먼저 되살린다");
  });

  test("4/5: 브리프를 먼저 게시했어도 후보가 남았으면 분류부터, 분류 뒤 바뀐 브리프는 다시 게시", () => {
    const published = { published: { version: 1 }, draft: { inputHash: "h2" }, draftDiffersFromPublished: true } as never;
    const base = { me: { submitted: true }, cases: [revealedCase] as never, brief: published };
    assert.equal(demoProgress(demoView({ ...base, divergences: [div("d1", "candidate")] as never }))!.key, "triage");
    assert.equal(demoProgress(demoView({ ...base, divergences: [div("d1", "accepted")] as never }))!.key, "republish");
  });

  test("5/5: 게시 뒤 결정 초안 → 승인, 모든 안건 승인과 판례가 있으면 마침", () => {
    const base = {
      me: { submitted: true }, cases: [revealedCase] as never, divergences: [div("d1", "accepted")] as never,
      brief: { published: { version: 1 }, draft: null, draftDiffersFromPublished: false } as never,
    };
    assert.deepEqual(pick(demoProgress(demoView(base))!), { step: 5, key: "draft", tab: "decisions", targetId: AGENDA });
    const decision = { id: "dec_1", agendaId: AGENDA, status: "draft", precedentCode: null, divergenceIds: ["d1"], statement: "결정", rationale: "이유", evidenceChanged: false };
    const approve = demoProgress(demoView({ ...base, decisions: [decision] as never }))!;
    assert.deepEqual(pick(approve), { step: 5, key: "approve", tab: "decisions", targetId: "dec_1" });
    const done = demoProgress(demoView({
      ...base,
      decisions: [{ ...decision, status: "approved", precedentCode: "BM-0007" }] as never,
      readiness: { phase: "done", submitted: 4, participants: 4, agendas: [{ agendaId: AGENDA, decision: "approved" }] } as never,
    }))!;
    assert.equal(done.done, true);
    assert.equal(done.step, 5);
    assert.deepEqual(done.precedentCodes, ["BM-0007"]);
  });

  test("5/5 막다른 길 없음: 초안 실패면 직접 쓰기, 연결 항목이 빠졌으면 다시 저장, 열린 이의면 이의 처리", () => {
    const base = {
      me: { submitted: true }, cases: [revealedCase] as never, divergences: [div("d1", "accepted")] as never,
      brief: { published: { version: 1 }, draft: null, draftDiffersFromPublished: false } as never,
    };
    const failed = { id: "run_1", stage: "decision-draft", targetId: AGENDA, status: "failed", startedAt: "2026-12-07T00:00:00Z" };
    assert.equal(demoProgress(demoView({ ...base, runs: [failed] as never }))!.key, "write");
    const decision = { id: "dec_1", agendaId: AGENDA, status: "draft", precedentCode: null, divergenceIds: ["d1"], statement: "결정", rationale: "이유", evidenceChanged: false };
    const stale = demoProgress(demoView({ ...base, divergences: [div("d1", "declined"), div("d2", "accepted")] as never, decisions: [decision] as never }))!;
    assert.deepEqual(pick(stale), { step: 5, key: "resave", tab: "decisions", targetId: "dec_1" });
    const concern = { id: "con_1", status: "open", targetType: "decision", targetId: "dec_1" };
    const todo = { kind: "resolve-concern", label: "내가 건 이의", tab: "decisions", targetId: "con_1" };
    const blocked = demoProgress(demoView({ ...base, decisions: [decision] as never, concerns: [concern] as never, todos: [todo] as never }))!;
    assert.deepEqual(pick(blocked), { step: 5, key: "concern", tab: "decisions", targetId: "con_1" });
  });
});

test("사례 탭 맨 위 다음 행동: 체험은 공개된 사례가 있으면 남은 초안보다 갈린 지점 찾기·분류가 먼저(일반 회의는 그대로)", () => {
  const cases = [
    { id: "c1", status: "revealed", answerTargets: [ME], myAnswer: {} },
    { id: "c2", status: "draft", answerTargets: [], myAnswer: null },
  ] as never;
  const base = { cases, me: ME, organizer: true, compared: false, candidates: 0 };
  assert.equal(agendaStep(base).kind, "open", "일반 회의: 초안 열기 먼저");
  assert.equal(agendaStep({ ...base, preferCompare: true }).kind, "compare");
  assert.equal(agendaStep({ ...base, preferCompare: true, compared: true, candidates: 2 }).kind, "triage");
  assert.equal(agendaStep({ ...base, preferCompare: true, compared: true }).kind, "done", "비교·분류가 끝나면 남은 초안을 다음 행동으로 올리지 않는다");
});

function pick(p: NonNullable<ReturnType<typeof demoProgress>>) {
  return { step: p.step, key: p.key, tab: p.tab, targetId: p.targetId };
}

describe("저장된 체험 링크(유효/만료)와 홈의 주 행동", () => {
  test("보관 기한으로 유효·만료를 나누고, 기한을 읽지 못하면 만료", () => {
    assert.equal(savedDemoState({}, NOW), "not-demo");
    assert.equal(savedDemoState({ demoExpiresAt: "2026-12-14T12:00:00Z" }, NOW), "valid");
    assert.equal(savedDemoState({ demoExpiresAt: "2026-12-07T11:59:59Z" }, NOW), "expired");
    assert.equal(savedDemoState({ demoExpiresAt: "아님" }, NOW), "expired");
  });

  test("이어서 할 링크: 유효한 체험 중 가장 최근 저장, 서버가 지운 것은 건너뛴다", () => {
    const links = [
      { token: "t_real" },
      { token: "t_old", demoExpiresAt: "2026-12-01T00:00:00Z" },
      { token: "t_a", demoExpiresAt: "2026-12-14T00:00:00Z" },
      { token: "t_b", demoExpiresAt: "2026-12-13T00:00:00Z" },
    ];
    assert.equal(resumableDemo(links, NOW)?.token, "t_a");
    assert.equal(resumableDemo(links, NOW, new Set(["t_a"]))?.token, "t_b");
    assert.equal(resumableDemo([links[0], links[1]], NOW), null);
  });

  test("BM_DEMO=0(enabled false)이면 체험 버튼이 없다. 모르면(네트워크) 버튼을 두고, 유효한 링크가 있으면 이어서 하기", () => {
    assert.equal(homeDemoAction("off", false), null);
    assert.equal(homeDemoAction("off", true), null, "꺼졌으면 저장된 체험이 있어도 버튼 없음");
    assert.equal(homeDemoAction("loading", false), null, "답을 받기 전에는 그리지 않는다");
    assert.equal(homeDemoAction("on", false), "start");
    assert.equal(homeDemoAction("on", true), "resume");
    assert.equal(homeDemoAction("on", true, true), "finished", "마친 체험이면 처음부터 다시 체험이 주 행동");
    assert.equal(homeDemoAction("unknown", false), "start");
  });

  test("저장 형식: 체험 보관 기한을 유지하고, 문자열이 아니면 버린다", () => {
    const raw = JSON.stringify([
      { token: "a.x", meetingId: "m1", title: "t", roleLabel: "r", savedAt: "s", demoExpiresAt: "2026-12-14T00:00:00Z" },
      { token: "b.x", meetingId: "m2", title: "t", roleLabel: "r", savedAt: "s", demoExpiresAt: 5 },
    ]);
    const parsed = parseLinks(raw);
    assert.equal(parsed[0].demoExpiresAt, "2026-12-14T00:00:00Z");
    assert.equal("demoExpiresAt" in parsed[1], false);
  });
});

describe("합성 표시", () => {
  test("합성 참석자만 표시하고 체험이 아니면 아무도 표시하지 않는다", () => {
    const v = demoView();
    assert.equal(isSynthetic(v, "par_de"), true);
    assert.equal(isSynthetic(v, ME), false);
    assert.equal(isSynthetic(demoView({ demo: null }), "par_de"), false);
  });
  test("공개 전 상태판·타임라인 줄에 합성 여부가 실린다", () => {
    const v = demoView({ timeline: [{ id: "e1", type: "case.answered", actorId: "par_be", targetId: "case_1", targetType: "case", payload: {}, at: "2026-12-07T00:00:00Z", privateTo: null }] as never });
    const entries = caseLockEntries(v, openCase(SYN) as never);
    assert.deepEqual(entries.map((e) => [e.id, !!e.synthetic]), [["par_de", true], ["par_be", true], ["par_cs", true], [ME, false]]);
    assert.equal(timelineLines(v)[0].synthetic, true);
  });
  test("재생한 AI 실행은 모델명 대신 합성 예시", () => {
    assert.equal(isReplayedRun({ model: "demo-replay" }), true);
    assert.equal(isReplayedRun({ model: "claude-sonnet-5-5" }), false);
    assert.doesNotMatch(DEMO_TEXT.replayedRun, /demo-replay/);
  });
});

describe("사례 탭 AI 실행 표시: 실패는 닫기 전까지 보이고, 다음 할 일이면 닫을 수 없다", () => {
  test("실행 중은 늘 보인다", () => {
    assert.equal(runVisible({ status: "running" }, { isNext: false, watched: false }), true);
    assert.equal(runVisible({ status: "queued" }, { isNext: false, watched: false }), true);
  });
  test("실패: 탭을 옮겨(watched 없음) 돌아와도 보이고, 다음 단계로 넘어간 옛 실패는 닫으면 사라진다", () => {
    assert.equal(runVisible({ status: "failed" }, { isNext: true, watched: false, dismissed: true }), true, "아직 다음 할 일이면 닫았어도 보인다");
    assert.equal(runVisible({ status: "failed" }, { isNext: false, watched: false }), true, "다시 돌린 비교가 실패: 탭을 옮겨도 보인다");
    assert.equal(runVisible({ status: "failed" }, { isNext: false, watched: false, dismissed: true }), false, "닫은 옛 실패");
    assert.equal(runDismissible({ status: "failed" }, false), true);
    assert.equal(runDismissible({ status: "failed" }, true), false, "다음 할 일이면 닫기 대신 다시 시도");
    assert.equal(runDismissible({ status: "succeeded" }, false), false);
  });
  test("다시 시도할 수 없는 실패(retryable false)는 다음 할 일이어도 닫을 수 있고, 닫으면 사라진다", () => {
    const operator = { status: "failed", retryable: false };
    assert.equal(runDismissible(operator, true), true);
    assert.equal(runVisible(operator, { isNext: true, watched: false }), true, "닫기 전에는 보인다");
    assert.equal(runVisible(operator, { isNext: true, watched: false, dismissed: true }), false);
    assert.equal(runDismissible({ status: "failed", retryable: true }, true), false, "다시 시도할 수 있으면 지금처럼");
    assert.equal(runVisible({ status: "failed", retryable: true }, { isNext: true, watched: false, dismissed: true }), true);
  });
  test("성공은 이 화면에서 돌렸을 때만, 실행이 없으면 없음", () => {
    assert.equal(runVisible({ status: "succeeded" }, { isNext: true, watched: false }), false);
    assert.equal(runVisible({ status: "succeeded" }, { isNext: false, watched: true }), true);
    assert.equal(runVisible(null, { isNext: true, watched: true }), false);
  });
  test("AgendaBoard·CasesTab이 이 조건과 닫기를 쓴다", () => {
    for (const f of ["src/ui/workspace/cases/AgendaBoard.tsx", "src/ui/workspace/CasesTab.tsx"]) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
      assert.match(src, /runVisible\(/, f);
      assert.match(src, /useRunDismissed\(/, f);
      assert.match(src, /dismissRun\(/, f);
    }
  });
});

describe("사람 표기", () => {
  test("역할 머리글자: 역할 이름의 첫 한글 글자, 한글이 없으면 첫 글자(대문자), 역할이 없으면 이름", () => {
    assert.equal(roleInitial("CS 운영", "라온"), "운");
    assert.equal(roleInitial("기획(PM)", "체험자"), "기");
    assert.equal(roleInitial("디자인", "나래"), "디");
    assert.equal(roleInitial("QA", "x"), "Q");
    assert.equal(roleInitial("pm", "x"), "P");
    assert.equal(roleInitial("", "보라"), "보");
    assert.equal(initialOf({ name: "라온", roleLabel: "CS 운영" }), "운", "상태판이 같은 규칙을 쓴다");
  });
  test("이름(역할): 역할에 괄호가 있으면 겹괄호 대신 띄어쓰기", () => {
    assert.equal(personShort("체험자", "기획(PM)"), "체험자(기획 PM)");
    assert.equal(personShort("나래", "디자인"), "나래(디자인)");
    assert.equal(personShort("나래", ""), "나래");
  });
});

describe("판례 상세 접근(체험을 두 번 해도 판례 보기가 열린다)", () => {
  const links = [{ token: "A" }, { token: "B" }] as never;
  const notFound = () => Promise.reject(new ApiError("not_found", "판례를 찾지 못했습니다.", 404));
  test("판례 상세는 404면 저장된 다음 토큰으로 넘어간다(마지막으로 통한 토큰이 다른 체험이어도)", async () => {
    preferToken("A");
    const tried: string[] = [];
    const out = await firstAcceptedToken(links, (t) => { tried.push(t); return t === "B" ? Promise.resolve("판례 B") : notFound(); }, { nextOnNotFound: true });
    assert.deepEqual(tried, ["A", "B"]);
    assert.deepEqual(out, { value: "판례 B", token: "B" });
  });
  test("모든 토큰이 404면 찾지 못했다는 오류 그대로, 목록(기본)은 404에서 멈춘다", async () => {
    await assert.rejects(firstAcceptedToken(links, notFound, { nextOnNotFound: true }), (e: unknown) => e instanceof ApiError && e.code === "not_found");
    const tried: string[] = [];
    await assert.rejects(withSavedToken(links, (t) => { tried.push(t); return notFound(); }));
    assert.equal(tried.length, 1);
  });
  test("완료 띠가 고른 토큰(그 회의)을 먼저 쓴다", async () => {
    preferToken("B");
    const tried: string[] = [];
    await withSavedToken(links, (t) => { tried.push(t); return Promise.resolve(t); });
    assert.deepEqual(tried, ["B"]);
  });
});

describe("용어", () => {
  test("체험·공개 전 문구에 '봉인'이 없다", () => {
    const all = JSON.stringify(DEMO_TEXT, (_k, v) => (typeof v === "function" ? v(1, 2) : v)) + JSON.stringify(LOCK_TEXT, (_k, v) => (typeof v === "function" ? v(1) : v));
    assert.doesNotMatch(all, /봉인/);
    const src = readFileSync(new URL("../src/ui/labels.ts", import.meta.url), "utf8");
    assert.doesNotMatch(src, /봉인/);
  });
});
