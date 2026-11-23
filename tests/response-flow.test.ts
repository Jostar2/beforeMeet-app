import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, SCHEMA_VERSION } from "@/server/db";
import { FixtureTransport } from "@/ai/transport";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { get, list, update } from "@/server/repo";
import { getMeetingView } from "@/server/view";
import { buildInput, createAiRunner, loadSharedSnapshot } from "@/ai/jobs";
import { intake, type IntakeEntry } from "@/ui/workspace/stance/intake";
import { PLANS } from "@/domain/plan";
import type { Actor } from "@/server/context";

function setup(path?: string) {
  const ctx = makeTestCtx();
  if (path) { ctx.db.close(); ctx.db = openDb(path); }
  const meeting = createMeeting(ctx, { title: "안건별 준비", scheduledAt: null, goal: "출시 범위 결정", nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "개발" }],
    agenda: [
      { question: "결제를 포함할까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
      { question: "다국어를 포함할까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
    ],
  });
  const [organizer, developer] = meeting.participants.map((p) => resolveActor(ctx, p.token));
  const agenda = list(ctx.db, "agenda", { meetingId: meeting.meetingId }, "position");
  const run = (actor: Actor, command: Record<string, unknown>) => dispatch(ctx, actor, parseCommand(command));
  return { ctx, organizer, developer, agenda, run, meetingId: meeting.meetingId };
}

test("안건별 제출: 첫 안건 뒤에도 남은 답변을 작성하고, 모두 제출해야 남의 입장이 열린다", () => {
  const { ctx, developer, agenda, run } = setup();
  try {
    run(developer, { type: "save-response", agendaId: agenda[0].id, thought: "결제 안정화가 먼저입니다", blocker: null, expectedRevision: null });
    run(developer, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null });
    const partial = getMeetingView(ctx, developer);
    assert.equal(partial.me.submitted, false);
    assert.equal(partial.myResponses[0].state, "submitted");
    assert.equal(partial.sharedCardsHidden, true);
    run(developer, { type: "save-response", agendaId: agenda[1].id, thought: "다국어는 다음 배포로 미룹니다", blocker: null, expectedRevision: null });
    run(developer, { type: "submit-response", agendaId: agenda[1].id, expectedRevision: 1, expectedSummaryRevision: null });
    const complete = getMeetingView(ctx, developer);
    assert.equal(complete.me.submitted, true);
    assert.equal(complete.myResponses.filter((r) => r.state === "submitted").length, 2);
    assert.equal(complete.myCards.filter((c) => c.status === "shared").length, 2);
    assert.throws(() => run(developer, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null }), /이미 제출/);
    assert.equal(list(ctx.db, "cards").length, 2, "중복 제출은 공유 카드를 늘리지 않는다");
  } finally { ctx.db.close(); }
});

test("답변 정렬: 제출한 답변·확인한 요약만 근거로 연결되고 초안·붙여넣기 원문은 새지 않는다", () => {
  const { ctx, organizer, developer, agenda, run, meetingId } = setup();
  try {
    run(developer, { type: "save-response", agendaId: agenda[0].id, thought: "공유할 답변", blocker: "공유할 결정 요청", expectedRevision: null });
    run(developer, { type: "save-response", agendaId: agenda[1].id, thought: "PRIVATE_OTHER_AGENDA_DRAFT", blocker: null, expectedRevision: null });
    const response = get(ctx.db, "responses", { agendaId: agenda[0].id, participantId: developer.participantId })!;
    run(developer, { type: "update-summary", responseId: response.id, text: "본인이 확인해 공유할 요약", expectedRevision: 0 });
    run(developer, { type: "add-paste", agendaId: agenda[0].id, label: "개인 자료", content: "PRIVATE_PASTE_ORIGINAL" });
    assert.equal(loadSharedSnapshot(ctx.db, meetingId).cards.length, 0, "제출 전에는 공유 AI 입력에 없다");
    run(developer, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: 1 });
    const align = buildInput(ctx.db, meetingId, organizer.participantId, { stage: "align", agendaId: agenda[0].id });
    assert.equal(align.stage, "align");
    if (align.stage !== "align") return;
    const statements = align.input.participants.find((p) => p.id === developer.participantId)!.statements;
    assert.deepEqual(statements.map((s) => s.text), ["공유할 답변", "공유할 결정 요청", "본인이 확인해 공유할 요약"]);
    for (const statement of statements) assert.ok(get(ctx.db, "cards", { id: statement.id }), "인용 가능한 실제 카드여야 한다");
    const serial = JSON.stringify(align);
    assert.equal(serial.includes("PRIVATE_PASTE_ORIGINAL"), false);
    assert.equal(serial.includes("PRIVATE_OTHER_AGENDA_DRAFT"), false);
    assert.equal(JSON.stringify(getMeetingView(ctx, organizer)).includes("PRIVATE_"), false);
    assert.equal(list(ctx.db, "pastes")[0].content, null);
    assert.throws(() => run(developer, { type: "update-summary", responseId: response.id, text: "제출 후 바꿈", expectedRevision: 1 }), /이미 제출/);
  } finally { ctx.db.close(); }
});

