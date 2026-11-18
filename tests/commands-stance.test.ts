import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCtx } from "./helpers";
import { createMeeting } from "@/server/commands/meeting";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { resolveActor } from "@/server/auth";
import { isSensitiveName, splitLines, ARTIFACT_LIMITS } from "@/server/limits";
import { DomainError, type ErrorCode } from "@/domain/errors";
import { get, insert, list } from "@/server/repo";
import type { Actor, Ctx } from "@/server/context";
import type { StanceCandidate, StanceKind } from "@/domain/types";

function setup() {
  const ctx = makeTestCtx();
  const created = createMeeting(ctx, {
    title: "출시 범위 회의",
    scheduledAt: null,
    goal: "11월 출시 범위를 정한다",
    nonGoals: null,
    successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" },
    participants: [{ name: "나래", roleLabel: "디자인" }, { name: "다솜", roleLabel: "프론트" }],
    agenda: [
      { question: "애니메이션을 넣나?", context: null, ownerIndex: 0, reversibility: "two-way" },
      { question: "캐시를 쓰나?", context: null, ownerIndex: 0, reversibility: "one-way" },
    ],
  });
  const [organizer, design, front] = created.participants.map((p) => resolveActor(ctx, p.token));
  const agenda = list(ctx.db, "agenda", { meetingId: created.meetingId }, "position");
  return { ctx, meetingId: created.meetingId, organizer, design, front, agenda };
}

function run(ctx: Ctx, actor: Actor, body: Record<string, unknown>) {
  return dispatch(ctx, actor, parseCommand(body)).result as Record<string, unknown>;
}

function assertDomainError(fn: () => unknown, code: ErrorCode, message?: RegExp) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof DomainError, `DomainError가 아님: ${String(error)}`);
    assert.equal(error.code, code, error.message);
    if (message) assert.match(error.message, message);
    return true;
  });
}

function lastEvent(ctx: Ctx, meetingId: string) {
  const events = list(ctx.db, "events", { meetingId }, "seq");
  return events[events.length - 1];
}

function addArtifact(ctx: Ctx, actor: Actor, name = "notes.md", content = "첫 줄\n둘째 줄\n") {
  return run(ctx, actor, { type: "add-artifact", name, kind: "doc", content }).artifactId as string;
}

let candidateSeq = 0;
function insertCandidate(ctx: Ctx, actor: Actor, patch: Partial<StanceCandidate> = {}): StanceCandidate {
  const row: StanceCandidate = {
    id: `cand_t${++candidateSeq}`,
    participantId: actor.participantId,
    agendaId: null,
    kind: "constraint" as StanceKind,
    text: "애니메이션은 60fps 안에서만",
    evidence: [{ artifactId: "art_x", startLine: 1, endLine: 1, quote: "원문 인용" }],
    needsConfirmation: false,
    status: "pending",
    aiRunId: "run_x",
    createdAt: ctx.now(),
    ...patch,
  };
  return insert(ctx.db, "candidates", row);
}

function goalCard(ctx: Ctx, actor: Actor, text = "출시 범위를 정하는 회의") {
  return run(ctx, actor, { type: "create-card", agendaId: null, kind: "goal", text }).cardId as string;
}

function submit(ctx: Ctx, actor: Actor) {
  goalCard(ctx, actor);
  return run(ctx, actor, { type: "submit-stance" });
}

// ── limits ──────────────────────────────────────────────

test("limits: 민감 파일 이름은 대소문자·경로와 상관없이 거부 대상이다", () => {
  for (const name of [".env", ".env.local", ".ENV.production", "server.pem", "id_rsa", "id_rsa.pub", "ID_RSA", "tls.key", ".npmrc", ".netrc", "prod.tfvars", "secrets.yaml", "Secrets.json", "credentials", "credentials.json", "config/.env", "a\\b\\private.KEY"]) {
    assert.equal(isSensitiveName(name), true, name);
  }
  for (const name of ["notes.md", "environment.md", "keyboard.ts", "my-secrets.md", "pem.txt", "README.md", "src/app.tsx"]) {
    assert.equal(isSensitiveName(name), false, name);
  }
});

test("limits: splitLines는 끝 줄바꿈 하나를 세지 않고 \\r\\n도 줄바꿈으로 본다", () => {
  assert.equal(splitLines("a").length, 1);
  assert.equal(splitLines("a\nb").length, 2);
  assert.equal(splitLines("a\nb\n").length, 2);
  assert.equal(splitLines("a\r\nb\r\n").length, 2);
  assert.equal(splitLines("a\n\n").length, 2);
  assert.equal(splitLines("\n").length, 1);
});

// ── add-artifact / remove-artifact ───────────────────────

test("add-artifact: 해시·줄 수를 저장하고 이벤트는 본인에게만 보인다", () => {
  const { ctx, meetingId, design } = setup();
  const content = "첫 줄\r\n둘째 줄\n셋째 줄\n";
  const artifactId = addArtifact(ctx, design, "notes.md", content);
  const row = get(ctx.db, "artifacts", { id: artifactId });
  assert.equal(row?.participantId, design.participantId);
  assert.equal(row?.sha256, createHash("sha256").update(content, "utf8").digest("hex"));
  assert.equal(row?.lineCount, 3);
  const event = lastEvent(ctx, meetingId);
  assert.equal(event.type, "artifact.added");
  assert.equal(event.privateTo, design.participantId);
  assert.ok(!JSON.stringify(event.payload).includes("첫 줄"), "이벤트에 원문이 없어야 한다");
});

