// 흐름 전체 통합 테스트(docs/spec/harness.md "명령 통합"). 담당: C0.
// 첫 테스트: :memory: DB + createMeeting + dispatch + getMeetingView로 등록 → 추출 → 제출 → 바꿔 말하기 → 사례 → 답 → 공개
// → 비교 → 분류 → 브리프 → 게시 → 이의 → 결정 → 판례 → 후속 작업 → 근거 변경 → 다른 회의에서 대체까지 한 번에 돈다.
// 매 단계에서 모든 참석자의 뷰 JSON에 남의 작업물 내용·후보 문장·근거 인용(사람마다 고유 표식)이 없는지 문자열로 검사한다.
// 두 번째 테스트: 같은 흐름의 축약판을 route handler(Request 직접 호출)로 돈다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { makeTestCtx } from "./helpers";
import { createMeeting, type CreatedMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { getMeetingView } from "@/server/view";
import { resolveActor } from "@/server/auth";
import { getPrecedent, listPrecedents } from "@/server/casebook";
import { get, list } from "@/server/repo";
import type { Actor, Ctx } from "@/server/context";
import { createAiRunner } from "@/ai/jobs";
import { FixtureTransport, type AiCallRequest, type AiCallResult, type AiTransport } from "@/ai/transport";
import type { CompareInput } from "@/ai/stages/compare";
import { precedentToMarkdown } from "@/domain/precedent";
import { refKey } from "@/domain/ids";
import { DomainError } from "@/domain/errors";
import type { Command, CreateMeetingInput } from "@/domain/commands";
import type { MeetingView } from "@/domain/view-types";

const FIXTURE_DIR = resolve("e2e/fixtures/ai");

// ── 사람과 표식 ────────────────────────────────────────────

const ROLES = ["PM", "디자인", "백엔드", "인프라"] as const;
type Role = (typeof ROLES)[number];
const TAG: Record<Role, string> = { PM: "PM", 디자인: "DS", 백엔드: "BE", 인프라: "IF" };
/** 사람마다 고유한 표식. 어떤 표식도 다른 표식의 앞부분이 되지 않게 이름을 고른다. */
const mk = (r: Role, what: string) => `MK-${TAG[r]}-${what}`;

const artifactLines = (r: Role) => [
  `# ${r} 작업 메모`,
  `${mk(r, "ARTBODY")} 결제 응답은 10초까지 기다린다.`,
  `${mk(r, "ARTQUOTE")} 넘으면 사용자에게 상태를 알린다.`,
  `${mk(r, "ARTTAIL")} 재시도는 같은 키로 한다.`,
];
const artifactName = (r: Role) => `${mk(r, "ARTNAME")}.md`;

const cand = (r: Role) => ({
  keep: `${mk(r, "KEEP")} 결제 응답이 늦으면 ${r} 기준으로 먼저 알려야 한다.`,
  edit: `${mk(r, "EDIT")} AI가 뽑은 ${r}의 제약 문장.`,
  reword: `${mk(r, "REWORD")} ${r} 담당자가 고쳐 쓴 제약 문장.`,
  drop: `${mk(r, "DROP")} 입장이 아닌 설명 문장.`,
  defer: `${mk(r, "DEFER")} 재시도 간격에 대한 ${r}의 전제.`,
  noAgenda: `${mk(r, "NOAG")} 재시도 횟수는 누가 정하나?`,
  goal: `${mk(r, "GOAL")} ${r}가 이해한 회의 목적.`,
});
// ── 누출 검사 ──────────────────────────────────────────────
// hidden: 소유자만 보는 것(작업물 내용·이름, 근거 인용, 공유되지 않은 후보 문장). 소유자 뷰에는 반드시 있다.
// shared: 카드·바꿔 말하기처럼 소유자가 제출하고 보는 사람도 제출했을 때만 남에게 보이는 것.
// answers: 공개된 사례이고 보는 사람이 제출했을 때만 남에게 보이는 답.

interface Ledger {
  hidden: Record<Role, string[]>;
  /** 제출하면 서버가 지우는 원문 표식. 제출 뒤에는 소유자 뷰에도 없다(파기). */
  purged: Record<Role, string[]>;
  shared: Record<Role, string[]>;
  answers: { owner: Role; caseId: string; markers: string[] }[];
}

const newLedger = (): Ledger => ({
  hidden: { PM: [], 디자인: [], 백엔드: [], 인프라: [] },
  purged: { PM: [], 디자인: [], 백엔드: [], 인프라: [] },
  shared: { PM: [], 디자인: [], 백엔드: [], 인프라: [] },
  answers: [],
});

/** 남의 hidden 표식은 절대 없어야 하고, 보여야 할 것은 있어야 한다(검사가 헛돌지 않게 대조군). */
function assertViewJson(
  json: string,
  viewer: Role,
  ledger: Ledger,
  state: { submitted: (r: Role) => boolean; revealed: (caseId: string) => boolean },
  stage: string,
): void {
  for (const owner of ROLES) {
    const mine = owner === viewer;
    for (const m of ledger.hidden[owner]) {
      if (mine) assert.ok(json.includes(m), `[${stage}] ${viewer}의 뷰에 자기 ${m}이 없다(대조군)`);
      else assert.ok(!json.includes(m), `[${stage}] ${viewer}의 뷰에 ${owner}의 ${m}이 나왔다`);
    }
    for (const m of ledger.shared[owner]) {
      const visible = mine || (state.submitted(owner) && state.submitted(viewer));
      if (visible) assert.ok(json.includes(m), `[${stage}] ${viewer}의 뷰에 ${m}이 없다(대조군)`);
      else assert.ok(!json.includes(m), `[${stage}] ${viewer}의 뷰에 제출 전 ${owner}의 ${m}이 나왔다`);
    }
  }
  // 원문 파기: 제출 전에는 소유자만 보고, 제출 뒤에는 소유자에게도 남지 않는다.
  for (const owner of ROLES) {
    for (const m of ledger.purged[owner]) {
      if (owner === viewer && !state.submitted(viewer)) assert.ok(json.includes(m), `[${stage}] ${viewer}의 뷰에 자기 ${m}이 없다(대조군)`);
      else assert.ok(!json.includes(m), `[${stage}] ${viewer}의 뷰에 ${owner}의 원문 ${m}이 남았다`);
    }
  }
  for (const a of ledger.answers) {
    const visible = a.owner === viewer ? state.submitted(viewer) : state.revealed(a.caseId) && state.submitted(viewer);
    for (const m of a.markers) {
      if (visible) assert.ok(json.includes(m), `[${stage}] ${viewer}의 뷰에 답 ${m}이 없다(대조군)`);
      else assert.ok(!json.includes(m), `[${stage}] ${viewer}의 뷰에 공개 전 ${a.owner}의 답 ${m}이 나왔다`);
    }
  }
}

/** 구조로도 확인: 남의 작업물·후보·비공개 실행·이벤트가 배열에 없다. */
function assertViewShape(view: MeetingView, stage: string): void {
  const me = view.me.participantId;
  const who = `[${stage}] ${view.me.roleLabel}`;
  assert.ok(view.artifacts.every((a) => a.participantId === me), `${who}: 남의 작업물`);
  assert.ok(view.candidates.every((c) => c.participantId === me), `${who}: 남의 후보`);
  assert.ok(view.myCards.every((c) => c.participantId === me), `${who}: myCards에 남의 카드`);
  assert.ok(view.sharedCards.every((c) => c.status === "shared" && c.participantId !== me), `${who}: sharedCards에 shared 아닌 카드`);
  assert.ok(view.runs.every((r) => r.privateTo === null || r.privateTo === me), `${who}: 남의 비공개 실행`);
  assert.ok(view.timeline.every((e) => e.privateTo === null || e.privateTo === me), `${who}: 남의 비공개 이벤트`);
  assert.ok(Object.values(view.refIndex).every((rv) => ["card", "answer", "paraphrase"].includes(rv.ref.type)), `${who}: 원문을 가리키는 인용`);
  if (!view.me.submitted) {
    assert.deepEqual(view.sharedCards, [], `${who}: 제출 전인데 남의 카드`);
    assert.equal(view.sharedCardsHidden, true);
    assert.deepEqual(view.cases, [], `${who}: 제출 전인데 사례`);
    assert.deepEqual(view.divergences, [], `${who}: 제출 전인데 갈린 지점`);
    assert.equal(view.brief.published, null, `${who}: 제출 전인데 브리프`);
    assert.deepEqual(view.decisions, [], `${who}: 제출 전인데 결정`);
    assert.ok(view.paraphrases.every((p) => p.authorId === me), `${who}: 제출 전인데 남의 바꿔 말하기`);
  }
  assert.ok(view.participants.every((p) => !("link" in p)), `${who}: 뷰에 참석자 링크`);
  if (!view.me.isOrganizer) {
    assert.ok(view.cases.every((c) => c.status !== "draft" && c.predicted === null), `${who}: 초안 사례·예측 답`);
    assert.ok(view.divergences.every((d) => d.status === "accepted"), `${who}: 수락 전 갈린 지점`);
    assert.equal(view.brief.draft, null, `${who}: 브리프 초안`);
  }
  for (const c of view.cases) {
    if (c.status !== "revealed") assert.equal(c.answers, null, `${who}: 공개 전 답 목록`);
    if (c.myAnswer) assert.equal(c.myAnswer.participantId, me, `${who}: myAnswer가 남의 답`);
  }
}

/** ctx 기준 제출·공개 상태. */
function dbState(ctx: Ctx, pidOf: (r: Role) => string) {
  return {
    submitted: (r: Role) => Boolean(get(ctx.db, "submissions", { participantId: pidOf(r) })?.submittedAt),
    revealed: (caseId: string) => get(ctx.db, "cases", { id: caseId })?.status === "revealed",
  };
}
// ── 결정적 transport ───────────────────────────────────────
// extract만 사람마다 고유한 후보 문장을 직접 만든다(고정 응답 파일은 모두 같은 문장이라 누출 검사에 못 쓴다).
// 나머지 단계(cases, compare, decision-draft)는 실제 고정 응답 파일(FixtureTransport, e2e/fixtures/ai)을 그대로 쓴다.

interface ExtractCallInput {
  agenda: { id: string }[];
  me: { participantId: string; roleLabel: string };
  artifacts: { id: string }[];
}

class FlowTransport implements AiTransport {
  calls: AiCallRequest[] = [];
  /** 역할 → 작업물 id. 남의 작업물을 근거로 고른 출력이 버려지는지 보려고 쓴다. */
  artifactOf = new Map<Role, string>();
  private readonly fixture = new FixtureTransport(FIXTURE_DIR);

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    this.calls.push(req);
    if (req.schemaName !== "extract") return this.fixture.callStructured(req);
    const input = req.input as ExtractCallInput;
    const role = input.me.roleLabel as Role;
    const own = input.artifacts[0].id;
    const other = this.artifactOf.get(ROLES[(ROLES.indexOf(role) + 1) % ROLES.length]) ?? "art_none";
    const [a1, a2] = input.agenda.map((a) => a.id);
    const c = cand(role);
    return {
      model: req.model,
      usage: { inputTokens: 10, outputTokens: 5, costUsd: null },
      output: {
        candidates: [
          // 3번 줄 인용 + 남의 작업물 근거(버려야 함)
          { agendaId: a1, kind: "requirement", text: c.keep, evidence: [{ artifactId: own, startLine: 3, endLine: 3 }, { artifactId: other, startLine: 2, endLine: 2 }], needsConfirmation: false },
          { agendaId: a1, kind: "constraint", text: c.edit, evidence: [{ artifactId: own, startLine: 2, endLine: 2 }], needsConfirmation: false },
          { agendaId: a1, kind: "assumption", text: c.drop, evidence: [{ artifactId: own, startLine: 4, endLine: 4 }], needsConfirmation: false },
          { agendaId: a2, kind: "assumption", text: c.defer, evidence: [{ artifactId: own, startLine: 3, endLine: 4 }], needsConfirmation: false },
          // 원문 밖 줄 범위(버려야 함) → 근거 0개라 확인 필요
          { agendaId: null, kind: "question", text: c.noAgenda, evidence: [{ artifactId: own, startLine: 50, endLine: 60 }], needsConfirmation: false },
        ],
      },
    };
  }
}

