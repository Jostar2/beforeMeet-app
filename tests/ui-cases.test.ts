// src/ui/workspace/cases/model.ts의 순수 함수: 공개 전 상태판의 값, 갈린 지점 표시(서버가 준 값만 쓰는지).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Divergence } from "@/domain/types";
import {
  answerSplitMark, caseLockEntries, caseSplits, initialOf, roleOrder, splitLabel, splitSummaryLine,
} from "@/ui/workspace/cases/model";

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
