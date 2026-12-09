// 실제 화면만으로 회의 1건 전체(docs/spec/harness.md "e2e", product.md "흐름").
// 브라우저 컨텍스트 4개: 여는 사람(PM) + 디자인·백엔드·인프라. API를 직접 부르지 않는다.
// 합성 자료만 쓴다.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { bringIntoViewInstant, confirmAiRun, expectDoneLine, expectFocusNotLost, expectRevealAnchored, expectTestModeBanner, holdCommand, openFold, openTab, recordRevealAnchor } from "./helpers";
import { chooseOption } from "./controls";

interface Person { name: string; role: string; artifact: string; page: Page }

const AGENDA_OWNED = "결제 응답이 10초 넘게 없으면 무엇을 보여 주나?";
const AGENDA_UNOWNED = "재시도 실패 알림은 누가 받나?";

const PEOPLE: Omit<Person, "page">[] = [
  { name: "하늘", role: "PM", artifact: "결제 실패 때 첫 화면에서 다시 시도 안내를 보인다.\n출시일은 바꾸지 않는다." },
  { name: "바다", role: "디자인", artifact: "결제 대기 화면에 진행 표시를 넣는다.\n오류 문구가 사용자 탓으로 읽히지 않게 쓴다." },
  { name: "구름", role: "백엔드", artifact: "승인 요청은 같은 키로 세 번까지 재시도한다.\n결제사 응답은 최대 10초 기다린다." },
  { name: "들판", role: "인프라", artifact: "동시 연결이 500개를 넘으면 큐로 보낸다.\n재시도 폭주를 막으려고 지수 백오프를 쓴다." },
];

async function newPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  return ctx.newPage();
}

/** 작업공간을 다시 불러와 다른 사람이 바꾼 상태를 받는다(AI 실행 중이 아니면 화면은 폴링하지 않는다). */
async function refresh(page: Page) {
  await page.reload();
  await expect(page.getByRole("tablist", { name: "회의 작업공간" })).toBeVisible();
}

const dialog = (page: Page) => page.locator("dialog[open]");

async function createMeeting(page: Page) {
  await page.goto("/new");
  await expectTestModeBanner(page);
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();
  await page.locator("#title").fill("[합성] 결제 실패 처리 사전 조율");
  // 목표·비목표·성공 기준은 선택이라 한 접힘 안에 있다(E4 6차 덜어내기). 펼친 뒤 쓴다.
  await openFold(page, "목표 · 비목표 · 성공 기준");
  await page.locator("#goal").fill("결제 중 네트워크가 끊겼을 때의 동작을 출시 전에 하나로 맞춘다.");

  await page.locator("#me-name").fill(PEOPLE[0].name);
  await page.locator("#me-role").fill(PEOPLE[0].role);
  for (let i = 1; i < PEOPLE.length; i++) {
    if (i > 1) await page.getByRole("button", { name: "참석자 추가" }).click();
    const row = page.getByRole("listitem", { name: `참석자 ${i}`, exact: true });
    await row.getByLabel("이름").fill(PEOPLE[i].name);
    // 역할은 자유 입력 + DS 제안 목록. 제안에 있는 값을 적는다.
    const role = row.getByRole("combobox", { name: "역할", exact: true });
    await role.fill(PEOPLE[i].role);
    await expect(role).toHaveValue(PEOPLE[i].role);
    await expect(page.getByRole("listbox").getByRole("option", { name: PEOPLE[i].role, exact: true })).toBeVisible();
  }
  // 마지막 역할 제안 목록을 닫고 다음 입력으로 진행한다.
  await page.keyboard.press("Escape");

  const a1 = page.getByRole("listitem", { name: "안건 1", exact: true });
  await a1.getByLabel("질문").fill(AGENDA_OWNED);
  await openFold(page, "결정 방식", a1);
  await chooseOption(page, a1.getByLabel("최종 결정할 사람"), `${PEOPLE[0].name} · ${PEOPLE[0].role} (나)`);
  await chooseOption(page, a1.getByLabel("결정 후 되돌릴 수 있나요?"), "되돌리기 쉬움");

  await page.getByRole("button", { name: "안건 추가" }).click();
  const a2 = page.getByRole("listitem", { name: "안건 2", exact: true });
  await a2.getByLabel("질문").fill(AGENDA_UNOWNED);
  // 결정권자는 비운다.
  await openFold(page, "결정 방식", a2);
  await expect(a2.getByLabel("최종 결정할 사람")).toHaveText("아직 정하지 않음");

  await page.getByRole("button", { name: "회의 만들기" }).click();
  await page.waitForURL(/\/p\/[^/?]+\?tab=overview/);
  await expect(page.getByRole("heading", { level: 1, name: "[합성] 결제 실패 처리 사전 조율" })).toBeVisible();
}

/** 내 입장: 붙여넣기 → 후보 뽑기 → 키보드 1로 포함 → 안건 없는 후보는 안건 골라 포함 → 목적 카드. */
async function prepareStance(p: Person) {
  const page = p.page;
  await openTab(page, "내 입장");
  await page.getByRole("button", { name: /자료에서 추출/ }).click();
  const paste = page.getByRole("form", { name: "붙여넣기로 올리기" });
  await paste.getByLabel("이름").fill(`${p.role}-메모.md`);
  await paste.getByLabel("내용").fill(p.artifact);
  await paste.getByRole("button", { name: "올리기" }).click();
  await expect(page.getByText(`"${p.role}-메모.md"을(를) 올렸습니다.`)).toBeVisible();

  await page.getByRole("button", { name: /^입장 후보 뽑기/ }).click();
  await confirmAiRun(page);
  await expect(page.getByText("입장 후보 뽑기 완료")).toBeVisible({ timeout: 20_000 });
  const queue = page.locator("#stance-candidates");
  await expect(queue.getByText("확인 0/3")).toBeVisible();

  // 첫 후보에 포커스를 두고 1(포함). 처리하면 포커스가 다음 후보로 옮겨 가서 다시 1을 누를 수 있다.
  const first = queue.locator("article[data-candidate]").first();
  await first.focus();
  await page.keyboard.press("1");
  await expect(queue.getByText("확인 1/3")).toBeVisible();
  await expect(queue.locator("article[data-candidate]").first()).toBeFocused();
  await page.keyboard.press("1");
  await expect(queue.getByText("확인 2/3")).toBeVisible();

  // 남은 후보는 안건이 없다(고정 응답 3번). 1을 누르면 붙일 안건을 먼저 고른다.
  const last = queue.locator("article[data-candidate]").first();
  await expect(last).toBeFocused();
  await expect(last.getByText("확인 필요(근거 없음)")).toBeVisible();
  await page.keyboard.press("1");
  const pick = last.getByRole("form", { name: "붙일 안건 고르기" });
  await chooseOption(page, pick.getByLabel("안건"), `2. ${AGENDA_UNOWNED}`);
  await pick.getByRole("button", { name: "포함" }).click();
  await expect(queue.getByText("확인 3/3")).toBeVisible();

  const goal = page.getByRole("form", { name: "목적 이해 카드 쓰기" });
  await goal.getByLabel("이 회의의 목적을 내 말로").fill(`${p.role}가 보기에 결제 실패 때의 동작을 하나로 맞추는 회의다.`);
  await goal.getByLabel(`내 역할(${p.role})에서의 성공 기준`).fill(`${p.role} 작업이 결정대로 바로 시작될 수 있다.`);
  await goal.getByRole("button", { name: "목적 카드 만들기" }).click();
  await expect(page.locator("#stance-share").getByText(`${p.role}가 보기에 결제 실패 때의 동작을 하나로 맞추는 회의다.`)).toBeVisible();
}