test("add-artifact: 민감 이름·NUL·잘못된 UTF-16·크기·개수·중복을 거부한다", () => {
  const { ctx, design, front } = setup();
  assertDomainError(() => addArtifact(ctx, design, ".env.local", "A=1"), "invalid", /파일 이름/);
  assertDomainError(() => addArtifact(ctx, design, "Credentials.JSON", "{}"), "invalid", /파일 이름/);
  assertDomainError(() => addArtifact(ctx, design, "bin.txt", "a\u0000b"), "invalid", /NUL/);
  assertDomainError(() => addArtifact(ctx, design, "broken.txt", "a\uD800b"), "invalid", /UTF-8/);
  // 파일당 2 MiB: 한글 1자 = 3바이트이므로 글자 수가 아니라 바이트로 잰다.
  const overByBytes = "가".repeat(Math.floor(ARTIFACT_LIMITS.fileBytes / 3) + 1);
  assert.ok(overByBytes.length < ARTIFACT_LIMITS.fileBytes);
  assertDomainError(() => addArtifact(ctx, design, "big.md", overByBytes), "invalid", /2 MiB/);
  addArtifact(ctx, design, "exact.md", "a".repeat(ARTIFACT_LIMITS.fileBytes));
  // 같은 이름 + 같은 내용은 새로 만들지 않고 이미 올린 것을 그대로 돌려준다(제출 실패 뒤 재시도 허용).
  addArtifact(ctx, design, "notes.md", "내용");
  assert.equal(list(ctx.db, "artifacts", { participantId: design.participantId }).filter((a) => a.name === "notes.md").length, 1);
  addArtifact(ctx, design, "notes.md", "다른 내용");
  addArtifact(ctx, design, "copy.md", "내용");
  // 다른 사람은 같은 이름·내용을 올릴 수 있다.
  addArtifact(ctx, front, "notes.md", "내용");
});

test("add-artifact: 참석자 합계 10 MiB를 넘으면 거부하고 다른 참석자는 따로 센다", () => {
  const { ctx, design, front } = setup();
  const oneMiB = (i: number) => String(i).padEnd(ARTIFACT_LIMITS.fileBytes, "a");
  for (let i = 0; i < 5; i++) addArtifact(ctx, design, `f${i}.txt`, oneMiB(i));
  assertDomainError(() => addArtifact(ctx, design, "f5.txt", "x"), "invalid", /10 MiB/);
  addArtifact(ctx, front, "f0.txt", oneMiB(0));
});

test("add-artifact: 2,000개를 넘으면 거부한다", () => {
  const { ctx, design } = setup();
  for (let i = 0; i < ARTIFACT_LIMITS.files; i++) addArtifact(ctx, design, `f${i}.txt`, `내용 ${i}`);
  assertDomainError(() => addArtifact(ctx, design, "f2000.txt", "넘침"), "invalid", /2,000개/);
});

test("remove-artifact: 본인 것만 지우고 후보의 근거 인용은 남는다", () => {
  const { ctx, meetingId, design, front } = setup();
  const artifactId = addArtifact(ctx, design);
  const candidate = insertCandidate(ctx, design, { evidence: [{ artifactId, startLine: 1, endLine: 1, quote: "첫 줄" }] });
  assertDomainError(() => run(ctx, front, { type: "remove-artifact", artifactId }), "not_found");
  assert.ok(get(ctx.db, "artifacts", { id: artifactId }));
  run(ctx, design, { type: "remove-artifact", artifactId });
  assert.equal(get(ctx.db, "artifacts", { id: artifactId }), null);
  assert.deepEqual(get(ctx.db, "candidates", { id: candidate.id })?.evidence, [{ artifactId, startLine: 1, endLine: 1, quote: "첫 줄" }]);
  const event = lastEvent(ctx, meetingId);
  assert.deepEqual([event.type, event.privateTo], ["artifact.removed", design.participantId]);
  assertDomainError(() => run(ctx, design, { type: "remove-artifact", artifactId }), "not_found");
});

// ── run-extraction ──────────────────────────────────────

test("run-extraction: 남의 작업물이나 없는 작업물이 섞이면 createRun 전에 not_found", () => {
  const { ctx, design, front } = setup();
  const mine = addArtifact(ctx, design);
  const theirs = addArtifact(ctx, front, "front.md", "프론트 메모");
  // createRun은 아직 스텁이라 불리면 DomainError가 아닌 Error를 던진다. not_found면 그 전에 막힌 것이다.
  assertDomainError(() => run(ctx, design, { type: "run-extraction", artifactIds: [mine, theirs] }), "not_found", /작업물/);
  assertDomainError(() => run(ctx, design, { type: "run-extraction", artifactIds: ["art_9999"] }), "not_found", /작업물/);
});

test("run-extraction: 본인 작업물이면 queued 실행(본인 전용)을 만들고 커밋 뒤 ctx.ai.start(runId)를 부른다", () => {
  const { ctx, meetingId, design } = setup();
  const started: string[] = [];
  ctx.ai = { start: (id) => { started.push(id); }, drain: async () => {} };
  const mine = addArtifact(ctx, design);
  const { runId } = run(ctx, design, { type: "run-extraction", artifactIds: [mine, mine] });
  const row = get(ctx.db, "aiRuns", { id: runId as string });
  assert.deepEqual([row?.stage, row?.status, row?.privateTo, row?.meetingId], ["extract", "queued", design.participantId, meetingId]);
  assert.deepEqual(row?.request, { stage: "extract", artifactIds: [mine] }, "같은 작업물은 한 번만");
  assert.deepEqual(started, [runId], "커밋 뒤 한 번 시작");
  const event = lastEvent(ctx, meetingId);
  assert.deepEqual([event.type, event.privateTo], ["ai.queued", design.participantId]);
});
// ── resolve-candidate ───────────────────────────────────

test("resolve-candidate include: 후보 문장 그대로면 ai-verbatim draft 카드, 후보 값의 종류·안건", () => {
  const { ctx, meetingId, design, agenda } = setup();
  const c = insertCandidate(ctx, design, { agendaId: agenda[0].id, kind: "constraint" });
  const { cardId } = run(ctx, design, { type: "resolve-candidate", candidateId: c.id, action: "include", text: null, kind: null, agendaId: null });
  const card = get(ctx.db, "cards", { id: cardId as string });
  assert.deepEqual(
    [card?.origin, card?.status, card?.kind, card?.agendaId, card?.text, card?.candidateId, card?.revision, card?.participantId, card?.meetingId],
    ["ai-verbatim", "draft", "constraint", agenda[0].id, c.text, c.id, 1, design.participantId, meetingId],
  );
  assert.equal(get(ctx.db, "candidates", { id: c.id })?.status, "included");
  const event = lastEvent(ctx, meetingId);
  assert.deepEqual([event.type, event.privateTo], ["candidate.included", design.participantId]);
});

