// 요금제·처리량 계량·실행 전 예상·참석자 한도·묶음 올리기·폴더 자동 제외. 명세: docs/spec/architecture.md "제한", product.md "요금제"
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { getMeetingView } from "@/server/view";
import { get, insert, list } from "@/server/repo";
import { getPlanId, setPlan, setStageSettings } from "@/server/settings";
import { meetingChars, monthChars } from "@/server/usage";
import { createAiRunner, estimateRun, promptChars, buildInput } from "@/ai/jobs";
import { AiOutputError, type AiCallRequest, type AiTransport } from "@/ai/transport";
import { DomainError, type ErrorCode } from "@/domain/errors";
import { PLANS, extraParticipants, judgeUsage, modelUsageWeight, monthRange, overageKRW, participantLimitMessage, weightedChars } from "@/domain/plan";
import { chatExportToText } from "@/server/chat-export";
import { batches, decodeUtf8, intake, pathExcludeReason, type IntakeEntry } from "@/ui/workspace/stance/intake";
import type { Actor, Ctx } from "@/server/context";
import type { CreateMeetingInput } from "@/domain/commands";

const INPUT: CreateMeetingInput = {
  title: "처리량 회의", scheduledAt: null, goal: "목표", nonGoals: "", successCriteria: null,
  organizer: { name: "가람", roleLabel: "PM" },
  participants: [{ name: "나래", roleLabel: "디자인" }, { name: "다솜", roleLabel: "백엔드" }],
  agenda: [{ question: "무엇을 하나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
};

function assertDomainError(fn: () => unknown, code: ErrorCode, message?: RegExp) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof DomainError, `DomainError가 아님: ${String(error)}`);
    assert.equal(error.code, code, error.message);
    if (message) assert.match(error.message, message);
    return true;
  });
}

class Failing implements AiTransport {
  calls: AiCallRequest[] = [];
  async callStructured(req: AiCallRequest): Promise<never> {
    this.calls.push(req);
    throw new AiOutputError("JSON 아님");
  }
}

function setup(plan: "free" | "team" = "team") {
  const transport = new Failing();
  let ref: Ctx | null = null;
  const ctx = makeTestCtx({ ai: createAiRunner({ getCtx: () => ref!, transport }) });
  ref = ctx;
  setPlan(ctx.db, plan);
  const created = createMeeting(ctx, INPUT);
  const [org, design] = created.participants.map((p) => resolveActor(ctx, p.token));
  return { ctx, transport, created, org, design };
}

const send = (ctx: Ctx, actor: Actor, body: Record<string, unknown>) => dispatch(ctx, actor, parseCommand(body)).result as Record<string, unknown>;
const addArtifact = (ctx: Ctx, actor: Actor, name: string, content: string) => send(ctx, actor, { type: "add-artifact", name, kind: "doc", content }).artifactId as string;

// ── 순수 계산 ──────────────────────────────────────────

test("plan: 초과 요금은 1만 자 단위 올림, free는 0원", () => {
  assert.equal(overageKRW(PLANS.team, 1_000_000), 0);
  assert.equal(overageKRW(PLANS.team, 1_000_001), 300);
  assert.equal(overageKRW(PLANS.team, 1_020_000), 600);
  assert.equal(overageKRW(PLANS.free, 5_000_000), 0);
  assert.deepEqual(extraParticipants(PLANS.team, 7), { extra: 2, feeKRW: 10_000 });
  assert.equal(participantLimitMessage(PLANS.team, 30), null);
  assert.equal(participantLimitMessage(PLANS.free, 3), null);
  assert.match(participantLimitMessage(PLANS.free, 4) ?? "", /3명/);
});

