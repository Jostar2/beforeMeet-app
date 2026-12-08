// src/ui/workspace/triage/model.ts의 순수 함수: 분류 진행 수, 갈린 지점 찾기 상태(실행 중·실패·찾았는데 0개), 근거 인용 나누기.
// 화면이 갈림·인용을 지어내지 않는지(서버가 준 citations·refIndex만 쓰는지) 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Divergence } from "@/domain/types";
import type { AiRunView, RefView } from "@/domain/view-types";
import { noticeStage, reconcileNotice } from "@/ui/workspace/stageNotice";
import { BRIEF_TEXT, objectParticle } from "@/ui/labels";
import { allClassified, briefNextOf, compareRunState, doneSummary, progressText, quoteSource, splitMarkOf, splitQuotes, triageProgress } from "@/ui/workspace/triage/model";

const div = (over: Partial<Divergence>): Divergence => ({
  id: "div_1", meetingId: "m", agendaId: "agd_1", caseIds: ["case_1"], category: "constraint", summary: "요지", participantIds: ["p_pm", "p_be"],
  citations: [], route: "inform", inform: null, origin: "ai", aiRunId: null, status: "candidate", declineReason: null, mergedInto: null,
  evidenceChanged: false, createdAt: "2026-12-01T00:00:00Z", triagedBy: null, triagedAt: null, ...over,
});

const run = (over: Partial<AiRunView>): AiRunView => ({
  id: "run_1", meetingId: "m", stage: "compare", targetId: "agd_1", model: "m", effort: "medium", status: "succeeded", error: null, actorId: "p_pm",
  privateTo: null, inputHash: "h", staleInput: false, created: 0, dropped: 0, skipped: 0, inputChars: 0, usage: null,
  startedAt: "2026-12-01T00:00:00Z", finishedAt: null, retryable: true, ...over,
});

const ref = (over: Partial<RefView> & Pick<RefView, "ref">): RefView => ({
  currentRevision: 1, stale: false, withdrawn: false, authorId: "p_be", authorName: "다온", roleLabel: "백엔드", label: "#1", text: "문장", kind: "constraint", ...over,
});

test("triageProgress: 처리함은 수락·기각·병합, 남은 것은 후보와 보류", () => {
  const p = triageProgress([div({ status: "accepted" }), div({ status: "declined" }), div({ status: "merged" }), div({ status: "candidate" }), div({ status: "snoozed" })]);
  assert.deepEqual(p, { total: 5, classified: 3, left: 2, snoozed: 1 });
  assert.equal(progressText(p), "후보 5개 중 3개 분류함");
  assert.equal(allClassified(p), false);
  const done = triageProgress([div({ status: "accepted" })]);
  assert.equal(progressText(done), "모두 분류했습니다");
  assert.equal(allClassified(done), true);
  // 갈린 지점이 0개(바꿔 말하기 거절 신호만 있거나 직접 추가를 연 때): 진행도 "모두 분류"도 지어내지 않는다
  const none = triageProgress([]);
  assert.equal(allClassified(none), false);
  assert.equal(progressText(none), "갈린 지점 후보가 없습니다");
});

test("briefNextOf: 모두 분류한 뒤 브리프 쪽 다음 행동은 서버의 브리프 상태로만 정한다", () => {
  const published = { id: "bv_1", version: 1, content: {} as never, organizerNote: null, publishedBy: "p_pm", publishedAt: "2026-12-01T00:00:00Z" };
  assert.equal(briefNextOf({ brief: { published: null, draft: null, draftDiffersFromPublished: false } }), "publish");
  assert.equal(briefNextOf({ brief: { published, draft: null, draftDiffersFromPublished: true } }), "republish");
  assert.equal(briefNextOf({ brief: { published, draft: null, draftDiffersFromPublished: false } }), "current", "게시본 그대로면 브리프로 보내지 않는다");
});

test("compareRunState: 안건마다 최신 실행만 본다. 실행 중이면 active, 최신이 실패했고 그 안건의 갈린 지점이 없으면 failed", () => {
  const runs = [
    run({ id: "r1", targetId: "agd_1", status: "failed", startedAt: "2026-12-01T00:00:00Z" }),
    run({ id: "r2", targetId: "agd_1", status: "succeeded", startedAt: "2026-12-01T01:00:00Z" }),
    run({ id: "r3", targetId: "agd_2", status: "running", startedAt: "2026-12-01T02:00:00Z" }),
    run({ id: "r4", targetId: "agd_3", status: "failed", startedAt: "2026-12-01T03:00:00Z", retryable: false }),
    run({ id: "r5", targetId: "agd_4", status: "failed", startedAt: "2026-12-01T03:00:00Z" }),
    run({ id: "x", stage: "cases", targetId: "agd_5", status: "running" }),
  ];
  const s = compareRunState({ runs, divergences: [div({ agendaId: "agd_4" })] });
  assert.deepEqual(s.active.map((r) => r.id), ["r3"], "사례 만들기 실행은 보지 않는다");
  assert.deepEqual(s.failed.map((r) => r.id), ["r4"], "뒤에 성공한 실패(r1), 갈린 지점이 이미 있는 안건의 실패(r5)는 보이지 않는다");
  assert.equal(s.compared, true);
  assert.equal(compareRunState({ runs: [run({ status: "failed" })], divergences: [] }).compared, false, "성공한 적이 없으면 찾기 전 빈 상태");
});

