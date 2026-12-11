// 혼자 체험(docs/spec/product.md "혼자 체험", screens.md "/ 내 회의"·"체험"). 홈에서 클릭 한 번으로 시작해
// 체험 안내("체험 n/5")와 각 화면의 다음 행동 버튼만 따라 판례까지 간다. 공개 전에는 합성 참석자의 답 내용이 화면과 /api/* 응답에 없고,
// 공개 뒤에 나타난다. 합성 표시, 재생 실행 표기, 체험에서 422가 나는 조작이 화면에 없는지도 본다.
// e2e 서버는 BM_ADMIN=1로 뜬다: 체험 버튼은 관리자 여부와 무관하게 보인다(서버의 POST /api/demo는 관리자 검사를 하지 않는다).
import { expect, test, type Locator, type Page, type Response } from "@playwright/test";
import { PAYMENT_DELAY_SCENARIO as SCENARIO } from "../src/server/demo/scenario";
import { advanceDemo, bringIntoViewInstant, cmd, expectAcceptInFirstScreen, expectDoneLine, expectFocusNotLost, expectRevealAnchored, expectTriageLeadOnScreen, getView, openFold, recordRevealAnchor, seedDemo, tabTo, waitRun, type DemoStage } from "./helpers";

const guide = (page: Page) => page.getByRole("region", { name: "체험 안내" });
const banner = (page: Page) => page.getByRole("note", { name: "체험 모드" });
const SYNTHETIC_ANSWERS = SCENARIO.agenda[0].cases[0].answers.map((a) => a.answer);
const SYNTHETIC_NAMES = SCENARIO.synthetic.map((p) => p.name);
const DEMO_UNSUPPORTED = /안건 추가|참석자 추가|회의 백업 받기|사례 직접 추가|입장 후보 뽑기|자료에서 추출|파일 선택|링크 재발급|결정 노트 연결/;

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
  await expect(page.getByRole("heading", { name: /AI가 쓰고 AI가 반박하는 시대,\s*숨겨진 사람의 의도부터 맞춥니다/ })).toBeVisible();
  const start = page.getByRole("button", { name: "혼자 체험해 보기" });
  await expect(start).toBeVisible();
  await expect(page.getByText("가입·로그인 없이 시작 · 가상 참석자 3명과 미리 준비한 AI 결과로 진행 · 약 3분")).toBeVisible();
  await expect(page.getByRole("link", { name: "새 회의 만들기", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "초대 링크로 참여", exact: true })).toBeVisible();
  await expect(page.getByRole("figure", { name: /예시 시나리오/ })).toBeVisible();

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
  // 띠는 한 줄. 설명(미리 준비한 예시)과 보관 기한은 그 글자의 툴팁(키보드 포커스로도 열림)에 있다(E4 6차)
  await expect(banner(page)).toHaveText("체험 모드 · 체험 예시 회의입니다.");
  await banner(page).locator("[tabindex=\"0\"]").focus(); // 띠 문장(툴팁 글자)에 키보드 포커스
  await expect(page.getByRole("tooltip")).toContainText("다른 참석자 3명과 AI 결과는 미리 준비한 예시입니다.");
  await expect(page.getByRole("tooltip")).toContainText(/\d+월 \d+일까지 다시 열 수 있습니다\./);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("note", { name: "테스트 모드" })).toBeVisible();
  await expectStep(page, 1);
  // 참석자는 안건 아래 접기 줄(E4 6차): 펼쳐서 합성 표시를 본다
  await openFold(page, "참석자");
  const people = page.getByRole("list", { name: "참석자" });
  await expect(people.getByText("체험 예시")).toHaveCount(3);
  for (const name of SYNTHETIC_NAMES) await expect(people.getByRole("listitem").filter({ hasText: name })).toContainText("체험 예시");
  // 참석자 행 앞의 역할 토큰(다른 탭과 같은 역할 톤): 4명 모두
  await expect(people.locator("[data-role-tone]")).toHaveCount(4);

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
  // 제출 순간(사례 공개와 같은 전환): 잠겨 있던 합성 참석자 3명의 카드 위 가림이 한 번 걷히고, 끝나면 빠진다
  await page.evaluate(() => {
    const w = window as unknown as { __submitReveal: string[] };
    w.__submitReveal = [];
    new MutationObserver(() => {
      const el = document.querySelector("#stance-roles[data-first-reveal]");
      if (!el) return;
      const rec = `${el.getAttribute("data-first-reveal")}:${el.querySelectorAll("[data-veil]").length}`;
      if (w.__submitReveal[w.__submitReveal.length - 1] !== rec) w.__submitReveal.push(rec);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-first-reveal"] });
  });
  await click(submitDialog.getByRole("button", { name: "제출", exact: true }));
  await expectStep(page, 2);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __submitReveal: string[] }).__submitReveal)).toEqual(["playing:3", "done:0"]);
  // 제출 뒤 포커스·스크롤은 탭 머리(역할 카드 줄)로: 머리 문장, 방금 열린 역할 카드, 안내의 다음 버튼이 한 화면에 있다
  const stanceHead = page.locator("#stance-roles");
  await expect(stanceHead).toBeFocused();
  await expect(stanceHead.getByRole("heading", { level: 2 })).toBeInViewport();
  for (const card of await stanceHead.locator('[data-state="revealed"]').all()) await expect(card).toBeInViewport({ ratio: 1 });
  await expect(guide(page).getByRole("button", { name: "사례 탭으로 가기" })).toBeInViewport();

  // 빈 상태: 분류함은 갈린 지점이 생기기 전이면 사례 탭으로 안내(점선 상자 없이 다음 행동)
  await page.getByRole("tab", { name: /^분류함/ }).click();
  await expect(page.getByText("갈린 지점 후보가 없습니다", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "사례 탭으로 가기" }), "안내가 같은 이동 버튼을 둔다(빈 상태에 두 번 두지 않는다)").toHaveCount(1);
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
  await expect(page.getByText("사례 초안 2개가 아직 열리지 않았습니다", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("체험 예시 · 미리 준비한 AI 결과").first()).toBeVisible();
  const caseTools = page.getByRole("button", { name: "안건 1 사례 도구" });
  await caseTools.click();
  await expect(page.getByRole("menu")).not.toContainText("사례 직접 추가");
  await page.keyboard.press("Escape");

  // 탭 머리의 다음 행동은 "사례 열기"(E4 4차: 머리·행·확인 창의 "열기"가 세 번이라 머리는 무엇을 여는지 쓴다)
  await click(page.getByRole("button", { name: "사례 열기", exact: true }));
  const openDialog = page.locator("dialog[open]");
  await click(openDialog.getByRole("button", { name: "열기", exact: true }));
  await expect(guide(page)).toContainText("내 답만 남았습니다");
  // 사례 탭의 성공 알림은 상자 없는 한 줄(체크 아이콘 + 문장, E4 3차)
  await expectDoneLine(page.getByRole("tabpanel"), /^사례를 열었습니다/, "2/5 사례를 연 뒤");
  // 공개 전 역할 카드: 합성 참석자 3명이 비공개로 냈고(이름 옆 합성 예시), 내 카드에서 답을 쓴다. 답 내용은 화면과 응답 어디에도 없다
  const board = page.getByRole("list", { name: "안건 1의 사례" }).getByRole("listitem").first();
  await expect(board).toContainText("3/4");
  const lockedCards = board.getByRole("list", { name: "답할 사람" }).locator('[data-state="locked"]');
  await expect(lockedCards).toHaveCount(3);
  for (const card of await lockedCards.all()) {
    await expect(card).toContainText("(체험 예시)");
    await expect(card).toContainText("비공개로 냈음");
  }
  await expect(board.getByRole("list", { name: "답할 사람" }).locator('[data-state="mine"]')).not.toContainText("체험 예시");
  const lockedHtml = await page.content();
  for (const answer of SYNTHETIC_ANSWERS) {
    expect(lockedHtml, "공개 전 화면에 합성 참석자의 답이 없다").not.toContain(answer);
    expect(api.join("\n"), "공개 전 /api 응답에 합성 참석자의 답이 없다").not.toContain(answer);
  }
  await expectNoDevTrace(page, "사례 2/5");

  // 내 답을 비공개로 내면 마지막 답이라 한꺼번에 열린다
  // 답 양식이 펼쳐져 있는 동안 탭 머리 "답하기"는 숨고(같은 행동 두 번 금지) 양식의 "답 제출"이 주 버튼이다.
  // 확인 창으로 연 버튼 자리가 없어지므로 포커스는 답 칸으로 온다. 옮긴 뒤에 적는다(먼저 적으면 이유 칸에 쓰던 글이 답 칸으로 간다).
  await expect(page.getByRole("button", { name: "답하기" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "답 제출" })).toHaveClass(/primary/);
  const answerField = page.locator("form[aria-label='내 답 내기'] textarea[id$='-answer']");
  await expect(answerField).toBeFocused();
  await answerField.fill("10초가 지나도 실패 화면 대신 확인 중 화면을 보이고 다시 결제는 막는다.");
  await page.locator("form[aria-label='내 답 내기'] textarea[id$='-reason']").fill("실패로 보이면 사용자가 다시 결제해 두 번 청구된다.");
  // 공개 순간 전환을 처음부터 기록한다: 전환 상태(data-first-reveal)와 남의 답 카드 위 가림(data-veil) 수, 그때 답 글자가 DOM에 있는지
  await page.evaluate(() => {
    const w = window as unknown as { __reveal: string[] };
    w.__reveal = [];
    new MutationObserver(() => {
      const el = document.querySelector("[data-first-reveal]");
      if (!el) return;
      const rec = `${el.getAttribute("data-first-reveal")}:${document.querySelectorAll("[data-veil]").length}:${el.querySelectorAll("p").length > 0}`;
      if (w.__reveal[w.__reveal.length - 1] !== rec) w.__reveal.push(rec);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-first-reveal"] });
  });
  // 공개 순간 카드 줄 자리(전환은 카드가 같은 자리에 있을 때만 보인다): 누르는 순간 잠긴 줄 위끝을 페이지 안에서 기록한다.
  // 1280×720에서는 답 양식이 길어 "답 제출"까지 내리면 잠긴 줄 위끝이 화면 위로 나가므로, 탭 머리(다음 행동)를 띠 바로 아래에 둔다.
  // 줄 위끝이 화면 안인 경우(같은 y)는 flow.spec(체험이 아닌 회의)과 아래 움직임 줄이기 테스트가 본다.
  // 응답을 기다리는 동안 브라우저가 스스로 옮긴 스크롤(사람의 스크롤 입력이 아님)은 사용자가 옮긴 것으로 세지 않는다: 답 명령을 붙잡아 둔 채
  // 프로그램으로 2px 옮기고(그 스크롤 이벤트가 온 뒤) 놓아도 보정이 돈다. 느린 기기에서 처리 중 모양으로 문서가 줄어 맨 아래에서 멈추며
  // 생기던 경합(보정을 빼먹어 카드 줄이 화면 맨 위로 감)을 시간 대기 없이 그대로 만든다.
  let releaseAnswer!: () => void;
  const answerHeld = new Promise<void>((resolve) => { releaseAnswer = resolve; });
  let answerArrived!: () => void;
  const answerSent = new Promise<void>((resolve) => { answerArrived = resolve; });
  await page.route("**/api/command", async (route) => {
    if ((route.request().postDataJSON() as { type?: string } | null)?.type === "answer-case") { answerArrived(); await answerHeld; }
    await route.fallback();
  });
  await bringIntoViewInstant(page.getByRole("button", { name: "답 제출" }));
  await recordRevealAnchor(page);
  await click(page.getByRole("button", { name: "답 제출" }));
  await answerSent;
  await page.evaluate(() => new Promise<void>((done) => {
    window.addEventListener("scroll", () => done(), { once: true });
    window.scrollBy({ top: -2, behavior: "instant" });
  }));
  releaseAnswer();
  await expectStep(page, 3);
  await page.unroute("**/api/command");
  // 가림 3장(남의 답 카드, 내 카드는 이미 보이던 것)이 같은 순간에 붙어 걷히는 동안에도 답 글자는 DOM에 있고, 끝나면 가림이 빠진다
  await expect.poll(() => page.evaluate(() => (window as unknown as { __reveal: string[] }).__reveal)).toEqual(["playing:3:true", "done:0:true"]);
  await expectRevealAnchored(page, "체험 1280×720");
  await expect(page.getByRole("button", { name: "AI로 갈린 지점 찾기" }), "공개 뒤 다음 행동이 화면 안").toBeInViewport({ ratio: 1 });
  // 2/5에 둔 "사례를 열었습니다" 알림은 단계가 바뀌면(3/5) 지운다. 사례 탭의 성공 알림은 닫기 달린 상자가 아니다(E4 3차).
  await expect(page.getByText(/^사례를 열었습니다/)).toHaveCount(0);
  await expect(page.getByRole("tabpanel").getByRole("button", { name: "알림 닫기" })).toHaveCount(0);
  await expectDoneLine(page.getByRole("tabpanel"), /^답을 냈습니다\. 모두 답해 사례가 공개되었습니다/, "3/5 내 답으로 공개된 뒤");
  // 포커스는 공개된 답 묶음으로(스크롤 없이)
  await expect(page.locator(":focus")).toHaveAccessibleName(/^공개된 답 \d명$/);
  for (const answer of SYNTHETIC_ANSWERS) await expect(page.getByText(answer, { exact: true }).first()).toBeVisible();
  // 공개 뒤: 같은 카드 줄이 역할별 답으로(합성 참석자 3명은 "합성 예시", 내 카드는 그대로 내 것)
  const answers = page.getByRole("list", { name: "역할별 답" }).first();
  await expect(answers.locator('[data-state="revealed"]')).toHaveCount(3);
  await expect(answers.getByText("(체험 예시)")).toHaveCount(3);
  await expect(answers.locator('[data-state="mine"]')).toHaveCount(1);
  // 공개 순간 전환: 이 사례를 처음 볼 때 한 번(카드 줄 전체), 다시 열면 재생하지 않는다
  const moment = page.locator("[data-first-reveal]");
  await expect(moment).toHaveCount(1);
  await expect(moment.getByRole("list", { name: "역할별 답" })).toHaveCount(1);
  // 한 번 돌고(animationend) 끝나면 전환 클래스를 뗀다. "done"은 전환이 실제로 돌았다는 뜻이다.
  await expect(moment).toHaveAttribute("data-first-reveal", "done");
  await expect(moment).not.toHaveClass(/enter-rise/);
  // 사례 행을 접었다 펴도(패널이 display: none → 다시 그림) 다시 돌지 않는다
  const caseToggle = page.getByRole("list", { name: "안건 1의 사례" }).getByRole("listitem").first().locator("button[aria-expanded]").first();
  await caseToggle.click();
  await expect(caseToggle).toHaveAttribute("aria-expanded", "false");
  await caseToggle.click();
  await expect(caseToggle).toHaveAttribute("aria-expanded", "true");
  await expect(moment).toBeVisible();
  await expect(moment).not.toHaveClass(/enter-rise/);
  expect(await moment.evaluate((el) => el.getAnimations().length), "접었다 펴면 공개 전환이 다시 돌지 않는다").toBe(0);
  await page.reload();
  await expectStep(page, 3);
  await expect(page.getByRole("list", { name: "역할별 답" }).first()).toBeVisible();
  await expect(page.locator("[data-first-reveal]")).toHaveCount(0);
  // 안건이 하나면 안건 질문은 사례 목록 상자의 머리 줄(h2 "안건 1 · 질문")과 메타 한 줄(결정권자·되돌림)이다. 따로 큰 안건 제목은 없다.
  const agendaSection = page.locator("section").filter({ has: page.getByRole("list", { name: "안건 1의 사례" }) });
  await expect(agendaSection.getByRole("heading", { level: 2 })).toHaveCount(1);
  await expect(agendaSection.getByRole("heading", { level: 2 })).toHaveText(/^안건 1 · \S/);
  // 머리 줄은 "안건 1 · 질문" 한 줄이다: 결정권자·되돌림 메타 줄은 두지 않는다(E4 6차 덜어내기, 개요 안건 행에 있다).
  await expect(agendaSection.getByText(/^결정권자 /)).toHaveCount(0);
  await expect(agendaSection.getByRole("heading", { level: 2 })).not.toContainText("결정권자");
  // 다른 탭에서 사례 탭으로 오면(개요의 다음 행동 "갈린 지점 찾기", 분류함의 체험 안내 "사례 탭으로 가기". 대상은 안건 1)
  // 탭 머리의 주 버튼 전체가 맨 위 띠 아래 화면 안에 있다(안건 위끝을 띠에 맞추면 바로 위 주 버튼이 띠에 가려진다).
  for (const [from, go] of [["개요", /^갈린 지점 찾기: /], ["분류함", /^사례 탭으로 가기$/]] as const) {
    await page.getByRole("tab", { name: new RegExp(`^${from}`) }).click();
    await page.getByRole("button", { name: go }).first().click();
    const findButton = page.locator("#cases-lead").getByRole("button", { name: "AI로 갈린 지점 찾기" });
    await expect(agendaSection, `${from}에서 온 사례 탭: 포커스는 안건`).toBeFocused();
    // 도착 스크롤(부드러운 스크롤)이 멈춘 뒤에 잰다: 스크롤 위치가 연속 10프레임 같을 때.
    await page.evaluate(() => new Promise<void>((done) => {
      let y = window.scrollY, still = 0;
      const tick = () => { if (window.scrollY === y) still += 1; else { y = window.scrollY; still = 0; } if (still >= 10) done(); else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    }));
    const box = await findButton.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, inset: Number.parseFloat(getComputedStyle(el).getPropertyValue("--sticky-top")) || 0, vh: window.innerHeight };
    });
    expect(box.top, `${from}에서 온 사례 탭: 주 버튼 위끝(${Math.round(box.top)})이 띠(${box.inset}) 아래`).toBeGreaterThanOrEqual(box.inset - 0.5);
    expect(box.bottom, `${from}에서 온 사례 탭: 주 버튼 아래끝이 화면 안`).toBeLessThanOrEqual(box.vh + 0.5);
  }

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
  // 영상 장면(1440×900): 후보 3개를 잇달아 수락해도 수락 버튼은 매번 첫 화면 안(아래 여백 40px 이상), 처리 결과는 머리 높이를 바꾸지 않는다
  await page.setViewportSize({ width: 1440, height: 900 });
  await click(guide(page).getByRole("button", { name: "분류함 탭으로 가기" }));
  const triageLead = page.locator("#triage-lead");
  let leadHeight: number | undefined;
  // 안내 버튼은 첫 후보 카드에 포커스를 준 뒤 그 수락 버튼으로 옮긴다(그 뒤에 잰다)
  await expect(page.locator("#triage-accept-submit")).toBeFocused();
  for (let left = 3; left > 0; left -= 1) {
    await expect(guide(page)).toContainText(`갈린 지점 후보 ${left}개`);
    const acceptBottom = await expectAcceptInFirstScreen(page, `체험 수락 ${4 - left}`);
    // 1440×900 영상 장면: 수락 버튼 아래끝 860 이하(첫 화면 아래 여백 40. E4 6차 본문 17/27·위 막대로 760에서 바꿈)
    expect(acceptBottom, `체험 수락 ${4 - left}: 수락 버튼 아래끝 ${Math.round(acceptBottom)}`).toBeLessThanOrEqual(860);
    // 수락 전 화면에서 "수락해야 브리프에 들어간다"는 탭 머리 받침 한 곳에만(E4 6차. 체험 안내는 결정 근거 조건을 말한다)
    if (left === 3) await expect(page.getByText(/브리프에 들어/), "수락 전: 브리프에 들어가는 조건은 한 번").toHaveCount(1);
    // 안내 버튼은 수락 버튼이 이미 화면 안이면 스크롤하지 않는다: 진행 문장이 연속 수락 내내 화면 안에 남는다
    await expectTriageLeadOnScreen(page, `후보 3개 중 ${3 - left}개 분류함`, `체험 수락 ${4 - left}`);
    // 처리 결과 문장은 머리의 한 줄 설명 자리에 든다: 머리 높이가 그대로다(카드를 밀지 않는다)
    const h = (await triageLead.boundingBox())?.height;
    if (leadHeight === undefined) leadHeight = h;
    else expect(h, `체험 수락 ${4 - left}: 머리 높이 그대로`).toBe(leadHeight);
    await click(page.getByRole("button", { name: "수락", exact: true }));
    // 처리 결과는 머리 설명 자리에(성공색). 마지막 후보를 처리하면 다 분류한 화면의 요약(서버 값)이 그 자리에 든다.
    if (left > 1) await expect(triageLead.getByRole("status")).toHaveText("수락했습니다. 브리프에 들어갑니다.");
    else await expect(triageLead.getByRole("status")).toHaveText(/^회의에서 정함 \d+ · .*정보 공유 \d+$/);
  }
  // 마지막 후보를 처리한 직후: 빈 패널이 아니라 다 분류한 화면(28/700 큰 문장 + 서버 값 요약 + 처리됨 목록을 바로)
  await expectTriageLeadOnScreen(page, "모두 분류했습니다", "체험 수락 뒤 완료");
  await expect(triageLead.getByRole("heading", { level: 2 })).toHaveCSS("font-size", "21px");
  await expect(page.locator("#triage-queue-done").getByRole("heading", { name: "처리됨 3개" })).toBeVisible();
  await expect(page.locator("#triage-queue-done").getByRole("list", { name: "처리한 갈린 지점" }).getByRole("listitem")).toHaveCount(3);
  await expect(page.getByRole("tablist", { name: "분류함 목록" }), "후보가 0개면 후보/처리됨 전환이 없다").toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(guide(page)).toContainText("'게시'를 누르세요");
  await expect(page.locator("main")).not.toContainText(/직접 추가/);
  await click(guide(page).getByRole("button", { name: "브리프 탭으로 가기" }));
  await expect(page.locator("main")).not.toContainText("결정 노트 연결");
  // 후보를 모두 분류했고 아직 안 된 것도 없으면 그때만 "n개만 정하면 됩니다"
  await expect(page.locator("#brief-lead").getByRole("heading", { level: 2 })).toHaveText("회의에서는 1개만 정하면 됩니다");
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
  await expect(page.getByText("AI 초안 · 아직 확정 아님", { exact: true })).toBeVisible({ timeout: 20_000 });
  // 실행이 끝났으면 실행 줄("결정 초안 완료 · …")은 결정 문장 바로 아래, "AI 초안 · 아직 확정 아님"은 결정 문장 바로 위(ui-rules 13절)
  const draftStatement = page.locator("#ws-panel-decisions h4").filter({ hasText: /\S/ }).first();
  const yOf = async (l: Locator) => (await l.boundingBox())!.y;
  const [labelY, statementY, runY] = [await yOf(page.getByText("AI 초안 · 아직 확정 아님", { exact: true })), await yOf(draftStatement), await yOf(page.getByText(/^결정 초안 완료/).first())];
  expect(labelY, "초안 표시가 결정 문장 위").toBeLessThan(statementY);
  expect(runY, "끝난 실행 줄이 결정 문장 아래").toBeGreaterThan(statementY);
  // 다른 탭에서 안내로 결정 탭에 오면 대상(결정 카드)이 화면보다 길어 위끝을 띠·위 막대 아래에 맞춘다(대상 전부가 이미 화면 안일 때만 스크롤하지 않는다).
  // E4 6차(본문 17/27)에서는 1280×720에서 카드가 화면보다 길어 "이 결정 승인"은 "바로 가기"가 화면 안으로 데려온다. 확인용으로 들른 것이라 클릭 수에 넣지 않는다.
  await page.getByRole("tab", { name: /^브리프/ }).click();
  await guide(page).getByRole("button", { name: "결정 탭으로 가기" }).click();
  const decisionCard = page.locator("#ws-panel-decisions article").first();
  await expect.poll(async () => {
    const [box, inset] = [await decisionCard.boundingBox(), await page.evaluate(() => Number.parseFloat(getComputedStyle(document.querySelector("main")!).getPropertyValue("--sticky-top")))];
    return box ? Math.round(box.y - inset) : null;
  }, { message: "결정 카드 위끝이 띠·위 막대 아래(가려지지 않음)" }).toBeGreaterThanOrEqual(0);
  await click(guide(page).getByRole("button", { name: "바로 가기" }));
  await expect(page.getByRole("button", { name: "이 결정 승인", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "이 결정 승인", exact: true })).toBeInViewport();
  await click(page.getByRole("button", { name: "이 결정 승인", exact: true }));
  await click(page.locator("dialog[open]").getByRole("button", { name: "승인", exact: true }));
  const done = page.getByRole("region", { name: "체험을 마쳤습니다" });
  await expect(done).toBeVisible({ timeout: 20_000 });
  await expect(done).toContainText("체험 5/5");
  // 실제 회의 안내는 접지 않고 띠 아래 한 줄로 보인다(BM_ADMIN=1: 관리자라 문장 가운데 "새 회의 만들기"가 링크)
  await expect(done.getByText(/^실제 회의는 새 회의 만들기에서 자료와 참석자를 넣어 시작합니다\.$/)).toBeVisible();
  await expect(done.getByRole("link", { name: "새 회의 만들기", exact: true })).toBeVisible();
  await expect(done.getByRole("button", { name: "처음부터 다시 체험" })).toBeVisible();
  // 지나온 단계는 접혀 있다가 키보드로 펼치면 띠 아래에 보인다
  const doneSteps = done.getByText(/결정 노트까지 모두 거쳤습니다\.$/);
  const stepsToggle = done.getByRole("button", { name: "지나온 단계" });
  await expect(doneSteps).toBeHidden();
  await expect(stepsToggle).toHaveAttribute("aria-expanded", "false");
  await stepsToggle.focus();
  await page.keyboard.press("Enter");
  await expect(stepsToggle).toHaveAttribute("aria-expanded", "true");
  await expect(doneSteps).toBeVisible();
  await expectNoDevTrace(page, "결정 5/5");
  // 결정 근거: 펼치면 입장 카드·공개된 답 인용이 역할 톤 인용(QuoteCard: 역할 · 이름 · 출처 종류)으로 보인다.
  // 승인 뒤 결정 경로·근거는 접힌 "결정 기록" 안(E4 6차): 펼친 뒤 근거를 연다
  await click(page.getByRole("button", { name: /^결정 기록/ }).first());
  await click(page.getByRole("button", { name: /^근거 · 갈린 지점 \d/ }));
  const quotes = page.getByRole("list", { name: / 근거$/ }).first().getByRole("listitem");
  await expect(quotes.filter({ hasText: "입장 카드" }).first()).toHaveAttribute("data-role-tone", /^[1-6]$/);
  await expect(quotes.filter({ hasText: "공개된 답" }).first()).toContainText("(체험 예시)");
  const precedentLink = done.getByRole("link", { name: "결정 노트 보기", exact: true });
  await expect(precedentLink).toHaveClass(/primary/); // 주 행동은 결정 노트 보기(코드는 승인 표시 한 곳에만)
  const code = ((await precedentLink.getAttribute("href")) ?? "").match(/BM-\d+$/)?.[0];
  await expect(page.getByRole("article").getByRole("link", { name: code ?? "BM-" })).toBeVisible();
  expect(code).toBeTruthy();
  await click(precedentLink);
  await expect(page).toHaveURL(new RegExp(`/casebook/${code}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // 체험 결정 노트: 맨 위 체험 띠, 역할별 답의 합성 참석자 3명에 "합성 예시"(방문자는 아님)
  await expect(banner(page)).toContainText("체험 모드 · 체험 예시 결정 노트입니다.");
  // 판례·판례집의 띠는 화면이 이 브라우저에 저장된 링크로 붙인다. 서버 첫 그림에는 체험 띠가 없다
  // (서버가 아는 세션 쿠키는 마지막으로 프리페치된 링크일 수 있어, 일반 회의 판례집에 거짓 띠가 뜨지 않게).
  for (const path of [`/casebook/${code}`, "/casebook"]) {
    const html = await (await page.request.get(path)).text();
    expect(html, `${path} 서버 첫 그림에는 체험 띠 없음`).not.toContain('aria-label="체험 모드"');
  }
  // 판례 상세는 읽는 문서: 사례는 접힌 줄 "사례"를 펼친 뒤, 그 안의 역할별 답을 펼친다(E4 6차)
  await page.getByRole("button", { name: /^사례 \d+개/ }).click();
  await page.getByRole("button", { name: /^역할별 답/ }).first().click();
  await expect(page.getByRole("table").first().getByText("(체험 예시)")).toHaveCount(3);
  await expectNoDevTrace(page, "판례");

  const seconds = Math.round((Date.now() - started) / 1000);
  test.info().annotations.push({ type: "demo-clicks", description: `클릭(Enter 포함) ${clicks}회, ${seconds}초` });
  console.log(`[demo] 시작부터 판례까지 클릭(Enter 포함, 실패 재현 클릭 포함) ${clicks}회, ${seconds}초`);

  // 결정 노트 목록도 체험 링크로 열리면 맨 위 띠 한 번에 합성 예시(행마다 거듭하지 않는다, E4 6차). 행은 결정 문장 + 날짜
  await page.getByRole("navigation", { name: "주 메뉴" }).getByRole("link", { name: "결정 노트" }).click();
  await expect(banner(page)).toHaveText("체험 모드 · 체험 예시 결정 노트만 보입니다.");
  await expect(page.getByRole("list", { name: "결정 노트 목록" })).not.toContainText("체험 예시");

  // 홈으로 돌아오면: 마친 체험이라 "처음부터 다시 체험"이 주 행동, "마친 체험 다시 보기"가 보조. 목록에 "체험" 표시
  await page.goto("/");
  await expect(page.getByRole("button", { name: "처음부터 다시 체험" })).toBeVisible();
  await expect(page.getByRole("link", { name: "마친 체험 다시 보기" })).toBeVisible();
  await expect(page.getByRole("link", { name: "하던 체험 이어서 하기" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "이 브라우저에 저장된 회의" }).getByText("체험", { exact: true })).toBeVisible();
  // 처음부터 다시 하면 새 체험 회의를 만들고, 마친 체험 링크는 목록에서 빠진다(체험이 쌓이지 않는다)
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("beforemeet.links") ?? "[]") as { token: string }[]);
  await page.getByRole("button", { name: "처음부터 다시 체험" }).click();
  await page.waitForURL(/\/p\//);
  await expectStep(page, 1);
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("beforemeet.links") ?? "[]") as { token: string }[]);
  expect(after).toHaveLength(1);
  expect(before.map((l) => l.token)).not.toContain(after[0].token);
});

test("홈 체험 시작의 상태: 소개 문장은 바로 보이고 주 행동 자리만 답을 기다리며, 만드는 동안 다시 누르지 못한다", async ({ page }) => {
  // 불러오는 중: GET /api/demo를 늦춘다. 소개 문장·미리보기는 바로 보이고, 주 행동 자리는 비워 둔 채(같은 높이) 답을 기다린다
  await page.route("**/api/demo", async (route) => {
    if (route.request().method() === "GET") { await new Promise((r) => setTimeout(r, 1200)); await route.fallback(); }
    else await route.fallback();
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: /AI가 쓰고 AI가 반박하는 시대,\s*숨겨진 사람의 의도부터 맞춥니다/ })).toBeVisible();
  await expect(page.getByRole("figure", { name: /예시 시나리오/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "혼자 체험해 보기" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "내 회의" })).toHaveCount(0); // 첫 방문은 소개 문장이 유일한 큰 제목
  await expect(page.getByRole("button", { name: "혼자 체험해 보기" })).toBeVisible();
  await page.unroute("**/api/demo");

  // 중복 클릭: 만드는 동안 버튼은 "체험 회의 만드는 중…"이고 다시 눌리지 않는다(POST 한 번)
  let posts = 0;
  await page.route("**/api/demo", async (route) => {
    if (route.request().method() === "POST") { posts += 1; await new Promise((r) => setTimeout(r, 800)); }
    await route.fallback();
  });
  await page.getByRole("button", { name: "혼자 체험해 보기" }).click();
  await expect(page.getByRole("button", { name: "체험 회의 만드는 중…" })).toBeDisabled();
  await page.getByRole("button", { name: "체험 회의 만드는 중…" }).click({ force: true }).catch(() => undefined);
  await page.waitForURL(/\/p\//);
  await expect(banner(page)).toBeVisible();
  expect(posts).toBe(1);
});

// 새 페이지(저장된 링크 없음)에서 시작한다. 앞 단계에서 연 작업공간이 뷰를 받으면 그 링크를 다시 저장하므로,
// 같은 페이지에서 링크를 지우고 홈으로 오면 느린 환경에서 "이어서 하기"가 주 행동이 될 수 있다(두 테스트로 나눈 이유).
test("홈 체험 시작 실패: 429·네트워크 실패는 서버 문장과 다시 시도, 다시 시도하면 만든다", async ({ page }) => {
  await page.goto("/");
  const start = page.getByRole("button", { name: "혼자 체험해 보기" });
  await expect(start).toBeVisible();

  // 429: 서버 문장 그대로, 다시 시도
  const message = "체험 회의가 잠시 많이 만들어졌습니다. 잠시 뒤 다시 시도해 주세요.";
  await page.route("**/api/demo", (route) => (route.request().method() === "POST"
    ? route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "rate_limited", message } }) })
    : route.fallback()));
  await start.click();
  const alert = page.getByRole("alert").filter({ hasText: "체험 회의를 만들지 못했습니다" });
  await expect(alert).toContainText(message);
  await expect(start).toBeEnabled(); // 실패 뒤 주 행동도 다시 누를 수 있다
  const retry = alert.getByRole("button", { name: "다시 시도" });
  await expect(retry).toBeEnabled();
  await page.unroute("**/api/demo");

  // 네트워크 실패
  await page.route("**/api/demo", (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await retry.click();
  await expect(alert).toContainText("서버에 연결하지 못했습니다.");
  await expect(retry).toBeEnabled();
  await page.unroute("**/api/demo");

  // 다시 시도하면 만든다
  await retry.click();
  await page.waitForURL(/\/p\//);
  await expect(banner(page)).toBeVisible();
});

test("서버가 체험을 껐으면(enabled false) 체험 버튼이 없고 새 회의 만들기가 주 행동이다", async ({ page }) => {
  await page.route("**/api/demo", (route) => (route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, enabled: false }) })
    : route.fallback()));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /AI가 쓰고 AI가 반박하는 시대,\s*숨겨진 사람의 의도부터 맞춥니다/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "혼자 체험해 보기" })).toHaveCount(0);
  await expect(page.getByText(/가상 참석자 3명과 미리 준비한 AI 결과로 진행/)).toHaveCount(0);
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
  // 체험 띠는 첫 그림부터(서버가 링크로 정한다): 불러오는 중에도 받은 뒤와 같은 문장이고, 탭 줄 자리가 받은 뒤와 같다(띠가 늦게 붙어 밀리지 않음)
  await expect(banner(page)).toHaveText("체험 모드 · 체험 예시 회의입니다.");
  const loadingTabsBottom = await page.locator('[aria-busy="true"] [class*="Skeleton-module"][class*="__tabs"]').evaluate((el) => el.getBoundingClientRect().bottom);
  await expect(guide(page)).toContainText("체험 1/5");
  const tabsBottom = await page.getByRole("tablist", { name: "회의 작업공간" }).evaluate((el) => el.getBoundingClientRect().bottom);
  expect(Math.abs(tabsBottom - loadingTabsBottom), "불러오는 중 → 받은 뒤 탭 줄 아래끝").toBeLessThanOrEqual(1);
  await expect(page.getByText("아직 제출할 수 없습니다")).toBeVisible();
  await expect(page.getByRole("form", { name: "목적 이해 카드 쓰기" })).toBeVisible();
  await expect(page.locator("#stance-submit").getByRole("button", { name: "제출", exact: true })).toBeDisabled();
});

test("키보드만으로 홈에서 판례까지 간다(Tab·Enter·Space와 글자 입력만, 마우스 없음)", async ({ page }) => {
  test.setTimeout(240_000);
  let keys = 0;
  const press = async (key: string) => { keys += 1; await page.keyboard.press(key); };
  const go = async (target: Locator, label: string, key = "Enter") => { keys += await tabTo(page, target, label); await press(key); };

  await page.goto("/");
  await go(page.getByRole("button", { name: "혼자 체험해 보기" }), "혼자 체험해 보기");
  await page.waitForURL(/\/p\//);
  await expectStep(page, 1);

  // ① 개요의 다음 행동 → 내 입장 탭(포커스 유지) → 안내 "바로 가기" → 제출 → 확인 창 "제출"
  await go(page.getByRole("button", { name: "내 입장 쓰기" }), "내 입장 쓰기");
  await expectFocusNotLost(page, "내 입장 탭");
  await go(guide(page).getByRole("button", { name: "바로 가기" }), "1/5 바로 가기");
  await expect(page.locator("#stance-submit").getByRole("button", { name: "제출", exact: true })).toBeFocused();
  await press("Enter");
  await go(page.locator("dialog[open]").getByRole("button", { name: "제출", exact: true }), "제출 확인");
  await expectStep(page, 2);

  // ② 안내 → 사례 탭 → AI로 사례 만들기 → 열기 → 확인 창 열기 → 답하기 → 답·이유 입력 → 답 제출(Space로 누른다)
  await go(guide(page).getByRole("button", { name: "사례 탭으로 가기" }), "사례 탭으로 가기");
  await expectFocusNotLost(page, "사례 탭");
  await go(page.getByRole("button", { name: "AI로 사례 만들기" }), "AI로 사례 만들기");
  await expect(page.getByText("사례 초안 2개가 아직 열리지 않았습니다", { exact: true })).toBeVisible({ timeout: 20_000 });
  await go(page.getByRole("button", { name: "사례 열기", exact: true }), "사례 열기");
  await go(page.locator("dialog[open]").getByRole("button", { name: "열기", exact: true }), "열기 확인");
  await expect(guide(page)).toContainText("내 답만 남았습니다");
  // 확인 창이 닫히면 연 버튼 자리가 없어지므로(답 양식이 펼쳐져 탭 머리 "답하기"를 숨김) 포커스는 답 칸으로 온다.
  // 닫힌 뒤 다른 곳이 포커스를 늦게 빼앗지 않는다.
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "답하기" })).toHaveCount(0);
  const answer = page.locator("form[aria-label='내 답 내기'] textarea[id$='-answer']");
  await expect(answer).toBeFocused();
  await page.keyboard.type("확인 중 화면을 보이고 다시 결제는 막는다.");
  keys += await tabTo(page, page.locator("form[aria-label='내 답 내기'] textarea[id$='-reason']"), "이유 칸");
  await page.keyboard.type("실패로 보이면 두 번 청구된다.");
  await go(page.getByRole("button", { name: "답 제출" }), "답 제출", "Space");
  await expectStep(page, 3);

  // ③ 갈린 지점 찾기 → ④ 안내 → 분류함(첫 후보 상세에 포커스) → 수락 3번 → 안내 → 브리프 → 바로 가기 → 게시
  await go(page.getByRole("button", { name: "AI로 갈린 지점 찾기" }), "AI로 갈린 지점 찾기");
  await expectStep(page, 4);
  await go(guide(page).getByRole("button", { name: "분류함 탭으로 가기" }), "분류함 탭으로 가기");
  await expectFocusNotLost(page, "분류함 탭");
  for (let left = 3; left > 0; left -= 1) {
    await expect(guide(page)).toContainText(`갈린 지점 후보 ${left}개`);
    await go(page.getByRole("button", { name: "수락", exact: true }), `수락 ${4 - left}`);
    // 마지막 후보를 처리하면 결과 문장 대신 다 분류한 화면이 결과를 말한다(분류함 설계). 응답 뷰가 늦게 그려질 때만 문장이 남던 경쟁을 기대지 않는다.
    if (left > 1) await expect(page.getByText("수락했습니다. 브리프에 들어갑니다.")).toBeVisible();
    else await expect(page.getByRole("heading", { level: 2, name: "모두 분류했습니다" })).toBeVisible();
  }
  await go(guide(page).getByRole("button", { name: "브리프 탭으로 가기" }), "브리프 탭으로 가기");
  await expectFocusNotLost(page, "브리프 탭");
  await go(guide(page).getByRole("button", { name: "바로 가기" }), "4/5 바로 가기");
  await expect(page.locator("#brief-publish").getByRole("button", { name: "게시" })).toBeFocused();
  await press("Enter");
  await expectStep(page, 5);

  // ⑤ 안내 → 결정 탭 → AI 초안 받기 → 안내 "바로 가기"(승인 버튼에 포커스) → 승인 → 확인 창 승인 → 판례 보기
  await go(guide(page).getByRole("button", { name: "결정 탭으로 가기" }), "결정 탭으로 가기");
  await expectFocusNotLost(page, "결정 탭");
  await go(page.getByRole("button", { name: "AI 초안 받기" }), "AI 초안 받기");
  await expect(page.getByText("AI 초안 · 아직 확정 아님", { exact: true })).toBeVisible({ timeout: 20_000 });
  await go(guide(page).getByRole("button", { name: "바로 가기" }), "5/5 바로 가기");
  await expect(page.getByRole("button", { name: "이 결정 승인", exact: true })).toBeFocused();
  await press("Enter");
  await go(page.locator("dialog[open]").getByRole("button", { name: "승인", exact: true }), "승인 확인");
  const done = page.getByRole("region", { name: "체험을 마쳤습니다" });
  await expect(done).toBeVisible({ timeout: 20_000 });
  await expectFocusNotLost(page, "마친 뒤");
  await go(done.getByRole("link", { name: "결정 노트 보기", exact: true }), "결정 노트 보기");
  await expect(page).toHaveURL(/\/casebook\/BM-\d+$/);
  await expect(banner(page)).toContainText("체험 예시 결정 노트");
  console.log(`[demo-keyboard] 홈에서 판례까지 키 ${keys}번(Tab 포함)`);
});

test("390px: 체험 각 단계의 안내 버튼이 실제로 다음 행동을 화면에 보이고 포커스를 옮긴다", async ({ page, request }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const inView = async (locator: Locator, label: string) => {
    await expect(locator, label).toBeVisible();
    await expect(locator, label).toBeInViewport();
  };
  // 체험 회의 하나를 단계마다 진행시켜 본다(만들기는 서버 전체 시간당 한도가 있다).
  const demo = await seedDemo(request, "start");
  const advance = (from: DemoStage, to: DemoStage) => advanceDemo(request, demo.token, from, to);
  // 390 첫 화면(ui-rules 13·14절, E4 5차 새 기준, 검토 B3): 막 연 화면(스크롤 0)에서 탭 머리 큰 문장 전체가 체험 띠 아래·화면 안에 있고,
  // 그 화면의 다음 행동이 첫 화면에 다 보인다. 무엇을 재는지는 화면마다 다르다(next):
  // - "primary": 코랄 주 버튼(본문·탭 머리, 체험 안내의 탭 이동 주 버튼, 아래 고정 줄의 주 버튼)이 첫 화면에 다 보인다. 분류함·결정은 고정 줄이 처음부터 아래에 붙는다.
  // - "form": 답을 쓰는 화면(내 입장)은 고정 줄이 양식이 화면에 들어온 뒤에야 붙는다(ui-rules 14절). 390 체험 1/5는 역할 카드 줄이 첫 화면을 차지해
  //   양식 첫 입력칸도 첫 화면 밖이다. 그래서 첫 화면에서는 탭 머리 문장만 재고, 다음 행동에 닿는 길은 아래 "바로 가기 → 제출 버튼이 화면 안·포커스" 단언이 잰다.
  // 체험 안내의 보조 버튼("바로 가기")은 다음 행동으로 치지 않는다(그 버튼만으로 통과하던 구멍을 막음).
  // 띠 아래끝 → 문장 위끝은 14px 기준의 301px 이하에서 E4 5차 글자(16/24·22/30)에 맞춘 새 값 330px 이하로 옮겼다(지시서 4절 3항.
  // 지금 가장 낮은 곳은 4/5 사례 321px: 안내가 탭 이동 주 버튼을 든 단계. 다른 단계 193~297px).
  const expectLeadHigh = async (tab: string, label: string, next: "primary" | "form" = "primary") => {
    const lead = page.locator(`#ws-panel-${tab} h2`).first();
    await expect(lead).toBeVisible();
    const fold = await lead.evaluate((el) => {
      const band = document.querySelector('[role="note"][aria-label="체험 모드"]')!.getBoundingClientRect().bottom;
      const r = el.getBoundingClientRect();
      const inFirstScreen = (b: DOMRect) => b.width > 0 && b.height > 0 && b.top + window.scrollY >= band - 0.5 && b.bottom + window.scrollY <= window.innerHeight + 0.5;
      const primaries = [...document.querySelectorAll<HTMLElement>('button[class*="__primary"], a[class*="__primary"]')].map((b) => b.getBoundingClientRect());
      return {
        top: Math.round(r.top + window.scrollY - band), bottom: Math.round(r.bottom + window.scrollY), vh: window.innerHeight,
        primaryInView: primaries.some(inFirstScreen),
      };
    });
    expect(fold.top, `${label}: 탭 머리 문장이 체험 띠 아래(${fold.top}px)`).toBeGreaterThanOrEqual(0);
    // E4 6차(본문 17/27·조각 선택 탭·위 막대 48): 330 → 360. 첫 화면에 문장과 주 버튼이 함께 보이는지는 아래 두 검사가 본다.
    expect(fold.top, `${label}: 체험 띠 아래끝 → 탭 머리 문장 위끝 ${fold.top}px`).toBeLessThanOrEqual(360);
    expect(fold.bottom, `${label}: 탭 머리 문장 아래끝 ${fold.bottom} ≤ 첫 화면 ${fold.vh}`).toBeLessThanOrEqual(fold.vh);
    if (next === "primary") expect(fold.primaryInView, `${label}: 첫 화면에 코랄 주 버튼이 다 보인다`).toBe(true);
  };

  // 1/5 내 입장: 바로 가기 → 제출 버튼
  await page.goto(`${demo.link}?tab=stance`);
  await expectLeadHigh("stance", "1/5 내 입장", "form");
  // 체험 안내가 받침 줄 첫 줄을 차지해도 원래 설명(제출 전 열람을 막는 이유)은 그 아래에 화면 글자로 남는다(E4 6차 검토 H1)
  await expect(page.locator("#stance-roles [data-demo-step]")).toHaveCount(1);
  await expect(page.locator("#stance-roles").getByText(/먼저 낸 사람의 입장이 보입니다/)).toBeVisible();
  // 540px 이하 작업공간 띠: 제목 문장("합성 예시")과 보관 기한만, 설명 문장은 숨긴다
  await expect(banner(page).getByText("체험 모드 · 체험 예시 회의입니다.")).toBeVisible();
  await expect(banner(page).getByText(/다른 참석자 \d+명과/)).toBeHidden();
  await guide(page).getByRole("button", { name: "바로 가기" }).click();
  const submit = page.locator("#stance-submit").getByRole("button", { name: "제출", exact: true });
  await expect(submit).toBeFocused();
  await inView(submit, "1/5 제출");
  // 1/5 다른 탭: 안내의 "내 입장 탭으로 가기"(주 버튼) 하나만. 제출 전 잠금은 같은 곳으로 가는 버튼을 두지 않는다(ui-rules 13절).
  await page.goto(`${demo.link}?tab=cases`);
  await expect(page.getByText(/내 입장을 제출한 뒤에 보입니다/)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "회의 진행 단계" }), "단계 줄이 없다(회의 단계는 머리 상태 하나)").toHaveCount(0);
  await expect(page.getByRole("button", { name: "내 입장 탭으로 가기" })).toHaveCount(1);

  // 1/5 화면에서 제출: 390은 역할 카드 줄이 한 열이라 사람마다 앞 1장만 보인다. 그래서 제출 직후 사람별 목록을 모두 펼치고(나머지를 보는 곳),
  // 카드 바닥 "외 n장은 아래"는 실제로 숨긴 수(전체 - 1)다(E4 4차 검토 M1. 넓은 줄은 접힌 채·전체 - 2, flow.spec).
  await page.goto(`${demo.link}?tab=stance`);
  await page.locator("#stance-submit").getByRole("button", { name: "제출", exact: true }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "제출", exact: true }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const folds = page.locator("#stance-others").locator("button[aria-expanded]");
  await expect(folds.first()).toBeVisible();
  for (const fold of await folds.all()) await expect(fold, "390 제출 직후 사람별 목록은 펼친다").toHaveAttribute("aria-expanded", "true");
  const submittedView = (await getView(request, demo.token)) as unknown as { sharedCards: { participantId: string }[]; participants: { id: string; name: string }[] };
  const roleRow = page.getByRole("list", { name: "역할별 입장" });
  for (const p of submittedView.participants) {
    const count = submittedView.sharedCards.filter((c) => c.participantId === p.id).length;
    if (count < 2) continue;
    const card = roleRow.getByRole("listitem").filter({ hasText: p.name });
    await expect(card.getByText(`외 ${count - 1}장은 아래`, { exact: true }), `${p.name}: 390은 앞 1장만 보여 나머지 ${count - 1}장`).toBeVisible();
    if (count > 2) await expect(card.getByText(`외 ${count - 2}장은 아래`, { exact: true })).toBeHidden();
  }

  // 2/5 사례: 다른 탭(브리프)에서 안내 → 사례 탭(대상 사례로), 다음 행동(펼쳐진 답 양식의 답 칸)이 보이고 포커스가 거기 있다.
  // 답 양식이 펼쳐져 있으면 탭 머리 "답하기"는 숨는다. 입장은 위에서 화면으로 냈으므로 사례 만들기·열기만 API로.
  {
    const agendaId = (await getView(request, demo.token)).agenda[0].id;
    const gen = await cmd(request, demo.token, { type: "generate-cases", agendaId });
    await waitRun(request, demo.token, gen.result.runId as string);
    const first = (await getView(request, demo.token)).cases.find((c) => c.status === "draft")!;
    await cmd(request, demo.token, { type: "open-case", caseId: first.id, answerTargets: null });
  }
  await page.goto(`${demo.link}?tab=brief`);
  await expectLeadHigh("brief", "2/5 브리프(안내에 탭 이동 주 버튼)");
  // 사례를 아직 비교하지 않아 정할 것이 0개여도 "따로 정할 것이 없습니다"라고 단정하지 않는다(아직 안 된 것이 남음)
  await expect(page.locator("#brief-lead").getByRole("heading", { level: 2 })).toHaveText("회의에서 정할 것은 아직 정리되지 않았습니다");
  // 준비도: 입장 제출만. 0인 "갈린 지점"·"결정권자 없음"·"열린 이의" 줄은 그리지 않는다. 브리프 정보는 문서 끝 접기 줄이다(E4 6차)
  await openFold(page, "브리프 정보");
  const readiness = page.getByRole("list", { name: "준비도 지표" });
  await expect(readiness.getByRole("listitem")).toHaveCount(1);
  await expect(readiness).toContainText("입장 제출");
  await expect(readiness).not.toContainText(/갈린 지점|결정권자 없음|열린 이의/);
  // 안내가 다른 탭으로 옮기는 주 버튼을 들고 있으면 게시는 보조다(첫 화면 주 버튼 하나)
  await expect(page.locator("#brief-publish").getByRole("button", { name: "게시" })).toHaveClass(/secondary/);
  await guide(page).getByRole("button", { name: "사례 탭으로 가기" }).click();
  await expectFocusNotLost(page, "390 사례 탭");
  const answerField390 = page.locator("form[aria-label='내 답 내기'] textarea[id$='-answer']");
  await expect(answerField390).toBeFocused();
  await inView(answerField390, "2/5 답 칸");
  await expect(page.getByRole("button", { name: "답하기" })).toHaveCount(0);
  // 2/5 사례 탭 머리: 안내 아래에 원래 설명(공개 전에는 여는 사람도 남의 답을 볼 수 없다)이 남는다(검토 M2)
  await expect(page.locator("#cases-lead").getByText("공개 전에는 여는 사람도 남의 답을 볼 수 없습니다.", { exact: true })).toBeVisible();
  await expect(page.locator("#cases-lead").locator("[data-demo-step]")).toHaveCount(1);

  // 3/5 공개 뒤: 갈린 지점 찾기
  await advance("cases-open", "revealed");
  await page.goto(`${demo.link}?tab=cases`);
  await expectLeadHigh("cases", "3/5 사례");
  await inView(page.getByRole("button", { name: "AI로 갈린 지점 찾기" }).first(), "3/5 갈린 지점 찾기");

  // 4/5 분류함: 고른 후보의 카드가 목록 위에 있다. 바로 가기는 첫 후보의 카드를 열고 수락 버튼까지 옮긴다
  await advance("revealed", "triage");
  await page.goto(`${demo.link}?tab=triage`);
  await expectLeadHigh("triage", "4/5 분류함");
  await guide(page).getByRole("button", { name: "바로 가기" }).click();
  await inView(page.getByRole("button", { name: "수락", exact: true }), "4/5 수락");
  await page.getByRole("button", { name: "수락", exact: true }).click();
  await expect(page.getByText("수락했습니다. 브리프에 들어갑니다.")).toBeVisible();
  // 다른 탭(사례)에서 안내 → 분류함(대상 후보 상세의 수락)
  await page.goto(`${demo.link}?tab=cases`);
  await expectLeadHigh("cases", "4/5 사례(안내에 탭 이동 주 버튼)");
  await guide(page).getByRole("button", { name: "분류함 탭으로 가기" }).click();
  await inView(page.getByRole("button", { name: "수락", exact: true }), "4/5 분류함으로 가기 → 수락");

  // 4/5 분류 전 브리프: 게시 칸에 "남은 후보는 브리프에 들어가지 않는다"는 사실은 남긴다. 같은 이동("분류함으로")은 안내 버튼이 들고 있어 두지 않는다.
  await page.goto(`${demo.link}?tab=brief`);
  const publishField = page.locator("#brief-publish").locator("xpath=..");
  await expect(publishField.getByText(/^분류함에 남은 후보 \d+개는 브리프에 들어가지 않습니다\.$/)).toBeVisible();
  await expect(publishField.getByRole("link", { name: "분류함으로" })).toHaveCount(0);

  // 4/5 브리프 게시: 남은 후보를 수락하면 바로 가기가 접히는 브리프 정보 안의 게시 버튼에 닿는다
  const view = await getView(request, demo.token);
  for (const d of view.divergences.filter((x) => x.status === "candidate")) {
    await cmd(request, demo.token, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform: d.route === "inform" ? d.inform ?? null : null, reason: null, mergeInto: null });
  }
  await page.goto(`${demo.link}?tab=brief`);
  await expect(guide(page)).toContainText("'게시'를 누르세요");
  await guide(page).getByRole("button", { name: "바로 가기" }).click();
  const publish = page.locator("#brief-publish").getByRole("button", { name: "게시" });
  await expect(publish).toBeFocused();
  await expect(publish, "안내가 이 탭의 게시를 가리키면 게시가 주 버튼이다").toHaveClass(/primary/);
  await inView(publish, "4/5 게시");

  // 5/5 승인: 바로 가기 → 승인 버튼
  await advance("triage", "decide");
  await page.goto(`${demo.link}?tab=decisions`);
  await expectLeadHigh("decisions", "5/5 결정");
  // 5/5 결정 탭 머리: 안내 아래에 승인 수("안건 n개 중 m개 승인")가 남는다(검토 M1)
  await expect(page.locator("#decisions-lead").locator("[data-demo-step]")).toHaveCount(1);
  await expect(page.locator("#decisions-lead").getByText(/^안건 \d+개 중 \d+개 승인$/)).toBeVisible();
  await guide(page).getByRole("button", { name: "바로 가기" }).click();
  await expect(page.getByRole("button", { name: "이 결정 승인", exact: true })).toBeFocused();
  await inView(page.getByRole("button", { name: "이 결정 승인", exact: true }), "5/5 승인");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "390 가로 넘침 없음").toBe(true);

  // 마친 뒤: 개요 탭 머리 문장(완료 띠 아래)도 같은 기준. 판례·판례집 띠에도 "합성 예시"가 보인다(설명을 숨기지 않는다).
  await advance("decide", "done");
  await page.goto(demo.link);
  await expectLeadHigh("overview", "마친 뒤 개요");
  await page.getByRole("region", { name: "체험을 마쳤습니다" }).getByRole("link", { name: "결정 노트 보기", exact: true }).click();
  await expect(banner(page).getByText(/체험 예시/).first()).toBeVisible();
  await page.getByRole("navigation", { name: "주 메뉴" }).getByRole("link", { name: "결정 노트" }).click();
  await expect(page).toHaveURL(/\/casebook(\?|$)/);
  await expect(banner(page).getByText(/체험 예시/).first()).toBeVisible();
});