async function submitStance(p: Person) {
  const page = p.page;
  await openTab(page, "내 입장");
  const submit = page.locator("#stance-share").getByRole("button", { name: "제출", exact: true });
  await expect(submit).toBeEnabled();
  await submit.click();
  const dlg = dialog(page);
  // 공유될 문장: 포함한 후보 3 + 목적 카드 1
  await expect(dlg.getByRole("heading", { name: "공유될 문장 4개" })).toBeVisible();
  await expect(dlg.getByText("원문과 후보는 공유되지 않습니다.", { exact: false })).toBeVisible();
  await dlg.getByRole("button", { name: "제출", exact: true }).click();
  await expect(dlg).toHaveCount(0);
  // 낸 뒤 탭 머리(#stance-share)의 큰 문장은 낸 상태 셋 중 하나("준비를 마쳤습니다" 줄은 E4 4차에 뺐다)
  await expect(page.locator("#stance-share").getByRole("heading", { level: 2 })).toHaveText(/^(모두 냈습니다|낸 사람의 입장이 보입니다|아직 나만 냈습니다)/);
}

/** 열린 사례 중 첫 번째에 답한다. */
async function answerFirstOpenCase(page: Page, answer: string, reason: string) {
  const form = page.getByRole("form", { name: "내 답 내기" }).first();
  await form.getByRole("textbox", { name: "답", exact: true }).fill(answer);
  await form.getByRole("textbox", { name: "이유", exact: true }).fill(reason);
  await bringIntoViewInstant(form.getByRole("button", { name: "답 제출" }));
  await form.getByRole("button", { name: "답 제출" }).click();
}

/** 판례집(상태 전체: 유효 + 대체됨)의 판례 수. 없으면 0. */
async function casebookTotal(page: Page): Promise<number> {
  await page.goto("/casebook");
  await chooseOption(page, page.getByLabel("상태"), "전체");
  // 비어 있어도 "판례 0건"이라고 수를 말한다(설명은 빈 상태가 맡는다).
  const count = page.getByText(/^판례 \d+건$/);
  await expect(count).toBeVisible();
  return Number((await count.textContent())!.match(/\d+/)![0]);
}

const agendaBoard = (page: Page, question: string): Locator => page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: question, exact: true }) });

/**
 * 사례 탭 갈린 지점 요지(여는 사람 화면)의 표시를 1440·390에서 본다: 항목마다 표시 글자가 정확히 mark 하나이고(수락 전 "갈림 후보",
 * 수락 뒤 "갈림") 다른 쪽 글자는 없으며, 표시가 잘리지 않는다. 요지 항목은 목록 이름("이 사례의 갈린 지점")으로 찾는다.
 */
async function expectSplitMarks(page: Page, mark: "갈림 후보" | "갈림") {
  const other = mark === "갈림" ? "갈림 후보" : "갈림";
  const before = page.viewportSize();
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    const cases = agendaBoard(page, AGENDA_OWNED).getByRole("list", { name: "안건 1의 사례" });
    const row = cases.getByRole("listitem").filter({ hasText: /갈림 후보 \d+ · |갈린 지점 \d+ · / }).first();
    const toggle = row.locator("button[aria-expanded]").first();
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    const items = row.getByRole("list", { name: "이 사례의 갈린 지점" }).getByRole("listitem");
    await expect(items.first()).toBeVisible();
    for (const item of await items.all()) {
      const label = item.getByText(mark, { exact: true });
      await expect(label, `${width}: 요지 표시 "${mark}"`).toBeVisible();
      await expect(item.getByText(other, { exact: true }), `${width}: "${other}" 없음`).toHaveCount(0);
      expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth), `${width}: "${mark}" 표시가 잘리지 않는다`).toBe(true);
      await expect(item.getByRole("button", { name: /^근거 \d+개 보기\s*: / })).toHaveAttribute("aria-expanded", "false");
    }
  }
  if (before) await page.setViewportSize(before);
}