test("대화 JSON 업로드: 구조로 판별해 변환하고 설정 JSON은 원문을 유지한다", async () => {
  const entry = (path: string, content: string): IntakeEntry => ({ path, size: new TextEncoder().encode(content).length, read: async () => new TextEncoder().encode(content) });
  const calls: string[] = [];
  const team = { formats: [...PLANS.team.formats], label: "팀", fileMaxBytes: PLANS.team.fileMaxBytes };
  const result = await intake([
    entry("export.json", JSON.stringify({ messages: [{ role: "user", content: "공유할 맥락" }] })),
    entry("settings.json", '{"theme":"light"}'),
  ], team, new Set(), async (e) => { calls.push(e.path); return "user: 공유할 맥락"; });
  assert.deepEqual(calls, ["export.json"]);
  assert.equal(result.accepted[0].content, "user: 공유할 맥락");
  assert.equal(result.accepted[0].kind, "ai-chat");
  assert.equal(result.accepted[1].content, '{"theme":"light"}');
  assert.equal(result.accepted[1].kind, "config");
});

test("공유 확인은 답변·요약 revision에 묶이고, 표시하지 않은 요약은 공유하지 않는다", () => {
  const { ctx, developer, agenda, run } = setup();
  try {
    run(developer, { type: "save-response", agendaId: agenda[0].id, thought: "확인한 답변", blocker: null, expectedRevision: null });
    const response = get(ctx.db, "responses", { agendaId: agenda[0].id, participantId: developer.participantId })!;
    run(developer, { type: "update-summary", responseId: response.id, text: "확인한 압축문", expectedRevision: 0 });
    run(developer, { type: "update-summary", responseId: response.id, text: "다른 탭에서 바꾼 미확인 압축문", expectedRevision: 1 });
    assert.throws(() => run(developer, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: 1 }), /압축문이 바뀌었/);
    assert.equal(list(ctx.db, "cards").length, 0);
    run(developer, { type: "save-response", agendaId: agenda[0].id, thought: "다른 탭에서 바꾼 답변", blocker: null, expectedRevision: 1 });
    assert.throws(() => run(developer, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null }), /답변이 바뀌었/);
    run(developer, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 2, expectedSummaryRevision: null });
    assert.deepEqual(list(ctx.db, "cards").map((c) => c.text), ["다른 탭에서 바꾼 답변"]);
    assert.equal(get(ctx.db, "summaries", { responseId: response.id })!.confirmedAt, null);
  } finally { ctx.db.close(); }
});

