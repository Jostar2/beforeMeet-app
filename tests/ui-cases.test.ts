// src/ui/workspace/cases/model.ts의 순수 함수: 공개 전 상태판의 값, 갈린 지점 표시(서버가 준 값만 쓰는지).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Divergence } from "@/domain/types";
import {
  answerSplitMark, caseAutoOpen, caseLockEntries, caseSplits, initialOf, roleOrder, splitLabel, splitSummaryLine, splitSummaryParts, tabStep,
} from "@/ui/workspace/cases/model";
import { runFoldsIntoHead } from "@/ui/workspace/cases/runs";

const participants = [
  { id: "p_pm", name: "가람", roleLabel: "PM" },
  { id: "p_de", name: "나래", roleLabel: "디자인" },
  { id: "p_be", name: "다온", roleLabel: "백엔드" },
  { id: "p_in", name: "라온", roleLabel: "인프라" },
] as never;

const div = (over: Partial<Divergence>): Divergence => ({
  id: "div_1", meetingId: "m", agendaId: "a", caseIds: ["case_1"], category: "constraint", summary: "요지", participantIds: ["p_pm", "p_be"],
  citations: [], route: "inform", inform: null, origin: "ai", aiRunId: null, status: "accepted", declineReason: null, mergedInto: null,
  evidenceChanged: false, createdAt: "2026-12-01T00:00:00Z", triagedBy: null, triagedAt: null, ...over,
});

test("answerSplitMark: 갈린 지점이 그 답을 인용했을 때만 표시한다", () => {
  const cited = div({ citations: [{ type: "answer", id: "ans_pm", revision: 1 }, { type: "answer", id: "ans_be", revision: 1 }] });
  assert.equal(answerSplitMark([cited], { id: "ans_pm" }), "갈림", "인용된 답");
  assert.equal(answerSplitMark([cited], { id: "ans_de" }), null, "관련 참석자가 아니거나 인용되지 않은 답은 표시 없음");
  assert.equal(answerSplitMark([cited], null), null, "답이 없는 칸(미제출)은 표시 없음");
});

test("answerSplitMark: 카드만 인용한 갈린 지점은 답 칸에 표시하지 않는다(관련 참석자라도)", () => {
  const cardsOnly = div({ citations: [{ type: "card", id: "card_pm", revision: 1 }, { type: "card", id: "card_be", revision: 1 }] });
  assert.equal(answerSplitMark([cardsOnly], { id: "ans_pm" }), null);
  assert.equal(answerSplitMark([cardsOnly], { id: "ans_be" }), null);
});

test("answerSplitMark: '내 소관 아님' 답도 인용됐을 때만, 수락 전 후보만 인용했으면 '갈림 후보'", () => {
  const candidate = div({ status: "candidate", citations: [{ type: "answer", id: "ans_notmine", revision: 1 }] });
  assert.equal(answerSplitMark([candidate], { id: "ans_notmine" }), "갈림 후보");
  assert.equal(answerSplitMark([candidate], { id: "ans_other" }), null);
  const accepted = div({ id: "div_2", status: "accepted", citations: [{ type: "answer", id: "ans_notmine", revision: 1 }] });
  assert.equal(answerSplitMark([candidate, accepted], { id: "ans_notmine" }), "갈림", "수락된 것이 하나라도 인용했으면 갈림");
});

test("caseSplits: 그 사례에 걸린 수락·후보·보류만(기각·병합 제외)", () => {
  const view = { divergences: [
    div({ id: "d_acc" }), div({ id: "d_can", status: "candidate" }), div({ id: "d_snz", status: "snoozed" }),
    div({ id: "d_dec", status: "declined" }), div({ id: "d_mrg", status: "merged" }), div({ id: "d_other", caseIds: ["case_2"] }),
  ] };
  assert.deepEqual(caseSplits(view, "case_1").map((d) => d.id), ["d_acc", "d_can", "d_snz"]);
  assert.equal(splitLabel({ status: "accepted" }), "갈림");
  assert.equal(splitLabel({ status: "snoozed" }), "갈림 후보");
});

test("splitSummaryLine: 수락된 것이 있으면 그 수와 첫 요지, 없으면 후보 수", () => {
  assert.equal(splitSummaryLine([]), null);
  assert.equal(splitSummaryLine([div({ status: "candidate", summary: "후보 요지" }), div({ summary: "수락 요지" })]), "갈린 지점 1 · 수락 요지");
  assert.equal(splitSummaryLine([div({ status: "candidate", summary: "후보 요지" })]), "갈림 후보 1 · 후보 요지");
  assert.equal(splitSummaryLine([div({ summary: "가".repeat(100) })], 10), `갈린 지점 1 · ${"가".repeat(9)}…`);
});

