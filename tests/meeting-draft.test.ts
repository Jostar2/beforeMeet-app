import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeTestCtx } from "./helpers";
import { MeetingDraftRequestSchema } from "@/domain/meeting-draft";
import { DomainError } from "@/domain/errors";
import { estimateMeetingDraft, generateMeetingDraft } from "@/server/meeting-draft";
import { setPlan, setStageSettings } from "@/server/settings";
import { monthChars } from "@/server/usage";
import { openDb, SCHEMA_VERSION } from "@/server/db";
import { AiCallError, FixtureTransport, type AiTransport } from "@/ai/transport";
import { POST } from "@/app/api/meeting-draft/route";

const fixtureDir = join(process.cwd(), "e2e/fixtures/ai");
const output = () => JSON.parse(readFileSync(join(fixtureDir, "meeting-draft.json"), "utf8"));
const input = { files: [{ name: "release.md", content: "PRIVATE_SOURCE_출시는 결제 안정화부터 검토합니다.\n다국어 지원의 일정은 미정입니다." }], instruction: "PRIVATE_INSTRUCTION_배포 범위를 먼저 검토" };
const approval = (e: ReturnType<typeof estimateMeetingDraft>) => ({ expectedInputHash: e.inputHash, requestId: e.requestId });
const code = (name: string) => (e: unknown) => e instanceof DomainError && e.code === name;
const rows = (ctx: ReturnType<typeof makeTestCtx>) => ctx.db.prepare("SELECT * FROM meetingDraftRuns").all() as { status: string; inputChars: number; usage: string | null }[];