// ── 공용 도구 ──────────────────────────────────────────────

const MEETING_1: CreateMeetingInput = {
  title: "[합성] 결제 실패 처리 사전 조율",
  scheduledAt: "2026-11-20T10:00:00+09:00",
  goal: "결제 중 네트워크가 끊겼을 때의 동작을 출시 전에 하나로 맞춘다.",
  nonGoals: null,
  successCriteria: null,
  organizer: { name: "가람", roleLabel: "PM" },
  participants: [{ name: "나래", roleLabel: "디자인" }, { name: "다온", roleLabel: "백엔드" }, { name: "라온", roleLabel: "인프라" }],
  agenda: [
    { question: "결제 응답이 10초 안에 오지 않으면 무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" },
    { question: "재시도는 몇 번, 어떤 간격으로 하나?", context: null, ownerIndex: null, reversibility: "one-way" },
  ],
};

function actorsOf(created: CreatedMeeting): Record<Role, Actor> {
  const out = {} as Record<Role, Actor>;
  for (const p of created.participants) out[p.roleLabel as Role] = { participantId: p.participantId, meetingId: created.meetingId, isOrganizer: p.isOrganizer };
  return out;
}

/** 실제 route처럼 zod 검증을 거친 뒤 dispatch한다. */
function run(ctx: Ctx, who: Actor, body: Record<string, unknown>): Record<string, unknown> {
  return (dispatch(ctx, who, parseCommand(body as Command)).result ?? {}) as Record<string, unknown>;
}

function rejects(fn: () => unknown, code: string, message?: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof DomainError, `DomainError가 아님: ${String(e)}`);
    assert.equal(e.code, code, `코드 ${e.code}: ${e.message}`);
    if (message) assert.match(e.message, message);
    return true;
  });
}

const resolveCand = (candidateId: string, action: "include" | "exclude" | "defer", over: Record<string, unknown> = {}) =>
  ({ type: "resolve-candidate", candidateId, action, text: null, kind: null, agendaId: null, ...over });
const triage = (divergenceId: string, action: string, over: Record<string, unknown> = {}) =>
  ({ type: "triage-divergence", divergenceId, action, category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null, ...over });
const saveDecision = (agendaId: string, over: Record<string, unknown>) => ({
  type: "save-decision", agendaId, decisionId: null, expectedRevision: null, divergenceIds: [], statement: "", rationale: "",
  dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null, ...over,
});
/** 공유 단계 AI 입력에 들어가면 안 되는 표식(작업물·인용·공유되지 않은 후보 문장). */
const PRIVATE_KINDS = ["ARTBODY", "ARTQUOTE", "ARTTAIL", "ARTNAME", "EDIT", "DROP", "DEFER"];
function assertSharedAiInputClean(transport: FlowTransport, stage: string): void {
  const shared = transport.calls.filter((c) => c.schemaName !== "extract");
  assert.ok(shared.length > 0, `[${stage}] 공유 단계 호출이 없다`);
  for (const call of shared) {
    const sent = JSON.stringify({ system: call.system, user: call.user, input: call.input });
    for (const r of ROLES) for (const k of PRIVATE_KINDS) {
      assert.ok(!sent.includes(mk(r, k)), `[${stage}] ${call.schemaName} 입력에 ${mk(r, k)}`);
    }
  }
}

// ── 1. 명령 통합: 흐름 전체 ────────────────────────────────

