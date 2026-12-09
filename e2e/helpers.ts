// e2e 공용 도구. 합성 회의 씨앗(scripts/seed-demo.ts 로직을 옮김), axe 검사, 가로 넘침 검사.
// 실제 사람·회사 자료를 넣지 않는다. 이름·역할·작업물은 모두 합성이다.
import AxeBuilder from "@axe-core/playwright";
import { expect, type APIRequestContext, type Locator, type Page, type Route } from "@playwright/test";

type Json = Record<string, unknown>;

export const STAGES = ["created", "submitted", "cases-open", "revealed", "triaged", "published", "approved"] as const;
export type Stage = (typeof STAGES)[number];

export interface SeededPerson { id: string; name: string; roleLabel: string; token: string; link: string }
export interface Seeded { stage: Stage; meetingId: string; participants: SeededPerson[]; organizer: SeededPerson; precedentCode: string | null }

export interface SeedView {
  meeting: { id: string };
  me: { participantId: string; isOrganizer: boolean };
  participants: { id: string; name: string; roleLabel: string }[];
  agenda: { id: string; ownerId: string | null }[];
  artifacts: { id: string }[];
  candidates: { id: string; status: string; agendaId: string | null }[];
  myCards: { id: string; kind: string; status: string; agendaId: string | null }[];
  cases: { id: string; status: string; agendaId: string; answerTargets: string[]; myAnswer: unknown }[];
  divergences: { id: string; status: string; route: string; agendaId: string | null; inform?: { fromId: string; toIds: string[]; what: string } | null }[];
  decisions: { id: string; agendaId: string; status: string; revision: number; statement: string }[];
  brief: { draft: { inputHash: string } | null };
  runs: { id: string; status: string; error: string | null }[];
}

export async function call(api: APIRequestContext, path: string, init: { token?: string; body?: unknown } = {}): Promise<Json> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  const res = init.body === undefined ? await api.get(path, { headers }) : await api.post(path, { headers, data: init.body });
  const json = (await res.json()) as Json;
  if (!json.ok) throw new Error(`${path} ${res.status()}: ${JSON.stringify(json.error)}`);
  return json;
}

export const getView = async (api: APIRequestContext, token: string) => (await call(api, "/api/view", { token })).view as SeedView;
export const cmd = async (api: APIRequestContext, token: string, body: Json) => (await call(api, "/api/command", { token, body })) as { result: Json; view: SeedView };

