import { expect, test } from "@playwright/test";
import { cmd, expectNoHorizontalOverflow, getView, openFold, openTab, seedMeeting, type Seeded } from "./helpers";

test("좁은 작업공간에서도 직접 진입·화면 축소·다음 행동으로 고른 현재 탭이 온전히 보인다", async ({ page, request }) => {
  const meeting = await seedMeeting(request, "approved");
  const rail = page.getByRole("tablist", { name: "회의 작업공간", exact: true });
  async function expectCurrentTabFits(value: "brief" | "decisions", context: string) {
    const selected = rail.locator(`#ws-tab-${value}`);
    await expect(selected).toHaveAttribute("aria-selected", "true");
    // 선택된 버튼을 click/scrollIntoView로 드러내면 실제 잘림 결함을 가리므로 위치만 읽는다.
    await expect.poll(async () => selected.evaluate((node) => {
      const list = node.closest<HTMLElement>('[role="tablist"]')!;
      const tab = node.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      const left = box.left + list.clientLeft;
      const top = box.top + list.clientTop;
      return tab.width > 0 && tab.left >= left - 1 && tab.right <= left + list.clientWidth + 1
        && tab.top >= top - 1 && tab.bottom <= top + list.clientHeight + 1;
    }), { message: `${context}: 현재 탭의 글자·수량·선택 배경 전체가 탭 목록 안에 보여야 합니다` }).toBe(true);
  }

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const tab of ["brief", "decisions"] as const) {
      await page.goto(`${meeting.organizer.link}?tab=${tab}`);
      await expectCurrentTabFits(tab, `${width}px 직접 진입`);
      await expect.poll(() => page.evaluate(() => window.scrollY), {
        message: "가로 탭을 드러내기 위해 문서의 세로 위치를 바꾸지 않습니다",
      }).toBeLessThanOrEqual(1);
    }
  }

  for (const tab of ["brief", "decisions"] as const) {
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto(`${meeting.organizer.link}?tab=${tab}`);
    await expectCurrentTabFits(tab, "1280px 넓은 화면");
    await page.setViewportSize({ width: 320, height: 844 });
    await expectCurrentTabFits(tab, "1280px에서 320px로 화면 축소");
    await expect.poll(() => page.evaluate(() => window.scrollY), {
      message: "화면 축소에 따른 탭 보정도 문서 상단을 유지합니다",
    }).toBeLessThanOrEqual(1);
  }

  await page.goto(meeting.organizer.link);
  const decisionStep = page.getByRole("navigation", { name: "회의 진행 단계", exact: true }).getByRole("button", { name: /결정/ });
  await decisionStep.scrollIntoViewIfNeeded();
  const beforeJourney = await page.evaluate(() => window.scrollY);
  await decisionStep.click();
  await expectCurrentTabFits("decisions", "진행 단계의 결정 버튼으로 이동");
  await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - beforeJourney), {
    message: "진행 단계에서 탭을 바꾸면 읽던 세로 위치를 유지합니다",
  }).toBeLessThanOrEqual(1);

  await page.goto(`${meeting.participants[3].link}?tab=stance`);
  await page.locator("#stance-share").getByRole("button", { name: "게시된 브리프 보기", exact: true }).click();
  await expectCurrentTabFits("brief", "참석자의 게시된 브리프 보기로 이동");
});

