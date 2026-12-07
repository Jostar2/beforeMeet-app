// 혼자 체험 화면의 순수 함수(src/ui/demo/model.ts)와 사례 탭 AI 실행 표시 조건(src/ui/workspace/cases/runs.ts).
// 체험 단계는 뷰의 실제 상태로만 정한다. 저장된 체험 링크는 보관 기한으로 유효/만료를 나눈다.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { MeetingView } from "@/domain/view-types";
import {
  demoProgress, homeDemoAction, isReplayedRun, isSynthetic, resumableDemo, savedDemoState,
} from "@/ui/demo/model";
import { runVisible } from "@/ui/workspace/cases/runs";
import { agendaStep, caseLockEntries } from "@/ui/workspace/cases/model";
import { timelineLines } from "@/ui/workspace/overview/timeline";
import { DEMO_TEXT, LOCK_TEXT } from "@/ui/labels";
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
const div = (id: string, status: string) => ({ id, agendaId: AGENDA, status, caseIds: ["case_1"], citations: [] });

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
    assert.deepEqual([answer.counts.answered, answer.counts.targets], [3, 4], "잠김 3/4");
    assert.match(DEMO_TEXT.detail.answer(3, 4), /내 답만 남았습니다/);
    assert.doesNotMatch(DEMO_TEXT.detail.answer(2, 4), /내 답만 남았습니다/, "남은 사람이 더 있으면 다른 문장");
    const wait = demoProgress(demoView({ ...submitted, cases: [openCase([ME, "par_de"], { id: "ans" })] as never }))!;
    assert.equal(wait.key, "wait");
  });

  test("3/5: 공개된 사례가 있고 갈린 지점 찾기 전이면 비교(남은 초안이 있어도)", () => {
    const p = demoProgress(demoView({ me: { submitted: true }, cases: [revealedCase, draftCase] as never }))!;
    assert.deepEqual(pick(p), { step: 3, key: "compare", tab: "cases", targetId: AGENDA });
  });

  test("4/5: 후보가 있으면 분류함, 수락한 것이 있으면 브리프 게시, 모두 기각이면 되돌려 수락하라는 안내", () => {
    const base = { me: { submitted: true }, cases: [revealedCase] as never };
    const triage = demoProgress(demoView({ ...base, divergences: [div("d1", "candidate"), div("d2", "candidate"), div("d3", "accepted")] as never }))!;
    assert.deepEqual(pick(triage), { step: 4, key: "triage", tab: "triage", targetId: null });
    assert.equal(triage.counts.candidates, 2);
    assert.equal(demoProgress(demoView({ ...base, divergences: [div("d1", "accepted"), div("d2", "declined")] as never }))!.key, "publish");
    assert.equal(demoProgress(demoView({ ...base, divergences: [div("d1", "declined")] as never }))!.key, "accept-needed");
    assert.equal(demoProgress(demoView({ ...base, divergences: [div("d1", "snoozed")] as never }))!.key, "triage", "보류만 남으면 분류함");
  });

  test("5/5: 게시 뒤 결정 초안 → 승인, 모든 안건 승인과 판례가 있으면 마침", () => {
    const base = {
      me: { submitted: true }, cases: [revealedCase] as never, divergences: [div("d1", "accepted")] as never,
      brief: { published: { version: 1 }, draft: null, draftDiffersFromPublished: false } as never,
    };
    assert.deepEqual(pick(demoProgress(demoView(base))!), { step: 5, key: "draft", tab: "decisions", targetId: AGENDA });
    const approve = demoProgress(demoView({ ...base, decisions: [{ id: "dec_1", agendaId: AGENDA, status: "draft", precedentCode: null }] as never }))!;
    assert.deepEqual(pick(approve), { step: 5, key: "approve", tab: "decisions", targetId: "dec_1" });
    const done = demoProgress(demoView({
      ...base,
      decisions: [{ id: "dec_1", agendaId: AGENDA, status: "approved", precedentCode: "BM-0007" }] as never,
      readiness: { phase: "done", submitted: 4, participants: 4, agendas: [{ agendaId: AGENDA, decision: "approved" }] } as never,
    }))!;
    assert.equal(done.done, true);
    assert.equal(done.step, 5);
    assert.deepEqual(done.precedentCodes, ["BM-0007"]);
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

describe("사례 탭 AI 실행 표시(넘겨받은 결함): 실패는 그 단계가 다음 할 일이거나 방금 돌렸을 때만", () => {
  test("실행 중은 늘 보인다", () => {
    assert.equal(runVisible({ status: "running" }, { isNext: false, watched: false }), true);
    assert.equal(runVisible({ status: "queued" }, { isNext: false, watched: false }), true);
  });
  test("실패: 다음 단계로 넘어간 뒤에는 옛 실패를 숨긴다", () => {
    assert.equal(runVisible({ status: "failed" }, { isNext: true, watched: false }), true, "아직 다음 할 일");
    assert.equal(runVisible({ status: "failed" }, { isNext: false, watched: true }), true, "이 화면에서 방금 돌림");
    assert.equal(runVisible({ status: "failed" }, { isNext: false, watched: false }), false, "성공해 다음 단계로 넘어감");
  });
  test("성공은 이 화면에서 돌렸을 때만, 실행이 없으면 없음", () => {
    assert.equal(runVisible({ status: "succeeded" }, { isNext: true, watched: false }), false);
    assert.equal(runVisible({ status: "succeeded" }, { isNext: false, watched: true }), true);
    assert.equal(runVisible(null, { isNext: true, watched: true }), false);
  });
  test("AgendaBoard·CasesTab이 이 조건을 쓴다(늘 실패를 보이던 식이 남아 있지 않다)", () => {
    for (const f of ["src/ui/workspace/cases/AgendaBoard.tsx", "src/ui/workspace/CasesTab.tsx"]) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
      assert.match(src, /runVisible\(/, f);
      assert.doesNotMatch(src, /\|\| r(un)?\??\.status === "failed" \|\|/, f);
    }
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