export async function waitRun(api: APIRequestContext, token: string, runId: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const run = (await getView(api, token)).runs.find((r) => r.id === runId);
    if (run?.status === "succeeded") return;
    if (run?.status === "failed") throw new Error(`AI 실행 실패: ${run.error}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("AI 실행이 끝나지 않음");
}

const SEED_ARTIFACTS: Record<string, string> = {
  PM: "결제 실패 시 재시도 안내를 첫 화면에서 보여 준다.\n출시일은 11월 20일로 고정한다.",
  디자인: "결제 대기 화면에 진행 애니메이션을 넣는다.\n오류 문구는 사용자 탓으로 읽히지 않게 쓴다.",
  백엔드: "결제 승인 요청은 3번까지 재시도하고 같은 키로 중복을 막는다.\n외부 결제사 응답은 최대 10초 기다린다.",
  인프라: "결제 서버는 동시 연결 500개를 넘으면 큐로 보낸다.\n재시도 폭주를 막기 위해 지수 백오프를 쓴다.",
};

/**
 * 회의 생성 응답의 참석자별 토큰(링크는 뷰에 없고 발급 응답에서만 온다)을 뷰의 참석자 순서(여는 사람 먼저)로 맞춘다.
 */
export function issuedPeople(created: Json, view: Pick<SeedView, "participants">): SeededPerson[] {
  const issued = created.participants as { participantId: string; token: string }[];
  return view.participants.map((p) => {
    const token = issued.find((x) => x.participantId === p.id)?.token;
    if (!token) throw new Error(`생성 응답에 ${p.name}의 링크 토큰이 없습니다.`);
    return { id: p.id, name: p.name, roleLabel: p.roleLabel, token, link: `/p/${token}` };
  });
}

export interface SeedOptions {
  /**
   * 첫 사례(화면 순서)만 공개하고 둘째 사례는 마지막 사람(인프라)의 답 없이 잠가 둔다.
   * 비교 입력의 사례가 하나뿐이라 고정 응답의 갈린 지점이 붙는 사례가 실행마다 같다(화면 기준선용).
   */
  revealOnlyFirstCase?: boolean;
}

/** scripts/seed-demo.ts와 같은 합성 회의를 target 단계까지 진행한다. */
export async function seedMeeting(api: APIRequestContext, target: Stage, opts: SeedOptions = {}): Promise<Seeded> {
  const reached = (s: Stage) => STAGES.indexOf(target) >= STAGES.indexOf(s);
  const created = await call(api, "/api/meetings", {
    body: {
      title: "[합성] 결제 실패 처리 사전 조율",
      scheduledAt: "2026-11-20T10:00:00+09:00",
      goal: "결제 중 네트워크가 끊겼을 때의 동작을 출시 전에 하나로 맞춘다.",
      nonGoals: "결제사 교체는 다루지 않는다.",
      successCriteria: "역할마다 같은 상황에 같은 동작을 기대한다.",
      organizer: { name: "가람", roleLabel: "PM" },
      participants: [{ name: "나래", roleLabel: "디자인" }, { name: "다온", roleLabel: "백엔드" }, { name: "라온", roleLabel: "인프라" }],
      agenda: [
        { question: "결제 응답이 10초 안에 오지 않으면 사용자에게 무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" },
        { question: "재시도는 몇 번, 어떤 간격으로 하나?", context: null, ownerIndex: 2, reversibility: "one-way" },
      ],
    },
  });
  const orgToken = created.organizerToken as string;
  const orgView = await getView(api, orgToken);
  const people: SeededPerson[] = issuedPeople(created, orgView);
  const result = (code: string | null = null): Seeded => ({ stage: target, meetingId: orgView.meeting.id, participants: people, organizer: people[0], precedentCode: code });
  if (!reached("submitted")) return result();

  for (const p of people) {
    const { result: added } = await cmd(api, p.token, { type: "add-artifact", name: `${p.roleLabel}-메모.md`, kind: "doc", content: SEED_ARTIFACTS[p.roleLabel] });
    const run = await cmd(api, p.token, { type: "run-extraction", artifactIds: [(added.artifactId as string | undefined) ?? (await getView(api, p.token)).artifacts[0].id] });
    await waitRun(api, p.token, run.result.runId as string);
    for (const c of (await getView(api, p.token)).candidates.filter((x) => x.status === "pending")) {
      await cmd(api, p.token, { type: "resolve-candidate", candidateId: c.id, action: "include", text: null, kind: null, agendaId: c.agendaId ?? orgView.agenda[0].id });
    }
    await cmd(api, p.token, { type: "create-card", agendaId: orgView.agenda[1].id, kind: "priority", text: `${p.roleLabel} 입장에서 재시도는 사용자 경험보다 시스템 안정이 먼저다.` });
    await cmd(api, p.token, { type: "create-card", agendaId: null, kind: "goal", text: `${p.roleLabel}: 이 회의는 결제 실패 때의 동작을 하나로 맞추는 자리다.` });
    await cmd(api, p.token, { type: "submit-stance" });
  }
  if (!reached("cases-open")) return result();

  const agendaId = orgView.agenda[0].id;
  const gen = await cmd(api, orgToken, { type: "generate-cases", agendaId });
  await waitRun(api, orgToken, gen.result.runId as string);
  for (const c of (await getView(api, orgToken)).cases.filter((x) => x.status === "draft")) {
    await cmd(api, orgToken, { type: "open-case", caseId: c.id, answerTargets: null });
  }
  if (!reached("revealed")) return result();

  const firstCaseId = (await getView(api, orgToken)).cases[0]?.id;
  const lastPerson = people[people.length - 1];
  for (const p of people) {
    const v = await getView(api, p.token);
    for (const c of v.cases.filter((x) => x.status === "open" && x.answerTargets.includes(v.me.participantId))) {
      if (opts.revealOnlyFirstCase && p === lastPerson && c.id !== firstCaseId) continue;
      const card = v.myCards.find((x) => x.agendaId === c.agendaId && x.status === "shared");
      await cmd(api, p.token, {
        type: "answer-case", caseId: c.id, stance: "answer",
        answer: `${p.roleLabel}: ${p.roleLabel === "백엔드" ? "재시도 중이라고 보여 준다" : "실패로 보여 주고 다시 시도 버튼을 둔다"}`,
        reason: `${p.roleLabel}의 기준 때문이다.`, cardIds: card ? [card.id] : [],
      });
    }
  }
  if (!reached("triaged")) return result();

  const cmp = await cmd(api, orgToken, { type: "run-comparison", agendaId });
  await waitRun(api, orgToken, cmp.result.runId as string);
  const goal = await cmd(api, orgToken, { type: "run-comparison", agendaId: null });
  await waitRun(api, orgToken, goal.result.runId as string);
  const ov = await getView(api, orgToken);
  const [p0, , p2] = ov.participants;
  for (const d of ov.divergences.filter((x) => x.status === "candidate")) {
    const inform = d.route === "inform" ? { fromId: p2.id, toIds: [p0.id], what: "결제사 응답은 최대 10초까지 기다린다는 제약" } : null;
    await cmd(api, orgToken, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform, reason: null, mergeInto: null });
  }
  if (!reached("published")) return result();

  const draft = (await getView(api, orgToken)).brief.draft!;
  await cmd(api, orgToken, { type: "publish-brief", organizerNote: "회의 첫 10분은 브리프를 읽습니다.", expectedInputHash: draft.inputHash });
  if (!reached("approved")) return result();

  const dd = await cmd(api, orgToken, { type: "draft-decision", agendaId });
  await waitRun(api, orgToken, dd.result.runId as string);
  const dec = (await getView(api, orgToken)).decisions.find((d) => d.agendaId === agendaId)!;
  await cmd(api, orgToken, { type: "add-action", decisionId: dec.id, assigneeId: people[1].id, text: "결제 대기 화면 문구를 결정대로 고친다" });
  const approved = await cmd(api, orgToken, { type: "approve-decision", decisionId: dec.id, expectedRevision: dec.revision });
  return result((approved.result.code as string | undefined) ?? null);
}

// ── 화면 검사 ─────────────────────────────────────────

export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21aa"];

/** axe 위반 0. 실패하면 규칙 id, 대상 선택자, 요약을 메시지에 넣는다. */
export async function expectNoAxeViolations(page: Page, label: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const lines = violations.flatMap((v) => v.nodes.map((n) => `${v.id} [${v.impact}] ${n.target.join(" ")} :: ${n.failureSummary?.replace(/\s+/g, " ").slice(0, 300)}`));
  expect.soft(lines, `${label}: axe 위반`).toEqual([]);
}

/** 문서 가로 넘침 0(scrollWidth가 화면 폭보다 크지 않다). 넘치면 화면 밖으로 나간 요소를 알려 준다. */
export async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const info = await page.evaluate(() => {
    const doc = document.documentElement;
    const width = doc.clientWidth;
    const offenders: string[] = [];
    if (doc.scrollWidth > width) {
      for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > width + 1) {
          const cls = typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
          offenders.push(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${cls} right=${Math.round(r.right)}`);
          if (offenders.length >= 8) break;
        }
      }
    }
    return { scrollWidth: doc.scrollWidth, width, offenders };
  });
  expect.soft(info.scrollWidth, `${label}: 가로 넘침 ${info.offenders.join(" | ")}`).toBeLessThanOrEqual(info.width);
}