test("plan: 판정 — 회의당 한도는 둘 다 invalid, 월 한도는 free만 rate_limited, team은 초과 요금 표시", () => {
  const team = judgeUsage(PLANS.team, { runChars: 20_000, meetingChars: 0, monthChars: 990_000 });
  assert.equal(team.blocked, null);
  assert.equal(team.overageKRW, 300);
  assert.equal(team.monthRemainingAfter, 0);
  assert.equal(judgeUsage(PLANS.team, { runChars: 1, meetingChars: 500_000, monthChars: 0 }).blocked?.code, "invalid");
  const free = judgeUsage(PLANS.free, { runChars: 20_000, meetingChars: 0, monthChars: 90_000 }, (over) => `${over}자를 빼세요`);
  assert.equal(free.blocked?.code, "rate_limited");
  assert.match(free.blocked?.message ?? "", /10000자를 빼세요/);
  assert.equal(judgeUsage(PLANS.free, { runChars: 10_000, meetingChars: 0, monthChars: 90_000 }).blocked, null);
});

test("plan: 달은 서울 달력 월", () => {
  assert.deepEqual(monthRange("2026-11-30T15:30:00.000Z"), { start: "2026-11-30T15:00:00.000Z", end: "2026-12-31T15:00:00.000Z", label: "2026-12" });
  assert.equal(monthRange("2026-11-30T14:59:59.000Z").label, "2026-11");
});

// ── 설정 ───────────────────────────────────────────────

test("설정: 요금제 기본은 team, free로 바꾸고 모르는 값은 거부", () => {
  const ctx = makeTestCtx();
  assert.equal(getPlanId(ctx.db), "team");
  setPlan(ctx.db, "free");
  assert.equal(getPlanId(ctx.db), "free");
  assertDomainError(() => setPlan(ctx.db, "pro"), "invalid");
  assert.equal(getPlanId(ctx.db), "free");
});

// ── 참석자 한도 ────────────────────────────────────────

test("참석자: free는 3명을 넘기면 거부, team은 넣고 추가 요금을 뷰에 보인다", () => {
  const free = setup("free");
  assertDomainError(() => send(free.ctx, free.org, { type: "add-participant", name: "라온", roleLabel: "QA" }), "invalid", /3명/);
  assertDomainError(() => createMeeting(free.ctx, { ...INPUT, participants: [...INPUT.participants, { name: "라온", roleLabel: "QA" }] }), "invalid", /3명/);

  const team = setup("team");
  for (const name of ["라온", "마루", "바다"]) send(team.ctx, team.org, { type: "add-participant", name, roleLabel: "QA" });
  const plan = getMeetingView(team.ctx, team.org).plan;
  assert.equal(plan.participants, 6);
  assert.equal(plan.extraParticipants, 1);
  assert.equal(plan.extraParticipantFeeKRW, 5_000);
});

// ── 처리량 계량 ────────────────────────────────────────

test("계량: 실행을 만들 때 예상 처리량을 적고, 실행 뒤 실제로 보낸 입력(재시도 포함)으로 고친다", async () => {
  const { ctx, transport, design } = setup();
  const artifactId = addArtifact(ctx, design, "memo.md", "결제는 한 번만\n재시도는 세 번");
  const si = buildInput(ctx.db, design.meetingId, design.participantId, { stage: "extract", artifactIds: [artifactId] });
  const chars = promptChars(si);
  const estimate = estimateRun(ctx, design, { stage: "extract", artifactIds: [artifactId] });
  assert.equal(estimate.runChars, chars);
  assert.equal(estimate.blocked, null);

  const { runId } = send(ctx, design, { type: "run-extraction", artifactIds: [artifactId] }) as { runId: string };
  assert.equal(get(ctx.db, "aiRuns", { id: runId })!.inputChars, chars, "대기 중에는 예상값");
  assert.equal(meetingChars(ctx.db, design.meetingId), chars);
  await ctx.ai.drain();
  const done = get(ctx.db, "aiRuns", { id: runId })!;
  assert.equal(done.status, "failed");
  assert.equal(transport.calls.length, 2);
  const sent = transport.calls.reduce((n, c) => n + c.system.length + c.user.length, 0);
  assert.equal(done.inputChars, sent, "재시도까지 실제로 보낸 글자 수");
  assert.ok(sent > 2 * chars - 1);
  assert.equal(monthChars(ctx.db, ctx.now()), sent);
  assert.equal(getMeetingView(ctx, design).plan.meetingChars, sent);
});