test("회의 1건 전체: 등록 → 입장 → 사례 → 분류 → 브리프 → 이의 → 결정 → 판례", async ({ browser, baseURL }) => {
  // e2e 서버 주소(playwright.config.ts, 포트는 BM_E2E_PORT). 발급 링크가 이 서버(127.0.0.1)를 가리키는지 본다.
  const linkPattern = new RegExp(`^${(baseURL ?? "").replace(/[.]/g, "\\.")}/p/[^/]+$`);
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const people: Person[] = [];
  for (const p of PEOPLE) people.push({ ...p, page: await newPage(browser) });
  const [pm, design, backend, infra] = people;

  await test.step("여는 사람이 /new에서 회의를 만든다(안건 2개, 하나는 결정권자 없음)", async () => {
    await createMeeting(pm.page);
    await expectTestModeBanner(pm.page);
  });

  const urls = new Map<Person, string>();
  await test.step("발급 직후 표(이 탭에 저장한 생성 응답 토큰)에서 링크를 읽어 각자 연다", async () => {
    const send = pm.page.getByRole("region", { name: "참석자에게 링크를 보내세요" });
    await expect(send.getByRole("button", { name: "3개 모두 복사" })).toBeVisible();
    // LAN 실행이 아니고 127.0.0.1로 열었으니 팀원이 열 수 없다는 경고가 보인다.
    await expect(send.getByText("이 주소는 이 컴퓨터에서만 열립니다.", { exact: false })).toBeVisible();
    // 읽어야 하는 안내 문장은 본문 16px(E4 5차. 메타 13px은 메타·칸 이름만)
    await expect(send.getByText("이 주소는 이 컴퓨터에서만 열립니다.", { exact: false })).toHaveCSS("font-size", "17px");
    await expect(send.getByText(/^아직 입장을 내지 않은 \d+명\./)).toHaveCSS("font-size", "17px");
    for (const p of [design, backend, infra]) {
      const url = await send.getByLabel(`${p.name} · ${p.role}`).inputValue();
      expect(url).toMatch(linkPattern);
      urls.set(p, url);
      // 일반 회의 링크의 서버 첫 그림에는 체험 띠가 없다(띠는 주소의 링크로만 정한다)
      if (p === design) expect(await (await p.page.request.get(url)).text(), "일반 회의 첫 그림에 체험 띠 없음").not.toContain('aria-label="체험 모드"');
      await p.page.goto(url);
      await expect(p.page.getByRole("heading", { level: 1, name: "[합성] 결제 실패 처리 사전 조율" })).toBeVisible();
      // 참석자에게 참석자 목록은 접혀 있다. 펼치면 내 행(이름 · 역할, "나")이 보인다.
      await openFold(p.page, "참석자");
      await expect(p.page.locator("#overview-people").getByRole("button", { name: `${p.name} · ${p.role}`, exact: true })).toBeVisible();
      await expectTestModeBanner(p.page);
    }
    // 링크는 뷰로 내려오지 않는다: 같은 회의를 다른 탭(sessionStorage 없음)에서 열면 재발급 안내만 보인다.
    const other = await pm.page.context().newPage();
    await other.goto(pm.page.url());
    const otherSend = other.getByRole("region", { name: "참석자에게 링크를 보내세요" });
    // 갓 발급한 링크가 없으면 링크 보내기가 든 참석자 접힘도 닫혀 있다(E4 6차). 펼치면 참석자별 줄은 접혀 있다(요약 "재발급 필요 3").
    await openFold(other, "참석자");
    await openFold(other, "참석자별 링크", otherSend);
    await expect(otherSend.getByText("링크는 발급할 때 한 번만 보입니다. 잃어버린 링크는 재발급하세요.")).toBeVisible();
    await expect(otherSend.getByRole("button", { name: `${design.name} 링크 재발급` })).toBeVisible();
    await expect(otherSend.getByRole("textbox")).toHaveCount(0);
    await other.close();
    // 개요: 결정권자 없는 안건 표시. 행은 질문과 상태뿐이고(E4 6차) 행을 펼치면 맨 위에 보인다
    const unowned = pm.page.locator("#overview-agenda li").filter({ hasText: AGENDA_UNOWNED });
    await expect(unowned.getByText("결정권자 없음")).toHaveCount(0);
    await unowned.getByRole("button", { name: AGENDA_UNOWNED }).click();
    await expect(unowned.getByText("결정권자 없음")).toBeVisible();
  });

  await test.step("디자인은 '내 링크 새로 받기'로 링크를 바꾼다. 옛 링크는 열리지 않는다", async () => {
    const page = design.page;
    const notice = page.getByRole("region", { name: "내 링크 안내" });
    await expect(notice.getByText("이 링크는 여는 사람도 갖고 있습니다.", { exact: false })).toBeVisible();
    // 자리: 개요 큰 문장(지금 상태) 아래. 처음 읽는 것은 큰 문장이다.
    const leadBox = (await page.locator("#overview-todos").getByRole("heading", { level: 2 }).boundingBox())!;
    expect((await notice.boundingBox())!.y, "내 링크 안내는 큰 문장 아래").toBeGreaterThan(leadBox.y + leadBox.height);
    const before = page.url();
    await notice.getByRole("button", { name: "내 링크 새로 받기" }).click();
    await page.waitForURL((u) => u.toString() !== before && /\/p\/[^/?]+/.test(u.pathname));
    await expect(page.getByText("내 링크를 새로 받았습니다")).toBeVisible();
    await expect(page.getByRole("button", { name: "새 링크 복사" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "[합성] 결제 실패 처리 사전 조율" })).toBeVisible();
    // 새 링크로 다시 열어도 안내 카드는 다시 나오지 않는다(닫힘을 참석자별로 기억).
    await page.getByRole("button", { name: "알림 닫기" }).click();
    await refresh(page);
    await expect(page.getByRole("region", { name: "내 링크 안내" })).toHaveCount(0);
    await expect(page.getByText("내 링크를 새로 받았습니다")).toHaveCount(0);

    // 옛 링크(여는 사람이 가진 사본)는 더 이상 열리지 않는다.
    const ctx = await design.page.context().browser()!.newContext();
    const old = await ctx.newPage();
    await old.goto(urls.get(design)!);
    await expect(old.getByRole("heading", { level: 1, name: "이 링크로는 열 수 없습니다" })).toBeVisible();
    await ctx.close();

    // 여는 사람 화면: 디자인 링크는 본인이 새로 받았다고 보이고 복사 칸이 사라진다(자동 갱신 또는 다시 불러오기).
    await refresh(pm.page);
    const send = pm.page.getByRole("region", { name: "참석자에게 링크를 보내세요" });
    await expect(send.getByText("본인이 링크를 새로 받아 내가 가진 링크는 열리지 않습니다.")).toBeVisible();
    await expect(send.getByLabel(`${design.name} · ${design.role}`)).toHaveCount(0);
    await expect(send.getByLabel(`${backend.name} · ${backend.role}`)).toBeVisible();

    // 나머지는 안내를 닫고 그 링크로 계속한다.
    for (const p of [backend, infra]) {
      const card = p.page.getByRole("region", { name: "내 링크 안내" });
      await card.getByRole("button", { name: "닫기", exact: true }).click();
      await expect(card).toHaveCount(0);
      // 안내를 닫아도 머리 ⋯ 메뉴("회의 동작")에 같은 동작이 남아 있다.
      await p.page.getByRole("button", { name: "회의 동작" }).click();
      await expect(p.page.getByRole("menuitem", { name: /^내 링크 새로 받기/ })).toBeVisible();
      await p.page.keyboard.press("Escape");
      await expect(p.page.getByRole("menu")).toHaveCount(0);
    }
    await refresh(infra.page);
    await expect(infra.page.getByRole("region", { name: "내 링크 안내" })).toHaveCount(0);
  });

  await test.step("각자 내 입장을 준비한다", async () => {
    for (const p of people) await prepareStance(p);
  });

  await test.step("제출 전에는 남의 입장 대신 '제출하면 볼 수 있습니다'", async () => {
    await submitStance(pm);
    await refresh(design.page);
    // 맨 위 역할 카드 줄: PM은 비공개로 냈고(잠김), 나머지는 아직. PM의 카드 내용은 화면 어디에도 없다.
    const roles = design.page.getByRole("list", { name: "역할별 입장" });
    // 회의 단계는 머리의 상태 하나가 말한다(단계 줄 없음). 제출 수는 개요의 참석자 요약이 한 번 말한다(아래, 탭 머리 큰 문장에서는 거듭 말하지 않는다).
    await expect(design.page.getByRole("navigation", { name: "회의 진행 단계" })).toHaveCount(0);
    await expect(design.page.locator("main header").getByText("입장 수집 중", { exact: true })).toBeVisible();
    await expect(design.page.locator("#stance-roles")).not.toContainText("1/4");
    await expect(roles.locator('[data-state="locked"]')).toHaveCount(1);
    await expect(roles.locator('[data-state="locked"]')).toContainText(pm.name);
    await expect(roles.locator('[data-state="locked"]')).toContainText("비공개로 냈음");
    await expect(roles.locator('[data-state="pending"]')).toHaveCount(2);
    await expect(design.page.getByText(`${pm.role}가 보기에`, { exact: false })).toHaveCount(0);
    // 사례 탭도 잠겨 있다.
    await openTab(design.page, "사례");
    await expect(design.page.getByText("남의 입장을 먼저 보면 내 답이 그쪽으로 끌려갈 수 있어, 내 입장을 제출한 뒤에 보입니다.")).toBeVisible();
    await expect(design.page.getByRole("button", { name: "내 입장 탭으로 가기" })).toBeVisible();
    // 제출 수(입장 1/4)는 개요의 참석자 접기 줄 요약에 있다
    await openTab(design.page, "개요");
    await expect(design.page.locator("#overview-people")).toContainText("4명 · 입장 제출 1");

    for (const p of [design, backend, infra]) await submitStance(p);
    // 모두 낸 뒤 참석자는 할 일이 없다: 개요 탭 머리 설명에 맥락 "지금"을 붙이지 않는다("지금 · 지금 할 일이 없습니다."가 되지 않게)
    await openTab(design.page, "개요");
    const todosLead = design.page.locator("#overview-todos");
    // 비교 단계라도 사례가 아직 없으면 "비교 중"이 아니라 지금 상태 그대로(E4 4차 후속)
    await expect(todosLead.getByRole("heading", { level: 2 })).toHaveText("입장이 모두 모였습니다");
    await expect(todosLead.getByText("지금 할 일이 없습니다. 다른 사람이 움직이면 여기에 생깁니다.", { exact: false })).toBeVisible();
    await expect(todosLead).not.toContainText("지금 · ");
    // 제출한 뒤에는 다른 사람 카드가 보인다: 맨 위 역할 카드 줄에 바로. 아래 사람별 목록은 방금 제출했어도 접힌 채다
    // (E4 4차: 같은 문장을 두 번 펼쳐 보이지 않는다). 펼치면 목록에도 있다.
    const pmPurpose = `${pm.role}가 보기에 결제 실패 때의 동작을 하나로 맞추는 회의다.`;
    await expect(infra.page.locator("#stance-roles").getByText(pmPurpose, { exact: false })).toBeVisible();
    const pmFold = infra.page.locator("#stance-others").locator("button[aria-expanded]").filter({ hasText: pm.name });
    await expect(pmFold, "방금 제출해도 사람별 목록은 접혀 있다").toHaveAttribute("aria-expanded", "false");
    await pmFold.click();
    await expect(infra.page.locator("#stance-others").getByText(pmPurpose, { exact: false })).toBeVisible();
  });

  await test.step("여는 사람이 개요의 할 일 '사례 만들기'로 사례 탭에 가서 AI 사례를 만들고 연다", async () => {
    await refresh(pm.page);
    await openTab(pm.page, "개요");
    // 탭 머리는 첫 할 일 하나에서: 큰 문장 "사례를 만들 차례입니다", 설명은 그 대상 안건, 버튼 "사례 만들기"(앞에 "지금 · " 없이)
    await expect(pm.page.locator("#overview-todos").getByRole("heading", { level: 2 })).toHaveText("사례를 만들 차례입니다");
    await expect(pm.page.locator("#overview-todos").getByText(`안건 “${AGENDA_OWNED}”`, { exact: true })).toBeVisible();
    await expect(pm.page.locator("#overview-todos")).not.toContainText("지금 · ");
    const todo = pm.page.locator("#overview-todos").getByRole("button", { name: new RegExp(`^사례 만들기: ${AGENDA_OWNED.replace(/[?]/g, "\\?")}`) });
    await todo.click();
    await expect(pm.page.locator("#ws-tab-cases")).toHaveAttribute("aria-selected", "true");
    const board = agendaBoard(pm.page, AGENDA_OWNED);
    await expect(board).toBeFocused();
    // 이 안건의 다음 행동은 탭 맨 위 한 줄(안건 안에 같은 버튼을 다시 두지 않는다).
    const panel = pm.page.getByRole("tabpanel");
    await expect(panel.getByText("안건 1 · 아직 사례가 없습니다", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "AI로 사례 만들기" }).first().click();
    await confirmAiRun(pm.page);
    // 끝난 실행은 결과(사례 목록)가 보이면 따로 줄을 두지 않고 목록 머리 줄에 합친다. 끝났다는 것은 안건마다 늘 있는 낭독 자리가 읽는다.
    await expect(board.locator("[aria-live]").filter({ hasText: "사례 만들기 완료" })).toHaveText(/^사례 만들기 완료 · 만든 2개/, { timeout: 20_000 });
    await expect(board.getByRole("list", { name: "안건 1의 사례" }).getByRole("listitem")).toHaveCount(2);
    await expect(board.getByText(/^사례 2개 · 모두 초안/)).toBeVisible();
    await expect(board.getByRole("status").filter({ hasText: "사례 만들기 완료" }), "결과가 보이면 완료 줄은 따로 없다").toHaveCount(0);
    await expect(board.getByText("판별력 낮음").first()).toBeVisible();

    // 만든 0개(근거 검증이 모두 버림)는 결과가 화면에 없으므로 완료 줄을 그대로 둔다(누른 사람에게 무반응으로 보이지 않게).
    // 서버에 명령을 보내지 않고 응답만 꾸민다: 결정권자 없는 안건의 "AI로 사례 만들기"에 그 안건의 0개 실행이 실린 지금 뷰를 돌려준다.
    const other = agendaBoard(pm.page, AGENDA_UNOWNED);
    await pm.page.route("**/api/command", async (route) => {
      const body = route.request().postDataJSON() as { type?: string; agendaId?: string } | null;
      if (body?.type !== "generate-cases") return route.fallback();
      const res = await pm.page.request.get(new URL("/api/view", route.request().url()).href, { headers: { authorization: route.request().headers()["authorization"] ?? "" } });
      const { view } = await res.json() as { view: { runs: Record<string, unknown>[] } };
      const base = view.runs.find((r) => r.stage === "cases" && r.status === "succeeded")!;
      view.runs.push({ ...base, id: "run_e2e_zero", targetId: body.agendaId, created: 0, dropped: 2, skipped: 0, staleInput: false });
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, result: { runId: "run_e2e_zero" }, view }) });
    });
    await other.getByRole("button", { name: "AI로 사례 만들기" }).click();
    await confirmAiRun(pm.page);
    const zeroLine = other.getByRole("status").filter({ hasText: "사례 만들기 완료" });
    await expect(zeroLine).toContainText("만든 0개 · 근거 검증에서 버린 2개");
    expect((await zeroLine.boundingBox())?.height ?? 0, "만든 0개의 완료 줄은 화면에 보인다(보조기기 전용 글자가 아니다)").toBeGreaterThan(8);
    await pm.page.unroute("**/api/command");

    const cases = board.getByRole("list", { name: "안건 1의 사례" });
    for (let i = 0; i < 2; i++) {
      if (i === 0) {
        // 첫 초안은 탭 맨 위 다음 행동으로 연다.
        await expect(panel.getByText("안건 1 · 사례 초안 2개가 아직 열리지 않았습니다", { exact: true })).toBeVisible();
        await panel.getByRole("button", { name: "사례 열기", exact: true }).click();
      } else {
        // 하나를 열면 맨 위는 '답할 사례'가 된다. 남은 초안은 그 행을 펼쳐 연다.
        const row = cases.getByRole("listitem").filter({ hasText: "AI 제안" });
        await expect(row).toHaveCount(1);
        const toggle = row.getByRole("button", { name: /^사례 2\. / });
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await row.getByRole("button", { name: "열기", exact: true }).click();
      }
      const dlg = dialog(pm.page);
      await expect(dlg.getByText("답할 사람 (4/4)")).toBeVisible();
      await dlg.getByRole("button", { name: "열기", exact: true }).click();
      await expect(dlg).toHaveCount(0);
    }
    // 상태가 같으면 목록 머리에 한 번("모두 잠김"), 제출 수는 행 메타에.
    await expect(board.getByText("사례 2개 · 모두 잠김", { exact: true })).toBeVisible();
    await expect(board.getByRole("list", { name: "안건 1의 사례" }).getByRole("listitem").filter({ hasText: "제출 0/4" })).toHaveCount(2);
  });

  await test.step("모두 답하면 공개된다. 공개 전에는 남의 답이 안 보인다", async () => {
    for (const p of people) {
      if (p !== pm) await refresh(p.page);
      await openTab(p.page, "사례");
      const board = agendaBoard(p.page, AGENDA_OWNED);
      for (let i = 0; i < 2; i++) {
        const answer = `${p.role} 답 ${i + 1}: ${p.role === "백엔드" ? "재시도 중이라고 보여 준다" : "실패로 보여 주고 다시 시도 버튼을 둔다"}`;
        if (p === infra && i === 1) {
          // 체험이 아닌 회의의 참석자가 마지막 답으로 공개할 때도 카드 줄은 누른 때와 같은 화면 y(1440×900, ±4px).
          // "답 제출"이 보일 만큼만 내린 자리(버튼 아래끝이 화면 아래 16px 위)에서 누른다: 잠긴 줄 위끝이 화면 안이다.
          await p.page.setViewportSize({ width: 1440, height: 900 });
          const form = p.page.getByRole("form", { name: "내 답 내기" }).first();
          await form.getByRole("textbox", { name: "답", exact: true }).fill(answer);
          await form.getByRole("textbox", { name: "이유", exact: true }).fill(`${p.role}의 기준 때문이다.`);
          const send = form.getByRole("button", { name: "답 제출" });
          await send.evaluate((b) => { window.scrollTo({ top: 0, behavior: "instant" }); window.scrollBy({ top: Math.max(0, b.getBoundingClientRect().bottom - (window.innerHeight - 16)), behavior: "instant" }); });
          await recordRevealAnchor(p.page);
          await send.click();
          await expect(board.getByText(/^답을 냈습니다/)).toHaveCount(i + 1);
          await expect(p.page.locator("li[id] ul[id$='-cards'][aria-label='역할별 답']").last()).toBeVisible();
          const at = await expectRevealAnchored(p.page, "체험이 아닌 회의 참석자 1440×900");
          expect(at.before, "잠긴 줄 위끝이 화면 안(같은 y 경로)").toBeGreaterThanOrEqual(at.inset);
          await p.page.setViewportSize({ width: 1280, height: 720 });
          continue;
        }
        await answerFirstOpenCase(p.page, answer, `${p.role}의 기준 때문이다.`);
        await expect(board.getByText(/^답을 냈습니다/)).toHaveCount(i + 1);
      }
      if (p === design) {
        // 디자인은 PM 다음에 답했다. PM의 답은 공개 전이라 보이지 않는다.
        await expect(p.page.getByText(`${pm.role} 답 1:`, { exact: false })).toHaveCount(0);
      }
    }
    // 마지막 답으로 자동 공개되면 답 양식은 사라지고, 알림은 사례 카드(카드 줄 아래)에 남고 포커스는 그 사례의 공개된 답 묶음으로 간다
    // (카드 줄이 제출 직전과 같은 화면 y에 있어 스크롤하지 않는다).
    const infraBoard = agendaBoard(infra.page, AGENDA_OWNED);
    await expect(infraBoard.getByText("사례 2개 · 모두 공개됨", { exact: true })).toBeVisible();
    await expect(infraBoard.getByText("답을 냈습니다. 모두 답해 사례가 공개되었습니다.")).toHaveCount(2);
    await expect(infra.page.locator(":focus")).toHaveAccessibleName(/^공개된 답 \d명$/);
    await expect(infra.page.locator("li[id]:has(:focus)")).toContainText("사례 2");
    await refresh(pm.page);
    const board = agendaBoard(pm.page, AGENDA_OWNED);
    await expect(board.getByText("사례 2개 · 모두 공개됨", { exact: true })).toBeVisible();
    for (const p of people) await expect(board.getByText(`${p.role} 답 1:`, { exact: false })).toBeVisible();
  });

  await test.step("갈린 지점 찾기 → 분류함에서 키보드 A로 수락", async () => {
    const board = agendaBoard(pm.page, AGENDA_OWNED);
    const panel = pm.page.getByRole("tabpanel");
    // 탭 머리: 큰 문장은 상태(답이 열림), 다음 행동은 그 옆 주 버튼 "AI로 갈린 지점 찾기"
    const lead = pm.page.locator("#cases-lead");
    await expect(lead.getByRole("heading", { level: 2 })).toHaveText("안건 1 · 사례 2개의 답이 한꺼번에 열렸습니다");
    await expect(lead.getByRole("button", { name: "AI로 갈린 지점 찾기" })).toBeVisible();
    // 머리가 가리키는 안건 1이 바로 아래 첫 섹션이라 설명 줄은 그 질문을 되풀이하지 않는다(설명만)
    await expect(lead.getByText("공개된 답과 입장 카드를 비교해 분류함에 후보를 넣습니다.", { exact: true })).toBeVisible();
    await expect(lead).not.toContainText(AGENDA_OWNED);
    // 참석자(디자인)는 공개된 답을 읽는 중이다. 새로 연 화면이라 행은 사람이 누르지 않고 공개 순간 규칙으로 펼쳐져 있다.
    // 여는 사람이 갈린 지점 찾기를 돌려도 펼쳐 보던 행은 접히지 않고 읽던 자리가 맨 위로 튀지 않는다(#47 검토 H1).
    const reader = design.page;
    await refresh(reader);
    await openTab(reader, "사례");
    const readerBoard = agendaBoard(reader, AGENDA_OWNED);
    await expect(reader.locator("#cases-lead").getByRole("heading", { level: 2 })).toHaveText("사례 2개의 답이 열렸습니다");
    const readerToggles = readerBoard.getByRole("button", { name: /^사례 \d+\. / });
    await expect(readerToggles).toHaveCount(2);
    for (const t of await readerToggles.all()) await expect(t, "공개 순간: 행이 펼쳐져 있다").toHaveAttribute("aria-expanded", "true");
    const reading = readerBoard.getByRole("list", { name: "역할별 답" }).last();
    await reading.evaluate((el) => window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 120, behavior: "instant" }));
    const readAt = await reader.evaluate(() => window.scrollY);
    const readTop = await reading.evaluate((el) => el.getBoundingClientRect().top);
    expect(readAt, "읽는 자리는 문서 맨 위가 아니다").toBeGreaterThan(100);
    await panel.getByRole("button", { name: "AI로 갈린 지점 찾기" }).first().click();
    await confirmAiRun(pm.page);
    // 찾은 결과(요지·"갈림 후보")가 사례 행에 보이면 완료 줄은 따로 없고, 끝났다는 것은 안건의 낭독 자리가 읽는다.
    await expect(board.locator("[aria-live]").filter({ hasText: "갈린 지점 찾기 완료" })).toHaveText(/^갈린 지점 찾기 완료 · 만든 [1-9]\d*개/, { timeout: 20_000 });
    // 참석자 화면은 다음 자동 불러오기(10초 간격)에 비교 결과를 받는다: 머리 문장은 바뀌어도 행은 펼친 채, 읽던 자리 그대로.
    await expect(reader.locator("#cases-lead").getByRole("heading", { level: 2 })).toHaveText("지금 할 일이 없습니다", { timeout: 20_000 });
    for (const t of await readerToggles.all()) await expect(t, "비교 뒤에도 펼쳐 보던 행은 펼친 채").toHaveAttribute("aria-expanded", "true");
    const after = { y: await reader.evaluate(() => window.scrollY), top: await reading.evaluate((el) => el.getBoundingClientRect().top) };
    expect(Math.abs(after.y - readAt), `읽던 자리(scrollY ${readAt} → ${after.y}) 그대로`).toBeLessThanOrEqual(1);
    expect(Math.abs(after.top - readTop), `읽던 답 묶음의 화면 y(${Math.round(readTop)} → ${Math.round(after.top)}) 그대로`).toBeLessThanOrEqual(1);
    await expect(board.getByRole("status").filter({ hasText: "갈린 지점 찾기 완료" }), "결과가 보이면 완료 줄은 따로 없다").toHaveCount(0);
    // 수락 전: 여는 사람의 사례 탭 요지는 모두 "갈림 후보"(1440·390). 참석자에게는 후보가 오지 않는다(요지·"갈림 후보" 없음).
    await expectSplitMarks(pm.page, "갈림 후보");
    await refresh(design.page);
    await openTab(design.page, "사례");
    await expect(agendaBoard(design.page, AGENDA_OWNED).getByText("사례 2개 · 모두 공개됨", { exact: true })).toBeVisible();
    // 참석자에게는 분류 전 후보가 오지 않는다(비교 실행 기록은 온다): 후보가 분류를 기다리는데 "갈린 지점 없이 비교를 마쳤습니다"라고 하지 않는다.
    await expect(design.page.locator("#cases-lead").getByRole("heading", { level: 2 })).toHaveText("지금 할 일이 없습니다");
    await expect(design.page.getByText(/갈림 후보|갈린 지점 \d+ · /)).toHaveCount(0);
    await panel.getByRole("link", { name: "분류함으로 가기" }).first().click();
    await expect(pm.page.getByRole("tab", { name: /^분류함/ })).toHaveAttribute("aria-selected", "true");
    // "남은 후보 n"은 낭독용 글자(sr-only)라 보이는지가 아니라 문서에 있는지를 본다
    await expect(pm.page.getByText("남은 후보 2", { exact: true })).toBeAttached();

    for (let left = 2; left > 0; left--) {
      const queue = pm.page.getByRole("region", { name: "분류할 항목" });
      if (left > 1) await queue.getByRole("button").first().focus();
      else {
        // 후보가 하나 남으면 아래 목록은 그리지 않는다(위에 열린 카드와 같은 항목). 앞 처리 뒤 포커스는 그 카드에 있다
        await expect(queue).toHaveCount(0);
        await expect(pm.page.locator("section[id]:focus")).toHaveCount(1);
      }
      await pm.page.keyboard.press("a");
      const form = pm.page.getByRole("form", { name: "수락: 분류와 경로 확정" });
      await expect(form).toBeVisible();
      await form.getByRole("button", { name: "수락", exact: true }).click();
      // 마지막 후보를 처리하면 결과 문장 대신 다 분류한 화면이 결과를 말한다(분류함 설계).
      if (left > 1) await expect(pm.page.getByText("수락했습니다. 브리프에 들어갑니다.")).toBeVisible();
      else await expect(pm.page.getByRole("heading", { level: 2, name: "모두 분류했습니다" })).toBeVisible();
      await expect(pm.page.getByText(`남은 후보 ${left - 1}`, { exact: true })).toBeAttached();
    }
    // 수락 뒤: 같은 요지가 "갈림"으로(1440·390)
    await openTab(pm.page, "사례");
    await expectSplitMarks(pm.page, "갈림");
  });

  await test.step("브리프를 게시한다", async () => {
    await openTab(pm.page, "브리프");
    await pm.page.getByLabel("메모").fill("회의 첫 10분은 브리프를 읽습니다.");
    // 본문을 아래까지 읽다가(게시 자리는 문서 끝) 게시해도 읽던 자리로 남는다
    const publishButton = pm.page.getByRole("button", { name: "게시", exact: true });
    await pm.page.mouse.move(400, 400);
    await pm.page.mouse.wheel(0, 600);
    await expect.poll(() => pm.page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await publishButton.scrollIntoViewIfNeeded();
    const readingAt = await pm.page.evaluate(() => window.scrollY);
    await publishButton.click();
    // 게시 성공은 탭 머리 한 줄 설명 자리에 한 줄(상자 없음, role="status"), 조사는 판 번호에 맞춘다
    const lead = pm.page.locator("#brief-lead");
    await expectDoneLine(lead, /^브리프 v1을 게시했습니다/, "게시 성공");
    await expect(lead.getByRole("status")).toHaveText(/^브리프 v1을 게시했습니다/);
    // 누른 "게시"가 양식과 함께 사라져도 포커스는 양식이 있던 자리의 "새 판 게시"로(결과 문장은 role="status"가 읽는다). 스크롤하지 않는다
    await expectFocusNotLost(pm.page, "브리프 게시 뒤");
    await expect(pm.page.locator("#brief-publish-open")).toBeFocused();
    // 게시 자리는 문서 끝이라(E4 6차) 양식이 접힌 만큼 문서가 짧아지면 브라우저가 끝에 맞춰 줄인다. 그 밖에는 움직이지 않는다
    const after = await pm.page.evaluate(() => ({ y: window.scrollY, max: document.documentElement.scrollHeight - window.innerHeight }));
    expect(Math.abs(after.y - Math.min(readingAt, after.max)), "게시 뒤 읽던 자리로 남는다(문서 끝에 맞춘 것 말고는 스크롤하지 않는다)").toBeLessThanOrEqual(1);
    await expect(pm.page.locator("#brief-publish-open"), "게시 뒤 새 판 게시가 화면 안").toBeInViewport();
    await expect(pm.page.getByText("게시본 v1").first()).toBeVisible();
    // "회의에서 정할 것" 항목 제목은 이 화면의 한 메시지라 22/700(E4 5차 구역 제목). 준비도의 0인 줄(열린 이의 0)은 그리지 않는다
    const decideTitle = pm.page.locator('[aria-labelledby="brief-decide-title"] h3').first();
    await expect(decideTitle).toHaveCSS("font-size", "21px");
    await expect(decideTitle).toHaveCSS("font-weight", "700");
    await openFold(pm.page, "브리프 정보");
    await expect(pm.page.getByRole("list", { name: "준비도 지표" })).not.toContainText("열린 이의");
  });

  await test.step("참석자가 '회의에서 정할 것' 항목에 이의를 건다", async () => {
    await refresh(design.page);
    await openTab(design.page, "브리프");
    // 판은 문서 끝 접기 줄 "브리프 정보"의 요약에 보인다(E4 6차)
    await expect(design.page.getByRole("button", { name: /브리프 정보.*게시본 v1/ })).toBeVisible();
    await expect(design.page.getByText("회의 첫 10분은 브리프를 읽습니다.")).toBeVisible();
    // 참석자 게시본 머리: 결정권자 없는 안건을 비교하지 않아 "아직 안 된 것"이 남았으므로 "1개만 정하면 됩니다"라고 단정하지 않는다
    await expect(design.page.locator("#brief-lead").getByRole("heading", { level: 2 })).toHaveText("지금까지 회의에서 정할 것은 1개입니다");
    await expect(design.page.getByRole("region", { name: /^아직 안 된 것/ })).toContainText(AGENDA_UNOWNED);

    // 다른 항목("아직 안 된 것")에 먼저 이의를 걸고 바로 해결한다(뒤 단계의 "열린 이의 1개"를 바꾸지 않는다).
    // 응답을 기다리는 동안 "회의에서 정할 것"의 이의 칸으로 옮겨 타자하면, 응답이 와도 그 칸의 포커스를 빼앗지 않는다(잃었을 때만 옮긴다).
    const pending = design.page.getByRole("region", { name: /^아직 안 된 것/ });
    const decide = design.page.getByRole("region", { name: /^회의에서 정할 것/ });
    await decide.getByRole("button", { name: /^이의 걸기:/ }).first().click();
    await pending.getByRole("button", { name: /^이의 걸기:/ }).first().click();
    await pending.getByLabel("이의 내용").fill("알림을 받을 사람부터 정해야 합니다.");
    const held = await holdCommand(design.page, "raise-concern");
    await pending.getByRole("button", { name: "이의 걸기", exact: true }).click();
    await held.sent;
    const typing = decide.getByLabel("이의 내용");
    await typing.click();
    await design.page.keyboard.type("진행 표시를");
    held.release();
    await expectDoneLine(pending, "이의를 걸었습니다.", "첫 항목 이의");
    await expect(typing, "응답을 기다리는 동안 옮긴 칸의 포커스를 빼앗지 않는다").toBeFocused();
    await expect(typing).toHaveValue("진행 표시를");
    await held.done();
    await pending.getByRole("button", { name: "해결", exact: true }).click();
    await expectDoneLine(pending, "이의를 해결로 표시했습니다.", "첫 항목 해결");

    await decide.getByLabel("이의 내용").fill("진행 표시를 몇 초까지 보여 줄지가 빠졌습니다.");
    await decide.getByRole("button", { name: "이의 걸기", exact: true }).click();
    await expectDoneLine(decide, "이의를 걸었습니다.", "정할 것 이의");
    await expect(decide.getByText("진행 표시를 몇 초까지 보여 줄지가 빠졌습니다.")).toBeVisible();
    await expectFocusNotLost(design.page, "정할 것 이의 뒤");
    await expect(decide.locator("li:focus")).toContainText("진행 표시를 몇 초까지 보여 줄지가 빠졌습니다.");
    // 두 항목에 차례로 처리해도 성공 문장은 마지막으로 처리한 항목에만 하나(한 화면에 같은 뜻의 성공 문장 하나)
    await expect(design.page.getByText(/^이의를 (걸었습니다|해결로 표시했습니다)\.$/)).toHaveCount(1);
  });

  const decisionCard = (page: Page) => page.locator("article").filter({ has: page.getByRole("heading", { level: 3, name: AGENDA_OWNED, exact: true }) });

  await test.step("결정권자가 AI 초안을 받는다. 열린 이의 때문에 승인 버튼이 잠긴다", async () => {
    await refresh(pm.page);
    await openTab(pm.page, "결정");
    const card = decisionCard(pm.page);
    await card.getByRole("button", { name: "AI 초안 받기" }).click();
    await confirmAiRun(pm.page);
    await expect(card.getByText("결정 초안 완료")).toBeVisible({ timeout: 20_000 });
    // 저장된 AI 초안은 문서처럼 읽어 보인다: "AI 초안 · 아직 확정 아님"과 초안 문장, 그 아래 승인 주 버튼.
    await expect(card.getByText("AI 초안 · 아직 확정 아님", { exact: true })).toBeVisible();
    await expect(card.getByRole("heading", { level: 4, name: /\[고정 응답\]/ })).toBeVisible();
    const approve = card.getByRole("button", { name: "이 결정 승인", exact: true });
    await expect(approve).toBeDisabled();
    await expect(card.getByRole("list", { name: "승인할 수 없는 이유" })).toContainText("열린 이의가 1개 있습니다");

    // 결정권자 없는 안건은 결정을 쓸 수 없다.
    const unowned = pm.page.locator("article").filter({ has: pm.page.getByRole("heading", { level: 3, name: AGENDA_UNOWNED, exact: true }) });
    await expect(unowned.getByText("결정을 쓸 수 없습니다")).toBeVisible();
    // 카드 머리는 안건 질문 한 줄(E4 6차). 결정권자는 결정 경로에 "이름(역할)" 한 꼴, 안건 번호·되돌림은 결정 기록 칸에
    // (승인 전이라 펼친 채). 되돌림이 미정("모름")이면 쓰지 않는다(ui-rules 5절)
    await expect(card.getByRole("list", { name: "결정 경로" })).toContainText("하늘(PM)");
    await expect(card.getByText("결정권자 하늘(PM) · 나", { exact: true })).toHaveCount(0);
    await expect(card.getByText("되돌리기 쉬움", { exact: true })).toBeVisible();
    await expect(card.getByText("안건 1", { exact: true })).toBeVisible();
    await expect(unowned.getByText("결정 · 안건 2", { exact: true })).toHaveCount(0);
    await expect(unowned.getByText("모름")).toHaveCount(0);
  });

  await test.step("이의를 건 사람이 해결한다", async () => {
    const decide = design.page.getByRole("region", { name: /^회의에서 정할 것/ });
    await decide.getByRole("button", { name: "해결", exact: true }).click();
    await expectDoneLine(decide, "이의를 해결로 표시했습니다.", "정할 것 이의 해결");
  });

  let code = "";
  let pmWorkspace = "";
  await test.step("결정권자가 초안을 고쳐 저장하고 승인한다 → 판례 코드", async () => {
    // 판례 코드는 서버 전체에서 차례로 붙는다(재사용 안 함). 이 파일만 돌리면 BM-0001이고,
    // 다른 e2e 파일이 먼저 판례를 만들었으면 그다음 번호다. 승인 전 판례집 수를 화면에서 읽어 기대값을 정한다.
    // 혼자 체험 회의의 판례는 그 회의 참석자에게만 보여 이 판례집 수에 없지만 번호는 차지한다(demo.spec·a11y 체험 화면이 먼저 돈다).
    // 그래서 보이는 수 + 1 이상이다(뒤 단계가 판례집에서 이 번호를 한 번만 찾는다).
    const workspace = pm.page.url();
    pmWorkspace = workspace.split("?")[0];
    const visibleBefore = await casebookTotal(pm.page);
    const minimum = visibleBefore + 1;
    await pm.page.goto(workspace);
    await expect(pm.page.locator("#ws-tab-decisions")).toHaveAttribute("aria-selected", "true");
    const card = decisionCard(pm.page);
    await card.getByRole("button", { name: "고쳐 쓰기", exact: true }).click();
    const statement = card.getByRole("textbox", { name: "결정", exact: true });
    await statement.fill(`${await statement.inputValue()} 진행 표시는 10초까지 보인다.`);
    await card.getByRole("button", { name: "저장", exact: true }).click();
    // 성공 알림은 상자 없는 한 줄(체크 + 문장, 닫기 버튼 없음, ui-rules 11절 성공 알림 공통 규칙). 실패·주의만 닫을 수 있는 알림이다.
    await expectDoneLine(card, "저장했습니다.", "결정 저장");
    await expect(card.getByRole("button", { name: "알림 닫기" })).toHaveCount(0);
    // 저장하면 다시 읽기로 돌아가고, 결정 경로의 작성 칸이 "AI 초안 → 본인 수정"으로 바뀐다.
    await expect(card.getByRole("list", { name: "결정 경로" })).toContainText("AI 초안 → 본인 수정");
    await expect(card.getByRole("heading", { level: 4, name: /진행 표시는 10초까지 보인다\.$/ })).toBeVisible();

    const approve = card.getByRole("button", { name: "이 결정 승인", exact: true });
    await expect(approve).toBeEnabled();
    await approve.click();
    // 버튼은 "이 결정 승인", 어느 판을 승인하는지는 확인 창이 말하고 승인 기록(결정 경로)에 그대로 남는다.
    await expect(dialog(pm.page).getByRole("heading", { name: "이 결정을 승인할까요?" })).toBeVisible();
    const revision = (await dialog(pm.page).getByText(/저장된 판 \d+의 내용으로/).textContent())!.match(/판 (\d+)/)![1];
    await dialog(pm.page).getByRole("button", { name: "승인", exact: true }).click();
    // 승인 직후: 승인 표시 한 줄이 "승인했습니다 · BM-xxxx"로 알린다(role="status", 완료 줄을 따로 두지 않는다).
    const done = card.getByRole("status").filter({ hasText: "승인했습니다" });
    await expect(done).toBeVisible();
    code = (await done.getByRole("link").textContent())!.trim();
    expect(code).toMatch(/^BM-\d{4}$/);
    expect(Number(code.slice(3)), `판례 번호는 보이던 ${visibleBefore}건 다음 번호 이상`).toBeGreaterThanOrEqual(minimum);
    await expect(done).toContainText(`승인했습니다 · ${code}`);
    await expect(card.getByText("승인했습니다. 판례집에 올린 판례", { exact: false })).toHaveCount(0);
    // 다시 열면 같은 자리는 상태 표시 "승인됨 · BM-xxxx"
    await pm.page.reload();
    await expect(card.getByText(`승인됨 · ${code}`)).toBeVisible();
    // 승인 뒤 첫 화면은 승인 표시 + 결정 문장 + 판례 코드. 결정 경로는 접힌 "결정 기록"을 펼치면 보인다(요약에도 판 번호).
    const record = card.getByRole("button", { name: /^결정 기록/ });
    await expect(record, "접힌 결정 기록 요약에 확인 창이 말한 판").toContainText(`판 ${revision}`);
    await record.click();
    await expect(card.getByRole("list", { name: "결정 경로" }), "승인 기록에 확인 창이 말한 판").toContainText(`판 ${revision}`);
    // 남은 안건은 결정권자가 없다: 탭 머리는 "승인을 기다린다"가 아니라 "결정권자를 정하지 않은 안건이 있습니다"(여는 사람·참석자 모두)
    const noOwner = "결정권자를 정하지 않은 안건이 있습니다";
    await expect(pm.page.locator("#decisions-lead").getByRole("heading", { level: 2 })).toHaveText(noOwner);
    await backend.page.goto(`${urls.get(backend)}?tab=decisions`);
    await expect(backend.page.locator("#decisions-lead").getByRole("heading", { level: 2 })).toHaveText(noOwner);
  });

  await test.step("/casebook에 BM-0001, 상세와 Markdown 내보내기", async () => {
    const page = pm.page;
    await page.goto("/casebook");
    await expectTestModeBanner(page);
    await page.getByRole("list", { name: "판례 목록" }).getByRole("link", { name: new RegExp(`^${code} `) }).click();
    await page.waitForURL(`**/casebook/${code}`);
    await expect(page.getByRole("heading", { level: 1, name: AGENDA_OWNED })).toBeVisible();
    await expect(page.getByText("진행 표시는 10초까지 보인다.", { exact: false }).first()).toBeVisible();

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Markdown 받기" }).click()]);
    expect(download.suggestedFilename()).toBe(`${code}.md`);
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    const md = Buffer.concat(chunks).toString("utf8");
    expect(md).toContain(code);
    expect(md).toContain(AGENDA_OWNED);
    expect(md).toContain("진행 표시는 10초까지 보인다.");
  });

  await test.step("개요: 결정권자 없는 안건이 남으면 모두 결정했다고 하지 않는다. 모두 제출해 접힌 참석자에 추가하면 성공 줄이 보인다", async () => {
    const page = pm.page;
    await page.goto(`${pmWorkspace}?tab=overview`);
    // 결정권자 없는 안건(AGENDA_UNOWNED)은 결정하지 못한 채 남았다: 큰 문장은 남은 할 일(첫 할 일)을 말하고 모두 결정했다고 하지 않는다
    await expect(page.locator("#overview-todos").getByRole("heading", { level: 2 })).toHaveText(/차례입니다$/);
    await expect(page.locator("#overview-todos").getByRole("heading", { level: 2 })).not.toHaveText("모든 안건을 결정했습니다");

    // 네 명 모두 입장을 내 참석자 목록은 접혀 있다. 머리 ⋯ → 참석자 추가 뒤 성공 줄과 "새 링크 복사"가 접힘 안에 숨지 않는다.
    const peopleFold = page.locator("#overview-people");
    const toggle = peopleFold.locator("button[aria-expanded]").first();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: "회의 동작" }).click();
    await page.getByRole("menuitem", { name: "참석자 추가" }).click();
    const form = page.locator("#overview-add-person");
    await form.getByRole("textbox", { name: "이름", exact: true }).fill("마루");
    await form.getByRole("combobox", { name: "역할", exact: true }).fill("QA");
    await form.getByRole("button", { name: "추가", exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(toggle, "추가 뒤에도 참석자 목록은 펼친 채").toHaveAttribute("aria-expanded", "true");
    await expectDoneLine(peopleFold, /^마루 님을 추가했습니다\./, "참석자 추가");
    await expect(peopleFold.getByRole("button", { name: "새 링크 복사" })).toBeVisible();
    // 누른 "추가"가 양식과 함께 사라져도 포커스는 성공 줄의 "새 링크 복사"(다음 조작)로
    await expectFocusNotLost(page, "참석자 추가 뒤");
    await expect(peopleFold.getByRole("button", { name: "새 링크 복사" })).toBeFocused();
  });

  for (const p of people) await p.page.context().close();
});