test("resolve-candidate include: 문장·종류·안건을 주면 그 값으로 ai-edited 카드, 제출 뒤면 바로 shared", () => {
  const { ctx, meetingId, design, agenda } = setup();
  submit(ctx, design);
  const c = insertCandidate(ctx, design, { agendaId: agenda[0].id, kind: "constraint" });
  const { cardId } = run(ctx, design, { type: "resolve-candidate", candidateId: c.id, action: "include", text: "고친 문장", kind: "priority", agendaId: agenda[1].id });
  const card = get(ctx.db, "cards", { id: cardId as string });
  assert.deepEqual([card?.origin, card?.status, card?.kind, card?.agendaId, card?.text], ["ai-edited", "shared", "priority", agenda[1].id, "고친 문장"]);
  const event = lastEvent(ctx, meetingId);
  assert.deepEqual([event.type, event.privateTo], ["card.shared", null]);
});

test("resolve-candidate exclude/defer: 상태만 바꾸고 카드는 만들지 않는다. deferred는 다시 처리할 수 있다", () => {
  const { ctx, design, agenda } = setup();
  const a = insertCandidate(ctx, design, { agendaId: agenda[0].id });
  const b = insertCandidate(ctx, design, { agendaId: agenda[0].id });
  run(ctx, design, { type: "resolve-candidate", candidateId: a.id, action: "exclude", text: null, kind: null, agendaId: null });
  run(ctx, design, { type: "resolve-candidate", candidateId: b.id, action: "defer", text: null, kind: null, agendaId: null });
  assert.equal(get(ctx.db, "candidates", { id: a.id })?.status, "excluded");
  assert.equal(get(ctx.db, "candidates", { id: b.id })?.status, "deferred");
  assert.equal(list(ctx.db, "cards", { participantId: design.participantId }).length, 0);
  run(ctx, design, { type: "resolve-candidate", candidateId: b.id, action: "include", text: null, kind: null, agendaId: null });
  assert.equal(get(ctx.db, "candidates", { id: b.id })?.status, "included");
  // excluded·included는 다시 처리할 수 없다.
  assertDomainError(() => run(ctx, design, { type: "resolve-candidate", candidateId: a.id, action: "include", text: null, kind: null, agendaId: null }), "invalid", /이미 처리/);
  assertDomainError(() => run(ctx, design, { type: "resolve-candidate", candidateId: b.id, action: "defer", text: null, kind: null, agendaId: null }), "invalid", /이미 처리/);
});

test("resolve-candidate: 남의 후보는 not_found, 다른 회의 안건·안건 없음·빈 문장은 invalid", () => {
  const { ctx, design, front, agenda } = setup();
  const c = insertCandidate(ctx, design, { agendaId: null });
  assertDomainError(() => run(ctx, front, { type: "resolve-candidate", candidateId: c.id, action: "exclude", text: null, kind: null, agendaId: null }), "not_found");
  // 안건 없는 후보는 안건을 골라야 카드가 된다(목적 이해 카드는 후보에서 못 만든다).
  assertDomainError(() => run(ctx, design, { type: "resolve-candidate", candidateId: c.id, action: "include", text: null, kind: null, agendaId: null }), "invalid", /안건을 골라야/);
  assertDomainError(() => run(ctx, design, { type: "resolve-candidate", candidateId: c.id, action: "include", text: null, kind: null, agendaId: "agd_9999" }), "invalid", /이 회의의 안건/);
  assertDomainError(() => run(ctx, design, { type: "resolve-candidate", candidateId: c.id, action: "include", text: "  ", kind: null, agendaId: agenda[0].id }), "invalid", /비어/);
  // kind goal은 스키마에서 막힌다.
  assertDomainError(() => run(ctx, design, { type: "resolve-candidate", candidateId: c.id, action: "include", text: null, kind: "goal", agendaId: null }), "invalid", /요청 형식/);
  assert.equal(get(ctx.db, "candidates", { id: c.id })?.status, "pending");
});

// ── create-card ─────────────────────────────────────────

test("create-card: manual draft 카드(이벤트 비공개), 제출 뒤에는 shared(이벤트 공유)", () => {
  const { ctx, meetingId, design, agenda } = setup();
  const draftId = run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "requirement", text: "다크 모드" }).cardId as string;
  const draft = get(ctx.db, "cards", { id: draftId });
  assert.deepEqual([draft?.origin, draft?.status, draft?.candidateId, draft?.revision], ["manual", "draft", null, 1]);
  assert.equal(lastEvent(ctx, meetingId).privateTo, design.participantId);
  submit(ctx, design);
  const sharedId = run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "question", text: "언제까지?" }).cardId as string;
  assert.equal(get(ctx.db, "cards", { id: sharedId })?.status, "shared");
  const event = lastEvent(ctx, meetingId);
  assert.deepEqual([event.type, event.privateTo], ["card.shared", null]);
});

test("create-card: goal ⇔ 안건 없음, 다른 회의 안건은 invalid", () => {
  const { ctx, design, agenda } = setup();
  assertDomainError(() => run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "goal", text: "t" }), "invalid", /목적 이해 카드/);
  assertDomainError(() => run(ctx, design, { type: "create-card", agendaId: null, kind: "constraint", text: "t" }), "invalid", /안건을 골라야/);
  assertDomainError(() => run(ctx, design, { type: "create-card", agendaId: "agd_9999", kind: "constraint", text: "t" }), "invalid", /이 회의의 안건/);
  assert.equal(list(ctx.db, "cards").length, 0);
});

// ── update-card / withdraw-card ─────────────────────────

test("update-card: draft 카드 수정은 revision+1, 같은 내용이면 revision 그대로", () => {
  const { ctx, design, agenda } = setup();
  const cardId = run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "requirement", text: "원래" }).cardId as string;
  const r = run(ctx, design, { type: "update-card", cardId, kind: "constraint", text: "바꿈", expectedRevision: 1 });
  assert.equal(r.revision, 2);
  const card = get(ctx.db, "cards", { id: cardId });
  assert.deepEqual([card?.text, card?.kind, card?.revision, card?.status, card?.origin], ["바꿈", "constraint", 2, "draft", "manual"]);
  assert.equal(run(ctx, design, { type: "update-card", cardId, kind: "constraint", text: "바꿈", expectedRevision: 2 }).revision, 2);
});

