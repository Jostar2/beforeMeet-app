// compress·align 단계 검증. 근거 검증과 버킷 정합 규칙이 프롬프트 지시에만 기대지 않는지 확인한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AiCallRequest, AiCallResult, AiTransport, AiUsage } from "@/ai/transport";
import { runCompress, type CompressInput } from "@/ai/stages/compress";
import { buildAlignInput, runAlign, type AlignInput, type AlignStatement } from "@/ai/stages/align";
import { AiStageError, type SharedSnapshot } from "@/ai/stages/shared";

const SETTING = { model: "gpt-6-sol", effort: "low" as const };

/** 준비한 출력(또는 오류)을 차례로 돌려주고 요청을 기록하는 가짜 transport. */
class Scripted implements AiTransport {
  calls: AiCallRequest[] = [];
  constructor(private readonly replies: (unknown | Error)[], private readonly usage: AiUsage | null = { inputTokens: 10, outputTokens: 5, costUsd: 0.001 }) {}
  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    this.calls.push(req);
    const next = this.replies.shift();
    if (next === undefined) throw new Error("준비한 응답이 없습니다");
    if (next instanceof Error) throw next;
    return { output: next, usage: this.usage, model: req.model };
  }
}

// ── compress ────────────────────────────────────────────────

function compressInput(): CompressInput {
  return {
    agendaQuestion: "이번 배포에서 다국어를 포함해야 하는가?",
    purpose: { goal: "3분기 배포 범위 확정", nonGoals: null, successCriteria: null },
    roleLabel: "백엔드",
    materials: [{ label: "Claude 대화", content: "가".repeat(2000) }],
  };
}

test("compress: keyPoints 상한을 넘긴 항목은 버리고 dropped에 센다", async () => {
  const t = new Scripted([{
    summary: "다국어는 이번 범위 밖이라고 봅니다. 글로벌 팀 일정이 바뀌면 재검토가 필요합니다.",
    keyPoints: ["Q3 OKR에 없음", "글로벌 팀 합류 일정 확인 필요", "번역 리소스 미확보", "네 번째 항목"],
    droppedReasons: [],
  }]);
  // 원문을 요약과 비슷한 길이로 두어 10% 손실 경고가 끼어들지 않게 한다.
  const input: CompressInput = { ...compressInput(), materials: [{ label: "짧은 자료", content: "가".repeat(400) }] };
  const r = await runCompress(t, SETTING, input);
  assert.deepEqual(r.output.keyPoints, ["Q3 OKR에 없음", "글로벌 팀 합류 일정 확인 필요", "번역 리소스 미확보"]);
  assert.equal(r.dropped, 1, "상한을 넘긴 1개를 센다");
  assert.equal(r.note, null);
});

test("compress: 압축이 원문의 10% 미만이면 note에 남긴다", async () => {
  const t = new Scripted([{ summary: "짧음", keyPoints: [], droppedReasons: [] }]);
  const r = await runCompress(t, SETTING, compressInput());
  assert.match(r.note ?? "", /10% 미만/);
});

test("compress: 압축이 원문의 10% 이상이면 note가 null이다", async () => {
  // 자료 200자, 요약 20자(=10%) → note 없음
  const shortInput: CompressInput = { ...compressInput(), materials: [{ label: "짧은 자료", content: "가".repeat(200) }] };
  const t = new Scripted([{ summary: "가".repeat(20), keyPoints: [], droppedReasons: [] }]);
  const r = await runCompress(t, SETTING, shortInput);
  assert.equal(r.note, null);
});

test("compress: summary가 비면 재시도 후 AiStageError", async () => {
  const t = new Scripted([
    { summary: "   ", keyPoints: [], droppedReasons: [] },
    { summary: "  ", keyPoints: [], droppedReasons: [] },
  ]);
  await assert.rejects(() => runCompress(t, SETTING, compressInput()), (e: unknown) => e instanceof AiStageError);
  assert.equal(t.calls.length, 2, "형식 오류는 1회 재시도한다");
});

// ── align ──────────────────────────────────────────────────

const st = (id: string, participantId: string, text: string): AlignStatement =>
  ({ id, type: "card", kind: "current-thought", text, revision: 1 });

function alignInput(owner: { id: string; name: string } | null, missing: { name: string }[] = []): AlignInput {
  return {
    purpose: { goal: "배포 범위 확정", nonGoals: null, successCriteria: null },
    agenda: { id: "agd_1", question: "다국어를 포함하는가?", context: null },
    owner,
    participants: [
      { id: "par_1", name: "김민준", roleLabel: "PM", statements: [st("card_1", "par_1", "포함해야 합니다")] },
      { id: "par_2", name: "이지수", roleLabel: "개발", statements: [st("card_2", "par_2", "제외해야 합니다")] },
    ],
    missing,
  };
}

test("align: agreed인데 참석자가 1명이면 버린다", async () => {
  const t = new Scripted([{
    alignments: [{
      bucket: "agreed", category: "priority", summary: "한 사람만 낸 답",
      participantIds: ["par_1"], citationIds: ["card_1"], route: null, inform: null,
    }],
    coverageNote: null,
  }]);
  const r = await runAlign(t, SETTING, alignInput({ id: "par_1", name: "김민준" }));
  assert.deepEqual(r.output, [], "한 사람 답은 합의가 아니다");
  assert.ok(r.dropped > 0);
});

