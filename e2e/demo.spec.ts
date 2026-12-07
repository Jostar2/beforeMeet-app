// 혼자 체험(docs/spec/product.md "혼자 체험", screens.md "/ 내 회의"·"체험"). 홈에서 클릭 한 번으로 시작해
// 체험 안내("체험 n/5")와 각 화면의 다음 행동 버튼만 따라 판례까지 간다. 공개 전에는 합성 참석자의 답 내용이 화면과 /api/* 응답에 없고,
// 공개 뒤에 나타난다. 합성 표시, 재생 실행 표기, 체험에서 422가 나는 조작이 화면에 없는지도 본다.
// e2e 서버는 BM_ADMIN=1로 뜬다: 체험 버튼은 관리자 여부와 무관하게 보인다(서버의 POST /api/demo는 관리자 검사를 하지 않는다).
import { expect, test, type Locator, type Page, type Response } from "@playwright/test";
import { PAYMENT_DELAY_SCENARIO as SCENARIO } from "../src/server/demo/scenario";
import { cmd, getView } from "./helpers";

const guide = (page: Page) => page.getByRole("region", { name: "체험 안내" });
const banner = (page: Page) => page.getByRole("note", { name: "체험 모드" });
const SYNTHETIC_ANSWERS = SCENARIO.agenda[0].cases[0].answers.map((a) => a.answer);
const SYNTHETIC_NAMES = SCENARIO.synthetic.map((p) => p.name);
const DEMO_UNSUPPORTED = /안건 추가|참석자 추가|회의 JSON 내보내기|사례 직접 추가|입장 후보 뽑기|자료에서 추출|파일 선택|링크 재발급|판례 연결/;

/** 이 페이지가 받은 /api/* 응답 본문을 모은다(공개 전 합성 답이 응답에도 없는지 보려고). */
function collectApi(page: Page): string[] {
  const bodies: string[] = [];
  page.on("response", async (res: Response) => {
    if (!new URL(res.url()).pathname.startsWith("/api/")) return;
    try { bodies.push(await res.text()); } catch { /* 이동으로 버려진 응답 */ }
  });
  return bodies;
}

/** 화면에 개발자용 흔적이 없다: 재생 모델명, 고정 응답 접두어. */
async function expectNoDevTrace(page: Page, where: string) {
  const text = await page.locator("body").innerText();
  expect(text, `${where}: demo-replay`).not.toContain("demo-replay");
  expect(text, `${where}: [고정 응답]`).not.toContain("[고정 응답]");
}

/** 이 명령 하나를 늦게 보낸다(불러오는 중 표시를 보려고). */
async function delayCommand(page: Page, type: string, ms = 900) {
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === type) await new Promise((r) => setTimeout(r, ms));
    await route.fallback();
  });
}

/** 이 명령 하나를 서버 오류로 돌려준다(실패 표시를 보려고). */
async function failCommand(page: Page, type: string, status: number, code: string, message: string) {
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === type) await route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code, message } }) });
    else await route.fallback();
  });
}

async function expectStep(page: Page, n: number) {
  await expect(guide(page)).toContainText(`체험 ${n}/5`);
}