test("update-card: ai-verbatim 카드의 문장을 고치면 ai-edited가 된다", () => {
  const { ctx, design, agenda } = setup();
  const c = insertCandidate(ctx, design, { agendaId: agenda[0].id });
  const cardId = run(ctx, design, { type: "resolve-candidate", candidateId: c.id, action: "include", text: null, kind: null, agendaId: null }).cardId as string;
  run(ctx, design, { type: "update-card", cardId, kind: "constraint", text: "내 말로", expectedRevision: 1 });
  assert.equal(get(ctx.db, "cards", { id: cardId })?.origin, "ai-edited");
});

test("update-card: 남의 카드는 forbidden, revision 불일치는 conflict, 철회한 카드·goal 규칙 위반은 invalid", () => {
  const { ctx, design, front, agenda } = setup();
  const cardId = run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "requirement", text: "원래" }).cardId as string;
  assertDomainError(() => run(ctx, front, { type: "update-card", cardId, kind: "requirement", text: "x", expectedRevision: 1 }), "forbidden");
  assertDomainError(() => run(ctx, design, { type: "update-card", cardId, kind: "requirement", text: "x", expectedRevision: 2 }), "conflict");
  assertDomainError(() => run(ctx, design, { type: "update-card", cardId, kind: "goal", text: "x", expectedRevision: 1 }), "invalid", /목적 이해 카드/);
  run(ctx, design, { type: "withdraw-card", cardId });
  assertDomainError(() => run(ctx, design, { type: "update-card", cardId, kind: "requirement", text: "x", expectedRevision: 1 }), "invalid", /철회/);
  assertDomainError(() => run(ctx, design, { type: "update-card", cardId: "card_9999", kind: "requirement", text: "x", expectedRevision: 1 }), "not_found");
});

test("withdraw-card: 본인 카드를 withdrawn으로. 남의 카드는 forbidden, 두 번은 invalid", () => {
  const { ctx, meetingId, design, front, agenda } = setup();
  const cardId = run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "requirement", text: "원래" }).cardId as string;
  assertDomainError(() => run(ctx, front, { type: "withdraw-card", cardId }), "forbidden");
  run(ctx, design, { type: "withdraw-card", cardId });
  const card = get(ctx.db, "cards", { id: cardId });
  assert.deepEqual([card?.status, card?.revision], ["withdrawn", 1]);
  const event = lastEvent(ctx, meetingId);
  assert.deepEqual([event.type, event.privateTo], ["card.withdrawn", design.participantId]);
  assertDomainError(() => run(ctx, design, { type: "withdraw-card", cardId }), "invalid", /철회/);
});
// ── shared 카드 수정·철회의 연쇄 ─────────────────────────

function cascadeFixture() {
  const s = setup();
  const { ctx, meetingId, organizer, design, front, agenda } = s;
  submit(ctx, organizer);
  submit(ctx, front);
  const x = run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "constraint", text: "애니메이션은 60fps 안에서" }).cardId as string;
  const y = run(ctx, design, { type: "create-card", agendaId: agenda[1].id, kind: "priority", text: "캐시는 나중에" }).cardId as string;
  run(ctx, design, { type: "create-card", agendaId: null, kind: "goal", text: "범위 확정" });
  run(ctx, design, { type: "submit-stance" });

  const paraPending = run(ctx, front, { type: "paraphrase-card", cardId: x, cardRevision: 1, text: "느리면 안 된다는 뜻" }).paraphraseId as string;
  const paraConfirmed = run(ctx, organizer, { type: "paraphrase-card", cardId: x, cardRevision: 1, text: "성능 한도가 먼저" }).paraphraseId as string;
  run(ctx, design, { type: "respond-paraphrase", paraphraseId: paraConfirmed, verdict: "confirmed", reason: null });
  const paraOther = run(ctx, front, { type: "paraphrase-card", cardId: y, cardRevision: 1, text: "캐시는 뒤로" }).paraphraseId as string;

  const now = ctx.now();
  const cite = (id: string) => [{ type: "card" as const, id, revision: 1 }];
  const div = (id: string, status: "candidate" | "accepted" | "declined", cardId: string) => insert(ctx.db, "divergences", {
    id, meetingId, agendaId: agenda[0].id, caseIds: [], category: "constraint", summary: "s", participantIds: [design.participantId, front.participantId],
    citations: cite(cardId), route: "inform", inform: null, origin: "ai", aiRunId: null, status, declineReason: status === "declined" ? "r" : null,
    mergedInto: null, evidenceChanged: false, createdAt: now, triagedBy: null, triagedAt: null,
  });
  div("div_cand", "candidate", x);
  div("div_acc", "accepted", x);
  div("div_decl", "declined", x);
  div("div_other", "accepted", y);

  const dec = (id: string, status: "draft" | "approved" | "rejected", divergenceIds: string[], precedentId: string | null) => insert(ctx.db, "decisions", {
    id, meetingId, agendaId: agenda[0].id, divergenceIds, ownerId: organizer.participantId, statement: "결정", rationale: "이유", dissent: null,
    consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null, origin: "manual", aiRunId: null, revision: 1, status,
    evidenceChanged: false, approvedRevision: status === "approved" ? 1 : null, approvedAt: status === "approved" ? now : null, precedentId, createdAt: now, updatedAt: now,
  });
  dec("dec_draft", "draft", ["div_acc"], null);
  dec("dec_draft_other", "draft", ["div_other"], null);
  dec("dec_rejected", "rejected", ["div_acc"], null);
  dec("dec_approved", "approved", ["div_cand"], "prc_1");
  dec("dec_approved_other", "approved", ["div_other"], "prc_2");

  const snapshot = {
    meetingTitle: "출시 범위 회의", goal: null, agendaQuestion: "애니메이션을 넣나?", owner: { name: "가람", roleLabel: "PM" }, cases: [], divergences: [],
    decision: { statement: "결정", rationale: "이유", dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, origin: "manual" as const },
    actions: [], approvedAt: now,
  };
  const prc = (id: string, seq: number, decisionId: string) => insert(ctx.db, "precedents", {
    id, seq, code: `BM-000${seq}`, decisionId, meetingId, snapshot, status: "active", supersededBy: null, supersedes: null, evidenceChanged: false, createdAt: now,
  });
  prc("prc_1", 1, "dec_approved");
  prc("prc_2", 2, "dec_approved_other");

  return { ...s, x, y, paraPending, paraConfirmed, paraOther, snapshot };
}