test("흐름 전체(dispatch): 등록부터 판례 대체까지, 매 단계 모든 참석자 뷰에 남의 원문·후보·인용이 없다", async () => {
  const transport = new FlowTransport();
  let ctxRef: Ctx | null = null;
  const ctx = makeTestCtx({ ai: createAiRunner({ getCtx: () => ctxRef!, transport }) });
  ctxRef = ctx;

  // ── 회의 생성 ──
  const created = createMeeting(ctx, MEETING_1);
  const A = actorsOf(created);
  const pidOf = (r: Role) => A[r].participantId;
  const ledger = newLedger();
  const view = (r: Role) => getMeetingView(ctx, A[r]);
  /** 모든 참석자의 뷰를 검사하고 돌려준다. */
  const snap = (stage: string): Record<Role, MeetingView> => {
    const out = {} as Record<Role, MeetingView>;
    for (const r of ROLES) {
      const v = view(r);
      assertViewShape(v, stage);
      assertViewJson(JSON.stringify(v), r, ledger, dbState(ctx, pidOf), stage);
      out[r] = v;
    }
    return out;
  };
  const [a1, a2] = list(ctx.db, "agenda", { meetingId: created.meetingId }, "position").map((a) => a.id);
  assert.equal(created.participants.length, 4);
  assert.equal(created.participants.filter((p) => p.isOrganizer).length, 1);
  assert.equal(get(ctx.db, "agenda", { id: a1 })?.ownerId, pidOf("PM"));
  assert.equal(get(ctx.db, "agenda", { id: a2 })?.ownerId, null);
  let v = snap("회의 생성");
  assert.equal(v.PM.readiness.phase, "setup");
  assert.ok(v.PM.todos.some((t) => t.kind === "assign-owner" && t.targetId === a2), "결정권자 없는 안건 지정 할 일");
  // 링크는 회의 생성 응답에서만 받는다. 여는 사람의 뷰에도 남의 링크가 없다.
  for (const p of created.participants) {
    assert.equal(resolveActor(ctx, p.token).participantId, p.participantId, "발급 응답의 토큰으로 들어간다");
    for (const r of ROLES) assert.ok(!JSON.stringify(v[r]).includes(p.token), `${r}의 뷰에 ${p.roleLabel}의 링크`);
  }

  // ── 작업물 ──
  const artOf = {} as Record<Role, string>;
  for (const r of ROLES) {
    const { artifactId } = run(ctx, A[r], { type: "add-artifact", name: artifactName(r), kind: "doc", content: artifactLines(r).join("\n") });
    artOf[r] = artifactId as string;
    transport.artifactOf.set(r, artOf[r]);
    ledger.hidden[r].push(mk(r, "ARTNAME"), mk(r, "ARTBODY"), mk(r, "ARTQUOTE"), mk(r, "ARTTAIL"));
  }
  // 같은 이름·같은 내용은 이미 올린 것을 돌려준다. 이름이 같아도 내용이 다르면 별도 작업물이다.
  run(ctx, A.PM, { type: "add-artifact", name: artifactName("PM"), kind: "doc", content: artifactLines("PM").join("\n") });
  rejects(() => run(ctx, A.PM, { type: "add-artifact", name: ".env.local", kind: "config", content: "A=1" }), "invalid");
  rejects(() => run(ctx, A.디자인, { type: "run-extraction", artifactIds: [artOf.PM] }), "not_found");
  rejects(() => run(ctx, A.디자인, { type: "remove-artifact", artifactId: artOf.PM }), "not_found");
  snap("작업물 추가");

  // ── 추출(AI, 본인 작업물만) ──
  for (const r of ROLES) {
    const { runId } = run(ctx, A[r], { type: "run-extraction", artifactIds: [artOf[r]] });
    await ctx.ai.drain();
    const done = get(ctx.db, "aiRuns", { id: runId as string })!;
    assert.equal(done.status, "succeeded", done.error ?? "");
    assert.equal(done.privateTo, pidOf(r));
    assert.equal(done.created, 5);
    assert.equal(done.dropped, 2, "남의 작업물 근거 1 + 원문 밖 줄 범위 1");
    const c = cand(r);
    ledger.hidden[r].push(c.keep, c.edit, c.drop, c.defer, c.noAgenda);
  }
  for (const call of transport.calls.filter((x) => x.schemaName === "extract")) {
    const role = (call.input as ExtractCallInput).me.roleLabel as Role;
    const sent = JSON.stringify(call);
    for (const other of ROLES.filter((x) => x !== role)) assert.ok(!sent.includes(mk(other, "ART")), `${role}의 추출 입력에 ${other}의 작업물`);
    assert.ok(sent.includes(mk(role, "ARTBODY")), "본인 작업물은 들어간다");
  }
  v = snap("추출");
  {
    const keep = v.PM.candidates.find((x) => x.text === cand("PM").keep)!;
    assert.deepEqual(keep.evidence, [{ artifactId: artOf.PM, startLine: 3, endLine: 3, quote: artifactLines("PM")[2] }], "인용은 앱이 원문에서 자른다");
    const noAg = v.PM.candidates.find((x) => x.text === cand("PM").noAgenda)!;
    assert.deepEqual(noAg.evidence, []);
    assert.equal(noAg.needsConfirmation, true);
    assert.equal(noAg.agendaId, null);
    assert.ok(v.PM.candidates.every((x) => x.status === "pending"), "AI는 pending까지만 만든다");
    assert.ok(v.PM.todos.some((t) => t.kind === "review-candidates"));
  }
  // 같은 문장은 다시 만들지 않는다.
  {
    const { runId } = run(ctx, A.PM, { type: "run-extraction", artifactIds: [artOf.PM] });
    await ctx.ai.drain();
    assert.equal(get(ctx.db, "aiRuns", { id: runId as string })?.created, 0);
    assert.equal(list(ctx.db, "events", { targetId: runId as string, type: "ai.succeeded" })[0]?.payload.skipped, 5);
  }

  // ── 후보 포함·수정·제외·보류, 목적 카드 ──
  const cardOf = {} as Record<Role, { keep: string; reword: string; noAg: string; goal: string }>;
  const candId = (r: Role, text: string) => list(ctx.db, "candidates", { participantId: pidOf(r) }).find((x) => x.text === text)!.id;
  for (const r of ROLES) {
    const c = cand(r);
    rejects(() => run(ctx, A[r], { type: "submit-stance" }), "invalid", /확인하지 않은 입장 후보가 5개/);
    const keep = run(ctx, A[r], resolveCand(candId(r, c.keep), "include"));
    assert.equal(get(ctx.db, "cards", { id: keep.cardId as string })?.origin, "ai-verbatim");
    const reword = run(ctx, A[r], resolveCand(candId(r, c.edit), "include", { text: c.reword }));
    assert.equal(get(ctx.db, "cards", { id: reword.cardId as string })?.origin, "ai-edited");
    run(ctx, A[r], resolveCand(candId(r, c.drop), "exclude"));
    run(ctx, A[r], resolveCand(candId(r, c.defer), "defer"));
    rejects(() => run(ctx, A[r], resolveCand(candId(r, c.noAgenda), "include")), "invalid", /안건을 골라야/);
    const noAg = run(ctx, A[r], resolveCand(candId(r, c.noAgenda), "include", { agendaId: a2, kind: "question" }));
    rejects(() => run(ctx, A[r], resolveCand(candId(r, c.drop), "include")), "invalid", /이미 처리한/);
    rejects(() => run(ctx, A[r], { type: "submit-stance" }), "invalid", /목적 이해 카드/);
    rejects(() => run(ctx, A[r], { type: "create-card", agendaId: a1, kind: "goal", text: c.goal }), "invalid");
    const goal = run(ctx, A[r], { type: "create-card", agendaId: null, kind: "goal", text: c.goal });
    cardOf[r] = { keep: keep.cardId as string, reword: reword.cardId as string, noAg: noAg.cardId as string, goal: goal.cardId as string };
    assert.ok(list(ctx.db, "cards", { participantId: pidOf(r) }).every((x) => x.status === "draft"));
    // 카드가 된 후보 문장(그대로 포함한 것, 안건을 고른 것)은 제출 뒤 공유 대상이다. 수정 전 문장·제외·보류 문장은 계속 본인만.
    ledger.hidden[r] = ledger.hidden[r].filter((m) => m !== c.keep && m !== c.noAgenda);
    ledger.shared[r].push(c.keep, c.reword, c.noAgenda, c.goal);
  }
  rejects(() => run(ctx, A.디자인, resolveCand(candId("PM", cand("PM").defer), "include", { agendaId: a2 })), "not_found");
  snap("후보 처리, 목적 카드");
  // ── 제출(제출 전에는 남의 것을 못 본다, 여는 사람도) ──
  run(ctx, A.디자인, { type: "submit-stance" });
  v = snap("디자인 제출");
  assert.equal(v.PM.sharedCardsHidden, true, "여는 사람도 제출 전에는 남의 카드를 못 본다");
  assert.equal(v.디자인.sharedCards.length, 0, "남은 아직 draft");
  assert.equal(v.디자인.participants.find((p) => p.id === pidOf("디자인"))?.sharedCardCount, 4);
  assert.equal(v.PM.readiness.phase, "collecting");
  rejects(() => run(ctx, A.PM, { type: "paraphrase-card", cardId: cardOf.디자인.keep, cardRevision: 1, text: "제출 전 바꿔 말하기" }), "forbidden");
  rejects(() => run(ctx, A.디자인, { type: "paraphrase-card", cardId: cardOf.PM.keep, cardRevision: 1, text: "남의 draft" }), "not_found");
  run(ctx, A.PM, { type: "submit-stance" });
  v = snap("PM 제출");
  assert.deepEqual(v.PM.sharedCards.map((c) => c.participantId).sort(), Array(4).fill(pidOf("디자인")));
  run(ctx, A.백엔드, { type: "submit-stance" });
  run(ctx, A.인프라, { type: "submit-stance" });
  v = snap("전원 제출");
  assert.equal(v.PM.readiness.phase, "comparing");
  assert.equal(v.백엔드.sharedCards.length, 12);
  rejects(() => run(ctx, A.PM, { type: "submit-stance" }), "invalid", /이미/);

  // ── 바꿔 말하기 확인·거절 ──
  const paraDS = mk("디자인", "PARA");
  const paraBE = mk("백엔드", "PARA");
  rejects(() => run(ctx, A.PM, { type: "paraphrase-card", cardId: cardOf.PM.keep, cardRevision: 1, text: "내 카드" }), "invalid");
  rejects(() => run(ctx, A.디자인, { type: "paraphrase-card", cardId: cardOf.PM.keep, cardRevision: 2, text: "옛 revision" }), "conflict");
  const p1 = run(ctx, A.디자인, { type: "paraphrase-card", cardId: cardOf.PM.keep, cardRevision: 1, text: `${paraDS} PM은 늦으면 먼저 알리자는 뜻` }).paraphraseId as string;
  const p2 = run(ctx, A.백엔드, { type: "paraphrase-card", cardId: cardOf.디자인.keep, cardRevision: 1, text: `${paraBE} 디자인은 애니메이션을 원한다` }).paraphraseId as string;
  ledger.shared.디자인.push(paraDS);
  ledger.shared.백엔드.push(paraBE);
  v = snap("바꿔 말하기 작성");
  assert.ok(v.PM.todos.some((t) => t.kind === "respond-paraphrase" && t.targetId === p1));
  rejects(() => run(ctx, A.인프라, { type: "respond-paraphrase", paraphraseId: p1, verdict: "confirmed", reason: null }), "forbidden");
  rejects(() => run(ctx, A.디자인, { type: "respond-paraphrase", paraphraseId: p2, verdict: "rejected", reason: null }), "invalid", /사유/);
  run(ctx, A.PM, { type: "respond-paraphrase", paraphraseId: p1, verdict: "confirmed", reason: null });
  run(ctx, A.디자인, { type: "respond-paraphrase", paraphraseId: p2, verdict: "rejected", reason: "애니메이션이 아니라 대기 안내를 말했다" });
  rejects(() => run(ctx, A.PM, { type: "respond-paraphrase", paraphraseId: p1, verdict: "rejected", reason: "다시" }), "invalid");
  assert.equal(get(ctx.db, "paraphrases", { id: p1 })?.status, "confirmed");
  assert.equal(get(ctx.db, "paraphrases", { id: p2 })?.status, "rejected");
  assert.equal(list(ctx.db, "divergences", { meetingId: created.meetingId }).length, 0, "거절은 갈린 지점을 자동으로 만들지 않는다");
  snap("바꿔 말하기 응답");

  // ── 사례 생성(AI) → 초안 수정 → 열기 ──
  rejects(() => run(ctx, A.디자인, { type: "generate-cases", agendaId: a1 }), "forbidden");
  {
    const { runId } = run(ctx, A.PM, { type: "generate-cases", agendaId: a1 });
    await ctx.ai.drain();
    assert.equal(get(ctx.db, "aiRuns", { id: runId as string })?.status, "succeeded");
  }
  const [case1, case2] = list(ctx.db, "cases", { meetingId: created.meetingId }, "createdAt").map((c) => c.id).sort();
  assert.ok(case1 && case2);
  {
    const c1 = get(ctx.db, "cases", { id: case1 })!;
    const c2 = get(ctx.db, "cases", { id: case2 })!;
    assert.equal(c1.status, "draft");
    assert.equal(c1.discriminating, true);
    assert.equal(c2.discriminating, false, "distinctGroups 1 → 판별력 낮음");
    assert.deepEqual(c1.predicted.map((p) => p.participantId), [pidOf("PM"), pidOf("디자인")]);
    assert.deepEqual(c1.predicted.map((p) => p.cardIds[0]), [cardOf.PM.keep, cardOf.디자인.keep], "예상 답은 그 사람의 카드를 인용");
  }
  assertSharedAiInputClean(transport, "사례 생성");
  const draftScenario = mk("PM", "DRAFTCASE");
  rejects(() => run(ctx, A.디자인, { type: "update-case", caseId: case2, scenario: "x", question: "y", rationale: null, expectedRevision: 1 }), "forbidden");
  rejects(() => run(ctx, A.PM, { type: "update-case", caseId: case2, scenario: draftScenario, question: "범위를 줄여도 되나?", rationale: null, expectedRevision: 2 }), "conflict");
  run(ctx, A.PM, { type: "update-case", caseId: case2, scenario: `${draftScenario} 일정이 하루 밀린 상황`, question: "범위를 줄여도 되나?", rationale: "우선순위 차이", expectedRevision: 1 });
  v = snap("사례 초안");
  assert.equal(v.PM.cases.length, 2);
  assert.ok(v.PM.cases.every((c) => c.predicted !== null), "여는 사람은 예상 답을 본다");
  for (const r of ROLES.filter((x) => x !== "PM")) {
    assert.deepEqual(v[r].cases, [], `${r}: 초안 사례는 여는 사람만`);
    assert.ok(!JSON.stringify(v[r]).includes(draftScenario), `${r}: 초안 사례 문장`);
  }
  rejects(() => run(ctx, A.디자인, { type: "answer-case", caseId: case1, stance: "answer", answer: "x", reason: "y", cardIds: [] }), "invalid", /열리지 않은/);
  rejects(() => run(ctx, A.PM, { type: "open-case", caseId: case1, answerTargets: ["par_nobody"] }), "invalid");
  run(ctx, A.PM, { type: "open-case", caseId: case1, answerTargets: null });
  run(ctx, A.PM, { type: "open-case", caseId: case2, answerTargets: null });
  rejects(() => run(ctx, A.PM, { type: "update-case", caseId: case2, scenario: "x", question: "y", rationale: null, expectedRevision: 2 }), "invalid", /초안 사례만/);
  v = snap("사례 열기");
  for (const r of ROLES) {
    assert.equal(v[r].cases.length, 2);
    assert.deepEqual(v[r].cases[0].answerTargets, ROLES.map(pidOf), "기본 답 대상은 제출자 전원");
    assert.ok(JSON.stringify(v[r]).includes(draftScenario), `${r}: 열린 사례 문장은 모두 본다`);
    assert.ok(v[r].todos.filter((t) => t.kind === "answer-case").length === 2);
  }
  // ── 답(내 소관 아님 포함) → 자동 공개 ──
  const answer = (r: Role, caseId: string, n: string, over: Record<string, unknown> = {}) => {
    const body = { type: "answer-case", caseId, stance: "answer", answer: `${mk(r, `ANS${n}`)} ${r}의 답`, reason: `${mk(r, `WHY${n}`)} ${r}의 이유`, cardIds: [cardOf[r].keep], ...over };
    const out = run(ctx, A[r], body);
    const markers = [String(body.answer), String(body.reason)].filter((s) => s.startsWith("MK-"));
    ledger.answers = ledger.answers.filter((a) => !(a.owner === r && a.caseId === caseId));
    ledger.answers.push({ owner: r, caseId, markers });
    return out;
  };
  rejects(() => run(ctx, A.PM, { type: "answer-case", caseId: case1, stance: "answer", answer: "x", reason: "y", cardIds: [cardOf.디자인.keep] }), "invalid", /내가 공유한/);
  rejects(() => run(ctx, A.PM, { type: "answer-case", caseId: case1, stance: "answer", answer: "", reason: "", cardIds: [] }), "invalid", /답과 이유/);
  answer("PM", case1, "0");
  assert.equal(answer("PM", case1, "1").revision, 2, "공개 전에는 답을 고칠 수 있다");
  answer("디자인", case1, "1");
  answer("백엔드", case1, "1");
  v = snap("사례 1 답 3개");
  assert.equal(v.PM.cases.find((c) => c.id === case1)?.status, "open");
  assert.deepEqual(v.인프라.cases.find((c) => c.id === case1)?.answeredIds.sort(), [pidOf("PM"), pidOf("디자인"), pidOf("백엔드")].sort(), "누가 냈는지는 내용 없이 보인다");
  const last = answer("인프라", case1, "1", { stance: "not-mine", answer: "", cardIds: [] });
  assert.equal(last.revealed, true, "마지막 답이 들어오면 자동 공개");
  v = snap("사례 1 자동 공개");
  {
    const c = v.디자인.cases.find((x) => x.id === case1)!;
    assert.equal(c.status, "revealed");
    assert.deepEqual(c.missingAtReveal, []);
    assert.deepEqual(c.answers?.map((a) => a.participantId), ROLES.map(pidOf));
    assert.equal(c.answers?.find((a) => a.participantId === pidOf("인프라"))?.stance, "not-mine");
    assert.equal(list(ctx.db, "events", { targetId: case1, type: "case.revealed" })[0]?.actorId, null, "자동 공개는 시스템 이벤트");
  }
  rejects(() => answer("PM", case1, "9"), "invalid", /공개된 사례의 답은 고칠 수 없습니다/);
  for (const r of ROLES) answer(r, case2, "2");
  v = snap("사례 2 자동 공개");
  assert.ok(v.PM.cases.every((c) => c.status === "revealed"));

  // ── 비교(안건, 목적) ──
  rejects(() => run(ctx, A.디자인, { type: "run-comparison", agendaId: a1 }), "forbidden");
  rejects(() => run(ctx, A.PM, { type: "run-comparison", agendaId: a2 }), "invalid", /공개된 사례가 없어/);
  const compareRuns: string[] = [];
  for (const agendaId of [a1, null, a1]) {
    compareRuns.push(run(ctx, A.PM, { type: "run-comparison", agendaId }).runId as string);
    await ctx.ai.drain();
    const done = get(ctx.db, "aiRuns", { id: compareRuns.at(-1)! })!;
    assert.equal(done.status, "succeeded", done.error ?? "");
    assert.equal(done.dropped, 0, "고정 응답의 인용은 모두 입력 안에 있다");
  }
  assertSharedAiInputClean(transport, "비교");
  {
    const agendaCall = transport.calls.filter((c) => c.schemaName === "compare").map((c) => c.input as CompareInput).find((i) => i.scope === "agenda")!;
    assert.deepEqual(agendaCall.rejectedParaphrases.map((p) => p.id), [p2], "거절된 바꿔 말하기는 비교 입력이 된다");
    assert.deepEqual(agendaCall.cases.map((c) => c.id), [case1, case2], "공개된 사례만");
  }
  const divsOf = (runId: string) => list(ctx.db, "divergences", { aiRunId: runId }, "createdAt").sort((x, y) => x.id.localeCompare(y.id));
  const [c1, c2] = divsOf(compareRuns[0]);
  const [g1] = divsOf(compareRuns[1]);
  const [c3, c4] = divsOf(compareRuns[2]);
  assert.deepEqual([c1.category, c1.route, c2.category, c2.route, g1.category, g1.route], ["constraint", "inform", "priority", "decide", "goal", "clarify-goal"]);
  assert.ok([c1, c2, g1, c3, c4].every((d) => d.status === "candidate" && d.origin === "ai"), "AI는 candidate까지만");
  {
    const ans = (r: Role) => get(ctx.db, "answers", { caseId: case1, participantId: pidOf(r) })!;
    // 고정 응답 1번 후보: 첫 답(PM)과 세 번째 답(백엔드, 제출 순서)을 인용한다.
    assert.deepEqual(c1.citations, [{ type: "answer", id: ans("PM").id, revision: 2 }, { type: "answer", id: ans("백엔드").id, revision: 1 }]);
    assert.deepEqual(c1.inform, { fromId: pidOf("백엔드"), toIds: [pidOf("PM")], what: "[고정 응답] 이 제약의 내용과 한도를 공유합니다." });
    assert.deepEqual(c2.citations, [{ type: "card", id: cardOf.PM.keep, revision: 1 }, { type: "card", id: cardOf.디자인.keep, revision: 1 }]);
    assert.deepEqual(g1.citations, [{ type: "card", id: cardOf.PM.goal, revision: 1 }, { type: "card", id: cardOf.디자인.goal, revision: 1 }]);
    assert.equal(g1.agendaId, null);
  }
  v = snap("비교");
  assert.equal(v.PM.divergences.length, 5);
  assert.equal(v.PM.readiness.phase, "triage");
  assert.ok(v.PM.todos.some((t) => t.kind === "triage"));
  for (const r of ROLES.filter((x) => x !== "PM")) {
    assert.deepEqual(v[r].divergences, [], `${r}: 후보는 여는 사람만`);
    assert.ok(!JSON.stringify(v[r]).includes("[고정 응답] 정보를 다 알아도"), `${r}: 후보 요지`);
  }
  // ── 분류: 수락·기각·병합·보류·edit·되돌리기 ──
  rejects(() => run(ctx, A.디자인, triage(c1.id, "accept")), "forbidden");
  rejects(() => run(ctx, A.PM, triage(c1.id, "edit", { summary: "x" })), "invalid", /수락한 항목만/);
  run(ctx, A.PM, triage(c1.id, "accept"));
  run(ctx, A.PM, triage(c2.id, "accept"));
  run(ctx, A.PM, triage(c3.id, "merge", { mergeInto: c1.id }));
  rejects(() => run(ctx, A.PM, triage(c3.id, "merge", { mergeInto: c1.id })), "invalid");
  rejects(() => run(ctx, A.PM, triage(c4.id, "merge", { mergeInto: c4.id })), "invalid", /자기 자신/);
  run(ctx, A.PM, triage(c4.id, "snooze"));
  rejects(() => run(ctx, A.PM, triage(c4.id, "snooze")), "invalid");
  rejects(() => run(ctx, A.PM, triage(c4.id, "decline")), "invalid", /사유/);
  run(ctx, A.PM, triage(c4.id, "decline", { reason: "c2와 같은 내용" }));
  run(ctx, A.PM, triage(g1.id, "accept"));
  const informWhat = "결제사 응답은 최대 10초까지 기다린다는 제약";
  run(ctx, A.PM, triage(c1.id, "edit", { summary: "백엔드 대기 한도를 디자인이 모른다", inform: { fromId: pidOf("백엔드"), toIds: [pidOf("디자인"), pidOf("PM")], what: informWhat } }));
  run(ctx, A.PM, triage(c2.id, "reopen"));
  assert.equal(get(ctx.db, "divergences", { id: c2.id })?.status, "candidate");
  assert.equal(view("PM").readiness.phase, "triage", "되돌린 항목은 다시 분류함에");
  assert.equal(get(ctx.db, "cases", { id: case1 })?.outcome, "diverged", "c1이 아직 수락 상태라 diverged 유지");
  run(ctx, A.PM, triage(c2.id, "accept"));
  {
    const merged = get(ctx.db, "divergences", { id: c3.id })!;
    assert.equal(merged.status, "merged");
    assert.equal(merged.mergedInto, c1.id);
    const edited = get(ctx.db, "divergences", { id: c1.id })!;
    assert.equal(edited.status, "accepted", "edit는 상태를 바꾸지 않는다");
    assert.equal(edited.summary, "백엔드 대기 한도를 디자인이 모른다");
    assert.deepEqual(edited.inform?.toIds, [pidOf("디자인"), pidOf("PM")]);
    assert.equal(get(ctx.db, "divergences", { id: c4.id })?.declineReason, "c2와 같은 내용");
    assert.equal(get(ctx.db, "cases", { id: case1 })?.outcome, "diverged");
    assert.equal(get(ctx.db, "cases", { id: case2 })?.outcome, null, "c2의 사례는 case1뿐");
  }
  rejects(() => run(ctx, A.PM, { type: "mark-case", caseId: case1, outcome: "aligned" }), "invalid", /수락된 갈린 지점/);
  run(ctx, A.PM, { type: "mark-case", caseId: case2, outcome: "aligned" });
  v = snap("분류");
  assert.equal(v.PM.readiness.phase, "comparing", "후보가 다 처리되면 분류 단계를 벗어난다");
  for (const r of ROLES.filter((x) => x !== "PM")) {
    assert.deepEqual(v[r].divergences.map((d) => d.id).sort(), [c1.id, c2.id, g1.id].sort(), `${r}: 수락된 것만`);
  }

  // ── 브리프 초안(섹션별 항목) ──
  const draft = v.PM.brief.draft!;
  const keys = (s: keyof typeof draft.sections) => draft.sections[s].map((i) => i.key);
  assert.deepEqual(keys("goal"), ["goal"]);
  assert.equal(draft.sections.goal[0].title, "목적 이해 차이");
  assert.deepEqual(draft.sections.goal[0].divergenceIds, [g1.id]);
  assert.deepEqual(
    draft.sections.goal[0].refs.map((r) => r.id).sort(),
    ROLES.map((r) => cardOf[r].goal).sort(),
    "목적 이해 카드들을 나란히 인용",
  );
  assert.deepEqual(keys("owner"), [`owner:${a2}`], "결정권자 없는 안건");
  assert.equal(draft.sections.owner[0].ownerId, null);
  assert.deepEqual(keys("aligned"), [`aligned:${case2}`]);
  assert.deepEqual(draft.sections.aligned[0].refs.map((r) => r.type), ["answer", "answer", "answer", "answer"], "근거는 공개된 답");
  assert.deepEqual(keys("inform"), [`inform:${c1.id}`]);
  assert.equal(draft.sections.inform[0].body, `다온(백엔드) → 나래(디자인), 가람(PM): ${informWhat}`);
  assert.deepEqual(keys("decide"), [`decide:${a1}`]);
  assert.equal(draft.sections.decide[0].ownerId, pidOf("PM"));
  assert.equal(draft.sections.decide[0].reversibility, "two-way");
  assert.deepEqual(draft.sections.decide[0].divergenceIds, [c2.id]);
  assert.deepEqual(keys("pending"), [`pending:agenda:${a2}`], "비교하지 않은 안건");
  assert.deepEqual(keys("precedents"), []);
  assert.equal(draft.metrics.submitted, 4);
  assert.equal(draft.metrics.pendingCandidates, 0);
  assert.equal(draft.metrics.agendasWithoutOwner, 1);
  assert.deepEqual(draft.metrics.divergencesByCategory, { term: 0, constraint: 1, priority: 1, goal: 1, owner: 0 });
  for (const s of Object.values(draft.sections)) for (const item of s) for (const ref of item.refs) {
    assert.ok(v.PM.refIndex[refKey(ref)], `인용 ${refKey(ref)}이 해석되지 않는다`);
    assert.equal(v.PM.refIndex[refKey(ref)].stale, false);
  }
  assert.deepEqual(view("PM").brief.draft, draft, "같은 상태 → 같은 브리프");
  assert.ok(v.PM.todos.some((t) => t.kind === "publish-brief"));
  // ── 게시(inputHash 충돌 경로 포함) ──
  rejects(() => run(ctx, A.디자인, { type: "publish-brief", organizerNote: null, expectedInputHash: draft.inputHash }), "forbidden");
  // 여는 사람이 초안을 보는 사이 인프라가 보류했던 후보를 포함한다(제출 뒤라 바로 shared).
  const lateText = mk("인프라", "LATE");
  const late = run(ctx, A.인프라, resolveCand(candId("인프라", cand("인프라").defer), "include", { text: `${lateText} 재시도는 3번까지` }));
  assert.equal(get(ctx.db, "cards", { id: late.cardId as string })?.status, "shared");
  ledger.shared.인프라.push(lateText);
  rejects(() => run(ctx, A.PM, { type: "publish-brief", organizerNote: null, expectedInputHash: draft.inputHash }), "conflict", /그 사이 바뀌었습니다/);
  assert.equal(list(ctx.db, "briefs", { meetingId: created.meetingId }).length, 0);
  const fresh = view("PM").brief.draft!;
  assert.notEqual(fresh.inputHash, draft.inputHash);
  assert.equal(run(ctx, A.PM, { type: "publish-brief", organizerNote: "회의 첫 10분은 브리프를 읽습니다.", expectedInputHash: fresh.inputHash }).version, 1);
  v = snap("게시");
  assert.equal(v.PM.readiness.phase, "briefed");
  assert.equal(v.PM.brief.draftDiffersFromPublished, false);
  for (const r of ROLES) {
    const pub = v[r].brief.published!;
    assert.equal(pub.version, 1);
    assert.deepEqual(pub.content, fresh, "게시본은 게시 시점 초안 그대로");
    for (const s of Object.values(pub.content.sections)) for (const item of s) for (const ref of item.refs) {
      assert.ok(v[r].refIndex[refKey(ref)], `${r}: 게시본 인용 ${refKey(ref)}이 해석되지 않는다`);
    }
  }

  // ── 이의 걸기 → 승인 시도 막힘 → 이의 해결 ──
  rejects(() => run(ctx, A.백엔드, { type: "raise-concern", targetType: "brief-item", targetId: "decide:agd_nope", text: "x" }), "not_found");
  // 일반 참석자는 accepted가 아닌 항목을 볼 수 없어 없는 것과 같게 답한다. 여는 사람에게는 이유를 말한다.
  rejects(() => run(ctx, A.백엔드, { type: "raise-concern", targetType: "divergence", targetId: c4.id, text: "x" }), "not_found");
  rejects(() => run(ctx, A.PM, { type: "raise-concern", targetType: "divergence", targetId: c4.id, text: "x" }), "invalid", /수락된 갈린 지점에만/);
  const con1 = run(ctx, A.백엔드, { type: "raise-concern", targetType: "brief-item", targetId: `decide:${a1}`, text: "결제사 한도를 빠뜨렸다" }).concernId as string;
  // 결정에 연결된 갈린 지점(c2)에 건 이의가 승인을 막는다. AI 초안은 알림 항목(c1)을 연결하지 않으므로 c1에 건 이의는 이 결정을 막지 않는다.
  const con2 = run(ctx, A.인프라, { type: "raise-concern", targetType: "divergence", targetId: c2.id, text: "큐 대기 시간도 알려야 한다" }).concernId as string;
  rejects(() => run(ctx, A.디자인, { type: "resolve-concern", concernId: con1 }), "forbidden");
  rejects(() => run(ctx, A.디자인, { type: "dismiss-concern", concernId: con2, reason: "x" }), "forbidden");
  v = snap("이의");
  for (const r of ROLES) assert.equal(v[r].concerns.filter((c) => c.status === "open").length, 2);

  // ── 결정 초안(AI) ──
  rejects(() => run(ctx, A.PM, { type: "draft-decision", agendaId: a2 }), "invalid", /결정권자가 없는/);
  rejects(() => run(ctx, A.디자인, { type: "draft-decision", agendaId: a1 }), "forbidden");
  rejects(() => run(ctx, A.PM, saveDecision(a2, { statement: "x", rationale: "y" })), "invalid", /결정권자가 없는/);
  {
    const { runId } = run(ctx, A.PM, { type: "draft-decision", agendaId: a1 });
    await ctx.ai.drain();
    assert.equal(get(ctx.db, "aiRuns", { id: runId as string })?.status, "succeeded");
  }
  assertSharedAiInputClean(transport, "결정 초안");
  const decision = list(ctx.db, "decisions", { meetingId: created.meetingId })[0];
  assert.equal(decision.origin, "ai-draft");
  assert.equal(decision.status, "draft", "AI는 draft까지만");
  assert.deepEqual(decision.divergenceIds, [c2.id], "AI 초안은 내용 결정 항목(c2)만 받는다. 알림 항목(c1)은 결정 입력에 넣지 않는다");
  rejects(() => run(ctx, A.PM, { type: "draft-decision", agendaId: a1 }), "invalid", /이미 결정에 연결/);
  v = snap("결정 초안");
  assert.equal(v.PM.readiness.phase, "deciding");
  assert.ok(v.PM.todos.some((t) => t.kind === "approve-decision" && t.targetId === decision.id));

  rejects(() => run(ctx, A.PM, { type: "approve-decision", decisionId: decision.id, expectedRevision: 1 }), "invalid", /열린 이의가 2개/);
  run(ctx, A.백엔드, { type: "resolve-concern", concernId: con1 });
  rejects(() => run(ctx, A.PM, { type: "approve-decision", decisionId: decision.id, expectedRevision: 1 }), "invalid", /열린 이의가 1개/);
  rejects(() => run(ctx, A.PM, { type: "dismiss-concern", concernId: con2, reason: "" }), "invalid", /요청 형식/);
  run(ctx, A.PM, { type: "dismiss-concern", concernId: con2, reason: "큐 대기 시간은 다음 회의 안건으로 둔다" });
  rejects(() => run(ctx, A.인프라, { type: "resolve-concern", concernId: con2 }), "invalid", /열린 이의만/);
  assert.equal(get(ctx.db, "concerns", { id: con1 })?.status, "resolved");
  assert.equal(get(ctx.db, "concerns", { id: con2 })?.reason, "큐 대기 시간은 다음 회의 안건으로 둔다");

  // ── 수정 저장 → 승인 → 판례 BM-0001 ──
  const statement = "결제 응답이 10초를 넘으면 '확인 중' 화면을 보이고 결과를 다시 조회한다.";
  rejects(() => run(ctx, A.디자인, saveDecision(a1, { decisionId: decision.id, expectedRevision: 1, statement, rationale: "r" })), "forbidden");
  rejects(() => run(ctx, A.PM, saveDecision(a1, { decisionId: decision.id, expectedRevision: 2, statement, rationale: "r" })), "conflict");
  const saved = run(ctx, A.PM, saveDecision(a1, {
    decisionId: decision.id, expectedRevision: 1, divergenceIds: [c1.id, c2.id], statement,
    rationale: "이중 결제를 막으면서 사용자가 상태를 안다.", dissent: "디자인은 즉시 실패 화면을 원했다.",
    consequences: "디자인: 대기 화면 문구를 새로 쓴다.", confirmation: "출시 뒤 1주 이중 결제 0건", reviewAt: "2026-12-15", appliesWhen: "외부 결제사 응답 대기",
  }));
  assert.equal(saved.revision, 2);
  assert.equal(get(ctx.db, "decisions", { id: decision.id })?.origin, "ai-edited");
  rejects(() => run(ctx, A.디자인, { type: "add-action", decisionId: decision.id, assigneeId: pidOf("디자인"), text: "x" }), "forbidden");
  const actionText = "결제 대기 화면 문구를 결정대로 고친다";
  const actionId = run(ctx, A.PM, { type: "add-action", decisionId: decision.id, assigneeId: pidOf("디자인"), text: actionText }).actionId as string;
  rejects(() => run(ctx, A.디자인, { type: "approve-decision", decisionId: decision.id, expectedRevision: 2 }), "forbidden");
  rejects(() => run(ctx, A.PM, { type: "approve-decision", decisionId: decision.id, expectedRevision: 1 }), "conflict");
  const approved = run(ctx, A.PM, { type: "approve-decision", decisionId: decision.id, expectedRevision: 2 });
  assert.equal(approved.code, "BM-0001");
  const prc1 = approved.precedentId as string;
  {
    const d = get(ctx.db, "decisions", { id: decision.id })!;
    assert.equal(d.status, "approved");
    assert.equal(d.approvedRevision, 2);
    assert.equal(d.precedentId, prc1);
  }
  rejects(() => run(ctx, A.PM, saveDecision(a1, { decisionId: decision.id, expectedRevision: 2, statement: "바꾸기", rationale: "r" })), "invalid", /승인된 결정은 고칠 수 없습니다/);
  rejects(() => run(ctx, A.PM, saveDecision(a1, { statement: "새 결정", rationale: "r" })), "invalid", /이미 승인된 결정/);
  rejects(() => run(ctx, A.백엔드, { type: "raise-concern", targetType: "decision", targetId: decision.id, text: "x" }), "invalid");
  v = snap("승인");
  assert.equal(v.PM.readiness.phase, "done", "결정권자 있는 안건이 모두 승인됨");
  const snapshot1 = get(ctx.db, "precedents", { id: prc1 })!.snapshot;
  assert.equal(snapshot1.decision.statement, statement);
  assert.equal(snapshot1.decision.origin, "ai-edited");
  assert.deepEqual(snapshot1.owner, { name: "가람", roleLabel: "PM" });
  assert.equal(snapshot1.cases.length, 2);
  assert.deepEqual(snapshot1.divergences.map((d) => d.category), ["constraint", "priority"]);
  assert.deepEqual(snapshot1.actions, [{ assignee: "나래", text: actionText }]);
  {
    const sJson = JSON.stringify(snapshot1);
    for (const r of ROLES) for (const k of PRIVATE_KINDS) assert.ok(!sJson.includes(mk(r, k)), `판례 스냅샷에 ${mk(r, k)}`);
  }
  // ── 후속 작업 수락·반영 ──
  assert.ok(v.디자인.todos.some((t) => t.kind === "accept-action" && t.targetId === actionId));
  rejects(() => run(ctx, A.디자인, { type: "reflect-action", actionId, link: "https://example.invalid/pr/1" }), "invalid", /수락한/);
  rejects(() => run(ctx, A.PM, { type: "accept-action", actionId }), "forbidden");
  run(ctx, A.디자인, { type: "accept-action", actionId });
  rejects(() => run(ctx, A.디자인, { type: "reflect-action", actionId, link: "javascript:alert(1)" }), "invalid");
  rejects(() => run(ctx, A.PM, { type: "reflect-action", actionId, link: "https://example.invalid/pr/1" }), "forbidden");
  run(ctx, A.디자인, { type: "reflect-action", actionId, link: "https://example.invalid/pr/1" });
  assert.equal(get(ctx.db, "actions", { id: actionId })?.status, "reflected");
  {
    const item = listPrecedents(ctx.db).find((p) => p.code === "BM-0001")!;
    assert.equal(item.actionsReflected, 1);
    assert.equal(item.actionsTotal, 1);
    assert.equal(item.evidenceChanged, false);
  }
  snap("후속 작업 반영");

  // ── 카드 수정으로 판례 "근거 변경됨" ──
  const rev2 = mk("PM", "REV2");
  rejects(() => run(ctx, A.디자인, { type: "update-card", cardId: cardOf.PM.keep, kind: "requirement", text: "x", expectedRevision: 1 }), "forbidden");
  rejects(() => run(ctx, A.PM, { type: "update-card", cardId: cardOf.PM.keep, kind: "requirement", text: `${rev2} x`, expectedRevision: 2 }), "conflict");
  assert.equal(run(ctx, A.PM, { type: "update-card", cardId: cardOf.PM.keep, kind: "requirement", text: `${rev2} 늦으면 '확인 중'을 먼저 보인다`, expectedRevision: 1 }).revision, 2);
  // 고치기 전 문장은 이제 PM의 후보에만 남는다.
  ledger.shared.PM = ledger.shared.PM.filter((m) => m !== cand("PM").keep);
  ledger.hidden.PM.push(cand("PM").keep);
  ledger.shared.PM.push(rev2);
  {
    const card = get(ctx.db, "cards", { id: cardOf.PM.keep })!;
    assert.equal(card.origin, "ai-edited");
    assert.equal(get(ctx.db, "paraphrases", { id: p1 })?.status, "stale", "확인된 바꿔 말하기도 stale");
    assert.equal(get(ctx.db, "divergences", { id: c2.id })?.evidenceChanged, true, "이 카드를 인용한 갈린 지점");
    assert.equal(get(ctx.db, "divergences", { id: c1.id })?.evidenceChanged, false, "답만 인용한 갈린 지점");    const p = get(ctx.db, "precedents", { id: prc1 })!;
    assert.equal(p.evidenceChanged, true, "판례에 근거 변경됨");
    assert.deepEqual(p.snapshot, snapshot1, "판례 내용은 그대로");
    const detail = getPrecedent(ctx.db, "BM-0001");
    assert.equal(detail.evidenceChanged, true);
    assert.match(precedentToMarkdown(detail), /## 근거 변경됨/);
  }
  v = snap("카드 수정");
  {
    const rv = v.PM.refIndex[refKey({ type: "card", id: cardOf.PM.keep })];
    assert.equal(rv.stale, true, "게시본·갈린 지점이 인용한 옛 revision은 stale로 보인다");
    assert.equal(rv.currentRevision, 2);
    assert.equal(v.PM.brief.draftDiffersFromPublished, true);
    assert.ok(v.PM.todos.some((t) => t.kind === "publish-brief"), "바뀐 브리프 다시 게시");
  }
  rejects(() => run(ctx, A.PM, { type: "respond-paraphrase", paraphraseId: p1, verdict: "confirmed", reason: null }), "invalid");

  // ── 다른 회의에서 BM-0001을 대체 ──
  const m2 = createMeeting(ctx, {
    ...MEETING_1,
    title: "[합성] 결제 대기 화면 재검토",
    organizer: { name: "마루", roleLabel: "PM" },
    participants: [{ name: "바다", roleLabel: "백엔드" }],
    agenda: [
      { question: "결제 응답이 10초 안에 오지 않으면 무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" },
      { question: "대기 화면 문구는 누가 쓰나?", context: null, ownerIndex: 0, reversibility: "two-way" },
    ],
  });
  const B = actorsOf(m2) as Record<"PM" | "백엔드", Actor>;
  const [b1, b2] = list(ctx.db, "agenda", { meetingId: m2.meetingId }, "position").map((a) => a.id);
  const m2Cards = {} as Record<"PM" | "백엔드", string>;
  for (const r of ["PM", "백엔드"] as const) {
    run(ctx, B[r], { type: "create-card", agendaId: null, kind: "goal", text: `${r}: 대기 화면을 다시 정한다` });
    m2Cards[r] = run(ctx, B[r], { type: "create-card", agendaId: b1, kind: "priority", text: `${r}: 확인 중 화면이 너무 길다` }).cardId as string;
    run(ctx, B[r], { type: "submit-stance" });
  }
  rejects(() => run(ctx, B.백엔드, { type: "link-precedent", precedentId: prc1, linked: true }), "forbidden");
  run(ctx, B.PM, { type: "link-precedent", precedentId: prc1, linked: true });
  rejects(() => run(ctx, B.PM, { type: "link-precedent", precedentId: prc1, linked: true }), "invalid", /이미/);
  {
    const v2 = getMeetingView(ctx, B.PM);
    assert.deepEqual(v2.precedentLinks.map((l) => [l.code, l.status]), [["BM-0001", "active"]]);
    assert.deepEqual(v2.brief.draft?.sections.precedents.map((i) => i.title), ["BM-0001"]);
  }
  const m2Case = run(ctx, B.PM, { type: "create-case", agendaId: b1, scenario: "확인 중 화면이 30초째", question: "실패로 바꿔 보여 주나?", rationale: null }).caseId as string;
  run(ctx, B.PM, { type: "open-case", caseId: m2Case, answerTargets: null });
  const m2Ans = {} as Record<"PM" | "백엔드", string>;
  for (const r of ["PM", "백엔드"] as const) {
    m2Ans[r] = run(ctx, B[r], { type: "answer-case", caseId: m2Case, stance: "answer", answer: r === "PM" ? "예" : "아니오", reason: `${r} 기준`, cardIds: [m2Cards[r]] }).answerId as string;
  }
  assert.equal(get(ctx.db, "cases", { id: m2Case })?.status, "revealed");
  rejects(() => run(ctx, B.PM, { type: "create-divergence", agendaId: b1, caseIds: [m2Case], category: "priority", summary: "x", participantIds: [B.PM.participantId], citations: [{ type: "card", id: cardOf.PM.keep, revision: 2 }], route: "decide", inform: null }), "invalid", /이 회의의 공유된 카드가 아닙니다/);
  const m2Div = run(ctx, B.PM, {
    type: "create-divergence", agendaId: b1, caseIds: [m2Case], category: "priority", summary: "30초 대기를 실패로 볼지가 갈린다",
    participantIds: [B.PM.participantId, B.백엔드.participantId],
    citations: [{ type: "answer", id: m2Ans.PM, revision: 1 }, { type: "answer", id: m2Ans.백엔드, revision: 1 }], route: "decide", inform: null,
  }).divergenceId as string;
  rejects(() => run(ctx, B.PM, saveDecision(b1, { divergenceIds: [m2Div], statement: "s", rationale: "r", supersedes: "prc_nope" })), "not_found");
  const statement2 = "결제 응답이 30초를 넘으면 실패로 보이고 다시 시도 버튼을 둔다.";
  const dA = run(ctx, B.PM, saveDecision(b1, { divergenceIds: [m2Div], statement: statement2, rationale: "대기가 길면 사용자가 떠난다.", supersedes: prc1 })).decisionId as string;
  const dB = run(ctx, B.PM, saveDecision(b2, { statement: "문구는 디자인이 쓴다.", rationale: "r", supersedes: prc1 })).decisionId as string;
  const approved2 = run(ctx, B.PM, { type: "approve-decision", decisionId: dA, expectedRevision: 1 });
  assert.equal(approved2.code, "BM-0002");
  const prc2 = approved2.precedentId as string;
  rejects(() => run(ctx, B.PM, { type: "approve-decision", decisionId: dB, expectedRevision: 1 }), "invalid", /이미 대체되었습니다/);
  rejects(() => run(ctx, B.PM, saveDecision(b2, { decisionId: dB, expectedRevision: 1, statement: "s", rationale: "r", supersedes: prc1 })), "invalid", /이미 대체된 결정 노트/);
  {
    const old = get(ctx.db, "precedents", { id: prc1 })!;
    assert.equal(old.status, "superseded");
    assert.equal(old.supersededBy, prc2);
    assert.deepEqual(old.snapshot, snapshot1, "대체돼도 옛 판례 내용은 그대로");
    const neu = get(ctx.db, "precedents", { id: prc2 })!;
    assert.equal(neu.status, "active");
    assert.equal(neu.supersedes, prc1);
    assert.equal(getPrecedent(ctx.db, "BM-0001").supersededByCode, "BM-0002");
    assert.equal(getPrecedent(ctx.db, "BM-0002").supersedesCode, "BM-0001");
    assert.deepEqual(listPrecedents(ctx.db).map((p) => p.code), ["BM-0002"]);
    assert.deepEqual(listPrecedents(ctx.db, { status: "superseded" }).map((p) => p.code), ["BM-0001"]);
    assert.deepEqual(listPrecedents(ctx.db, { status: "all" }).map((p) => p.code), ["BM-0002", "BM-0001"]);
    assert.match(precedentToMarkdown(getPrecedent(ctx.db, "BM-0001")), /이 결정 노트를 대체한 결정 노트: BM-0002/);
    assert.ok(list(ctx.db, "events", { meetingId: m2.meetingId, type: "precedent.superseded" }).length === 1);
  }
  {
    const v2 = getMeetingView(ctx, B.PM);
    assert.deepEqual(v2.precedentLinks.map((l) => [l.code, l.status]), [["BM-0001", "superseded"]]);
    assert.deepEqual(v2.brief.draft?.sections.precedents, [], "대체된 판례는 브리프에서 빠진다");
    rejects(() => run(ctx, B.PM, { type: "link-precedent", precedentId: prc2, linked: false }), "invalid", /연결되지 않은/);
    run(ctx, B.PM, { type: "link-precedent", precedentId: prc1, linked: false });
    rejects(() => run(ctx, B.PM, { type: "link-precedent", precedentId: prc1, linked: true }), "invalid", /대체된 결정 노트는 연결할 수 없습니다/);
    run(ctx, B.PM, { type: "link-precedent", precedentId: prc2, linked: true });
  }
  // 다른 회의 참석자에게도, 판례집에도 첫 회의의 원문·후보·인용이 없다.
  {
    const leaks = ROLES.flatMap((r) => [...ledger.hidden[r], ...ledger.purged[r]]);
    for (const r of ["PM", "백엔드"] as const) {
      const json = JSON.stringify(getMeetingView(ctx, B[r]));
      for (const m of leaks) assert.ok(!json.includes(m), `둘째 회의 ${r}의 뷰에 ${m}`);
      for (const m of ROLES.flatMap((x) => ledger.shared[x])) assert.ok(!json.includes(m), `둘째 회의 ${r}의 뷰에 첫 회의 카드 ${m}`);
    }
    const casebook = JSON.stringify([listPrecedents(ctx.db, { status: "all" }), getPrecedent(ctx.db, "BM-0001"), getPrecedent(ctx.db, "BM-0002")]);
    for (const m of leaks) assert.ok(!casebook.includes(m), `판례집에 ${m}`);
  }
  snap("대체 뒤 첫 회의");
  assert.equal(getMeetingView(ctx, A.PM).precedentLinks.length, 0);
});

// ── 결함 고정: 보류한 갈린 지점이 인용한 카드가 바뀌면 근거 변경 표시 ──
// 고치기 전: 카드 수정 연쇄가 candidate/accepted만 봐서, 보류 → 카드 수정 → 수락한 항목이 evidenceChanged=false로 남았고
// 그 항목을 묶은 결정이 바뀐 근거로 그대로 승인됐다(domain.md "그 카드를 인용한 Divergence ... evidenceChanged=true").

test("결함 고정: 보류한 갈린 지점도 카드가 바뀌면 근거 변경으로 표시되고, 다시 저장하기 전에는 결정을 승인할 수 없다", () => {
  const ctx = makeTestCtx();
  const m = createMeeting(ctx, { ...MEETING_1, participants: [{ name: "다온", roleLabel: "백엔드" }] });
  const { PM, 백엔드: BE } = actorsOf(m);
  const [a1] = list(ctx.db, "agenda", { meetingId: m.meetingId }, "position").map((a) => a.id);
  const cards: Record<string, string> = {};
  for (const w of [PM, BE]) {
    run(ctx, w, { type: "create-card", agendaId: null, kind: "goal", text: "목적" });
    cards[w.participantId] = run(ctx, w, { type: "create-card", agendaId: a1, kind: "priority", text: "우선순위" }).cardId as string;
    run(ctx, w, { type: "submit-stance" });
  }
  const divId = run(ctx, PM, {
    type: "create-divergence", agendaId: a1, caseIds: [], category: "priority", summary: "갈림", participantIds: [BE.participantId],
    citations: [{ type: "card", id: cards[BE.participantId], revision: 1 }], route: "decide", inform: null,
  }).divergenceId as string;
  run(ctx, PM, triage(divId, "reopen"));
  run(ctx, PM, triage(divId, "snooze"));
  run(ctx, BE, { type: "update-card", cardId: cards[BE.participantId], kind: "priority", text: "바뀐 우선순위", expectedRevision: 1 });
  assert.equal(get(ctx.db, "divergences", { id: divId })?.evidenceChanged, true, "보류 중에도 표시");
  run(ctx, PM, triage(divId, "accept"));
  const d = run(ctx, PM, saveDecision(a1, { divergenceIds: [divId], statement: "s", rationale: "r" }));
  // 결정 저장 시점에 이미 근거가 바뀐 항목을 묶었다. 저장은 사람이 바뀐 근거를 보고 한 것으로 본다(save-decision이 evidenceChanged를 지운다).
  assert.equal(get(ctx.db, "decisions", { id: d.decisionId as string })?.evidenceChanged, false);
  // 저장 뒤 다시 바뀌면 승인이 막힌다.
  run(ctx, BE, { type: "update-card", cardId: cards[BE.participantId], kind: "priority", text: "또 바뀐 우선순위", expectedRevision: 2 });
  rejects(() => run(ctx, PM, { type: "approve-decision", decisionId: d.decisionId as string, expectedRevision: 1 }), "invalid", /근거가 바뀌었습니다/);
});

// ── 2. HTTP route handler로 축약 흐름 ──────────────────────

interface HttpBody { ok: boolean; error?: { code: string; message: string }; [k: string]: unknown }

test("흐름 축약(HTTP route handler): 생성 → 추출 → 제출 → 사례 → 답 → 비교 → 분류 → 게시(충돌 409) → 결정 → 판례, 응답마다 누출 없음", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-flow-"));
  const keys = ["BM_DATA_DIR", "BM_TEST_MODE", "BM_AI_TRANSPORT", "BM_AI_FIXTURE_DIR", "BM_ADMIN"] as const;
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const runtimeKey = Symbol.for("beforemeet.runtime");
  const g = globalThis as Record<symbol, unknown>;
  assert.equal(g[runtimeKey], undefined, "이 프로세스에 이미 런타임이 있다");
  // 회의 만들기는 관리자만: 이 컴퓨터에서 띄운 실행(BM_ADMIN=1)으로 돈다.
  Object.assign(process.env, { BM_DATA_DIR: dir, BM_TEST_MODE: "1", BM_AI_TRANSPORT: "fixture", BM_AI_FIXTURE_DIR: FIXTURE_DIR, BM_ADMIN: "1" });
  let ctx: Ctx | null = null;
  try {
    const { getRuntime } = await import("@/server/runtime");
    const meetingsRoute = await import("@/app/api/meetings/route");
    const viewRoute = await import("@/app/api/view/route");
    const commandRoute = await import("@/app/api/command/route");
    const casebookRoute = await import("@/app/api/casebook/route");
    const casebookCodeRoute = await import("@/app/api/casebook/[code]/route");
    const base = "http://127.0.0.1:3010";
    const read = async (res: Response) => {
      const text = await res.text();
      assert.equal(res.headers.get("cache-control"), "no-store");
      return { status: res.status, text, body: (res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null) as HttpBody };
    };

    const createdRes = await read(await meetingsRoute.POST(new Request(`${base}/api/meetings`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...MEETING_1, goal: null }),
    })));
    assert.equal(createdRes.status, 200, createdRes.text);
    ctx = getRuntime();
    assert.equal(ctx.testMode, true);
    const people = createdRes.body.participants as CreatedMeeting["participants"];
    const tokenOf = Object.fromEntries(people.map((p) => [p.roleLabel, p.token])) as Record<Role, string>;
    const pidOf = (r: Role) => people.find((p) => p.roleLabel === r)!.participantId;
    assert.equal(createdRes.body.organizerToken, tokenOf.PM);
    const auth = (r: Role) => ({ authorization: `Bearer ${tokenOf[r]}` });
    const getView = async (r: Role) => read(await viewRoute.GET(new Request(`${base}/api/view`, { headers: auth(r) })));
    const command = async (r: Role, body: Record<string, unknown>) =>
      read(await commandRoute.POST(new Request(`${base}/api/command`, { method: "POST", headers: { ...auth(r), "content-type": "application/json" }, body: JSON.stringify(body) })));
    const ok = async (r: Role, body: Record<string, unknown>) => {
      const res = await command(r, body);
      assert.equal(res.status, 200, `${body.type} by ${r}: ${res.text.slice(0, 300)}`);
      assertViewJson(JSON.stringify(res.body.view), r, ledger, dbState(ctx!, pidOf), `HTTP ${String(body.type)} 응답`);
      return res.body.result as Record<string, unknown>;
    };
    const ledger = newLedger();
    const check = async (stage: string) => {
      const out = {} as Record<Role, MeetingView>;
      for (const r of ROLES) {
        const res = await getView(r);
        assert.equal(res.status, 200);
        out[r] = res.body.view as MeetingView;
        assertViewShape(out[r], `HTTP ${stage}`);
        assertViewJson(res.text, r, ledger, dbState(ctx!, pidOf), `HTTP ${stage}`);
      }
      return out;
    };
    const agenda = (await getView("PM")).body.view as MeetingView;
    const [a1] = agenda.agenda.map((a) => a.id);
    assert.ok(!JSON.stringify(agenda).includes(tokenOf.디자인), "여는 사람의 뷰에 남의 링크가 없다");

    // 디자인이 처음 열 때 자기 링크를 새로 받는다: 여는 사람이 받은 사본(옛 토큰)은 더 이상 통하지 않는다.
    const oldDesignToken = tokenOf.디자인;
    const claimed = await command("디자인", { type: "rotate-own-link" });
    assert.equal(claimed.status, 200, claimed.text);
    const newDesignToken = (claimed.body.result as { token: string }).token;
    assert.notEqual(newDesignToken, oldDesignToken);
    assert.ok(!JSON.stringify(claimed.body.view).includes(newDesignToken), "새 링크는 result에만 있고 뷰에는 없다");
    tokenOf.디자인 = newDesignToken;
    assert.equal((await viewRoute.GET(new Request(`${base}/api/view`, { headers: { authorization: `Bearer ${oldDesignToken}` } }))).status, 401);
    const pmAfterClaim = (await getView("PM")).body.view as MeetingView;
    assert.ok(pmAfterClaim.timeline.some((e) => e.type === "participant.link-claimed" && e.targetId === pidOf("디자인")), "여는 사람도 링크를 새로 받은 사실을 안다");
    assert.ok(!JSON.stringify(pmAfterClaim).includes(newDesignToken), "여는 사람의 뷰에 새 링크가 없다");

    // 작업물 → 추출(고정 응답) → 포함·제외·보류 → 목적 카드 → 제출
    for (const r of ROLES) {
      const quote = `${mk(r, "HQUOTE")} 결제 응답은 10초까지 기다린다.`;
      const { artifactId } = await ok(r, { type: "add-artifact", name: `${mk(r, "HNAME")}.md`, kind: "doc", content: `${quote}\n${mk(r, "HTAIL")} 둘째 줄` });
      // HQUOTE는 후보 인용으로 남고, 인용되지 않은 HTAIL은 제출할 때 원문과 함께 지워진다.
      ledger.hidden[r].push(mk(r, "HNAME"), mk(r, "HQUOTE"));
      ledger.purged[r].push(mk(r, "HTAIL"));
      const { runId } = await ok(r, { type: "run-extraction", artifactIds: [artifactId] });
      await ctx.ai.drain();
      const mine = (await getView(r)).body.view as MeetingView;
      assert.equal(mine.runs.find((x) => x.id === runId)?.status, "succeeded");
      assert.equal(mine.candidates.length, 3);
      assert.equal(mine.candidates[0].evidence[0].quote, quote, "고정 응답도 근거는 앱이 원문에서 자른다");
      const [k, x, d] = mine.candidates;
      await ok(r, resolveCand(k.id, "include", { text: `${mk(r, "HCARD")} ${r}의 요구` }));
      await ok(r, resolveCand(x.id, "exclude"));
      await ok(r, resolveCand(d.id, "defer"));
      await ok(r, { type: "create-card", agendaId: null, kind: "goal", text: `${mk(r, "HGOAL")} ${r}의 목적` });
      ledger.shared[r].push(mk(r, "HCARD"), mk(r, "HGOAL"));
    }
    await check("추출·후보 처리");
    for (const r of ROLES) await ok(r, { type: "submit-stance" });
    await check("전원 제출");

    // 사례(고정 응답) → 열기 → 답 → 자동 공개
    const denied = await command("디자인", { type: "generate-cases", agendaId: a1 });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error?.code, "forbidden");
    await ok("PM", { type: "generate-cases", agendaId: a1 });
    await ctx.ai.drain();
    const drafts = ((await getView("PM")).body.view as MeetingView).cases;
    assert.equal(drafts.length, 2);
    for (const c of drafts) await ok("PM", { type: "open-case", caseId: c.id, answerTargets: null });
    for (const c of drafts) {
      for (const r of ROLES) {
        const myCard = list(ctx.db, "cards", { participantId: pidOf(r), agendaId: a1 })[0].id;
        const n = drafts.indexOf(c);
        const res = await ok(r, { type: "answer-case", caseId: c.id, stance: "answer", answer: `${mk(r, `HANS${n}`)} 답`, reason: `${mk(r, `HWHY${n}`)} 이유`, cardIds: [myCard] });
        ledger.answers.push({ owner: r, caseId: c.id, markers: [mk(r, `HANS${n}`), mk(r, `HWHY${n}`)] });
        assert.equal(res.revealed, r === "인프라");
        await check(`답 ${r}`);
      }
    }

    // 비교(안건, 목적 미정 회의라도 목적 비교) → 분류 → 게시
    await ok("PM", { type: "run-comparison", agendaId: a1 });
    await ok("PM", { type: "run-comparison", agendaId: null });
    await ctx.ai.drain();
    let pmView = (await check("비교")).PM;
    assert.equal(pmView.divergences.filter((d) => d.status === "candidate").length, 3);
    for (const d of pmView.divergences) await ok("PM", triage(d.id, "accept"));
    pmView = (await check("분류")).PM;
    const draft = pmView.brief.draft!;
    assert.equal(draft.sections.goal[0].title, "목적 미정", "회의 목적이 없으면 목적 미정 블록");
    assert.equal(draft.sections.owner.length, 1);
    assert.equal(draft.sections.decide.length, 1);
    assert.equal(draft.sections.inform.length, 1);
    const conflictRes = await command("PM", { type: "publish-brief", organizerNote: null, expectedInputHash: "0".repeat(64) });
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.body.error?.code, "conflict");
    assert.equal((await ok("PM", { type: "publish-brief", organizerNote: null, expectedInputHash: draft.inputHash })).version, 1);
    await check("게시");

    // 결정 초안(고정 응답) → 승인 → BM-0001
    await ok("PM", { type: "draft-decision", agendaId: a1 });
    await ctx.ai.drain();
    pmView = (await check("결정 초안")).PM;
    const dec = pmView.decisions[0];
    assert.equal(dec.origin, "ai-draft");
    const approved = await ok("PM", { type: "approve-decision", decisionId: dec.id, expectedRevision: dec.revision });
    assert.equal(approved.code, "BM-0001");
    const v = await check("승인");
    assert.equal(v.PM.readiness.phase, "done");

    // 판례집
    const listRes = await read(await casebookRoute.GET(new Request(`${base}/api/casebook?status=all`, { headers: auth("백엔드") })));
    assert.equal(listRes.status, 200);
    assert.deepEqual((listRes.body.items as { code: string }[]).map((p) => p.code), ["BM-0001"]);
    const md = await read(await casebookCodeRoute.GET(new Request(`${base}/api/casebook/BM-0001?format=md`, { headers: auth("디자인") }), { params: Promise.resolve({ code: "BM-0001" }) }));
    assert.equal(md.status, 200);
    assert.match(md.text, /^# BM-0001 /);
    const detail = await read(await casebookCodeRoute.GET(new Request(`${base}/api/casebook/BM-0001`, { headers: auth("디자인") }), { params: Promise.resolve({ code: "BM-0001" }) }));
    for (const res of [listRes, md, detail]) {
      for (const r of ROLES) for (const m of ledger.hidden[r]) assert.ok(!res.text.includes(m), `판례집 응답에 ${m}`);
    }
    const noAuth = await read(await casebookRoute.GET(new Request(`${base}/api/casebook`)));
    assert.equal(noAuth.status, 401);
  } finally {
    if (ctx) {
      await ctx.ai.drain();
      ctx.db.close();
    }
    delete g[runtimeKey];
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