test("카드 제출과 직접 답변을 구분하고 완료한 참석자에게 실제 후속 작업을 안내한다", async ({ page, request }) => {
  const meeting = await seedMeeting(request, "approved");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(meeting.organizer.link);
  const collection = page.locator("#overview-collection");
  await expect(collection.getByRole("heading", { name: "직접 답변 수집" })).toBeVisible();
  await expect(collection.getByRole("button", { name: /안건별 직접 답변.*0\/8개 제출/ })).toBeVisible();
  await expect(collection.getByRole("list", { name: "안건별 직접 답변 제출 현황" })).toBeHidden();
  await openFold(page, "안건별 직접 답변", collection);
  await expect(collection.getByText("직접 답변 0/4", { exact: true })).toHaveCount(2);
  await expect(collection.getByText("아직 제출한 사람이 없습니다.", { exact: false })).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "카드 제출 회의의 직접 답변 현황");

  await openTab(page, "정렬");
  await expect(page.getByText("입장 카드로 준비한 내용은 사례에서 비교합니다", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "사례 진행 보기", exact: true })).toHaveCount(1);
  await expect(page.getByText("아직 제출한 사람이 없습니다.", { exact: false })).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "카드 비교 안내");

  await page.goto(`${meeting.participants[1].link}?tab=stance`);
  const next = page.locator("#stance-share");
  await expect(next.getByRole("button", { name: "후속 작업 수락", exact: true })).toBeVisible();
  await expect(next.getByRole("button", { name: "같은 케이스에 답하기", exact: true })).toHaveCount(0);
  await next.getByRole("button", { name: "후속 작업 수락", exact: true }).click();
  await expect(page.getByRole("tab", { name: /^결정/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "수락: 결제 대기 화면 문구를 결정대로 고친다" })).toBeVisible();

  await page.goto(`${meeting.participants[3].link}?tab=stance`);
  await expect(page.locator("#stance-share").getByRole("button", { name: "게시된 브리프 보기", exact: true })).toBeVisible();
  await expect(page.locator("#stance-share").getByRole("button", { name: "같은 케이스에 답하기", exact: true })).toHaveCount(0);
});

test("다른 사람의 직접 답변이 모여도 여는 사람이 제출하기 전에는 정렬을 실행하지 않는다", async ({ page, request }) => {
  const meeting = await seedMeeting(request, "created");
  const agenda = (await getView(request, meeting.organizer.token)).agenda;
  for (const person of meeting.participants.slice(1)) {
    for (const a of agenda) {
      const saved = await cmd(request, person.token, { type: "save-response", agendaId: a.id, thought: `${person.name}: 결제 안정성을 먼저 확인합니다.`, blocker: null, expectedRevision: null });
      await cmd(request, person.token, { type: "submit-response", agendaId: a.id, expectedRevision: saved.result.revision, expectedSummaryRevision: null });
    }
  }
  await page.goto(meeting.organizer.link);
  const collection = page.locator("#overview-collection");
  await expect(collection.getByText("직접 답변 3/4", { exact: true })).toHaveCount(2);
  await expect(collection.getByRole("button", { name: "정렬 실행", exact: true })).toHaveCount(0);
  await expect(collection.getByRole("button", { name: "내 입장 쓰기", exact: true })).toBeVisible();

  for (const a of agenda) {
    const saved = await cmd(request, meeting.organizer.token, { type: "save-response", agendaId: a.id, thought: "일정과 안정성을 함께 검토합니다.", blocker: null, expectedRevision: null });
    await cmd(request, meeting.organizer.token, { type: "submit-response", agendaId: a.id, expectedRevision: saved.result.revision, expectedSummaryRevision: null });
  }
  await page.reload();
  await expect(collection.getByRole("button", { name: "정렬 실행", exact: true })).toHaveCount(2);
  await openTab(page, "내 입장");
  await expect(page.locator("#stance-share").getByRole("button", { name: "정렬 실행", exact: true })).toBeVisible();
  await expect(page.locator("#stance-share").getByRole("button", { name: "사례 만들기", exact: true })).toHaveCount(0);
});