test("홈에서 클릭 한 번으로 체험을 시작해 다음 행동만 따라 판례까지 간다", async ({ page }) => {
  test.setTimeout(180_000);
  const started = Date.now();
  let clicks = 0;
  const click = async (locator: Locator) => { clicks += 1; await locator.click(); };
  const api = collectApi(page);

  // 홈(첫 방문): 주 행동은 "혼자 체험해 보기"(관리자 실행 서버에서도), 보조 행동으로 새 회의 만들기·초대 링크로 참여
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /회의 전에,\s*각자의 입장부터 맞춥니다/ })).toBeVisible();
  const start = page.getByRole("button", { name: "혼자 체험해 보기" });
  await expect(start).toBeVisible();
  await expect(page.getByText("가입·로그인 없이 시작 · 합성 참석자 3명과 미리 준비한 AI 결과로 진행 · 약 3분")).toBeVisible();
  await expect(page.getByRole("link", { name: "새 회의 만들기", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "초대 링크로 참여", exact: true })).toBeVisible();
  await expect(page.getByRole("figure", { name: /합성 예시/ })).toBeVisible();

  // 키보드만으로 주 행동에 닿아 시작한다(Tab 순서, Enter)
  let reached = false;
  for (let i = 0; i < 30 && !reached; i += 1) {
    await page.keyboard.press("Tab");
    reached = await start.evaluate((el) => el === document.activeElement);
  }
  expect(reached, "Tab으로 '혼자 체험해 보기'에 닿는다").toBe(true);
  clicks += 1;
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/p\//);

  // 체험 띠(테스트 모드 띠와 함께), 체험 1/5, 합성 표시
  await expect(banner(page)).toContainText("체험 모드 · 합성 예시 회의입니다.");
  await expect(banner(page)).toContainText("다른 참석자 3명과 AI 결과는 미리 준비한 예시입니다.");
  await expect(banner(page)).toContainText(/\d+월 \d+일까지 다시 열 수 있어요/);
  await expect(page.getByRole("note", { name: "테스트 모드" })).toBeVisible();
  await expectStep(page, 1);
  const people = page.getByRole("list", { name: "참석자" });
  await expect(people.getByText("합성 예시")).toHaveCount(3);
  for (const name of SYNTHETIC_NAMES) await expect(people.getByRole("listitem").filter({ hasText: name })).toContainText("합성 예시");

  // 체험에서 422가 나는 조작은 화면에 없다: 정렬 탭, 링크 보내기, 머리 ⋯의 안건·참석자 추가·내보내기, 참석자·안건 행 메뉴
  await expect(page.getByRole("tab", { name: /^정렬/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "참석자에게 링크를 보내세요" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /참석자 동작$/ })).toHaveCount(0);
  await page.getByRole("button", { name: "회의 동작" }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /회의 정보 고치기/ })).toBeVisible();
  await expect(menu).not.toContainText(DEMO_UNSUPPORTED);
  await page.keyboard.press("Escape");
  await expectNoDevTrace(page, "개요 1/5");

  // ① 내 입장 제출: 개요의 다음 행동 → 내 입장 탭. 자료 단계·직접 작성 선택 없이 미리 채운 카드와 제출만
  await click(page.getByRole("button", { name: "내 입장 쓰기" }));
  await expectStep(page, 1);
  await expect(page.locator("main")).not.toContainText(DEMO_UNSUPPORTED);
  // 실패 상태: 제출이 서버에서 거부되면 확인 창에 서버 문장을 보이고, 다시 누를 수 있다(route 가로채기)
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === "submit-stance") await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "conflict", message: "카드가 바뀌었습니다. 다시 확인하고 제출하세요." } }) });
    else await route.fallback();
  });
  // 키보드: 안내의 "바로 가기"로 제출 버튼에 포커스를 옮기고 Enter
  await guide(page).getByRole("button", { name: "바로 가기" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "제출", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  const submitDialog = page.locator("dialog[open]");
  await click(submitDialog.getByRole("button", { name: "제출", exact: true }));
  await expect(submitDialog).toContainText("카드가 바뀌었습니다. 다시 확인하고 제출하세요.");
  await page.unroute("**/api/command");
  await click(submitDialog.getByRole("button", { name: "제출", exact: true }));
  await expectStep(page, 2);

  // 빈 상태: 분류함은 갈린 지점이 생기기 전이면 사례 탭으로 안내(점선 상자 없이 다음 행동)
  await page.getByRole("tab", { name: /^분류함/ }).click();
  await expect(page.getByText("갈린 지점 후보가 없습니다.", { exact: false })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/직접 추가/);

  // ② 사례: 안내 → 사례 탭 → AI로 사례 만들기(재생, 처리량 확인 창 없음). 실패하면 서버 문장, 다시 누르면 된다
  await click(guide(page).getByRole("button", { name: "사례 탭으로 가기" }));
  await expect(guide(page)).toContainText("'AI로 사례 만들기'를 누르면");
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === "generate-cases") await route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "ai_failed", message: "사례를 만들지 못했습니다. 잠시 뒤 다시 시도하세요." } }) });
    else await route.fallback();
  });
  await click(page.getByRole("button", { name: "AI로 사례 만들기" }));
  await expect(page.getByText("사례를 만들지 못했습니다. 잠시 뒤 다시 시도하세요.")).toBeVisible();
  await page.unroute("**/api/command");
  // 불러오는 중: 보내는 동안 버튼이 "사례 만드는 중"으로 바뀌고 다시 누를 수 없다
  await delayCommand(page, "generate-cases");
  await click(page.getByRole("button", { name: "AI로 사례 만들기" }));
  await expect(page.getByRole("button", { name: "사례 만드는 중" }).first()).toBeDisabled();
  await page.unroute("**/api/command");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByText("초안 2개 · 다음: 열어서 답 받기")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("합성 예시 · 미리 준비한 AI 결과").first()).toBeVisible();
  const caseTools = page.getByRole("button", { name: "안건 1 사례 도구" });
  await caseTools.click();
  await expect(page.getByRole("menu")).not.toContainText("사례 직접 추가");
  await page.keyboard.press("Escape");

  await click(page.getByRole("button", { name: "열기", exact: true }));
  const openDialog = page.locator("dialog[open]");
  await click(openDialog.getByRole("button", { name: "열기", exact: true }));
  await expect(guide(page)).toContainText("잠김 3/4");
  await expect(guide(page)).toContainText("내 답만 남았습니다");
  // 공개 전 상태판: 합성 참석자 3명이 냈고(이름 옆 합성 예시), 답 내용은 화면과 응답 어디에도 없다
  const board = page.getByRole("list", { name: "안건 1의 사례" }).getByRole("listitem").first();
  await expect(board).toContainText("3/4");
  await expect(board).toContainText("(합성 예시)");
  const lockedHtml = await page.content();
  for (const answer of SYNTHETIC_ANSWERS) {
    expect(lockedHtml, "공개 전 화면에 합성 참석자의 답이 없다").not.toContain(answer);
    expect(api.join("\n"), "공개 전 /api 응답에 합성 참석자의 답이 없다").not.toContain(answer);
  }
  await expectNoDevTrace(page, "사례 2/5");

  // 내 답을 비공개로 내면 마지막 답이라 한꺼번에 열린다
  await click(page.getByRole("button", { name: "답하기" }));
  await page.locator("textarea[id$='-answer']").fill("10초가 지나도 실패 화면 대신 확인 중 화면을 보이고 다시 결제는 막는다.");
  await page.locator("form[aria-label='내 답 내기'] textarea[id$='-reason']").fill("실패로 보이면 사용자가 다시 결제해 두 번 청구된다.");
  await click(page.getByRole("button", { name: "답 제출" }));
  await expectStep(page, 3);
  for (const answer of SYNTHETIC_ANSWERS) await expect(page.getByText(answer, { exact: true }).first()).toBeVisible();
  const table = page.getByRole("table").first();
  await expect(table.getByText("(합성 예시)")).not.toHaveCount(0);
  // 공개 순간 전환: 이 사례를 처음 볼 때 한 번(답 표 전체), 다시 열면 재생하지 않는다
  await expect(page.locator("[data-first-reveal]")).toHaveCount(1);
  await expect(page.locator("[data-first-reveal]")).toHaveClass(/enter-rise/);
  await page.reload();
  await expectStep(page, 3);
  await expect(page.getByRole("table").first()).toBeVisible();
  await expect(page.locator("[data-first-reveal]")).toHaveCount(0);

  // ③ 갈린 지점 찾기(재생): 실패하면 서버 문장, 보내는 동안 "찾는 중" → ④ 분류함에서 후보 3개 수락 → 브리프 게시
  await failCommand(page, "run-comparison", 502, "ai_failed", "갈린 지점을 찾지 못했습니다. 잠시 뒤 다시 시도하세요.");
  await click(page.getByRole("button", { name: "AI로 갈린 지점 찾기" }));
  await expect(page.getByText("갈린 지점을 찾지 못했습니다. 잠시 뒤 다시 시도하세요.")).toBeVisible();
  await page.unroute("**/api/command");
  await delayCommand(page, "run-comparison");
  await click(page.getByRole("button", { name: "AI로 갈린 지점 찾기" }));
  await expect(page.getByRole("button", { name: "찾는 중" }).first()).toBeDisabled();
  await page.unroute("**/api/command");
  await expectStep(page, 4);
  await click(guide(page).getByRole("button", { name: "분류함 탭으로 가기" }));
  for (let left = 3; left > 0; left -= 1) {
    await expect(guide(page)).toContainText(`갈린 지점 후보 ${left}개`);
    await click(page.getByRole("button", { name: "수락", exact: true }));
    await expect(page.getByText("수락했습니다. 브리프에 들어갑니다.")).toBeVisible();
  }
  await expect(guide(page)).toContainText("'게시'를 누르세요");
  await expect(page.locator("main")).not.toContainText(/직접 추가/);
  await click(guide(page).getByRole("button", { name: "브리프 탭으로 가기" }));
  await expect(page.locator("main")).not.toContainText("판례 연결");
  await click(page.locator("#brief-publish").getByRole("button", { name: "게시" }));
  await expectStep(page, 5);

  // ⑤ 결정: 빈 상태(결정문 없음) → AI 초안 받기(재생). 실패하면 서버 문장 → 다시 → 승인 → 판례
  await click(guide(page).getByRole("button", { name: "결정 탭으로 가기" }));
  await expect(page.getByText("결정문 없음 · 다음: AI 초안 받기 또는 직접 쓰기")).toBeVisible();
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === "draft-decision") await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "invalid", message: "결정 초안을 받지 못했습니다. 결정을 직접 써 주세요." } }) });
    else await route.fallback();
  });
  await click(page.getByRole("button", { name: "AI 초안 받기" }));
  await expect(page.getByText("결정 초안을 받지 못했습니다. 결정을 직접 써 주세요.")).toBeVisible();
  await page.unroute("**/api/command");
  await delayCommand(page, "draft-decision");
  await click(page.getByRole("button", { name: "AI 초안 받기" }));
  await expect(page.getByRole("button", { name: "AI 초안 만드는 중" })).toBeDisabled();
  await page.unroute("**/api/command");
  await expect(page.getByText(/판 1 초안 · 다음: 아래에서 승인/)).toBeVisible({ timeout: 20_000 });
  await click(guide(page).getByRole("button", { name: "바로 가기" }));
  await expect(page.getByRole("button", { name: "판 1 승인" })).toBeFocused();
  await click(page.getByRole("button", { name: "판 1 승인" }));
  await click(page.locator("dialog[open]").getByRole("button", { name: "승인", exact: true }));
  const done = page.getByRole("region", { name: "체험을 마쳤습니다" });
  await expect(done).toBeVisible({ timeout: 20_000 });
  await expect(done).toContainText("체험 5/5");
  await expect(done).toContainText("'새 회의 만들기'"); // BM_ADMIN=1: 관리자라 권한 안내 대신 새 회의 안내
  await expectNoDevTrace(page, "결정 5/5");
  const precedentLink = done.getByRole("link", { name: /^판례 BM-\d+ 보기$/ });
  const code = ((await precedentLink.textContent()) ?? "").match(/BM-\d+/)?.[0];
  expect(code).toBeTruthy();
  await click(precedentLink);
  await expect(page).toHaveURL(new RegExp(`/casebook/${code}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const seconds = Math.round((Date.now() - started) / 1000);
  test.info().annotations.push({ type: "demo-clicks", description: `클릭(Enter 포함) ${clicks}회, ${seconds}초` });
  console.log(`[demo] 시작부터 판례까지 클릭(Enter 포함, 실패 재현 클릭 포함) ${clicks}회, ${seconds}초`);

  // 홈으로 돌아오면 새로 만들지 않고 "하던 체험 이어서 하기"가 주 행동, "새로 시작"은 보조. 목록에 "체험" 표시
  await page.goto("/");
  await expect(page.getByRole("link", { name: "하던 체험 이어서 하기" })).toBeVisible();
  await expect(page.getByRole("button", { name: "새로 시작" })).toBeVisible();
  await expect(page.getByRole("button", { name: "혼자 체험해 보기" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "이 브라우저에 저장된 회의" }).getByText("체험", { exact: true })).toBeVisible();
});

test("홈 체험 시작의 상태: 불러오는 중 자리 표시, 429·네트워크 실패는 서버 문장과 다시 시도, 꺼졌으면 버튼 없음", async ({ page }) => {
  // 불러오는 중: GET /api/demo를 늦춘다. 소개 면 자리에 불러오는 중 표시, 그 뒤 체험 버튼
  await page.route("**/api/demo", async (route) => {
    if (route.request().method() === "GET") { await new Promise((r) => setTimeout(r, 1200)); await route.fallback(); }
    else await route.fallback();
  });
  await page.goto("/");
  await expect(page.getByRole("status").filter({ hasText: "저장된 회의를 불러오는 중…" })).toBeVisible();
  await expect(page.getByRole("button", { name: "혼자 체험해 보기" })).toBeVisible();
  await page.unroute("**/api/demo");

  // 429: 서버 문장 그대로, 다시 시도
  const message = "체험 회의가 잠시 많이 만들어졌습니다. 잠시 뒤 다시 시도해 주세요.";
  await page.route("**/api/demo", (route) => (route.request().method() === "POST"
    ? route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "rate_limited", message } }) })
    : route.fallback()));
  await page.getByRole("button", { name: "혼자 체험해 보기" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "체험 회의를 만들지 못했습니다" });
  await expect(alert).toContainText(message);
  await page.unroute("**/api/demo");

  // 네트워크 실패
  await page.route("**/api/demo", (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await alert.getByRole("button", { name: "다시 시도" }).click();
  await expect(alert).toContainText("서버에 연결하지 못했습니다.");
  await page.unroute("**/api/demo");

  // 다시 시도하면 만든다
  await alert.getByRole("button", { name: "다시 시도" }).click();
  await page.waitForURL(/\/p\//);
  await expect(banner(page)).toBeVisible();
});

test("서버가 체험을 껐으면(enabled false) 체험 버튼이 없고 새 회의 만들기가 주 행동이다", async ({ page }) => {
  await page.route("**/api/demo", (route) => (route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, enabled: false }) })
    : route.fallback()));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /회의 전에,\s*각자의 입장부터 맞춥니다/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "혼자 체험해 보기" })).toHaveCount(0);
  await expect(page.getByText(/합성 참석자 3명과 미리 준비한 AI 결과로 진행/)).toHaveCount(0);
  const newMeeting = page.getByRole("link", { name: "새 회의 만들기", exact: true });
  await expect(newMeeting).toBeVisible();
  await expect(newMeeting).toHaveClass(/primary/);
});

test("입장 카드 0장: 초안 카드를 모두 철회하면 제출 대신 이유와 목적 카드 쓰기를 보인다", async ({ page, request }) => {
  const res = await request.post("/api/demo", { data: {} });
  expect(res.status()).toBe(201);
  const { token } = (await res.json()) as { token: string };
  const view = await getView(request, token);
  for (const card of view.myCards as { id: string }[]) await cmd(request, token, { type: "withdraw-card", cardId: card.id });
  // 불러오는 중: 작업공간 머리 자리를 잡은 표시(뷰가 늦게 와도 배치가 튀지 않게)
  let delayed = false;
  await page.route("**/api/view", async (route) => {
    if (!delayed) { delayed = true; await new Promise((r) => setTimeout(r, 900)); }
    await route.fallback();
  });
  await page.goto(`/p/${token}?tab=stance`);
  await expect(page.getByRole("status").filter({ hasText: "회의를 불러오는 중…" })).toBeVisible();
  await expect(guide(page)).toContainText("체험 1/5");
  await expect(page.getByText("아직 제출할 수 없습니다")).toBeVisible();
  await expect(page.getByRole("form", { name: "목적 이해 카드 쓰기" })).toBeVisible();
  await expect(page.locator("#stance-submit").getByRole("button", { name: "제출", exact: true })).toBeDisabled();
});
