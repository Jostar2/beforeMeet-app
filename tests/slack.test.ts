// Slack 연동: Block Kit 페이로드, 설정 저장·검증, 서명 검증. 전송은 가짜 fetch로 확인한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { makeTestCtx } from "./helpers";
import { alignDoneNotice, collectNotice, escapeMrkdwn, reminderNotice, responseModal } from "@/domain/slack-blocks";
import { getSlackSettings, sendWebhook, setSlackSettings, slackStatus, verifySlackSignature } from "@/server/slack";
import { DomainError } from "@/domain/errors";

const WEBHOOK = "https://hooks.slack.com/services/T000/B000/xxxx";
const BOT = "xoxb-1234-5678-abcdef";
const SECRET = "0123456789abcdef0123456789abcdef";

function ctxWithSlack() {
  const ctx = makeTestCtx();
  setSlackSettings(ctx.db, { webhookUrl: WEBHOOK, botToken: BOT, signingSecret: SECRET });
  return ctx;
}

// ── Block Kit ──────────────────────────────────────────────

test("escapeMrkdwn: 멘션·링크가 되지 않게 꺾쇠와 앰퍼샌드를 바꾼다", () => {
  assert.equal(escapeMrkdwn("@here <!channel> a & b"), "@here &lt;!channel&gt; a &amp; b");
});

test("collectNotice: 안건 수·마감·답변하기 버튼이 들어가고 참석자를 멘션하지 않는다", () => {
  const m = collectNotice({
    meetingId: "mtg_1", title: "배포 범위 회의", scheduledAt: "2026-11-10T01:00:00.000Z",
    pendingCount: 3, closesAt: "2026-11-09T01:00:00.000Z", appUrl: "http://x", linkUrl: "http://x/p/tok",
  });
  const text = JSON.stringify(m.blocks);
  assert.ok(text.includes("안건 *3개*"));
  assert.ok(text.includes("2026-11-09"));
  assert.ok(text.includes("open_response_modal"));
  assert.ok(!text.includes("<!channel>"), "멘션을 넣지 않는다");
  assert.ok(m.text.length > 0, "알림 목록용 대체 문장이 있다");
});

test("collectNotice: 제목의 꺾쇠는 이스케이프한다", () => {
  const m = collectNotice({
    meetingId: "mtg_1", title: "<!channel> 모여라", scheduledAt: null,
    pendingCount: 1, closesAt: null, appUrl: "http://x", linkUrl: "http://x/p/tok",
  });
  const text = JSON.stringify(m.blocks);
  assert.ok(!text.includes("<!channel>"));
  assert.ok(text.includes("&lt;!channel&gt;"));
});

test("alignDoneNotice: 참여율이 낮으면 몇 명 중 몇 명인지 붙인다", () => {
  const m = alignDoneNotice({ title: "회의", counts: { agreed: 2, share: 1, decide: 3 }, participants: 3, total: 5, linkUrl: "http://x/p/tok" });
  const text = JSON.stringify(m.blocks);
  assert.ok(text.includes("5명 중 3명 참여"));
  assert.ok(text.includes("*3개*"));
});

test("alignDoneNotice: 전원 참여면 참여율 문구가 없다", () => {
  const m = alignDoneNotice({ title: "회의", counts: { agreed: 1, share: 0, decide: 1 }, participants: 5, total: 5, linkUrl: "http://x/p/tok" });
  assert.ok(!JSON.stringify(m.blocks).includes("참여"));
});

test("reminderNotice: 마감 시각을 UTC로 보여 준다", () => {
  const m = reminderNotice({ title: "회의", pendingCount: 2, closesAt: "2026-11-09T01:30:00.000Z", meetingId: "mtg_1" });
  assert.ok(JSON.stringify(m.blocks).includes("01:30"));
});

test("responseModal: 안건 정보·현재 생각·결정 필요한 것만 담고 붙여넣기 칸은 없다", () => {
  const modal = responseModal({
    meetingId: "mtg_1", agendaId: "agd_1", question: "다국어를 포함하는가?",
    index: 1, total: 3, thought: "이번엔 빼는 게 맞습니다", blocker: "", responseRevision: 2, webUrl: "http://x/p/tok",
  });
  const text = JSON.stringify(modal);
  assert.ok(text.includes("안건 1 / 3"));
  assert.ok(text.includes("이번엔 빼는 게 맞습니다"));
  assert.ok(text.includes("웹에서 자료 붙여넣기"));
  assert.ok(!text.includes("20,000"), "긴 붙여넣기 칸을 두지 않는다");
  assert.equal((modal as { submit: { text: string } }).submit.text, "공유하고 다음");
  assert.equal(JSON.parse(modal.private_metadata as string).expectedRevision, 2);
});