test("계량: 회의당 한도를 넘으면 invalid로 막고 뺄 작업물을 알린다, 예상에도 같은 문장", () => {
  const { ctx, design } = setup("team");
  insert(ctx.db, "aiRuns", {
    id: "run_old", meetingId: design.meetingId, stage: "extract", targetId: null, model: "m", effort: "low", status: "succeeded", error: null,
    actorId: design.participantId, privateTo: design.participantId, inputHash: "h", request: {}, staleInput: false, created: 0, dropped: 0, skipped: 0,
    inputChars: PLANS.team.perMeetingChars - 10, usage: null, startedAt: ctx.now(), finishedAt: ctx.now(),
  });
  const artifactId = addArtifact(ctx, design, "big.md", "가".repeat(500));
  const estimate = estimateRun(ctx, design, { stage: "extract", artifactIds: [artifactId] });
  assert.equal(estimate.blocked?.code, "invalid");
  assert.match(estimate.blocked?.message ?? "", /big\.md/);
  assertDomainError(() => send(ctx, design, { type: "run-extraction", artifactIds: [artifactId] }), "invalid", /회의의 AI 처리량 한도.*big\.md/);
  assert.equal(list(ctx.db, "aiRuns", { meetingId: design.meetingId }).length, 1, "실행을 만들지 않는다");
});

test("계량: free는 월 처리량을 넘기면 rate_limited, team은 넘겨도 실행하고 초과 요금을 계산한다", () => {
  for (const plan of ["free", "team"] as const) {
    const { ctx, design } = setup(plan);
    // 다른 회의에서 이번 달 한도 가까이 썼다(서버 전체 집계).
    insert(ctx.db, "aiRuns", {
      id: "run_other", meetingId: "mtg_other", stage: "cases", targetId: null, model: "m", effort: "low", status: "succeeded", error: null,
      actorId: "par_x", privateTo: null, inputHash: "h", request: {}, staleInput: false, created: 0, dropped: 0, skipped: 0,
      inputChars: PLANS[plan].monthlyChars - 5, usage: null, startedAt: ctx.now(), finishedAt: ctx.now(),
    });
    const artifactId = addArtifact(ctx, design, "memo.md", "한 줄");
    if (plan === "free") {
      assertDomainError(() => send(ctx, design, { type: "run-extraction", artifactIds: [artifactId] }), "rate_limited", /이번 달 AI 처리량/);
    } else {
      const estimate = estimateRun(ctx, design, { stage: "extract", artifactIds: [artifactId] });
      assert.equal(estimate.blocked, null);
      assert.ok(estimate.overageKRW >= 300);
      ctx.ai = { start() {}, async drain() {} };
      assert.ok(send(ctx, design, { type: "run-extraction", artifactIds: [artifactId] }).runId);
    }
  }
});

test("예상: 권한이 없으면 실행과 같이 거부한다", () => {
  const { ctx, design, created } = setup();
  const agendaId = list(ctx.db, "agenda", { meetingId: created.meetingId })[0].id;
  assertDomainError(() => estimateRun(ctx, design, { stage: "cases", agendaId }), "forbidden");
});

// ── 묶음 올리기 ────────────────────────────────────────

test("add-artifacts: 여러 개를 한 번에 올리고 같은 이름·내용은 건너뛴다", () => {
  const { ctx, design } = setup();
  addArtifact(ctx, design, "a.md", "가");
  const r = send(ctx, design, { type: "add-artifacts", items: [{ name: "a.md", kind: "doc", content: "가" }, { name: "b.ts", kind: "code", content: "const b = 1;" }] });
  assert.equal((r.artifactIds as string[]).length, 1);
  assert.deepEqual(r.skipped, ["a.md"]);
  assert.equal(list(ctx.db, "artifacts", { participantId: design.participantId }).length, 2);
});