test("caseLockEntries: 분모는 답할 사람만, '내 소관 아님'도 낸 사람, 낸 사람 먼저", () => {
  // 일부만 답하는 사례: 디자인은 답할 사람이 아니다. 인프라는 '내 소관 아님'으로 냈다(answeredIds에 들어 있다).
  const entries = caseLockEntries({ participants }, { answerTargets: ["p_pm", "p_be", "p_in"], answeredIds: ["p_in"] });
  assert.equal(entries.length, 3, "답할 사람 수");
  assert.deepEqual(entries.map((e) => [e.name, e.done]), [["라온", true], ["가람", false], ["다온", false]]);
  // 회의에서 빠진 사람은 "알 수 없음"으로 남는다(뷰의 answerTargets 그대로)
  assert.equal(caseLockEntries({ participants }, { answerTargets: ["p_gone"], answeredIds: [] })[0].name, "알 수 없음");
});

test("initialOf: 역할 첫 글자(이름은 성이 겹치기 쉽다), 역할이 없으면 이름 첫 글자", () => {
  assert.equal(initialOf({ name: "가람", roleLabel: "PM" }), "P");
  assert.equal(initialOf({ name: "김나래", roleLabel: "디자인" }), "디");
  assert.equal(initialOf({ name: "김다온", roleLabel: "" }), "김");
});

test("roleOrder: 역할 카드 자리는 참석자 순서, 나는 맨 뒤, 회의에서 빠진 사람은 그 뒤(공개 전·뒤 같은 자리)", () => {
  assert.deepEqual(roleOrder({ participants }, ["p_in", "p_pm", "p_be", "p_de"], "p_pm"), ["p_de", "p_be", "p_in", "p_pm"]);
  assert.deepEqual(roleOrder({ participants }, ["p_be", "p_gone", "p_de"], "p_x"), ["p_de", "p_be", "p_gone"], "내가 없으면 참석자 순서만");
  // 공개 전(답할 사람)과 공개 뒤(답 칸)의 id 목록 순서가 달라도 같은 자리
  assert.deepEqual(roleOrder({ participants }, ["p_de", "p_be"], "p_be"), roleOrder({ participants }, ["p_be", "p_de"], "p_be"));
});

test("caseLockEntries: 사람마다 역할 톤(참석자 순서)", () => {
  const entries = caseLockEntries({ participants }, { answerTargets: ["p_in", "p_pm"], answeredIds: ["p_in"] });
  assert.deepEqual(entries.map((e) => [e.id, e.tone]), [["p_in", 4], ["p_pm", 1]]);
});

test("splitSummaryParts: 접힌 행의 코랄 줄은 수 조각만, 행 이름은 수 · 첫 요지(문장을 다시 쪼개지 않는다)", () => {
  assert.equal(splitSummaryParts([]), null);
  assert.deepEqual(splitSummaryParts([div({ status: "candidate", summary: "후보 · 가운뎃점이 든 요지" })]), { count: "갈림 후보 1", summary: "후보 · 가운뎃점이 든 요지" });
  assert.deepEqual(splitSummaryParts([div({ status: "candidate", summary: "후보" }), div({ summary: "수락" })]), { count: "갈린 지점 1", summary: "수락" });
});

test("runFoldsIntoHead: 결과가 화면에 실제로 보일 때만 완료 줄을 목록 머리 줄에 합친다", () => {
  const run = (o: Partial<{ stage: string; status: string; staleInput: boolean; created: number; dropped: number; skipped: number }>) =>
    ({ stage: "cases", status: "succeeded", staleInput: false, created: 2, dropped: 0, skipped: 0, ...o });
  assert.equal(runFoldsIntoHead(run({}), 2), true, "사례 2개를 만들고 목록이 보이면 합친다");
  assert.equal(runFoldsIntoHead(run({ dropped: 1 }), 2), true, "사례 실행의 버린 수는 머리 줄에 붙는다");
  assert.equal(runFoldsIntoHead(run({ created: 0, dropped: 2 }), 0), false, "만든 0개(근거 검증이 모두 버림)는 완료 줄을 둔다(누른 사람에게 무반응으로 보이지 않게)");
  assert.equal(runFoldsIntoHead(run({ created: 2 }), 0), false, "사례 목록이 보이지 않으면 완료 줄을 둔다");
  assert.equal(runFoldsIntoHead(run({ staleInput: true }), 2), false, "실행 중 입력이 바뀐 결과는 경고와 함께 줄로");
  assert.equal(runFoldsIntoHead(run({ status: "failed" }), 2), false);
  assert.equal(runFoldsIntoHead(run({ stage: "compare", created: 3 }), 2), true, "갈린 지점 찾기: 버린·건너뛴 것이 없으면 합친다");
  assert.equal(runFoldsIntoHead(run({ stage: "compare", created: 3, dropped: 1 }), 2), false, "갈린 지점 찾기의 버린 수는 줄에 남긴다");
  assert.equal(runFoldsIntoHead(run({ stage: "compare", created: 3, skipped: 1 }), 2), false, "갈린 지점 찾기의 건너뛴 수도 줄에 남긴다");
  assert.equal(runFoldsIntoHead(run({ stage: "compare", created: 0 }), 2), false, "갈린 지점 0개는 줄로");
});