test("responseModal: 마지막 안건이면 제출 버튼 글자가 바뀐다", () => {
  const modal = responseModal({
    meetingId: "mtg_1", agendaId: "agd_3", question: "q", index: 3, total: 3, thought: "", blocker: "", responseRevision: null, webUrl: "http://x",
  });
  assert.equal((modal as { submit: { text: string } }).submit.text, "확인하고 공유");
});

// ── 설정 ──────────────────────────────────────────────────

test("설정: 저장하고 읽는다. 값은 그대로 돌려준다(서버 내부용)", () => {
  const ctx = ctxWithSlack();
  const s = getSlackSettings(ctx.db);
  assert.equal(s.webhookUrl, WEBHOOK);
  assert.equal(s.botToken, BOT);
  assert.equal(s.signingSecret, SECRET);
});

test("설정: 화면용 요약에는 비밀값이 들어가지 않는다", () => {
  const ctx = ctxWithSlack();
  const status = slackStatus(ctx.db);
  assert.equal(status.configured, true);
  assert.equal(status.webhookHost, "hooks.slack.com");
  assert.equal(status.hasBotToken, true);
  assert.ok(!JSON.stringify(status).includes("xxxx"), "Webhook 경로를 내보내지 않는다");
  assert.ok(!JSON.stringify(status).includes(BOT), "Bot Token을 내보내지 않는다");
  assert.ok(!JSON.stringify(status).includes(SECRET), "Signing Secret을 내보내지 않는다");
});

test("설정: 형식이 틀린 값은 거부한다", () => {
  const ctx = makeTestCtx();
  const bad = (patch: Parameters<typeof setSlackSettings>[1]) =>
    assert.throws(() => setSlackSettings(ctx.db, patch), (e: unknown) => e instanceof DomainError);

  bad({ webhookUrl: "https://evil.example.com/x" });
  bad({ botToken: "xoxp-1234" });
  bad({ signingSecret: "not-a-secret" });
  bad({ signingSecret: SECRET.toUpperCase() });
});

test("설정: null을 넘기면 그 값만 지우고 나머지는 둔다", () => {
  const ctx = ctxWithSlack();
  setSlackSettings(ctx.db, { webhookUrl: null });
  const s = getSlackSettings(ctx.db);
  assert.equal(s.webhookUrl, null);
  assert.equal(s.botToken, BOT, "넘기지 않은 값은 그대로");
});

test("설정: 깨진 JSON이면 기본값으로 본다", () => {
  const ctx = makeTestCtx();
  ctx.db.prepare("INSERT INTO settings (key, value) VALUES ('slack', ?)").run("{깨짐");
  assert.deepEqual(getSlackSettings(ctx.db), { webhookUrl: null, botToken: null, signingSecret: null });
});

// ── 전송 ──────────────────────────────────────────────────

const message = { text: "t", blocks: [{ type: "divider" as const }] };

test("전송: Webhook이 없으면 실패하고 이유를 알려 준다", async () => {
  const r = await sendWebhook({ webhookUrl: null }, message);
  assert.equal(r.ok, false);
  assert.match(r.error ?? "", /설정되지 않았습니다/);
});

test("전송: 성공하면 본문에 text·blocks를 담아 보낸다", async () => {
  let sent: { url: string; body: unknown } | null = null;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    sent = { url, body: JSON.parse(String(init.body)) };
    return new Response("ok", { status: 200 });
  }) as unknown as typeof fetch;

  const r = await sendWebhook({ webhookUrl: WEBHOOK }, message, fakeFetch);
  assert.equal(r.ok, true);
  assert.equal(sent!.url, WEBHOOK);
  assert.deepEqual(sent!.body, { text: "t", blocks: [{ type: "divider" }] });
});

test("전송: HTTP 오류면 실패 문장을 돌려주고 URL을 노출하지 않는다", async () => {
  const fakeFetch = (async () => new Response("invalid_token", { status: 403 })) as unknown as typeof fetch;
  const r = await sendWebhook({ webhookUrl: WEBHOOK }, message, fakeFetch);
  assert.equal(r.ok, false);
  assert.match(r.error ?? "", /HTTP 403/);
  assert.ok(!(r.error ?? "").includes(WEBHOOK), "URL을 오류 문장에 넣지 않는다");
});