test("체험 결정 초안 없음: 양식은 '직접 쓰기' 뒤에 접히고 탭 머리 '결정 쓰러 가기'를 두지 않는다. 누르면 펼쳐 결정 칸으로 간다", async ({ page, request }) => {
  const demo = await seedDemo(request, "triage");
  for (const d of (await getView(request, demo.token)).divergences.filter((x) => x.status === "candidate")) {
    await cmd(request, demo.token, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform: d.route === "inform" ? d.inform ?? null : null, reason: null, mergeInto: null });
  }
  const lead = page.locator("#decisions-lead");
  // 탭 머리 자체의 버튼(받침 줄 자리의 체험 안내 줄은 빼고 센다, E4 6차)
  const leadButtons = lead.locator("button:not([data-demo-step] button)");
  const write = page.getByRole("button", { name: "직접 쓰기", exact: true });
  // 4/5 수락 뒤(게시 전)와 5/5 게시 직후: 첫 화면 다음 행동은 카드의 "AI 초안 받기" 하나. 탭 머리에는 버튼이 없다.
  await page.goto(`${demo.link}?tab=decisions`);
  await expect(lead.getByRole("heading", { level: 2 })).toBeVisible();
  await expect(leadButtons).toHaveCount(0);
  await expect(write).toHaveAttribute("aria-expanded", "false");
  const view = await getView(request, demo.token);
  await cmd(request, demo.token, { type: "publish-brief", organizerNote: null, expectedInputHash: view.brief.draft!.inputHash });
  await page.goto(`${demo.link}?tab=decisions`);
  await expect(page.getByRole("button", { name: "AI 초안 받기" })).toHaveClass(/primary/);
  await expect(leadButtons).toHaveCount(0);
  const statement = page.locator(`[id="decision-statement-new-${view.agenda[0].id}"]`);
  await expect(statement, "접힌 동안 쓰는 양식이 없다").toHaveCount(0);
  await expect(write).toHaveAttribute("aria-expanded", "false");
  await write.click();
  await expect(statement, "펼치면 결정 칸으로 포커스").toBeFocused();
  await expect(write, "펼친 뒤에는 접힌 줄 버튼이 없다").toHaveCount(0);
});