function assertCascade(f: ReturnType<typeof cascadeFixture>) {
  const { ctx } = f;
  const para = (id: string) => get(ctx.db, "paraphrases", { id })?.status;
  assert.equal(para(f.paraPending), "stale");
  assert.equal(para(f.paraConfirmed), "stale");
  assert.equal(para(f.paraOther), "pending", "다른 카드의 바꿔 말하기는 그대로");

  const divChanged = (id: string) => get(ctx.db, "divergences", { id })?.evidenceChanged;
  assert.equal(divChanged("div_cand"), true);
  assert.equal(divChanged("div_acc"), true);
  assert.equal(divChanged("div_decl"), true, "기각한 항목도 표시한다(되살렸을 때 근거가 바뀐 줄 알도록)");
  assert.equal(divChanged("div_other"), false);

  const decision = (id: string) => get(ctx.db, "decisions", { id });
  assert.equal(decision("dec_draft")?.evidenceChanged, true);
  assert.equal(decision("dec_draft_other")?.evidenceChanged, false);
  assert.equal(decision("dec_rejected")?.evidenceChanged, false);
  const approved = decision("dec_approved");
  assert.deepEqual([approved?.evidenceChanged, approved?.revision, approved?.status], [false, 1, "approved"], "승인된 결정은 고치지 않는다");

  const p1 = get(ctx.db, "precedents", { id: "prc_1" });
  assert.equal(p1?.evidenceChanged, true);
  assert.deepEqual(p1?.snapshot, f.snapshot, "판례 snapshot은 그대로");
  assert.equal(p1?.status, "active");
  assert.equal(get(ctx.db, "precedents", { id: "prc_2" })?.evidenceChanged, false);
}

test("update-card(shared): revision+1, 바꿔 말하기 stale, 분류 항목·draft 결정·판례에 근거 변경 표시", () => {
  const f = cascadeFixture();
  const r = run(f.ctx, f.design, { type: "update-card", cardId: f.x, kind: "constraint", text: "애니메이션은 30fps 안에서", expectedRevision: 1 });
  assert.equal(r.revision, 2);
  const card = get(f.ctx.db, "cards", { id: f.x });
  assert.deepEqual([card?.status, card?.revision, card?.text], ["shared", 2, "애니메이션은 30fps 안에서"]);
  assertCascade(f);
  const event = lastEvent(f.ctx, f.meetingId);
  assert.deepEqual([event.type, event.privateTo, event.revision], ["card.updated", null, 2]);
});

test("update-card(shared): 종류만 바뀌어도 revision+1과 연쇄가 일어난다", () => {
  const f = cascadeFixture();
  run(f.ctx, f.design, { type: "update-card", cardId: f.x, kind: "requirement", text: "애니메이션은 60fps 안에서", expectedRevision: 1 });
  assert.equal(get(f.ctx.db, "cards", { id: f.x })?.revision, 2);
  assertCascade(f);
});

test("update-card(shared): 내용이 같으면 연쇄가 없다", () => {
  const f = cascadeFixture();
  run(f.ctx, f.design, { type: "update-card", cardId: f.x, kind: "constraint", text: "애니메이션은 60fps 안에서", expectedRevision: 1 });
  assert.equal(get(f.ctx.db, "cards", { id: f.x })?.revision, 1);
  assert.equal(get(f.ctx.db, "paraphrases", { id: f.paraPending })?.status, "pending");
  assert.equal(get(f.ctx.db, "divergences", { id: "div_acc" })?.evidenceChanged, false);
});

test("update-card(shared): revision 불일치 conflict는 연쇄를 남기지 않는다", () => {
  const f = cascadeFixture();
  assertDomainError(() => run(f.ctx, f.design, { type: "update-card", cardId: f.x, kind: "constraint", text: "다름", expectedRevision: 5 }), "conflict");
  assert.equal(get(f.ctx.db, "paraphrases", { id: f.paraPending })?.status, "pending");
  assert.equal(get(f.ctx.db, "precedents", { id: "prc_1" })?.evidenceChanged, false);
});