/** 테스트 모드 띠가 보이는지. */
export async function expectTestModeBanner(page: Page): Promise<void> {
  await expect(page.getByRole("note", { name: "테스트 모드" })).toBeVisible();
}

/** 작업공간 탭 열기(ARIA tab). */
export async function openTab(page: Page, name: string): Promise<void> {
  const tab = page.getByRole("tablist", { name: "회의 작업공간" }).getByRole("tab", { name: new RegExp(`^${name}`) });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** 접기 줄(Collapsible, aria-expanded 버튼)을 펼친다. 버튼 안 첫 글자 덩어리(제목)가 title과 같은 것(뒤에 요약이 붙는다). 이미 펼쳐져 있으면 그대로. */
export async function openFold(page: Page, title: string, scope: Page | Locator = page): Promise<void> {
  const toggle = scope.locator("button[aria-expanded]").filter({ has: page.getByText(title, { exact: true }) }).first();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

/**
 * 성공 알림 공통 규칙(ui-rules 11절): 상자 없이 한 줄(선형 체크 아이콘 + 문장). 글자만 보면 초록 상자(Alert)여도 통과하므로
 * 문장을 감싼 줄에 체크 아이콘이 바로 붙어 있고 배경·테두리가 없는지까지 본다.
 */
export async function expectDoneLine(scope: Page | Locator, text: string | RegExp, label: string): Promise<void> {
  const sentence = scope.getByText(text, { exact: typeof text === "string" ? true : undefined });
  await expect(sentence, `${label}: 성공 문장`).toBeVisible();
  const line = sentence.locator("xpath=..");
  await expect(line.locator(":scope > svg"), `${label}: 문장 옆 체크 아이콘`).toHaveCount(1);
  await expect(line, `${label}: 상자 배경 없음`).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(line, `${label}: 상자 테두리 없음`).toHaveCSS("border-top-width", "0px");
}

/**
 * 이 종류의 명령 응답을 붙잡아 둔다(응답을 기다리는 동안 사람이 다른 칸에서 타자하는 경우를 재현). sent는 그 명령이 나간 때,
 * release()를 부르면 서버로 보내 응답이 온다. 다 쓰면 done()으로 가로채기를 푼다.
 */
export async function holdCommand(page: Page, type: string): Promise<{ sent: Promise<void>; release: () => void; done: () => Promise<void> }> {
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  let markSent!: () => void;
  const sent = new Promise<void>((r) => { markSent = r; });
  const handler = async (route: Route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === type) { markSent(); await gate; }
    await route.fallback();
  };
  await page.route("**/api/command", handler);
  return { sent, release: () => open(), done: () => page.unroute("**/api/command", handler) };
}

/** 동작 뒤 포커스가 body로 떨어지지 않았는지(누른 버튼·양식이 사라져도 다음 자리로 옮겨졌는지, 다른 탭으로 옮긴 직후). */
export async function expectFocusNotLost(page: Page, label: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => !!document.activeElement && document.activeElement !== document.body), { message: `${label}: 포커스가 body로 떨어졌다` }).toBe(true);
}