test("splitQuotes: 서버 순서 그대로 앞 3개만 펼치고, 뷰에 없거나 철회된 인용은 수만 센다", () => {
  const citations = [1, 2, 3, 4].map((n) => ({ type: "card" as const, id: `card_${n}`, revision: 1 }));
  const refIndex: Record<string, RefView> = {
    "card:card_1": ref({ ref: citations[0] }),
    "card:card_2": ref({ ref: citations[1], withdrawn: true, text: "[철회됨]" }),
    "card:card_3": ref({ ref: citations[2] }),
    "card:card_4": ref({ ref: citations[3] }),
  };
  const all = splitQuotes({ refIndex }, [...citations, { type: "answer", id: "ans_gone", revision: 1 }], 2);
  assert.deepEqual(all.shown.map((q) => q.ref.id), ["card_1", "card_3"]);
  assert.deepEqual(all.hidden.map((q) => q.ref.id), ["card_4"]);
  assert.equal(all.unavailable, 2, "철회 1 + 뷰에 없음 1");
  const none = splitQuotes({ refIndex }, []);
  assert.deepEqual(none, { shown: [], hidden: [], unavailable: 0 }, "인용이 없으면(직접 추가) 인용 자리를 그리지 않는다");
});

test("quoteSource·splitMarkOf: 출처 종류 글자, 갈림 표시는 수락이면 '갈림', 후보·보류면 '갈림 후보', 기각·병합은 없음", () => {
  assert.equal(quoteSource("answer"), "공개된 답");
  assert.equal(quoteSource("constraint"), "입장 카드");
  assert.equal(quoteSource("goal"), "입장 카드");
  assert.equal(splitMarkOf({ status: "accepted" }), "갈림");
  assert.equal(splitMarkOf({ status: "candidate" }), "갈림 후보");
  assert.equal(splitMarkOf({ status: "snoozed" }), "갈림 후보");
  assert.equal(splitMarkOf({ status: "declined" }), null);
  assert.equal(splitMarkOf({ status: "merged" }), null);
});

test("doneSummary: 다 분류한 화면의 요약은 서버 값으로 센 수만(수락은 경로별, 이어서 기각·병합). 0인 값은 쓰지 않는다", () => {
  const done = [
    div({ status: "accepted", route: "inform" }), div({ status: "accepted", route: "decide" }), div({ status: "accepted", route: "inform" }),
    div({ status: "declined" }), div({ status: "merged" }), div({ status: "merged" }),
  ];
  assert.equal(doneSummary(done), "회의에서 정함 1 · 정보 공유 2 · 기각 1 · 병합 2");
  assert.equal(doneSummary([div({ status: "accepted", route: "clarify-goal" })]), "목적 먼저 정함 1");
  assert.equal(doneSummary([]), "");
});

test("noticeStage: 성공 알림을 둔 단계는 체험이 아니면 서버의 회의 단계. 단계가 바뀌면 다른 값이 된다", () => {
  const view = (phase: "triage" | "briefed") => ({ readiness: { phase }, demo: null }) as never;
  assert.equal(noticeStage(view("triage")), "phase:triage");
  assert.notEqual(noticeStage(view("triage")), noticeStage(view("briefed")));
});

test("objectParticle·BRIEF_TEXT.published: 판 번호 받침에 맞춘 조사(0·1·3·6·7·8은 \"을\")", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map(objectParticle), ["을", "을", "를", "을", "를", "를", "을", "을", "을", "를", "을", "를"]);
  assert.equal(BRIEF_TEXT.published(1), "브리프 v1을 게시했습니다. 참석자에게 이 판이 보입니다.");
  assert.equal(BRIEF_TEXT.published(2), "브리프 v2를 게시했습니다. 참석자에게 이 판이 보입니다.");
  assert.equal(BRIEF_TEXT.published(null), "브리프를 게시했습니다. 참석자에게 이 판이 보입니다.");
});

test("reconcileNotice: 둔 직후 단계를 기억하고, 단계가 바뀌면 지우며, 돌아와도 되살아나지 않는다", () => {
  const set = { value: "수락했습니다.", stage: null };
  const kept = reconcileNotice(set, "phase:triage");
  assert.deepEqual(kept, { value: "수락했습니다.", stage: "phase:triage" });
  assert.equal(reconcileNotice(kept, "phase:triage"), kept, "같은 단계면 같은 값(다시 그리지 않는다)");
  const gone = reconcileNotice(kept, "phase:briefed");
  assert.equal(gone, null, "단계가 바뀌면 지운다");
  assert.equal(reconcileNotice(gone, "phase:triage"), null, "처음 단계로 돌아와도 되살아나지 않는다");
});