test("결정 탭 동작 뒤 포커스: AI 초안 받기·이의 걸기·해결·미루기·초안으로 되돌리기 뒤 결과 자리에 있고, 이의 성공 줄은 탭에 하나다", async ({ page, request }) => {
  const demo = await seedDemo(request, "triage");
  for (const d of (await getView(request, demo.token)).divergences.filter((x) => x.status === "candidate")) {
    await cmd(request, demo.token, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform: d.route === "inform" ? d.inform ?? null : null, reason: null, mergeInto: null });
  }
  const view = await getView(request, demo.token);
  await cmd(request, demo.token, { type: "publish-brief", organizerNote: null, expectedInputHash: view.brief.draft!.inputHash });
  await page.goto(`${demo.link}?tab=decisions`);
  const panel = page.locator("#ws-panel-decisions");
  const offBody = (where: string) => expect.poll(() => page.evaluate(() => !!document.activeElement && document.activeElement !== document.body), { message: `${where}: 포커스가 body로 떨어졌다` }).toBe(true);
  const statement = panel.locator('[class*="DecisionStatement-module"][class*="__wrap"] > h4');
  const concernDone = panel.getByText(/^이의를 (걸었습니다|해결로 표시했습니다|기각했습니다)\.$/);

  // AI 초안 받기: 누른 버튼은 초안이 오면 사라진다 → 초안 결정 문장
  await page.getByRole("button", { name: "AI 초안 받기" }).click();
  await expect(statement).toBeVisible();
  await offBody("AI 초안 받기");
  await expect(statement, "AI 초안 받기 뒤 초안 결정 문장").toBeFocused();

  // 이의 걸기: 양식이 닫힌다 → 그 결정의 이의 영역. 성공 줄은 결정 탭 전체에 하나(상자 없는 한 줄)
  const concerns = panel.getByRole("region", { name: /^이의: / });
  await concerns.getByRole("button", { name: /^이의 걸기:/ }).click();
  await concerns.getByRole("textbox", { name: "이의 내용" }).fill("[합성] 10초 기준이 결제사 응답 분포와 맞는지 먼저 확인이 필요합니다.");
  await concerns.getByRole("button", { name: "이의 걸기", exact: true }).click();
  await expectDoneLine(concerns, "이의를 걸었습니다.", "결정 이의");
  await expect(concernDone).toHaveCount(1);
  await offBody("이의 걸기");
  await expect(concerns, "이의 걸기 뒤 이의 영역").toBeFocused();

  // 해결: 누른 버튼이 사라진다 → 이의 영역. 앞의 성공 줄은 새 줄로 바뀐다(하나)
  await concerns.getByRole("button", { name: "해결", exact: true }).click();
  await expectDoneLine(concerns, "이의를 해결로 표시했습니다.", "결정 이의 해결");
  await expect(concernDone).toHaveCount(1);
  await offBody("이의 해결");
  await expect(concerns, "해결 뒤 이의 영역").toBeFocused();

  // 미루기(⋯ 메뉴): 승인 칸이 사라진다 → 지금 상태 줄("미룸 · 판 n" + 초안으로 되돌리기)
  await panel.getByRole("button", { name: /^결정 상태 바꾸기:/ }).click();
  await page.getByRole("menuitem", { name: "미루기" }).click();
  await expectDoneLine(panel, "미룸으로 바꿨습니다.", "미루기");
  // 미룬 결정의 상태 줄(미룬 결정은 진행 중이 아니라 아래에 새 결정 양식도 생긴다)
  const next = panel.locator('[id^="decision-next-"]').filter({ hasText: /^미룸 · 판/ });
  await expect(next).toHaveCount(1);
  await offBody("미루기");
  await expect(next, "미루기 뒤 지금 상태 줄").toBeFocused();

  // 초안으로 되돌리기: 누른 버튼이 사라진다 → 초안 결정 문장
  await next.getByRole("button", { name: "초안으로 되돌리기" }).click();
  await expectDoneLine(panel, "초안으로 되돌렸습니다.", "되돌리기");
  await offBody("초안으로 되돌리기");
  await expect(statement, "되돌리기 뒤 초안 결정 문장").toBeFocused();

  // 결정이 둘이면(이의 영역 둘) 이의 성공 줄은 마지막으로 처리한 결정에만 하나: 앞 결정의 줄은 사라진다
  const first = (await getView(request, demo.token)).decisions.find((d) => d.status === "draft")!;
  await cmd(request, demo.token, { type: "set-decision-status", decisionId: first.id, status: "postponed", expectedRevision: first.revision });
  await cmd(request, demo.token, {
    type: "save-decision", agendaId: first.agendaId, decisionId: null, expectedRevision: null, divergenceIds: (first as unknown as { divergenceIds: string[] }).divergenceIds,
    statement: "[합성] 10초가 지나면 '결제 확인 중' 화면을 보이고 다시 결제 버튼은 막는다.", rationale: "[합성] 두 번 청구를 막는다.",
    dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null,
  });
  await page.reload();
  const regions = panel.getByRole("region", { name: /^이의: / });
  await expect(regions).toHaveCount(2);
  for (const i of [0, 1]) {
    const region = regions.nth(i);
    await region.getByRole("button", { name: /^이의 걸기:/ }).click();
    await region.getByRole("textbox", { name: "이의 내용" }).fill(`[합성] 결정 ${i + 1}의 근거를 다시 확인해야 합니다.`);
    await region.getByRole("button", { name: "이의 걸기", exact: true }).click();
    await expectDoneLine(region, "이의를 걸었습니다.", `결정 ${i + 1} 이의`);
    await expect(concernDone, `결정 ${i + 1} 이의 뒤 성공 줄은 탭에 하나`).toHaveCount(1);
  }
  await expect(regions.nth(0).getByText("이의를 걸었습니다.", { exact: true }), "앞 결정의 성공 줄은 사라진다").toHaveCount(0);
});