test("align: share인데 inform이 불완전하면 decide로 강등한다", async () => {
  const t = new Scripted([{
    alignments: [{
      bucket: "share", category: "constraint", summary: "일정을 모른다",
      participantIds: ["par_1", "par_2"], citationIds: ["card_1", "card_2"],
      route: "inform", inform: { fromId: "par_1", toIds: [], what: "글로벌 팀 일정" },
    }],
    coverageNote: null,
  }]);
  const r = await runAlign(t, SETTING, alignInput({ id: "par_1", name: "김민준" }));
  assert.equal(r.output[0].bucket, "decide");
  assert.equal(r.output[0].inform, null);
});

test("align: 없는 근거 id는 버리고, 남은 근거가 없으면 항목을 버린다", async () => {
  const t = new Scripted([{
    alignments: [
      { bucket: "decide", category: "priority", summary: "일정 대 품질", participantIds: ["par_1", "par_2"], citationIds: ["card_1", "card_없음"], route: "decide", inform: null },
      { bucket: "decide", category: "priority", summary: "근거가 전부 없는 항목", participantIds: ["par_1"], citationIds: ["card_X"], route: "decide", inform: null },
    ],
    coverageNote: null,
  }]);
  const r = await runAlign(t, SETTING, alignInput({ id: "par_1", name: "김민준" }));
  assert.equal(r.output.length, 1);
  assert.deepEqual(r.output[0].citations.map((c) => c.id), ["card_1"]);
});

test("align: 결정권자가 없으면 코드가 owner 항목을 직접 만든다", async () => {
  const t = new Scripted([{ alignments: [], coverageNote: null }]);
  const r = await runAlign(t, SETTING, alignInput(null));
  assert.equal(r.output.length, 1);
  assert.equal(r.output[0].category, "owner");
  assert.equal(r.output[0].bucket, "decide");
  assert.deepEqual(r.output[0].participantIds, ["par_1", "par_2"]);
});

test("align: 결정권자가 있는데 owner 항목이 나오면 버린다", async () => {
  const t = new Scripted([{
    alignments: [{
      bucket: "decide", category: "owner", summary: "결정권자가 없다",
      participantIds: ["par_1", "par_2"], citationIds: ["card_1", "card_2"], route: "decide", inform: null,
    }],
    coverageNote: null,
  }]);
  const r = await runAlign(t, SETTING, alignInput({ id: "par_1", name: "김민준" }));
  assert.deepEqual(r.output, []);
});

test("align: 미제출자가 있으면 coverageNote를 note로 올리고, 없으면 null", async () => {
  const withMissing = new Scripted([{ alignments: [], coverageNote: "1명이 제출하지 않아 2명 답변만 정렬했다" }]);
  const a = await runAlign(withMissing, SETTING, alignInput(null, [{ name: "박수민" }]));
  assert.match(a.note ?? "", /1명이 제출하지 않아/);

  const noMissing = new Scripted([{ alignments: [], coverageNote: "있으면 안 되는 문장" }]);
  const b = await runAlign(noMissing, SETTING, alignInput(null));
  assert.equal(b.note, null, "전원 제출이면 note는 비운다");
});

test("align: 같은 bucket·같은 요지는 한 번만 남긴다", async () => {
  const t = new Scripted([{
    alignments: [
      { bucket: "decide", category: "priority", summary: "일정 대 품질", participantIds: ["par_1", "par_2"], citationIds: ["card_1", "card_2"], route: "decide", inform: null },
      { bucket: "decide", category: "priority", summary: "일정   대  품질", participantIds: ["par_1", "par_2"], citationIds: ["card_1", "card_2"], route: "decide", inform: null },
    ],
    coverageNote: null,
  }]);
  const r = await runAlign(t, SETTING, alignInput({ id: "par_1", name: "김민준" }));
  assert.equal(r.output.length, 1);
});

test("align: question 카드(blocker)는 decision-need로 매핑하고, 극성 충돌 agreed는 decide로 승격한다", async () => {
  const snapshot: SharedSnapshot = {
    purpose: { goal: "출시", nonGoals: null, successCriteria: null },
    agenda: [{ id: "agd_1", question: "다국어를 포함하는가?", context: null, ownerId: "par_1" }],
    participants: [
      { id: "par_1", name: "김민준", roleLabel: "PM" },
      { id: "par_2", name: "이지수", roleLabel: "개발" },
    ],
    cards: [
      { id: "card_thought", participantId: "par_1", agendaId: "agd_1", kind: "assumption", text: "포함해야 합니다", revision: 1 },
      { id: "card_blocker", participantId: "par_1", agendaId: "agd_1", kind: "question", text: "번역 일정 확정이 필요합니다", revision: 1 },
      { id: "card_neg", participantId: "par_2", agendaId: "agd_1", kind: "constraint", text: "이번 배포에서는 제외해야 합니다", revision: 1 },
    ],
    cases: [],
    answers: [],
    rejectedParaphrases: [],
    divergences: [],
  };
  const built = buildAlignInput(snapshot, "agd_1");
  const p1Stmts = built.participants.find((p) => p.id === "par_1")!.statements;
  assert.equal(p1Stmts.find((s) => s.id === "card_thought")?.kind, "current-thought");
  assert.equal(p1Stmts.find((s) => s.id === "card_blocker")?.kind, "decision-need");

  const t = new Scripted([{
    alignments: [{
      bucket: "agreed", category: "priority", summary: "다국어 범위에 합의함",
      participantIds: ["par_1", "par_2"], citationIds: ["card_thought", "card_neg"],
      route: null, inform: null,
    }],
    coverageNote: null,
  }]);
  const r = await runAlign(t, SETTING, built);
  assert.equal(r.output.length, 1);
  assert.equal(r.output[0].bucket, "decide", "긍정/부정 충돌은 agreed로 남지 않고 decide로 승격되어야 한다");
  assert.equal(r.output[0].route, "decide");
});