test("caseAutoOpen: 공개 순간에 보던 행이 접히지 않는다(갈린 지점 찾기 전이면 여는 사람·참석자 모두 펼침), 답할 사례는 첫 하나만", () => {
  const ctx = { focusId: null, me: "p_de", firstAnswerId: "c1", compared: false };
  const c = (o: Partial<{ id: string; status: "draft" | "open" | "revealed"; answerTargets: string[]; myAnswer: unknown }>) =>
    ({ id: "c1", status: "open" as const, answerTargets: ["p_pm", "p_de"], myAnswer: null, ...o }) as never;
  assert.equal(caseAutoOpen(c({}), ctx), true, "내가 답할 첫 사례");
  assert.equal(caseAutoOpen(c({ id: "c2" }), ctx), false, "답할 사례가 여럿이면 둘째부터는 접는다(답 양식이 한꺼번에 펼쳐지지 않게)");
  assert.equal(caseAutoOpen(c({ id: "c2", myAnswer: { stance: "answer" } }), ctx), true, "이미 답한 잠긴 사례는 펼친다(내 답과 기다림)");
  assert.equal(caseAutoOpen(c({ id: "c3", answerTargets: ["p_pm"] }), ctx), false, "내가 답할 사람이 아닌 잠긴 사례");
  const done = { ...ctx, firstAnswerId: null };
  assert.equal(caseAutoOpen(c({ status: "revealed" }), done), true, "공개됐고 갈린 지점을 찾기 전, 답할 사례가 없음: 참석자도 펼친다");
  assert.equal(caseAutoOpen(c({ status: "revealed" }), { ...done, me: "p_pm" }), true, "여는 사람도 같다");
  assert.equal(caseAutoOpen(c({ status: "revealed" }), { ...done, compared: true }), false, "갈린 지점을 찾은 뒤에는 새로 펼치지 않는다(펼쳐 보인 행의 고정은 CasesTab)");
  assert.equal(caseAutoOpen(c({ id: "c2", status: "revealed" }), ctx), false, "내가 답할 사례가 남았으면 공개 행을 펼치지 않는다(답 칸을 밀지 않게, #47 검토 M1)");
  assert.equal(caseAutoOpen(c({ status: "draft" }), ctx), false);
  assert.equal(caseAutoOpen(c({ id: "c9", status: "draft" }), { ...ctx, focusId: "c9" }), true, "할 일·안내가 보낸 사례");
});

test("tabStep: 잠긴 사례의 기다림이 다른 안건의 사례 만들기보다 앞이고, 그 사례 만들기는 머리의 보조 행동(also)으로 남는다", () => {
  const steps = [
    { agendaId: "a1", step: { kind: "wait" as const, open: 2 } },
    { agendaId: "a2", step: { kind: "generate" as const } },
  ];
  assert.deepEqual(tabStep(steps, null), { agendaId: null, step: { kind: "wait", open: 2 }, also: steps[1] }, "기다림이 머리, 안건 2 사례 만들기는 보조(#47 검토 M2)");
  assert.deepEqual(tabStep([steps[0]], null), { agendaId: null, step: { kind: "wait", open: 2 } }, "다른 할 일이 없으면 보조 행동도 없다");
  assert.deepEqual(tabStep(steps, "a2"), steps[1], "할 일 '사례 만들기'로 그 안건에 왔으면 그 안건의 사례 만들기");
  assert.deepEqual(tabStep([steps[1]], null), steps[1], "기다릴 사례가 없으면 사례 만들기");
  const withCompare = [steps[0], steps[1], { agendaId: "a3", step: { kind: "compare" as const, revealed: 1 } }];
  assert.deepEqual(tabStep(withCompare, null), withCompare[2], "공개된 사례의 갈린 지점 찾기·초안 열기는 기다림보다 앞");
  assert.deepEqual(tabStep([steps[1], { agendaId: "a1", step: { kind: "answer" as const, count: 1 } }], null), { agendaId: "a1", step: { kind: "answer", count: 1 } }, "내 답이 맨 앞");
});

test("tabStep: 사례가 있는 안건의 할 일(초안 열기·갈린 지점 찾기·분류)이 안건 순서보다 앞서 사례 없는 안건의 사례 만들기보다 먼저다", () => {
  // 안건 1에 사례가 없고 안건 2가 진행 중이면 머리는 안건 2(진행 중인 안건을 먼저 끝까지). 안건 1의 사례 만들기는 그 안건 구역의 보조 버튼.
  const gen = { agendaId: "a1", step: { kind: "generate" as const } };
  for (const step of [{ kind: "open" as const, drafts: 2, firstDraftId: "c1" }, { kind: "compare" as const, revealed: 2 }, { kind: "triage" as const, candidates: 3 }]) {
    const a2 = { agendaId: "a2", step };
    assert.deepEqual(tabStep([gen, a2], null), a2, `안건 2의 ${step.kind}가 안건 1의 사례 만들기보다 앞`);
    assert.deepEqual(tabStep([gen, a2], "a1"), gen, `할 일에서 안건 1로 왔으면 안건 1의 사례 만들기(${step.kind})`);
  }
  assert.deepEqual(tabStep([gen, { agendaId: "a2", step: { kind: "generate" as const } }], null), gen, "둘 다 사례가 없으면 안건 순서");
});