test("AI 초안을 기다리는 동안 스크롤했으면 초안이 와도 읽던 자리를 빼앗지 않는다(스크롤·포커스 모두 그대로)", async ({ page, request }) => {
  const demo = await seedDemo(request, "triage");
  for (const d of (await getView(request, demo.token)).divergences.filter((x) => x.status === "candidate")) {
    await cmd(request, demo.token, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform: d.route === "inform" ? d.inform ?? null : null, reason: null, mergeInto: null });
  }
  const view = await getView(request, demo.token);
  await cmd(request, demo.token, { type: "publish-brief", organizerNote: null, expectedInputHash: view.brief.draft!.inputHash });
  // 좁은 화면(390×600): 기다리는 동안 화면이 스크롤될 만큼 길다
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto(`${demo.link}?tab=decisions`);
  const panel = page.locator("#ws-panel-decisions");
  const statement = panel.locator('[class*="DecisionStatement-module"][class*="__wrap"] > h4');
  await expect(page.getByRole("button", { name: "AI 초안 받기" })).toBeVisible();
  // 초안 도착(뷰 받기)을 사람이 스크롤할 때까지 붙잡는다
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/view", async (route) => { await gate; await route.continue(); });
  await page.getByRole("button", { name: "AI 초안 받기" }).click();
  await expect(statement, "기다리는 동안에는 초안이 없다").toHaveCount(0);
  await page.mouse.move(195, 300);
  await page.mouse.wheel(0, 600);
  // 휠 스크롤은 부드럽게 움직이므로 멈출 때까지 기다린 값을 읽던 자리로 본다
  let last = -1;
  await expect.poll(async () => {
    const y = await page.evaluate(() => window.scrollY);
    const settled = y === last && y > 100;
    last = y;
    return settled;
  }, { intervals: [150] }).toBe(true);
  const before = await page.evaluate(() => window.scrollY);
  release();
  await expect(statement).toHaveCount(1, { timeout: 20_000 });
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => window.scrollY);
  expect(Math.abs(after - before), `읽던 자리 그대로(${before} → ${after})`).toBeLessThanOrEqual(40);
  await expect(statement, "스크롤했으면 포커스도 옮기지 않는다").not.toBeFocused();
  await page.unroute("**/api/view");
});