test("withdraw-card(shared): withdrawn이 되고 같은 연쇄가 일어난다(이벤트 공유)", () => {
  const f = cascadeFixture();
  run(f.ctx, f.design, { type: "withdraw-card", cardId: f.x });
  const card = get(f.ctx.db, "cards", { id: f.x });
  assert.deepEqual([card?.status, card?.revision], ["withdrawn", 1]);
  assertCascade(f);
  const event = lastEvent(f.ctx, f.meetingId);
  assert.deepEqual([event.type, event.privateTo], ["card.withdrawn", null]);
});
test("#16 카드 수정 연쇄: 그 카드의 바꿔 말하기(거절된 것 포함)를 인용한 분류 항목과 그 draft 결정도 evidenceChanged", () => {
  const f = cascadeFixture();
  const { ctx, meetingId, design, front, agenda } = f;
  // 거절된 바꿔 말하기(비교 단계 입력·인용 대상)
  const rejected = run(ctx, front, { type: "paraphrase-card", cardId: f.x, cardRevision: 1, text: "애니메이션을 빼자는 뜻" }).paraphraseId as string;
  run(ctx, design, { type: "respond-paraphrase", paraphraseId: rejected, verdict: "rejected", reason: "그 뜻이 아님" });
  const now = ctx.now();
  const divByPara = (id: string, paraphraseId: string) => insert(ctx.db, "divergences", {
    id, meetingId, agendaId: agenda[0].id, caseIds: [], category: "term", summary: "말뜻", participantIds: [design.participantId, front.participantId],
    citations: [{ type: "paraphrase", id: paraphraseId, revision: 1 }], route: "decide", inform: null, origin: "manual", aiRunId: null, status: "accepted",
    declineReason: null, mergedInto: null, evidenceChanged: false, createdAt: now, triagedBy: null, triagedAt: null,
  });
  divByPara("div_para_rej", rejected);
  divByPara("div_para_conf", f.paraConfirmed);
  divByPara("div_para_other", f.paraOther);
  insert(ctx.db, "decisions", {
    id: "dec_para", meetingId, agendaId: agenda[0].id, divergenceIds: ["div_para_rej"], ownerId: f.organizer.participantId, statement: "결정", rationale: "이유",
    dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null, origin: "manual", aiRunId: null, revision: 1,
    status: "draft", evidenceChanged: false, approvedRevision: null, approvedAt: null, precedentId: null, createdAt: now, updatedAt: now,
  });
  run(ctx, design, { type: "update-card", cardId: f.x, kind: "constraint", text: "애니메이션은 30fps 안에서", expectedRevision: 1 });
  const changed = (id: string) => get(ctx.db, "divergences", { id })?.evidenceChanged;
  assert.equal(changed("div_para_rej"), true, "거절된 바꿔 말하기 인용");
  assert.equal(changed("div_para_conf"), true, "확인된 바꿔 말하기 인용(이번 연쇄에서 stale이 된 것)");
  assert.equal(changed("div_para_other"), false, "다른 카드의 바꿔 말하기");
  assert.equal(get(ctx.db, "decisions", { id: "dec_para" })?.evidenceChanged, true);
});
// ── submit-stance ───────────────────────────────────────

test("submit-stance: draft 카드 전부 shared, submittedAt 기록, 공유 이벤트. deferred 후보는 괜찮다", () => {
  const { ctx, meetingId, design, agenda } = setup();
  insertCandidate(ctx, design, { agendaId: agenda[0].id, status: "deferred" });
  insertCandidate(ctx, design, { agendaId: agenda[0].id, status: "excluded" });
  const goal = goalCard(ctx, design);
  const a = run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "constraint", text: "a" }).cardId as string;
  const withdrawn = run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "constraint", text: "w" }).cardId as string;
  run(ctx, design, { type: "withdraw-card", cardId: withdrawn });
  const r = run(ctx, design, { type: "submit-stance" });
  assert.equal(r.sharedCards, 2);
  assert.equal(get(ctx.db, "cards", { id: goal })?.status, "shared");
  assert.equal(get(ctx.db, "cards", { id: a })?.status, "shared");
  assert.equal(get(ctx.db, "cards", { id: withdrawn })?.status, "withdrawn");
  assert.ok(get(ctx.db, "submissions", { participantId: design.participantId })?.submittedAt);
  const event = lastEvent(ctx, meetingId);
  assert.deepEqual([event.type, event.privateTo, event.actorId], ["stance.submitted", null, design.participantId]);
});

test("submit-stance: pending 후보가 있거나 목적 이해 카드가 없거나 이미 제출했으면 invalid", () => {
  const { ctx, design, agenda } = setup();
  assertDomainError(() => run(ctx, design, { type: "submit-stance" }), "invalid", /목적 이해 카드/);
  // 철회한 목적 카드는 세지 않는다.
  const g = goalCard(ctx, design);
  run(ctx, design, { type: "withdraw-card", cardId: g });
  assertDomainError(() => run(ctx, design, { type: "submit-stance" }), "invalid", /목적 이해 카드/);
  goalCard(ctx, design);
  const c = insertCandidate(ctx, design, { agendaId: agenda[0].id });
  assertDomainError(() => run(ctx, design, { type: "submit-stance" }), "invalid", /1개 남아/);
  assert.equal(get(ctx.db, "submissions", { participantId: design.participantId })?.submittedAt, null);
  run(ctx, design, { type: "resolve-candidate", candidateId: c.id, action: "defer", text: null, kind: null, agendaId: null });
  run(ctx, design, { type: "submit-stance" });
  assertDomainError(() => run(ctx, design, { type: "submit-stance" }), "invalid", /이미 입장을 제출/);
});

// ── 제출할 때 원문 파기 ──────────────────────────────────

test("submit-stance: 작업물 원문을 지우고 purgedAt을 남긴다. 이름·줄 수·후보 인용은 남는다", () => {
  const { ctx, design, agenda } = setup();
  const artifactId = addArtifact(ctx, design, "notes.md", "첫 줄\n둘째 줄\n");
  const candidate = insertCandidate(ctx, design, { agendaId: agenda[0].id, evidence: [{ artifactId, startLine: 2, endLine: 2, quote: "둘째 줄" }] });
  run(ctx, design, { type: "resolve-candidate", candidateId: candidate.id, action: "include", text: null, kind: null, agendaId: agenda[0].id });
  goalCard(ctx, design);

  const before = get(ctx.db, "artifacts", { id: artifactId });
  assert.equal(before?.content, "첫 줄\n둘째 줄\n");
  assert.equal(before?.purgedAt, null);

  run(ctx, design, { type: "submit-stance" });

  const after = get(ctx.db, "artifacts", { id: artifactId });
  assert.equal(after?.content, "", "제출하면 원문은 서버에 남지 않는다");
  assert.ok(after?.purgedAt, "지운 시각을 남긴다");
  assert.deepEqual(
    [after?.name, after?.lineCount, after?.sha256],
    [before?.name, before?.lineCount, before?.sha256],
    "무엇을 냈는지는 이름·줄 수·해시로 남는다",
  );
  // 후보의 근거 인용은 남는다(카드로 넘어가는 유일한 원문 조각).
  assert.equal(get(ctx.db, "candidates", { id: candidate.id })?.evidence[0].quote, "둘째 줄");
});