test("Slack 수집 알림의 실패와 미전송·성공 결과를 구분한다", async ({ page, request }) => {
  const meeting = await seedMeeting(request, "created");
  const replies = [
    { sent: 0, error: "Slack Webhook이 설정되지 않았습니다." },
    { sent: 0, error: null },
    { sent: 1, error: null },
  ];
  let calls = 0;
  // 모든 알림 요청을 브라우저에서 막아 실제 Slack 발송은 절대 하지 않는다.
  await page.route("**/api/notify", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ meetingId: meeting.meetingId });
    const reply = replies[calls++];
    if (!reply) return route.abort();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, ...reply, details: [] }) });
  });
  await page.goto(meeting.organizer.link);
  const collection = page.locator("#overview-collection");
  const send = collection.getByRole("button", { name: "Slack 수집 알림 보내기", exact: true });
  await send.click();
  await expect(collection.getByRole("alert")).toHaveText(/Slack Webhook이 설정되지 않았습니다/);
  await expect(collection.getByText("Slack 수집 알림을 보냈습니다.", { exact: true })).toHaveCount(0);
  await send.click();
  await expect(collection.getByRole("alert")).toHaveCount(0);
  await expect(collection.getByText("전송된 Slack 수집 알림이 없습니다.", { exact: true })).toBeVisible();
  await send.click();
  await expect(collection.getByText("Slack 수집 알림을 보냈습니다.", { exact: true })).toBeVisible();
  await expect(collection.getByText("전송된 Slack 수집 알림이 없습니다.", { exact: true })).toHaveCount(0);
  expect(calls).toBe(3);
});