/** AI 실행 전 확인 창(처리량 예상)이 뜨면 숫자를 보고 실행을 누른다. */
export async function confirmAiRun(page: Page): Promise<void> {
  const dlg = page.locator("dialog[open]").filter({ hasText: "AI 실행 전 확인" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText("이번 실행 처리량(예상)")).toBeVisible();
  await dlg.getByRole("button", { name: "실행", exact: true }).click();
  await expect(dlg).toHaveCount(0);
}

// ── 혼자 체험 회의 씨앗 ──────────────────────────────────
// scripts/seed-demo.ts의 demo-* 단계와 같은 흐름: POST /api/demo(관리자 불필요) → 방문자 명령으로 그 단계까지.
export const DEMO_STAGES = ["start", "cases-open", "revealed", "triage", "decide", "done"] as const;
export type DemoStage = (typeof DEMO_STAGES)[number];

export async function seedDemo(api: APIRequestContext, target: DemoStage): Promise<{ token: string; link: string }> {
  const created = await call(api, "/api/demo", { body: {} });
  const token = created.token as string;
  await advanceDemo(api, token, "start", target);
  return { token, link: `/p/${token}` };
}

/**
 * 이미 만든 체험 회의를 from 단계에서 to 단계까지 방문자 명령으로 진행한다.
 * 체험 회의 만들기는 서버 전체에 시간당 한도가 있어(60개), 한 테스트에서 여러 단계를 볼 때는 회의 하나를 진행시켜 쓴다.
 */
export async function advanceDemo(api: APIRequestContext, token: string, from: DemoStage, to: DemoStage): Promise<void> {
  const crosses = (s: DemoStage) => DEMO_STAGES.indexOf(from) < DEMO_STAGES.indexOf(s) && DEMO_STAGES.indexOf(to) >= DEMO_STAGES.indexOf(s);
  const agendaId = (await getView(api, token)).agenda[0].id;
  if (crosses("cases-open")) {
    await cmd(api, token, { type: "submit-stance" });
    const gen = await cmd(api, token, { type: "generate-cases", agendaId });
    await waitRun(api, token, gen.result.runId as string);
    const first = (await getView(api, token)).cases.find((c) => c.status === "draft")!;
    await cmd(api, token, { type: "open-case", caseId: first.id, answerTargets: null });
  }
  if (crosses("revealed")) {
    const view = await getView(api, token);
    const open = view.cases.find((c) => c.status === "open")!;
    const mine = view.myCards.find((c) => c.agendaId === agendaId && c.status === "shared");
    await cmd(api, token, { type: "answer-case", caseId: open.id, stance: "answer", answer: "10초가 지나도 실패 화면 대신 확인 중 화면을 보이고 다시 결제는 막는다.", reason: "실패로 보이면 사용자가 다시 결제해 두 번 청구된다.", cardIds: mine ? [mine.id] : [] });
  }
  if (crosses("triage")) {
    const cmp = await cmd(api, token, { type: "run-comparison", agendaId });
    await waitRun(api, token, cmp.result.runId as string);
  }
  if (crosses("decide")) {
    for (const d of (await getView(api, token)).divergences.filter((x) => x.status === "candidate")) {
      await cmd(api, token, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform: d.route === "inform" ? d.inform ?? null : null, reason: null, mergeInto: null });
    }
    const draft = (await getView(api, token)).brief.draft!;
    await cmd(api, token, { type: "publish-brief", organizerNote: null, expectedInputHash: draft.inputHash });
    const dd = await cmd(api, token, { type: "draft-decision", agendaId });
    await waitRun(api, token, dd.result.runId as string);
  }
  if (crosses("done")) {
    const dec = (await getView(api, token)).decisions.find((d) => d.agendaId === agendaId && d.status === "draft")!;
    await cmd(api, token, { type: "approve-decision", decisionId: dec.id, expectedRevision: dec.revision });
  }
}