test("submit-stance: 제출 뒤에는 작업물을 올릴 수 없고, 지운 작업물로 다시 뽑을 수 없다", () => {
  const { ctx, design } = setup();
  const artifactId = addArtifact(ctx, design, "notes.md", "첫 줄\n");
  submit(ctx, design);

  assertDomainError(() => addArtifact(ctx, design, "later.md", "제출 뒤 내용"), "invalid", /제출한 뒤에는 작업물 원문/);
  assertDomainError(
    () => run(ctx, design, { type: "run-extraction", artifactIds: [artifactId] }),
    "invalid",
    /원문은 제출할 때 지웠습니다/,
  );
});

test("submit-stance: 추출이 돌고 있으면 제출을 거부한다(파기 전에 결과를 받게)", () => {
  const { ctx, meetingId, design } = setup();
  const artifactId = addArtifact(ctx, design, "notes.md", "첫 줄\n");
  goalCard(ctx, design);
  const now = ctx.now();
  insert(ctx.db, "aiRuns", {
    id: "run_live", meetingId,
    stage: "extract", targetId: null, model: "claude-sonnet-5-5", effort: "low", status: "running", error: null,
    actorId: design.participantId, privateTo: design.participantId, inputHash: "h", request: { artifactIds: [artifactId] },
    staleInput: false, created: 1, dropped: 0, skipped: 0, inputChars: 0, usage: null, startedAt: now, finishedAt: null,
  });
  assertDomainError(() => run(ctx, design, { type: "submit-stance" }), "invalid", /뽑는 중입니다/);
  assert.equal(get(ctx.db, "artifacts", { id: artifactId })?.content, "첫 줄\n");
});

test("원문 파기 & 파일 권한: submit-stance·submit-response 뒤 artifacts·pastes 원문은 DB/WAL 파일에 남지 않고 DB 파일 권한은 0600이다", () => {
  const ART_MARKER = "SECRET_ARTIFACT_MARKER_9f3ac1";
  const PASTE_MARKER = "SECRET_PASTE_MARKER_7d2be4";
  const dir = mkdtempSync(join(tmpdir(), "bm-purge-"));
  const path = join(dir, "beforemeet.sqlite");
  try {
    const ctx = makeTestCtx({ path });
    for (const f of readdirSync(dir)) {
      assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600, `${f} 권한은 0600`);
    }
    const created = createMeeting(ctx, {
      title: "파기 검증", scheduledAt: null, goal: "원문이 파일에 남는지 본다", nonGoals: null, successCriteria: null,
      organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "개발" }],
      agenda: [{ question: "A안?", context: null, ownerIndex: 0, reversibility: "two-way" }],
    });
    const [org, dev] = created.participants.map((p) => resolveActor(ctx, p.token));
    const agendaId = list(ctx.db, "agenda", { meetingId: created.meetingId })[0].id;

    // 1. 작업물 경로 파기
    addArtifact(ctx, org, "notes.md", `${ART_MARKER}\n둘째 줄\n`);
    run(ctx, org, { type: "create-card", agendaId: null, kind: "goal", text: "목적" });
    run(ctx, org, { type: "submit-stance" });
    assert.equal(get(ctx.db, "artifacts", { name: "notes.md" })?.content, "");

    // 2. 붙여넣기(pastes) 경로 파기
    run(ctx, dev, { type: "add-paste", agendaId, label: "내부로그", content: `${PASTE_MARKER}\n민감 줄` });
    run(ctx, dev, { type: "save-response", agendaId, thought: "A안 찬성", blocker: null, expectedRevision: null });
    run(ctx, dev, { type: "submit-response", agendaId, expectedRevision: 1, expectedSummaryRevision: null });
    assert.equal(list(ctx.db, "pastes", { participantId: dev.participantId })[0].content, null);

    ctx.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const files = readdirSync(dir);
    for (const marker of [ART_MARKER, PASTE_MARKER]) {
      const hits = files.filter((f) => readFileSync(join(dir, f)).includes(marker));
      assert.deepEqual(hits, [], `${marker} 원문이 남은 파일: ${hits.join(", ")}`);
    }
    ctx.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── paraphrase-card ─────────────────────────────────────

function paraphraseFixture() {
  const s = setup();
  const { ctx, design, front, agenda } = s;
  const cardId = run(ctx, design, { type: "create-card", agendaId: agenda[0].id, kind: "constraint", text: "60fps 안에서" }).cardId as string;
  submit(ctx, design);
  return { ...s, cardId, frontSubmit: () => submit(ctx, front) };
}

test("paraphrase-card: 제출한 사람이 남의 shared 카드를 현재 revision으로 바꿔 말한다", () => {
  const f = paraphraseFixture();
  f.frontSubmit();
  const { paraphraseId } = run(f.ctx, f.front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "느리면 안 된다" });
  const p = get(f.ctx.db, "paraphrases", { id: paraphraseId as string });
  assert.deepEqual([p?.status, p?.cardRevision, p?.authorId, p?.cardId, p?.reason, p?.respondedAt], ["pending", 1, f.front.participantId, f.cardId, null, null]);
  const event = lastEvent(f.ctx, f.meetingId);
  assert.deepEqual([event.type, event.privateTo], ["paraphrase.created", null]);
});

test("paraphrase-card: 같은 작성자의 pending 바꿔 말하기는 stale로 바꾸고 새로 만든다", () => {
  const f = paraphraseFixture();
  f.frontSubmit();
  const first = run(f.ctx, f.front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "첫 번째" }).paraphraseId as string;
  const byOrganizer = (() => {
    submit(f.ctx, f.organizer);
    return run(f.ctx, f.organizer, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "여는 사람" }).paraphraseId as string;
  })();
  const second = run(f.ctx, f.front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "두 번째" }).paraphraseId as string;
  assert.notEqual(first, second);
  assert.equal(get(f.ctx.db, "paraphrases", { id: first })?.status, "stale");
  assert.equal(get(f.ctx.db, "paraphrases", { id: second })?.status, "pending");
  assert.equal(get(f.ctx.db, "paraphrases", { id: byOrganizer })?.status, "pending", "다른 작성자 것은 그대로");
});