// 머리 두 테스트는 회의를 읽기만 하므로 회의 하나를 같이 쓴다(e2e 서버의 회의 만들기 한도: 시간당 30개).
test.describe("작업공간 머리", () => {
  let meeting: Seeded;
  test.beforeAll(async ({ playwright }, info) => {
    const api = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
    meeting = await seedMeeting(api, "approved");
    await api.dispose();
  });

  test("한 줄 제목이면 탭 아래까지 220px 이하이고, 단계와 탭이 한 덩어리로 현재 위치를 보인다(ui-rules 11절)", async ({ page }) => {
    const rail = page.getByRole("tablist", { name: "회의 작업공간", exact: true });
    const stages = page.getByRole("navigation", { name: "회의 진행 단계", exact: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const tab of ["overview", "brief", "decisions"] as const) {
      await page.goto(`${meeting.organizer.link}?tab=${tab}`);
      await expect(rail.locator(`#ws-tab-${tab}`)).toHaveAttribute("aria-selected", "true");
      // 씨앗 회의의 제목은 한 줄이다. 화면 위(테스트 모드 띠 1개 포함)부터 탭 줄 아래까지 220px 이하. 회의 제목은 문서 제목(20px).
      const bottom = await rail.evaluate((el) => el.getBoundingClientRect().bottom);
      expect(bottom, `${tab}: 머리 높이(탭 아래 ${Math.round(bottom)}px)`).toBeLessThanOrEqual(220);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "20px");
    }
    // 탭 간격은 고르다(단계 표시가 탭 칸을 넓히지 않는다). 선택된 탭도 글자 폭 그대로라 간격이 같다.
    const gaps = await rail.evaluate((el) => {
      const tabs = [...el.querySelectorAll<HTMLElement>('[role="tab"]')].map((t) => t.getBoundingClientRect());
      return tabs.slice(1).map((r, i) => Math.round(r.left - tabs[i].right));
    });
    expect(Math.max(...gaps) - Math.min(...gaps), `탭 사이 간격이 고르다: ${gaps.join(", ")}`).toBeLessThanOrEqual(1);
    // 넓은 화면: 단계 버튼이 자기 탭들 위에 걸친다(준비 = 개요·내 입장, 비교 = 사례~브리프, 결정 = 결정).
    const box = async (loc: ReturnType<typeof page.locator>) => (await loc.boundingBox())!;
    const decide = await box(stages.getByRole("button", { name: /결정/ }));
    const decisionsTab = await box(rail.locator("#ws-tab-decisions"));
    expect(Math.abs(decide.x - decisionsTab.x), "결정 단계와 결정 탭의 왼쪽이 맞는다").toBeLessThanOrEqual(1);
    const compare = await box(stages.getByRole("button", { name: /비교/ }));
    const casesTab = await box(rail.locator("#ws-tab-cases"));
    const briefTab = await box(rail.locator("#ws-tab-brief"));
    expect(Math.abs(compare.x - casesTab.x), "비교 단계는 사례 탭에서 시작한다").toBeLessThanOrEqual(1);
    expect(Math.abs(compare.x + compare.width - (briefTab.x + briefTab.width)), "비교 단계는 브리프 탭에서 끝난다").toBeLessThanOrEqual(1);
    // 현재 탭(결정)이 속한 단계만 현재 단계로 표시된다.
    await expect(stages.locator('[aria-current="step"]')).toHaveCount(1);
    await expect(stages.locator('[aria-current="step"]')).toContainText("결정");
    await expectNoHorizontalOverflow(page, "1440px 머리");

    // 701~1099px(예: 900px): 단계 줄은 한 줄이고, 개요에서도 세 단계의 진행 수가 모두 보인다.
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto(meeting.organizer.link);
    for (const detail of [/^입장 \d+\/\d+$/, /^(브리프 v\d+|갈린 지점 확인)$/, /^승인 \d+\/\d+$/]) {
      await expect(stages.getByText(detail), `900px 진행 수 ${detail}`).toBeVisible();
    }
    await expectNoHorizontalOverflow(page, "900px 머리");

    // 좁은 화면: 메타·목적은 "회의 정보" 한 줄로 접히고(누르면 펼침) AI 기본법 안내는 보인다. 첫 화면에 탭 머리 큰 문장과 다음 행동이 함께 있다.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(meeting.organizer.link);
    const lead = page.locator("#overview-todos");
    await expect(lead.getByRole("heading", { level: 2 })).toBeInViewport();
    await expect(lead.getByRole("button").first()).toBeInViewport();
    const head = page.locator("main header").first();
    await expect(head.getByText("생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다", { exact: true }).filter({ visible: true })).toHaveCount(1);
    const toggle = head.getByRole("button", { name: "회의 정보", exact: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(head.getByText(/^목적 \S/)).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(head.getByText(/^목적 \S/)).toBeVisible();
    await expectNoHorizontalOverflow(page, "390px 머리");
    await expect(rail.locator("#ws-tab-decisions")).toBeVisible();
  });

  test("두 줄 제목(긴 제목)에서도 제목·메타·동작·단계·탭이 겹치거나 넘치지 않는다", async ({ page }) => {
    const long = "[합성] 결제 응답이 늦거나 실패했을 때 사용자에게 보이는 화면과 다시 결제 동작, 고객 안내 문구, 운영 알림 기준을 출시 전에 하나로 맞추는 회의";
    await page.route("**/api/view", async (route) => {
      const res = await route.fetch();
      const body = await res.json() as { view?: { meeting?: { title?: string } } };
      if (body.view?.meeting) body.view.meeting.title = long;
      await route.fulfill({ response: res, json: body });
    });
    const rail = page.getByRole("tablist", { name: "회의 작업공간", exact: true });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(meeting.organizer.link);
      const h1 = page.getByRole("heading", { level: 1, name: long });
      await expect(h1).toBeVisible();
      const t = (await h1.boundingBox())!;
      expect(t.height, `${width}px: 제목이 두 줄 이상으로 줄을 바꾼다`).toBeGreaterThan(30);
      const menu = (await page.getByRole("button", { name: "회의 동작" }).boundingBox())!;
      expect(t.x + t.width, `${width}px: 제목이 ⋯ 메뉴와 겹치지 않는다`).toBeLessThanOrEqual(menu.x + 1);
      const tabs = (await rail.boundingBox())!;
      const law = (await page.locator("main header").first().getByText("생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다", { exact: true }).filter({ visible: true }).boundingBox())!;
      expect(law.y, `${width}px: 메타 줄은 제목 아래`).toBeGreaterThanOrEqual(t.y + t.height - 1);
      expect(tabs.y, `${width}px: 탭 줄은 머리 아래`).toBeGreaterThanOrEqual(law.y + law.height - 1);
      await expectNoHorizontalOverflow(page, `${width}px 두 줄 제목`);
    }
  });
});
