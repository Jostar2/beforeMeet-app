// 입장 제출 라우트: 확장자 강제는 서버에 있어야 한다(클라이언트 검사는 우회 가능).
// 다른 테스트 파일과 런타임싱글턴을 공유하지 않도록 이 파일에서만 만든다(brief-view-route.test.ts와 같은 방식).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMeeting } from "@/server/commands/meeting";
import type { Ctx } from "@/server/context";
import type { MeetingView } from "@/domain/view-types";

const KEYS = ["BM_DATA_DIR", "BM_ADMIN", "BM_LAN"] as const;
const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const runtimeKey = Symbol.for("beforemeet.runtime");
const adminKey = Symbol.for("beforemeet.adminToken");
const g = globalThis as Record<symbol, unknown>;
const dir = mkdtempSync(join(tmpdir(), "bm-stance-route-"));

const BASE = "http://127.0.0.1:3010";

type Routes = {
  stance: typeof import("@/app/api/participant/stance/route");
  view: typeof import("@/app/api/view/route");
  commands: typeof import("@/app/api/command/route");
};
let r: Routes;
let ctx: Ctx;
let token: string;

function post(body: unknown) {
  return new Request(`${BASE}/api/participant/stance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

before(async () => {
  assert.equal(g[runtimeKey], undefined, "이 프로세스에 이미 런타임이 있다");
  process.env.BM_DATA_DIR = dir;
  process.env.BM_ADMIN = "1";
  delete process.env.BM_LAN;
  r = {
    stance: await import("@/app/api/participant/stance/route"),
    view: await import("@/app/api/view/route"),
    commands: await import("@/app/api/command/route"),
  };
  const runtime = await import("@/server/runtime");
  ctx = runtime.getRuntime();
  const created = createMeeting(ctx, {
    title: "확장자 검사 회의",
    scheduledAt: null,
    goal: "서버가 확장자를 강제하는지 본다",
    nonGoals: null,
    successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" },
    participants: [],
    agenda: [{ question: "A안으로 가나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
  });
  token = created.participants[0].token;
});

after(() => {
  (g[runtimeKey] as { db: { close(): void } } | undefined)?.db.close();
  delete g[runtimeKey];
  delete g[adminKey];
  for (const k of KEYS) {
    if (prev[k] === undefined) delete process.env[k];
    else process.env[k] = prev[k];
  }
  rmSync(dir, { recursive: true, force: true });
});

function postCommand(body: unknown) {
  return new Request(`${BASE}/api/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

test("비텍스트 이름은 400/422로 거부하고 아무것도 저장하지 않는다", async () => {
  const res = await r.stance.POST(post({ artifacts: [{ name: "보고서.pdf", kind: "doc", content: "%PDF-1.7" }] }));
  assert.ok(res.status >= 400 && res.status < 500, `status ${res.status}`);
  const body = (await res.json()) as { ok: boolean; error: { message: string } };
  assert.equal(body.ok, false);
  assert.match(body.error.message, /텍스트 파일/);

  for (const name of ["shot.png", "archive.zip", "deck.pptx", "noext"]) {
    const each = await r.stance.POST(post({ artifacts: [{ name, kind: "doc", content: "x" }] }));
    assert.ok(each.status >= 400 && each.status < 500, `${name}: status ${each.status}`);
  }
  const view = (await (await r.view.GET(new Request(`${BASE}/api/view`, { headers: { authorization: `Bearer ${token}` } }))).json()) as { view: MeetingView };
  assert.deepEqual(view.view.artifacts, [], "거부된 요청은 작업물을 남기지 않는다");
});

test("/api/command 경로도 비텍스트 이름을 거부한다(화면의 파일 올리기가 쓰는 경로)", async () => {
  for (const name of ["보고서.pdf", "shot.png", "archive.zip", "noext"]) {
    const res = await r.commands.POST(postCommand({ type: "add-artifact", name, kind: "doc", content: "x" }));
    assert.ok(res.status >= 400 && res.status < 500, `${name}: status ${res.status}`);
    const body = (await res.json()) as { ok: boolean; error: { message: string } };
    assert.equal(body.ok, false);
    assert.match(body.error.message, /텍스트 파일/);
  }
  // 민감 이름은 확장자와 무관하게 먼저 걸린다.
  const env = await r.commands.POST(postCommand({ type: "add-artifact", name: ".env.local", kind: "config", content: "A=1" }));
  assert.ok(env.status >= 400 && env.status < 500, `env: status ${env.status}`);
  const view = (await (await r.view.GET(new Request(`${BASE}/api/view`, { headers: { authorization: `Bearer ${token}` } }))).json()) as { view: MeetingView };
  assert.deepEqual(view.view.artifacts, [], "거부된 명령은 작업물을 남기지 않는다");
});

test("텍스트 이름은 통과한다. 내용과 이름이 그대로 저장된다", async () => {
  const res = await r.stance.POST(post({
    artifacts: [{ name: "design/api-proposal.md", kind: "doc", content: "# 제안\nA안을 고른다.\n" }],
    message: "설계안",
  }));
  // 제출은 목적 카드가 없어 막히지만, 작업물 추가는 통과해 있어야 한다.
  assert.equal(res.status, 422);
  const view = (await (await r.view.GET(new Request(`${BASE}/api/view`, { headers: { authorization: `Bearer ${token}` } }))).json()) as { view: MeetingView };
  assert.deepEqual(view.view.artifacts.map((a) => a.name), ["design/api-proposal.md"]);
  assert.equal(view.view.artifacts[0].content, "# 제안\nA안을 고른다.\n");
});

test("본문 민감정보(주민등록번호·API 키)가 든 파일은 거부하고, 안건별 responses와 함께 보내면 제출·원문 파기까지 성공한다", async () => {
  const sensitiveRes = await r.stance.POST(post({
    artifacts: [{ name: "leak.md", kind: "doc", content: "담당자 주민번호: 920315-1234567" }],
  }));
  assert.equal(sensitiveRes.status, 422);
  const sensitiveBody = (await sensitiveRes.json()) as { ok: boolean; error: { message: string } };
  assert.match(sensitiveBody.error.message, /주민등록번호/);

  const beforeView = (await (await r.view.GET(new Request(`${BASE}/api/view`, { headers: { authorization: `Bearer ${token}` } }))).json()) as { view: MeetingView };
  const agendaId = beforeView.view.agenda[0].id;

  const okRes = await r.stance.POST(post({
    artifacts: [{ name: "notes/context.md", kind: "doc", content: "PRIVATE_MCP_RAW_ARTIFACT" }],
    responses: [{ agendaId, thought: "A안으로 진행합시다.", blocker: null }],
  }));
  assert.equal(okRes.status, 200);

  const afterView = (await (await r.view.GET(new Request(`${BASE}/api/view`, { headers: { authorization: `Bearer ${token}` } }))).json()) as { view: MeetingView };
  assert.equal(afterView.view.me.submitted, true);
  assert.equal(afterView.view.myCards.some((c) => c.text === "A안으로 진행합시다." && c.status === "shared"), true);
  for (const art of afterView.view.artifacts) {
    assert.equal(art.content, "", "제출 완료 후 작업물 원문은 파기된다");
    assert.notEqual(art.purgedAt, null);
  }
});