test("한 걸음 벗어나도 막히지 않는다: 결정 항목을 기각하면 안내가 분류함의 그 항목(되돌리기)으로 보낸다", async ({ page, request }) => {
  const seeded = await seedDemo(request, "triage");
  const view = await getView(request, seeded.token);
  const candidates = view.divergences.filter((d) => d.status === "candidate") as unknown as { id: string; category: string; route: string; inform?: unknown }[];
  for (const d of candidates) {
    const decline = d.category === "priority";
    await cmd(request, seeded.token, {
      type: "triage-divergence", divergenceId: d.id, action: decline ? "decline" : "accept", category: null, route: null, summary: null,
      inform: !decline && d.route === "inform" ? d.inform ?? null : null, reason: decline ? "방문자가 기각" : null, mergeInto: null,
    });
  }
  await page.goto(seeded.link);
  await expectStep(page, 4);
  await expect(guide(page)).toContainText("'되돌리기'");
  await guide(page).getByRole("button", { name: "분류함 탭으로 가기" }).click();
  const declinedId = candidates.find((d) => d.category === "priority")!.id;
  const detail = page.locator(`section[id="${declinedId}"]`);
  await expect(detail).toBeVisible();
  await expect(detail).toBeFocused();
  await detail.getByRole("button", { name: "이 처리 항목 다른 동작" }).click();
  await page.getByRole("menuitem", { name: /되돌리기/ }).click();
  await expect(guide(page)).toContainText("갈린 지점 후보 1개");
  // 처리됨 카드(누른 ⋯ 메뉴)가 사라져도 포커스는 body로 떨어지지 않고, 후보로 돌아온 그 항목의 카드로 간다(다시 수락할 자리)
  await expectFocusNotLost(page, "되돌리기 뒤");
  await expect(page.getByRole("tab", { name: /^후보/ })).toHaveAttribute("aria-selected", "true");
  await expect(detail).toBeFocused();
  await expect(detail.getByRole("button", { name: "수락", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: /^후보/ }).click();
  await page.getByRole("button", { name: "수락", exact: true }).click();
  await expect(guide(page)).toContainText("'게시'를 누르세요");

  // 처리됨 항목을 고친 뒤: 양식(누른 "고친 내용 저장")이 닫혀도 포커스는 같은 카드로
  await page.locator(`[id="${declinedId}-q"]`).click();
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "고치기", exact: true }).click();
  await page.getByRole("button", { name: "고친 내용 저장", exact: true }).click();
  await expectFocusNotLost(page, "처리됨 고친 뒤");
  await expect(detail, "고친 뒤 같은 카드로").toBeFocused();
});