test("add-artifacts: 하나라도 거부되면 묶음 전체를 올리지 않고 그 파일 이름을 알린다", () => {
  const { ctx, design } = setup();
  assertDomainError(() => send(ctx, design, { type: "add-artifacts", items: [{ name: "ok.md", kind: "doc", content: "가" }, { name: ".env", kind: "config", content: "A=1" }] }), "invalid", /^\.env: /);
  assert.equal(list(ctx.db, "artifacts", { participantId: design.participantId }).length, 0);
});

// ── AI 대화 JSON ───────────────────────────────────────

test("chat-export: role·content 목록과 {messages}를 읽고, 일반 JSON은 null", () => {
  assert.equal(chatExportToText(JSON.stringify([{ role: "user", content: "안녕" }, { role: "assistant", content: [{ type: "text", text: "네" }] }])), "user: 안녕\n\nassistant: 네");
  assert.equal(chatExportToText(JSON.stringify({ title: "t", messages: [{ role: "user", content: "q" }] })), "# t\n\nuser: q");
  assert.equal(chatExportToText(JSON.stringify({ a: 1 })), null);
  assert.equal(chatExportToText("not json"), null);
});

// ── 폴더·ZIP 자동 제외 ─────────────────────────────────

const enc = (s: string) => new TextEncoder().encode(s);
const entry = (path: string, content: string | Uint8Array): IntakeEntry => {
  const bytes = typeof content === "string" ? enc(content) : content;
  return { path, size: bytes.length, read: async () => bytes };
};

test("intake: 제외 폴더·잠금 파일·민감 이름·바이너리·UTF-8 아님·중복을 이유와 함께 뺀다", async () => {
  const team = { formats: PLANS.team.formats as never, label: "팀", fileMaxBytes: PLANS.team.fileMaxBytes };
  const r = await intake([
    entry("proj/src/a.ts", "export const a = 1;"),
    entry("proj/node_modules/x/index.js", "x"),
    entry("proj/.git/HEAD", "ref"),
    entry("proj/package-lock.json", "{}"),
    entry("proj/.env.local", "A=1"),
    entry("proj/logo.png", new Uint8Array([137, 80, 78, 71])),
    entry("proj/LICENSE", "MIT"),
    entry("proj/blob", new Uint8Array([0xff, 0xfe, 0x00, 0x01])),
    entry("proj/copy.ts", "export const a = 1;"),
    entry("proj/old.md", "이미 올림"),
  ], team, new Set([await sha("이미 올림")]), async () => "변환");
  assert.deepEqual(r.accepted.map((a) => a.name), ["proj/src/a.ts", "proj/LICENSE"]);
  const why = Object.fromEntries(r.excluded.map((e) => [e.path, e.reason]));
  assert.match(why["proj/node_modules/x/index.js"], /node_modules/);
  assert.match(why["proj/.git/HEAD"], /\.git/);
  assert.match(why["proj/package-lock.json"], /잠금/);
  assert.match(why["proj/.env.local"], /비밀/);
  assert.match(why["proj/logo.png"], /바이너리/);
  assert.match(why["proj/blob"], /UTF-8/);
  assert.match(why["proj/copy.ts"], /중복\(proj\/src\/a\.ts\)/);
  assert.match(why["proj/old.md"], /이미 올린/);
});

test("intake: free는 DOCX·PDF를 빼고, 파일 크기 한도를 넘으면 뺀다", async () => {
  const free = { formats: PLANS.free.formats as never, label: "무료", fileMaxBytes: 10 };
  assert.match(pathExcludeReason("a.docx", free) ?? "", /무료 요금제/);
  const r = await intake([entry("big.txt", "x".repeat(11))], free, new Set(), async () => "");
  assert.match(r.excluded[0].reason, /크기/);
  assert.equal(decodeUtf8(enc("한글")), "한글");
  assert.equal(decodeUtf8(new Uint8Array([0x61, 0x00])), null);
});