test("v6 마이그레이션: 제출한 답변만 연결하고 미완료 열람 게이트를 복구하며 중복 카드가 없다", () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-response-migration-"));
  const path = join(dir, "meeting.sqlite");
  const { ctx, developer, organizer, agenda, run, meetingId } = setup(path);
  try {
    run(developer, { type: "save-response", agendaId: agenda[0].id, thought: "과거 제출 답변", blocker: "과거 제출 질문", expectedRevision: null });
    run(developer, { type: "save-response", agendaId: agenda[1].id, thought: "PRIVATE_DRAFT", blocker: null, expectedRevision: null });
    const response = get(ctx.db, "responses", { agendaId: agenda[0].id, participantId: developer.participantId })!;
    run(developer, { type: "update-summary", responseId: response.id, text: "PRIVATE_UNCONFIRMED_SUMMARY", expectedRevision: 0 });
    update(ctx.db, "responses", { id: response.id }, { state: "submitted", submittedAt: ctx.now() });
    update(ctx.db, "submissions", { participantId: developer.participantId }, { submittedAt: ctx.now() });
    // v6 실행 중 이미 새 제출 경로를 거친 행도 마이그레이션으로 두 배가 되면 안 된다.
    run(organizer, { type: "save-response", agendaId: agenda[0].id, thought: "신규 제출 답변", blocker: null, expectedRevision: null });
    run(organizer, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null });
    ctx.db.exec("PRAGMA user_version = 6");
    ctx.db.close();
    ctx.db = openDb(path);
    assert.equal((ctx.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, SCHEMA_VERSION);
    assert.deepEqual(list(ctx.db, "cards").map((c) => c.text).sort(), ["과거 제출 답변", "과거 제출 질문", "신규 제출 답변"].sort());
    assert.equal(getMeetingView(ctx, developer).me.submitted, false);
    const input = JSON.stringify(buildInput(ctx.db, meetingId, organizer.participantId, { stage: "align", agendaId: agenda[0].id }));
    assert.equal(input.includes("PRIVATE_"), false);
    ctx.db.close();
    ctx.db = openDb(path);
    assert.equal(list(ctx.db, "cards").length, 3);
  } finally { ctx.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("압축 실행: 자료를 정상으로 읽고 실행 중 제출하면 늦게 온 요약을 저장하지 않는다", async () => {
  const { ctx, developer, agenda, run } = setup();
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { entered = resolve; });
  ctx.ai = createAiRunner({ getCtx: () => ctx, transport: {
    async callStructured(req) {
      assert.ok(req.user.includes("압축할 개인 원문"));
      entered();
      await gate;
      return { output: { summary: "늦게 도착한 미확인 압축문", keyPoints: [], droppedReasons: [] }, usage: null, model: req.model };
    },
  } });
  try {
    run(developer, { type: "save-response", agendaId: agenda[0].id, thought: "공유할 답변", blocker: null, expectedRevision: null });
    run(developer, { type: "add-paste", agendaId: agenda[0].id, label: "개인 메모", content: "압축할 개인 원문" });
    run(developer, { type: "run-compress", agendaId: agenda[0].id });
    await started;
    run(developer, { type: "submit-response", agendaId: agenda[0].id, expectedRevision: 1, expectedSummaryRevision: null });
    release();
    await ctx.ai.drain();
    assert.equal(list(ctx.db, "summaries").length, 0);
    assert.deepEqual(list(ctx.db, "cards").map((c) => c.text), ["공유할 답변"]);
    assert.equal(list(ctx.db, "aiRuns")[0].skipped, 1);
    assert.throws(() => run(developer, { type: "run-compress", agendaId: agenda[0].id }), /제출 전/);
  } finally { release(); await ctx.ai.drain(); ctx.db.close(); }
});

test("직접 답변 → 고정 AI 정렬 → 근거 수정 → 다시 정렬은 유효한 카드 revision만 인용한다", async () => {
  const { ctx, developer, organizer, agenda, run } = setup();
  ctx.ai = createAiRunner({ getCtx: () => ctx, transport: new FixtureTransport(join(process.cwd(), "e2e/fixtures/ai")) });
  try {
    for (const actor of [organizer, developer]) for (const a of agenda) {
      run(actor, { type: "save-response", agendaId: a.id, thought: `${actor.participantId}의 ${a.question} 답변`, blocker: null, expectedRevision: null });
      run(actor, { type: "submit-response", agendaId: a.id, expectedRevision: 1, expectedSummaryRevision: null });
    }
    run(organizer, { type: "run-align", agendaId: agenda[0].id });
    await ctx.ai.drain();
    assert.equal(list(ctx.db, "aiRuns")[0].status, "succeeded");
    const first = list(ctx.db, "alignments")[0];
    assert.equal(first.status, "proposed");
    assert.equal(first.citations.length, 2);
    for (const ref of first.citations) {
      assert.equal(ref.type, "card");
      assert.equal(get(ctx.db, "cards", { id: ref.id })!.revision, ref.revision);
    }
    const card = list(ctx.db, "cards", { participantId: developer.participantId, agendaId: agenda[0].id })[0];
    run(developer, { type: "update-card", cardId: card.id, kind: card.kind, text: "우선순위가 바뀐 공유 카드", expectedRevision: 1 });
    assert.equal(get(ctx.db, "alignments", { id: first.id })!.evidenceChanged, true);
    assert.throws(() => run(organizer, { type: "accept-alignment", alignmentId: first.id }), /근거가 바뀌/);
    run(organizer, { type: "run-align", agendaId: agenda[0].id });
    await ctx.ai.drain();
    const active = list(ctx.db, "alignments").filter((a) => a.status !== "dismissed");
    assert.equal(active.length, 1, "다시 정렬해도 현재 항목은 중복되지 않는다");
    assert.ok(active[0].citations.some((r) => r.id === card.id && r.revision === 2));
    run(organizer, { type: "accept-alignment", alignmentId: active[0].id });
    assert.ok(JSON.stringify(getMeetingView(ctx, organizer).brief.draft).includes(active[0].summary));
    run(developer, { type: "withdraw-card", cardId: card.id });
    assert.equal(get(ctx.db, "alignments", { id: active[0].id })!.evidenceChanged, true);
    assert.equal(JSON.stringify(getMeetingView(ctx, organizer).brief.draft).includes(active[0].summary), false, "철회한 근거의 수락 항목은 새 브리프 초안에서 빠진다");
  } finally { await ctx.ai.drain(); ctx.db.close(); }
});

test("정렬 제출자 집계: 카드 경로로 일괄 제출(submit-stance)한 참석자도 그 안건에 공유 카드가 있으면 제출자로 센다", async () => {
  const ctx = makeTestCtx();
  ctx.ai = createAiRunner({ getCtx: () => ctx, transport: new FixtureTransport(join(process.cwd(), "e2e/fixtures/ai")) });
  try {
    const meeting = createMeeting(ctx, { title: "섞인 준비", scheduledAt: null, goal: "출시 범위 결정", nonGoals: null, successCriteria: null,
      organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "개발" }, { name: "다솜", roleLabel: "디자인" }],
      agenda: [
        { question: "결제를 포함할까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
        { question: "다국어를 포함할까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
      ],
    });
    const [organizer, developer, designer] = meeting.participants.map((p) => resolveActor(ctx, p.token));
    const agenda = list(ctx.db, "agenda", { meetingId: meeting.meetingId }, "position");
    const run = (actor: Actor, command: Record<string, unknown>) => dispatch(ctx, actor, parseCommand(command));
    // 여는 사람은 직접 답변, 나머지 둘은 카드 경로(첫 안건에만 카드)로 일괄 제출한다.
    for (const a of agenda) {
      run(organizer, { type: "save-response", agendaId: a.id, thought: `가람의 ${a.question} 답변`, blocker: null, expectedRevision: null });
      run(organizer, { type: "submit-response", agendaId: a.id, expectedRevision: 1, expectedSummaryRevision: null });
    }
    for (const [actor, text] of [[developer, "결제는 서버 검증 뒤에 넣는다"], [designer, "결제 화면은 다음 배포로 미룬다"]] as const) {
      run(actor, { type: "create-card", agendaId: null, kind: "goal", text: "출시 범위를 정한다" });
      run(actor, { type: "create-card", agendaId: agenda[0].id, kind: "constraint", text });
      run(actor, { type: "submit-stance" });
    }
    assert.equal(list(ctx.db, "responses", { agendaId: agenda[0].id, state: "submitted" }).length, 1, "카드 경로는 responses를 만들지 않는다");

    // 첫 안건: 정렬 입력에 카드 경로 두 사람의 공유 카드가 들어가므로 3명 전원 제출(full)로 실행한다.
    const input = buildInput(ctx.db, meeting.meetingId, organizer.participantId, { stage: "align", agendaId: agenda[0].id });
    assert.equal(input.stage, "align");
    if (input.stage !== "align") return;
    assert.deepEqual(input.input.participants.map((p) => p.statements.map((s) => s.text)), [
      ["가람의 결제를 포함할까요? 답변"], ["결제는 서버 검증 뒤에 넣는다"], ["결제 화면은 다음 배포로 미룬다"],
    ]);
    assert.deepEqual(input.input.missing, []);
    run(organizer, { type: "run-align", agendaId: agenda[0].id });
    await ctx.ai.drain();
    const runRow = list(ctx.db, "aiRuns", { stage: "align" })[0];
    assert.equal(runRow.status, "succeeded", runRow.error ?? "");
    const aligned = list(ctx.db, "alignments", { agendaId: agenda[0].id });
    assert.equal(aligned.length, 1);
    assert.equal(aligned[0].confidence, "normal");
    assert.equal(aligned[0].note, null, "전원 제출이면 참여율 안내를 붙이지 않는다");

    // 둘째 안건: 카드 경로 두 사람은 이 안건에 카드가 없어 정렬 입력에 없다. 제출자는 여는 사람 1명이라 강제로도 돌지 않는다.
    assert.throws(() => run(organizer, { type: "run-align", agendaId: agenda[1].id, force: true }), /1명뿐/);
  } finally { await ctx.ai.drain(); ctx.db.close(); }
});