test("관리자 실행 홈: 백업 복원 칸은 머리 메뉴 '회의 백업 받기'와 같은 낱말이고, 백업 파일이 아니면 그렇게 알린다(회의를 만들지 않는다)", async ({ page }) => {
  await page.goto("/");
  const fold = page.getByRole("button", { name: /^백업 파일에서 회의 복원/ });
  await expect(fold).toContainText("받아 둔 백업 파일로 이어갑니다");
  await expect(page.locator("main")).not.toContainText("JSON");
  await fold.click();
  await expect(page.getByText('회의 동작 메뉴의 "회의 백업 받기"로 받은 파일을 고르면 새 개인 링크로 복원합니다.', { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "회의 백업 가져오기", exact: true })).toBeVisible();
  await page.getByLabel("회의 백업 파일 선택").setInputFiles({ name: "not-backup.json", mimeType: "application/json", buffer: Buffer.from("{ 백업 아님") });
  await expect(page.getByText("올바른 회의 백업 파일이 아닙니다.", { exact: true })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("JSON");
});

test("관리자가 아니면 새 회의 버튼이 관리자 토큰 화면으로 보내지 않는다(홈·사이드바·완료 띠)", async ({ page, request }) => {
  await page.route("**/api/settings", async (route) => {
    const res = await route.fetch();
    const json = (await res.json()) as { settings?: { admin?: boolean; adminVia?: unknown } };
    if (json.settings) { json.settings.admin = false; json.settings.adminVia = null; }
    await route.fulfill({ response: res, json });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "혼자 체험해 보기" })).toBeVisible();
  await expect(page.getByRole("link", { name: "새 회의 만들기" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /회의 준비 시작하기/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "회의 백업 가져오기" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^백업 파일에서 회의 복원/ })).toHaveCount(0);
  const done = await seedDemo(request, "done");
  await page.goto(`${done.link}?tab=decisions`);
  const band = page.getByRole("region", { name: "체험을 마쳤습니다" });
  // 관리자가 아니면 다음 길을 말하는 문장이 접히지 않고 띠 아래에 늘 보인다
  await expect(band.getByText("실제 회의는 관리자가 만들어 참석자에게 링크를 보냅니다.", { exact: true })).toBeVisible();
  await expect(band.getByRole("link", { name: "새 회의 만들기" })).toHaveCount(0);
  await expect(band.getByRole("button", { name: "처음부터 다시 체험" })).toBeVisible();
  await expect(page.getByRole("link", { name: /회의 준비 시작하기/ })).toHaveCount(0);
});