test("paraphrase-card: 미제출자는 forbidden, 자기 카드·철회 카드는 invalid, 남의 draft는 not_found, revision 불일치는 conflict", () => {
  const f = paraphraseFixture();
  const { ctx, design, front, agenda } = f;
  assertDomainError(() => run(ctx, front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "t" }), "forbidden", /제출해야/);
  const frontDraft = run(ctx, front, { type: "create-card", agendaId: agenda[0].id, kind: "question", text: "초안" }).cardId as string;
  f.frontSubmit();
  // front의 초안은 제출로 shared가 됐다. 남의 draft 카드로는 아직 제출하지 않은 여는 사람의 카드를 쓴다.
  assert.equal(get(ctx.db, "cards", { id: frontDraft })?.status, "shared");
  const organizerDraft = run(ctx, f.organizer, { type: "create-card", agendaId: agenda[0].id, kind: "question", text: "여는 사람 초안" }).cardId as string;
  assertDomainError(() => run(ctx, front, { type: "paraphrase-card", cardId: organizerDraft, cardRevision: 1, text: "t" }), "not_found");
  assertDomainError(() => run(ctx, front, { type: "paraphrase-card", cardId: frontDraft, cardRevision: 1, text: "t" }), "invalid", /자기 카드/);
  assertDomainError(() => run(ctx, front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 2, text: "t" }), "conflict");
  run(ctx, design, { type: "update-card", cardId: f.cardId, kind: "constraint", text: "30fps 안에서", expectedRevision: 1 });
  assertDomainError(() => run(ctx, front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "t" }), "conflict");
  run(ctx, front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 2, text: "t" });
  run(ctx, design, { type: "withdraw-card", cardId: f.cardId });
  assertDomainError(() => run(ctx, front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 2, text: "t" }), "invalid", /철회/);
});

// ── respond-paraphrase ──────────────────────────────────

test("respond-paraphrase: 카드 소유자가 확인하거나 사유와 함께 거절한다", () => {
  const f = paraphraseFixture();
  f.frontSubmit();
  submit(f.ctx, f.organizer);
  const a = run(f.ctx, f.front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "느리면 안 된다" }).paraphraseId as string;
  const b = run(f.ctx, f.organizer, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "애니메이션 금지" }).paraphraseId as string;
  run(f.ctx, f.design, { type: "respond-paraphrase", paraphraseId: a, verdict: "confirmed", reason: null });
  const pa = get(f.ctx.db, "paraphrases", { id: a });
  assert.deepEqual([pa?.status, pa?.reason], ["confirmed", null]);
  assert.ok(pa?.respondedAt);
  assert.deepEqual([lastEvent(f.ctx, f.meetingId).type, lastEvent(f.ctx, f.meetingId).revision], ["paraphrase.confirmed", 1]);
  run(f.ctx, f.design, { type: "respond-paraphrase", paraphraseId: b, verdict: "rejected", reason: "금지가 아니라 한도" });
  const pb = get(f.ctx.db, "paraphrases", { id: b });
  assert.deepEqual([pb?.status, pb?.reason], ["rejected", "금지가 아니라 한도"]);
  assert.equal(lastEvent(f.ctx, f.meetingId).type, "paraphrase.rejected");
});

test("respond-paraphrase: 소유자가 아니면 forbidden, pending이 아니면 invalid, 거절 사유가 없으면 invalid", () => {
  const f = paraphraseFixture();
  f.frontSubmit();
  const a = run(f.ctx, f.front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "느리면 안 된다" }).paraphraseId as string;
  assertDomainError(() => run(f.ctx, f.front, { type: "respond-paraphrase", paraphraseId: a, verdict: "confirmed", reason: null }), "forbidden");
  assertDomainError(() => run(f.ctx, f.organizer, { type: "respond-paraphrase", paraphraseId: a, verdict: "confirmed", reason: null }), "forbidden");
  assertDomainError(() => run(f.ctx, f.design, { type: "respond-paraphrase", paraphraseId: a, verdict: "rejected", reason: null }), "invalid", /사유/);
  assertDomainError(() => run(f.ctx, f.design, { type: "respond-paraphrase", paraphraseId: a, verdict: "rejected", reason: "   " }), "invalid", /사유/);
  assert.equal(get(f.ctx.db, "paraphrases", { id: a })?.status, "pending");
  run(f.ctx, f.design, { type: "respond-paraphrase", paraphraseId: a, verdict: "confirmed", reason: null });
  assertDomainError(() => run(f.ctx, f.design, { type: "respond-paraphrase", paraphraseId: a, verdict: "rejected", reason: "r" }), "invalid", /이미 답했/);
  assertDomainError(() => run(f.ctx, f.design, { type: "respond-paraphrase", paraphraseId: "para_9999", verdict: "confirmed", reason: null }), "not_found");
});

test("respond-paraphrase: 카드가 고쳐져 stale이 된 바꿔 말하기에는 답할 수 없다", () => {
  const f = paraphraseFixture();
  f.frontSubmit();
  const a = run(f.ctx, f.front, { type: "paraphrase-card", cardId: f.cardId, cardRevision: 1, text: "느리면 안 된다" }).paraphraseId as string;
  run(f.ctx, f.design, { type: "update-card", cardId: f.cardId, kind: "constraint", text: "30fps 안에서", expectedRevision: 1 });
  assert.equal(get(f.ctx.db, "paraphrases", { id: a })?.status, "stale");
  assertDomainError(() => run(f.ctx, f.design, { type: "respond-paraphrase", paraphraseId: a, verdict: "confirmed", reason: null }), "invalid");
});

test("respond-paraphrase: pending인데 카드 revision이 다르면(직접 쓴 행) invalid", () => {
  const f = paraphraseFixture();
  const now = f.ctx.now();
  // 연쇄를 거치지 않고 어긋난 상태를 직접 만든다.
  f.ctx.db.prepare("UPDATE cards SET revision = 2 WHERE id = ?").run(f.cardId);
  insert(f.ctx.db, "paraphrases", { id: "para_odd", meetingId: f.meetingId, cardId: f.cardId, cardRevision: 1, authorId: f.front.participantId, text: "t", status: "pending", reason: null, createdAt: now, respondedAt: null });
  assertDomainError(() => run(f.ctx, f.design, { type: "respond-paraphrase", paraphraseId: "para_odd", verdict: "confirmed", reason: null }), "invalid", /카드가 바뀐/);
});