test("전송: 네트워크 오류도 실패로 처리한다", async () => {
  const fakeFetch = (async () => { throw new Error("boom"); }) as unknown as typeof fetch;
  const r = await sendWebhook({ webhookUrl: WEBHOOK }, message, fakeFetch);
  assert.equal(r.ok, false);
  assert.match(r.error ?? "", /연결하지 못했습니다/);
});

// ── 서명 검증 ─────────────────────────────────────────────

function sign(body: string, ts: string, secret = SECRET) {
  return "v0=" + createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex");
}

test("서명: 같은 본문·시각이면 통과한다", () => {
  const body = '{"type":"block_actions"}';
  const ts = "1762500000";
  assert.equal(verifySlackSignature({ signingSecret: SECRET, timestamp: ts, signature: sign(body, ts), body, nowSeconds: 1762500000 }), true);
});

test("서명: 본문이 바뀌면 실패한다", () => {
  const ts = "1762500000";
  const sig = sign("원본", ts);
  assert.equal(verifySlackSignature({ signingSecret: SECRET, timestamp: ts, signature: sig, body: "변조", nowSeconds: 1762500000 }), false);
});

test("서명: 다른 비밀키로 만든 서명은 실패한다", () => {
  const body = "x";
  const ts = "1762500000";
  const sig = sign(body, ts, "ffffffffffffffffffffffffffffffff");
  assert.equal(verifySlackSignature({ signingSecret: SECRET, timestamp: ts, signature: sig, body, nowSeconds: 1762500000 }), false);
});

test("서명: 5분이 지난 요청은 거부한다(재전송 공격)", () => {
  const body = "x";
  const ts = "1762500000";
  const sig = sign(body, ts);
  assert.equal(verifySlackSignature({ signingSecret: SECRET, timestamp: ts, signature: sig, body, nowSeconds: 1762500301 }), false);
  assert.equal(verifySlackSignature({ signingSecret: SECRET, timestamp: ts, signature: sig, body, nowSeconds: 1762500299 }), true);
});

test("서명: 시각이 숫자가 아니면 실패한다", () => {
  const body = "x";
  assert.equal(verifySlackSignature({ signingSecret: SECRET, timestamp: "abc", signature: "v0=x", body, nowSeconds: 1762500000 }), false);
});

test("암호화 저장: DB에는 enc:v1: AES-256-GCM 암호문만 남고, 레거시 평문 행도 호환 복호화한다", () => {
  const ctx = makeTestCtx();
  const keyA = Buffer.alloc(32, 11);
  const keyB = Buffer.alloc(32, 22);
  setSlackSettings(ctx.db, { webhookUrl: WEBHOOK, botToken: BOT, signingSecret: SECRET }, keyA);

  const rawRow = (ctx.db.prepare("SELECT value FROM settings WHERE key = 'slack'").get() as { value: string }).value;
  assert.equal(rawRow.includes(WEBHOOK), false, "평문 Webhook URL이 DB에 남으면 안 된다");
  assert.equal(rawRow.includes(BOT), false, "평문 Bot Token이 DB에 남으면 안 된다");
  assert.equal(rawRow.includes(SECRET), false, "평문 Signing Secret이 DB에 남으면 안 된다");
  const parsedRaw = JSON.parse(rawRow) as Record<string, string>;
  assert.match(parsedRaw.webhookUrl, /^enc:v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
  assert.match(parsedRaw.botToken, /^enc:v1:/);
  assert.match(parsedRaw.signingSecret, /^enc:v1:/);

  assert.deepEqual(getSlackSettings(ctx.db, keyA), { webhookUrl: WEBHOOK, botToken: BOT, signingSecret: SECRET });
  assert.deepEqual(getSlackSettings(ctx.db, keyB), { webhookUrl: null, botToken: null, signingSecret: null }, "다른 키로는 복호화되지 않는다");

  // 레거시 평문 설정 행 호환 확인
  ctx.db.prepare("UPDATE settings SET value = ? WHERE key = 'slack'").run(JSON.stringify({
    webhookUrl: WEBHOOK, botToken: BOT, signingSecret: SECRET,
  }));
  assert.deepEqual(getSlackSettings(ctx.db, keyA), { webhookUrl: WEBHOOK, botToken: BOT, signingSecret: SECRET });
});