test("보관이 끝난 체험 링크를 직접 열면 체험 보관이 끝났다고 알리고 새 체험으로 보낸다", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("beforemeet.links", JSON.stringify([
    { token: "par_gone.x", meetingId: "mtg_gone", title: "[체험 예시] 지난 체험", roleLabel: "기획(PM)", savedAt: "2026-12-01T00:00:00Z", demoExpiresAt: "2026-12-02T00:00:00Z" },
  ])));
  await page.goto("/p/par_gone.x");
  await expect(page.getByRole("heading", { name: "체험 보관이 끝났습니다" })).toBeVisible();
  await expect(page.getByRole("link", { name: "새로 체험 시작" })).toHaveAttribute("href", "/");
});

test("움직임 줄이기: 공개 순간에도 가림·전환 표시가 붙지 않고 답이 바로 보이며, 카드 줄은 누른 때 자리에 있다(공개 뒤 문서가 창보다 짧은 1440×1300)", async ({ page, request }) => {
  // 창이 커서 공개 뒤 내용이 창보다 짧아진다(문서 높이가 창 높이 최소값에 묶임). 그래도 카드 줄은 누른 때 자리(±4px)다.
  await page.setViewportSize({ width: 1440, height: 1300 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const demo = await seedDemo(request, "cases-open");
  await page.goto(`${demo.link}?tab=cases`);
  await page.evaluate(() => {
    const w = window as unknown as { __marks: number };
    w.__marks = 0;
    new MutationObserver(() => { if (document.querySelector("[data-first-reveal], [data-veil]")) w.__marks += 1; })
      .observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  const form = page.locator("form[aria-label='내 답 내기']");
  await form.locator("textarea[id$='-answer']").fill("10초가 지나도 실패 화면 대신 확인 중 화면을 보이고 다시 결제는 막는다.");
  await form.locator("textarea[id$='-reason']").fill("실패로 보이면 사용자가 다시 결제해 두 번 청구된다.");
  // 스크롤 위치는 틀 높이와 무관하게 직접 정한다: 문서 맨 아래까지 내린 사람(답 양식이 빠지면 그 자리까지 스크롤할 문서가 모자란다).
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  expect(await page.evaluate(() => scrollY), "공개 전 문서는 창보다 길다(내려 둔 자리가 있다)").toBeGreaterThan(0);
  await expect(form.getByRole("button", { name: "답 제출" }), "누르려고 스크롤하지 않는다").toBeInViewport({ ratio: 1 });
  await recordRevealAnchor(page);
  await form.getByRole("button", { name: "답 제출" }).click();
  await expectStep(page, 3);
  await expect(page.locator(":focus")).toHaveAccessibleName(/^공개된 답 \d명$/);
  await expectRevealAnchored(page, "체험 1440×1300(공개 뒤 문서가 창보다 짧음)");
  // 모자란 만큼 탭 끝에 빈 자리(여백, 요소가 아님)를 둔다. 공개 뒤 내용이 창보다 짧아 빈 자리가 화면 아래로 벗어날 수 없으므로
  // 맨 위까지 올린 순간(없애도 창 높이 최소값 안이라 화면이 움직이지 않는 때) 없어진다. 그 전에는 그대로.
  const tabRoom = () => page.evaluate(() => Number.parseFloat(document.querySelector<HTMLElement>("[data-cases-tab]")!.style.paddingBottom) || 0);
  const roomPx = await tabRoom();
  expect(roomPx, "탭 끝 빈 자리").toBeGreaterThan(0);
  const atReveal = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, -Math.floor(atReveal / 2));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(atReveal);
  expect(await tabRoom(), "아직 맨 위가 아니면 그대로").toBe(roomPx);
  await page.mouse.wheel(0, -(atReveal + 900));
  await expect.poll(tabRoom, "맨 위까지 올리면 없앤다").toBe(0);
  const settled = await page.evaluate(() => scrollY);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await page.evaluate(() => scrollY), "빈 자리를 없애도 화면이 움직이지 않는다").toBe(settled);
  const answers = page.getByRole("list", { name: "역할별 답" }).first();
  await expect(answers.locator('[data-state="revealed"]')).toHaveCount(3);
  for (const answer of SYNTHETIC_ANSWERS) await expect(answers.getByText(answer, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __marks: number }).__marks), "전환 표시가 한 번도 붙지 않는다").toBe(0);
  await expect(page.locator("[data-first-reveal], [data-veil]")).toHaveCount(0);
});