test("생성 전 초안: 근거 검증·불명확사항·사용량만 남기고 회의/원문/초안을 저장하지 않는다", async () => {
  const ctx = makeTestCtx();
  try {
    const e = estimateMeetingDraft(ctx, input);
    assert.equal(rows(ctx).length, 0, "예상은 실행을 만들지 않는다");
    const result = await generateMeetingDraft(ctx, input, approval(e), new FixtureTransport(fixtureDir));
    assert.equal(result.draft.agenda.length, 1);
    assert.equal(result.draft.agenda[0].evidence[0].quote, input.files[0].content.split("\n")[0]);
    assert.equal(result.draft.nonGoals, null);
    assert.ok(result.draft.uncertainties.length > 0);
    for (const table of ["meetings", "participants", "agenda", "artifacts", "cards", "aiRuns"]) assert.equal((ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 0);
    assert.equal(rows(ctx)[0].status, "succeeded");
    assert.equal(rows(ctx)[0].inputChars, e.runChars);
    assert.equal(monthChars(ctx.db, ctx.now()), e.runChars);
    assert.equal(JSON.stringify(rows(ctx)).includes("PRIVATE_"), false);
    assert.equal(JSON.stringify(rows(ctx)).includes(result.draft.title), false);
    await assert.rejects(generateMeetingDraft(ctx, input, approval(e), new FixtureTransport(fixtureDir)), code("conflict"));
  } finally { ctx.db.close(); }
});

test("전송 확인: 자료·설정 변경 충돌, 이름·입력 제한, 참가자 임의확정 출력 거부", async () => {
  const ctx = makeTestCtx();
  try {
    const e = estimateMeetingDraft(ctx, input);
    await assert.rejects(generateMeetingDraft(ctx, { ...input, instruction: "바뀐 설명" }, approval(e), new FixtureTransport(fixtureDir)), code("conflict"));
    setStageSettings(ctx.db, [{ stage: "extract", model: "claude-opus-5-5", effort: "high" }]);
    await assert.rejects(generateMeetingDraft(ctx, input, approval(e), new FixtureTransport(fixtureDir)), code("conflict"));
    assert.throws(() => estimateMeetingDraft(ctx, { files: [{ name: ".env", content: "SECRET=1" }] }), code("invalid"));
    assert.throws(() => estimateMeetingDraft(ctx, { files: [{ name: "huge.md", content: "가".repeat(125000) }] }), code("invalid"));
    assert.equal(MeetingDraftRequestSchema.safeParse({ action: "estimate", files: Array.from({ length: 21 }, () => input.files[0]) }).success, false);
    let calls = 0;
    const bad: AiTransport = { async callStructured(req) { calls++; return { output: { ...output(), participants: [{ name: "가짜 참석자" }] }, usage: null, model: req.model }; } };
    const fresh = estimateMeetingDraft(ctx, input);
    await assert.rejects(generateMeetingDraft(ctx, input, approval(fresh), bad), code("ai_failed"));
    assert.equal(calls, 2, "구조 오류는 1회만 재시도한다");
    assert.ok(rows(ctx)[0].inputChars > fresh.runChars);
  } finally { ctx.db.close(); }
});

test("근거가 실제 파일/줄을 벗어나면 초안 전체를 반환하지 않는다", async () => {
  const ctx = makeTestCtx();
  try {
    const bad: AiTransport = { async callStructured(req) { const v = output(); v.agenda[0].evidence[0].fileIndex = 99; return { output: v, usage: null, model: req.model }; } };
    await assert.rejects(generateMeetingDraft(ctx, input, approval(estimateMeetingDraft(ctx, input)), bad), /근거를 확인하지 못/);
    assert.equal(rows(ctx)[0].status, "failed");
  } finally { ctx.db.close(); }
});

test("동시 생성은 예약으로 한도를 지키고 같은 자료·requestId는 중복 호출하지 않는다", async () => {
  const ctx = makeTestCtx();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const waiting: AiTransport = { async callStructured(req) { calls++; await gate; return { output: output(), usage: null, model: req.model }; } };
  try {
    const e = estimateMeetingDraft(ctx, input);
    const first = generateMeetingDraft(ctx, input, approval(e), waiting);
    await assert.rejects(generateMeetingDraft(ctx, input, { ...approval(e), requestId: randomUUID() }, waiting), code("conflict"));
    const other = { ...input, instruction: "다른 초안" };
    const second = generateMeetingDraft(ctx, other, approval(estimateMeetingDraft(ctx, other)), waiting);
    const third = { ...input, instruction: "세 번째 초안" };
    await assert.rejects(generateMeetingDraft(ctx, third, approval(estimateMeetingDraft(ctx, third)), waiting), code("rate_limited"));
    assert.equal(calls, 2);
    assert.ok(monthChars(ctx.db, ctx.now()) > e.runChars, "진행 중에도 예약한 사용량을 월계량에 포함한다");
    release(); await Promise.all([first, second]);
  } finally { release(); ctx.db.close(); }
});

test("실패와 재시도도 계량하고 free 월한도는 호출 전에 차단한다", async () => {
  const ctx = makeTestCtx();
  try {
    let calls = 0;
    const failing: AiTransport = { async callStructured() { calls++; throw new AiCallError("PRIVATE_PROVIDER_BODY", "http", 500); } };
    const e = estimateMeetingDraft(ctx, input);
    await assert.rejects(generateMeetingDraft(ctx, input, approval(e), failing), (error: unknown) => error instanceof DomainError && error.code === "ai_failed" && !error.message.includes("PRIVATE_"));
    assert.equal(calls, 1);
    assert.equal(rows(ctx)[0].inputChars, e.runChars);
    setPlan(ctx.db, "free");
    ctx.db.prepare("UPDATE meetingDraftRuns SET inputChars = 99999").run();
    const blocked = estimateMeetingDraft(ctx, input);
    assert.equal(blocked.blocked?.code, "rate_limited");
    await assert.rejects(generateMeetingDraft(ctx, input, approval(blocked), failing), code("rate_limited"));
    assert.equal(calls, 1);
  } finally { ctx.db.close(); }
});

test("v7→v8: 기존 회의를 유지하고 원문 없는 실행 계량 테이블만 추가한다", () => {
  const dir = mkdtempSync(join(tmpdir(), "bm-draft-migrate-"));
  const path = join(dir, "db.sqlite");
  let db = openDb(path);
  try {
    db.prepare("INSERT INTO settings(key,value) VALUES (?,?)").run("preserved", "기존 값");
    db.exec("DROP TABLE meetingDraftRuns; PRAGMA user_version = 7");
    db.close(); db = openDb(path);
    assert.equal((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, SCHEMA_VERSION);
    assert.equal((db.prepare("SELECT value FROM settings WHERE key='preserved'").get() as { value: string }).value, "기존 값");
    const cols = db.prepare("PRAGMA table_info(meetingDraftRuns)").all() as { name: string }[];
    assert.ok(!cols.some((c) => /content|files|draft|prompt|output/i.test(c.name)));
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

const previousAdmin = process.env.BM_ADMIN;
after(() => { if (previousAdmin === undefined) delete process.env.BM_ADMIN; else process.env.BM_ADMIN = previousAdmin; });
test("초안 API는 관리자·same-origin을 본문 읽기보다 먼저 검사한다", async () => {
  process.env.BM_ADMIN = "0";
  const denied = await POST(new Request("http://127.0.0.1/api/meeting-draft", { method: "POST", body: "invalid json" }));
  assert.equal(denied.status, 403);
  process.env.BM_ADMIN = "1";
  const cross = await POST(new Request("http://127.0.0.1/api/meeting-draft", { method: "POST", headers: { origin: "https://example.com", host: "127.0.0.1" }, body: "invalid json" }));
  assert.equal(cross.status, 403);
  const large = await POST(new Request("http://127.0.0.1/api/meeting-draft", { method: "POST", headers: { "content-length": String(6 * 1024 * 1024) }, body: "x" }));
  assert.equal(large.status, 422);
});


test("자료가 부족하면 빈 안건 결과를 공유 초안으로 반환하지 않고 보완할 정보를 안내한다", async () => {
  const ctx = makeTestCtx();
  try {
    const sparse: AiTransport = { async callStructured(req) { return { output: { ...output(), agenda: [], uncertainties: ["무엇을 결정할지 정보가 부족합니다."] }, usage: null, model: req.model }; } };
    await assert.rejects(generateMeetingDraft(ctx, input, approval(estimateMeetingDraft(ctx, input)), sparse), /안건을 도출할 자료가 부족/);
    assert.equal(rows(ctx)[0].status, "failed");
  } finally { ctx.db.close(); }
});
