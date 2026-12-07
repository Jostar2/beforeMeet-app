import { expect, test } from "@playwright/test";
import { cmd, expectNoHorizontalOverflow, getView, openFold, openTab, seedMeeting } from "./helpers";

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

test("작업공간 머리는 낮고, 단계와 탭이 한 덩어리로 현재 위치를 보인다(ui-rules 10절)", async ({ page, request }) => {
  const meeting = await seedMeeting(request, "approved");
  const rail = page.getByRole("tablist", { name: "회의 작업공간", exact: true });
  const stages = page.getByRole("navigation", { name: "회의 진행 단계", exact: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const tab of ["overview", "brief", "decisions"] as const) {
    await page.goto(`${meeting.organizer.link}?tab=${tab}`);
    await expect(rail.locator(`#ws-tab-${tab}`)).toHaveAttribute("aria-selected", "true");
    // 화면 위(테스트 모드 띠 1개 포함)부터 탭 줄 아래까지 220px 이하. 회의 제목은 문서 제목(20px), 화면의 큰 문장은 탭 머리 하나.
    const bottom = await rail.evaluate((el) => el.getBoundingClientRect().bottom);
    expect(bottom, `${tab}: 머리 높이(탭 아래 ${Math.round(bottom)}px)`).toBeLessThanOrEqual(220);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "20px");
  }
  // 넓은 화면: 단계 버튼이 자기 탭들 위에 걸친다(결정 단계 = 결정 탭, 비교 단계 = 사례부터 브리프까지).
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
  // 좁은 화면: 단계는 탭 위 한 줄, 탭 줄만 가로로 넘긴다.
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, "390px 머리");
  await expect(rail.locator("#ws-tab-decisions")).toBeVisible();
});