// ── 키보드 ──────────────────────────────────────────────

/** Tab만 눌러 대상에 포커스가 닿게 한다(마우스·프로그램 focus 없이). 누른 Tab 수를 돌려준다. */
export async function tabTo(page: Page, target: Locator, label: string, max = 120): Promise<number> {
  await expect(target, label).toBeVisible();
  for (let i = 0; i < max; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement)) return i;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab ${max}번 안에 닿지 못했다: ${label}`);
}

// ── 분류함 ──────────────────────────────────────────────

/** 부드러운 스크롤(html scroll-behavior: smooth)이 끝날 때까지 기다린다: 스크롤 위치가 6프레임 내리 그대로면 끝. */
export async function scrollSettled(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    let last = window.scrollY;
    let still = 0;
    const tick = () => {
      if (window.scrollY === last) still += 1;
      else { still = 0; last = window.scrollY; }
      if (still >= 6) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
}

/**
 * 분류함 수락 버튼이 첫 화면 안에 있다(영상 장면: 후보를 잇달아 수락): 위가 0 이상, 아래 끝이 화면 아래에서 margin(기본 40px) 이상 떨어져 있고,
 * 그 아래 단축키 줄도 잘리지 않는다. 수락 버튼의 아래 끝 y(실제 화면 기준)를 돌려준다.
 * e2e 서버에만 있는 테스트 모드 띠(맨 위 sticky, 실제 화면에는 없다)가 본문을 아래로 민 만큼(스크롤 0이면 띠 높이 전부, 띠 높이 이상
 * 스크롤했으면 0)은 빼고 잰다: 실제 사용자·영상이 보는 첫 화면과 같은 값이다.
 */
export async function expectAcceptInFirstScreen(page: Page, label: string, margin = 40): Promise<number> {
  const accept = page.locator("#triage-accept-submit");
  await expect(accept, label).toBeVisible();
  // 수락·기각 뒤 들어온 카드는 한 번 떠오른다(.enter-rise 8px). 전환이 끝난(animationend) 뒤에 잰다.
  await expect(page.locator("[data-enter]"), `${label}: 카드 등장 전환이 끝난 뒤에 잰다`).toHaveCount(0);
  await scrollSettled(page);
  const height = page.viewportSize()?.height ?? 0;
  const bandEl = page.getByRole("note", { name: "테스트 모드" });
  const band = (await bandEl.count()) > 0 ? (await bandEl.boundingBox())?.height ?? 0 : 0;
  const testBand = Math.max(0, band - (await page.evaluate(() => window.scrollY)));
  const box = await accept.boundingBox();
  if (!box) throw new Error(`${label}: 수락 버튼 위치를 읽지 못했다`);
  const bottom = box.y + box.height - testBand;
  expect(box.y, `${label}: 수락 버튼 위가 화면 안`).toBeGreaterThanOrEqual(testBand);
  expect(bottom, `${label}: 수락 버튼 아래 여백 ${margin}px 이상(아래 끝 ${Math.round(bottom)} / 화면 ${height}, 테스트 띠 ${testBand}px 뺌)`).toBeLessThanOrEqual(height - margin);
  // 단축키 줄은 카드의 "자세히" 접힘 안이다(E4 6차): 펼친 뒤 보이고 화면 아래로 잘리지 않는지 보고, 다시 접는다(다음 측정이 같은 배치에서).
  const form = page.locator("#triage-accept");
  const more = form.locator("button[aria-expanded]").filter({ has: page.getByText("자세히", { exact: true }) });
  await more.click();
  const keysEl = form.locator('[aria-label^="단축키"]');
  await expect(keysEl, `${label}: 자세히를 펼치면 단축키 줄`).toBeVisible();
  // E4 6차(본문 17/27·조작 44): 체험 카드는 펼친 "자세히"(분류·경로 칸 + 단축키)가 첫 화면 아래로 이어진다.
  // 단축키 줄은 펼친 자리에서 잘리지 않고(가로·세로 넘침 없이 다 보이고) 스크롤로 닿는지 보고, 재기 전 스크롤 위치로 돌린다.
  const y0 = await page.evaluate(() => window.scrollY);
  await keysEl.evaluate((el) => el.scrollIntoView({ block: "nearest", behavior: "instant" }));
  await expect(keysEl, `${label}: 단축키 줄이 잘리지 않는다`).toBeInViewport({ ratio: 1 });
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), y0);
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  return bottom;
}

/**
 * 분류함 탭 머리의 큰 문장(진행 "후보 n개 중 m개 분류함" 등)이 그 글자로 화면 안에 다 보인다: 맨 위에 붙은 띠(테스트 모드·체험) 아래에서
 * 시작하고 화면 아래로 넘치지 않는다(연속 수락 중 진행 문장이 화면 밖으로 밀리지 않는다).
 */
export async function expectTriageLeadOnScreen(page: Page, text: string, label: string): Promise<void> {
  const heading = page.locator("#triage-lead").getByRole("heading", { level: 2 });
  await expect(heading, label).toHaveText(text);
  await scrollSettled(page);
  const box = await heading.boundingBox();
  if (!box) throw new Error(`${label}: 탭 머리 위치를 읽지 못했다`);
  let bandBottom = 0;
  for (const band of await page.getByRole("note").filter({ hasText: /테스트 모드|체험 모드/ }).all()) {
    const b = await band.boundingBox();
    if (b && b.y < 120) bandBottom = Math.max(bandBottom, b.y + b.height); // 맨 위에 붙어 있는 띠만
  }
  expect(box.y, `${label}: 진행 문장이 맨 위 띠 아래에서 보인다(위 ${Math.round(box.y)}, 띠 아래 ${Math.round(bandBottom)})`).toBeGreaterThanOrEqual(bandBottom);
  expect(box.y + box.height, `${label}: 진행 문장이 화면 아래로 넘치지 않는다`).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
}

/**
 * ⋯ 메뉴를 키보드로만 연다: Tab으로 트리거에 닿고 Enter, ↓로 항목에 닿아 Enter.
 * 메뉴는 열린 다음 프레임에 첫 항목으로 포커스를 옮긴다. 그 전에 ↓를 보내면 키가 트리거로 가거나(포커스 이동과 겹쳐) 한 칸을 건너뛴다.
 * 그래서 시간으로 기다리지 않고 "메뉴가 열려(트리거 aria-expanded) 메뉴 안 항목에 포커스가 간 것"을 확인한 뒤 키를 보내고,
 * ↓마다 포커스가 메뉴 안에 남았는지 본다(남지 않으면 제품의 포커스 결함으로 바로 드러난다).
 */
export async function chooseByKeyboard(page: Page, trigger: Locator, item: RegExp, label: string): Promise<void> {
  await tabTo(page, trigger, `${label}: ⋯`);
  await page.keyboard.press("Enter");
  await expect(trigger, `${label}: 메뉴 열림`).toHaveAttribute("aria-expanded", "true");
  const menu = page.getByRole("menu");
  const focused = menu.locator('[role="menuitem"]:focus');
  await expect(focused, `${label}: 열린 메뉴의 항목에 포커스`).toHaveCount(1);
  const target = menu.getByRole("menuitem", { name: item });
  await expect(target, `${label}: 메뉴 항목`).toBeVisible();
  const items = await menu.getByRole("menuitem").count();
  for (let i = 0; i < items; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("ArrowDown");
    await expect(focused, `${label}: ↓ 뒤에도 포커스가 메뉴 안`).toHaveCount(1);
  }
  await expect(target, `${label}: ↓로 닿음`).toBeFocused();
  await page.keyboard.press("Enter");
}

// ── 공개 순간 카드 줄 자리(사례 탭, E4 3차) ─────────────────────────

/**
 * 누르기 전에 대상을 즉시(instant) 화면에 넣는다. 이미 화면 안이면 움직이지 않는다(block "nearest"). 시간 대기는 없다.
 * 왜: 앱의 html은 `scroll-behavior: smooth`라 Playwright가 누르기 전에 대상을 화면에 넣는 스크롤도 부드럽게 돈다. 느린 기기(CPU 10배)에서는
 * 그 움직임이 누름 뒤까지 이어져 공개 순간 자리 보정과 겹치고, 카드 줄이 목표에서 10px 안팎 어긋난다(제품 동작이 아니라 테스트의 누르기 방식 때문).
 */
export async function bringIntoViewInstant(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: "nearest", behavior: "instant" }));
}

/** "답 제출"을 누르는 그 순간(누를 때 생기는 스크롤까지 반영) 잠긴 카드 줄 위끝을 페이지 안에서 기록한다. 누르기 직전에 부른다. */
export async function recordRevealAnchor(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.addEventListener("click", () => {
      const row = document.querySelector("li[id]:has(form[aria-label='내 답 내기']) ul[id$='-cards']");
      if (!row) return;
      (window as unknown as { __anchor: unknown }).__anchor = {
        id: row.id, top: row.getBoundingClientRect().top, inset: Number.parseFloat(getComputedStyle(row).getPropertyValue("--sticky-top")) || 0,
      };
    }, { capture: true, once: true });
  });
}

/**
 * 공개 뒤 카드 줄 위끝이 정한 자리(±4px)에 있는지(screens.md "E4 3차 공개·제출 순간 자리"): 잠긴 줄이 화면 안이었으면 그 y 그대로.
 * 화면 위로 나가 있었으면 탭 머리(다음 행동)부터 카드 줄까지가 화면 위 절반 안에 들 때 탭 머리를 띠 바로 아래에(다음 행동이 보인다),
 * 아니면 카드 줄을 띠 바로 아래에.
 */
export async function expectRevealAnchored(page: Page, label: string): Promise<{ before: number; inset: number; after: number }> {
  const r = await page.evaluate(() => {
    const a = (window as unknown as { __anchor: { id: string; top: number; inset: number } }).__anchor;
    const lead = document.getElementById("cases-lead");
    return { ...a, after: document.getElementById(a.id)!.getBoundingClientRect().top, leadTop: lead ? lead.getBoundingClientRect().top : null, vh: window.innerHeight };
  });
  const gap = r.leadTop === null ? Number.POSITIVE_INFINITY : r.after - r.leadTop;
  const toLead = r.top < r.inset && gap >= 0 && gap <= (r.vh - r.inset) / 2;
  const goal = r.top >= r.inset ? r.top : toLead ? r.inset + gap : r.inset;
  expect(Math.abs(r.after - goal), `${label}: 공개 전후 카드 줄 위끝(${Math.round(r.top)}, 띠 ${r.inset} → ${Math.round(r.after)}, 목표 ${Math.round(goal)})`).toBeLessThanOrEqual(4);
  if (toLead) expect(Math.abs((r.leadTop ?? 0) - r.inset), `${label}: 탭 머리(다음 행동)가 띠 바로 아래`).toBeLessThanOrEqual(4);
  return { before: r.top, inset: r.inset, after: r.after };
}