test("intake: 남은 자리는 중복·실패·제외 파일이 아닌 가져온 자료로 센다", async () => {
  const team = { formats: PLANS.team.formats as never, label: "팀", fileMaxBytes: PLANS.team.fileMaxBytes };
  let overflowReads = 0;
  const r = await intake([
    entry("중복.md", "이미 올림"),
    entry("이미지.png", "image"),
    entry("비어있음.txt", "   "),
    entry("변환실패.pdf", "broken"),
    entry("새자료.md", "추가할 자료"),
    { path: "자리없음.md", size: 3, read: async () => { overflowReads++; return enc("x"); } },
  ], team, new Set([await sha("이미 올림")]), async () => { throw new Error("변환 실패"); }, { maxAccepted: 1 });
  assert.deepEqual(r.accepted.map(a => a.name), ["새자료.md"]);
  assert.equal(r.excluded.length, 5);
  assert.match(r.excluded.find(f => f.path === "중복.md")!.reason, /이미 올린/);
  assert.match(r.excluded.find(f => f.path === "자리없음.md")!.reason, /추가할 수 있는 자료 수/);
  assert.equal(overflowReads, 0, "남은 자리를 채운 뒤에는 원문을 더 읽지 않는다");
});

test("intake: 남은 자리가 없으면 파일을 읽거나 변환하지 않는다", async () => {
  const team = { formats: PLANS.team.formats as never, label: "팀", fileMaxBytes: PLANS.team.fileMaxBytes };
  let reads = 0;
  const r = await intake([
    { path: "파일.md", size: 1, read: async () => { reads++; return enc("x"); } },
    entry("문서.pdf", "pdf"),
  ], team, new Set(), async () => { reads++; return "변환"; }, { maxAccepted: 0 });
  assert.equal(reads, 0);
  assert.deepEqual(r.accepted, []);
  assert.equal(r.excluded.length, 2);
});

test("batches: 200개·2.5MB 단위로 나눈다", () => {
  const items = Array.from({ length: 450 }, () => ({ bytes: 10 }));
  assert.deepEqual(batches(items).map((b) => b.length), [200, 200, 50]);
  const big = [{ bytes: 2_000_000 }, { bytes: 1_000_000 }, { bytes: 3_000_000 }];
  assert.deepEqual(batches(big).map((b) => b.length), [1, 1, 1]);
});

test("모델별 가중치: claude-opus-5-5는 2.0x, claude-sonnet-5-5는 1.0x로 처리량을 계량한다", () => {
  assert.equal(modelUsageWeight("claude-sonnet-5-5"), 1.0);
  assert.equal(modelUsageWeight("claude-opus-5-5"), 2.0);
  assert.equal(weightedChars(1_500, "claude-sonnet-5-5"), 1_500);
  assert.equal(weightedChars(1_500, "claude-opus-5-5"), 3_000);

  const { ctx, design } = setup("free");
  ctx.ai = { start() {}, async drain() {} };
  const artifactId = addArtifact(ctx, design, "spec.md", "가".repeat(300));
  const raw = promptChars(buildInput(ctx.db, design.meetingId, design.participantId, { stage: "extract", artifactIds: [artifactId] }));
  const sonnetEst = estimateRun(ctx, design, { stage: "extract", artifactIds: [artifactId] });
  assert.equal(sonnetEst.runChars, raw);

  setStageSettings(ctx.db, [{ stage: "extract", model: "claude-opus-5-5", effort: "high" }]);
  const opusEst = estimateRun(ctx, design, { stage: "extract", artifactIds: [artifactId] });
  assert.equal(opusEst.runChars, raw * 2);

  const { runId } = send(ctx, design, { type: "run-extraction", artifactIds: [artifactId] }) as { runId: string };
  assert.equal(get(ctx.db, "aiRuns", { id: runId })!.inputChars, raw, "DB에는 원시 전송 글자 수를 기록");
  assert.equal(meetingChars(ctx.db, design.meetingId), raw * 2, "회의 집계는 Opus 2배 가중치를 반영");
  assert.equal(monthChars(ctx.db, ctx.now()), raw * 2, "월간 집계도 Opus 2배 가중치를 반영");
});

async function sha(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", enc(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
