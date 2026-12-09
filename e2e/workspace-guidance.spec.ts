import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cmd, expectNoHorizontalOverflow, getView, openFold, openTab, seedMeeting, type Seeded } from "./helpers";

// 승인 단계 씨앗 회의를 읽기만 하는 테스트(탭 이동·접기·뷰 응답 가로채기만, 서버 쓰기 없음)는 회의 하나를 같이 쓴다
// (e2e 서버의 회의 만들기 한도: 시간당 30개).
let approved: Promise<Seeded> | undefined;
const seedApproved = (request: APIRequestContext) => (approved ??= seedMeeting(request, "approved"));

test("좁은 작업공간에서도 직접 진입·화면 축소·다음 행동으로 고른 현재 탭이 온전히 보인다", async ({ page, request }) => {
  const meeting = await seedApproved(request);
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

  // 탐색은 탭 한 줄이다(단계 줄 없음). 541px에서 탭 줄의 "결정"을 눌러 옮겨도 현재 탭이 온전히 보이고 세로 위치가 그대로다.
  await page.setViewportSize({ width: 541, height: 844 });
  await page.goto(meeting.organizer.link);
  await expect(page.getByRole("navigation", { name: "회의 진행 단계" })).toHaveCount(0);
  const decisionTab = rail.locator("#ws-tab-decisions");
  await decisionTab.scrollIntoViewIfNeeded();
  const beforeJourney = await page.evaluate(() => window.scrollY);
  await decisionTab.click();
  await expectCurrentTabFits("decisions", "탭 줄의 결정 탭으로 이동");
  await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - beforeJourney), {
    message: "탭을 바꾸면 읽던 세로 위치를 유지합니다",
  }).toBeLessThanOrEqual(1);

  await page.goto(`${meeting.participants[3].link}?tab=stance`);
  await page.locator("#stance-share").getByRole("button", { name: "게시된 브리프 보기", exact: true }).click();
  await expectCurrentTabFits("brief", "참석자의 게시된 브리프 보기로 이동");
});

test("카드 제출과 직접 답변을 구분하고 완료한 참석자에게 실제 후속 작업을 안내한다", async ({ page, request }) => {
  const meeting = await seedApproved(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(meeting.organizer.link);
  const collection = page.locator("#overview-collection");
  await expect(collection.getByRole("heading", { name: "직접 답변 수집" })).toBeVisible();
  // 직접 답변 수집은 접기 줄(E4 6차): 요약에 합계, 펼치면 집계 범위 문장과 안건별 행
  await expect(collection.getByRole("button", { name: /직접 답변 수집.*직접 답변 0\/8 제출/ })).toBeVisible();
  await openFold(page, "직접 답변 수집", collection);
  // 섹션 설명은 읽어야 하는 문장이라 본문 16/24(E4 5차. 메타 13px은 메타·칸 이름만). 카드로 준비한 회의는 카드를 어디서 비교하는지를 같은 한 문장에.
  await expect(collection.getByText("카드로 준비한 입장은 사례에서 비교하고, 여기서는 안건에 직접 작성해 제출한 답변만 집계합니다.", { exact: true })).toHaveCSS("font-size", "16px");
  // 카드로 준비한 회의에서 직접 답변(0/n)은 곁가지라 회의 본문(안건·참석자) 아래에 있다.
  const bottomOf = async (id: string) => page.locator(id).evaluate((el) => el.getBoundingClientRect().bottom);
  const topOf = async (id: string) => page.locator(id).evaluate((el) => el.getBoundingClientRect().top);
  expect(await topOf("#overview-collection"), "직접 답변 수집은 참석자 아래").toBeGreaterThanOrEqual(await bottomOf("#overview-people"));
  expect(await bottomOf("#overview-agenda"), "안건은 참석자 위").toBeLessThanOrEqual(await topOf("#overview-people"));
  // 타임라인 시각("방금")은 다음 줄 맨 앞에 홀로 떨어지지 않는다(줄이 넘치면 마지막 낱말과 함께 내려간다). 타임라인은 접기 줄이라 펼쳐서 본다(E4 6차).
  await openFold(page, "타임라인");
  const times = page.locator("#overview-timeline time").filter({ visible: true });
  expect(await times.count(), "보이는 타임라인 줄").toBeGreaterThan(5);
  const alone = await times.evaluateAll((els) => els.filter((t) => Math.abs(t.getBoundingClientRect().left - t.closest("p")!.getBoundingClientRect().left) < 1).map((t) => t.closest("p")!.textContent));
  expect(alone, "줄 맨 앞에 홀로 떨어진 시각").toEqual([]);
  // 안건별 행은 접기 줄 안에 바로 있다(안의 "안건별 직접 답변" 접힘은 E4 6차에 풀었다)
  await expect(collection.getByRole("list", { name: "안건별 직접 답변 제출 현황" })).toBeVisible();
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

test("다른 사람의 직접 답변이 모여도 여는 사람이 제출하기 전에는 정렬을 실행하지 않는다. 개요는 수집 현황만(정렬은 정렬·내 입장 탭)", async ({ page, request }) => {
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
  // 모든 안건의 정렬 안내가 같으면 행마다 되풀이하지 않고 목록 아래 한 번
  await expect(collection.getByText("1명이 제출하지 않아 제출한 3명의 답변만 정렬합니다.", { exact: true })).toHaveCount(1);
  // 개요에는 정렬 실행 버튼을 두지 않는다. 여는 사람의 다음 행동(내 입장 쓰기)은 탭 머리 주 버튼 하나
  await expect(collection.getByRole("button")).toHaveCount(1); // Slack 수집 알림만(아직 안 낸 사람이 있다)
  await expect(page.locator("#overview-todos").getByRole("button", { name: "내 입장 쓰기", exact: true })).toBeVisible();

  for (const a of agenda) {
    const saved = await cmd(request, meeting.organizer.token, { type: "save-response", agendaId: a.id, thought: "일정과 안정성을 함께 검토합니다.", blocker: null, expectedRevision: null });
    await cmd(request, meeting.organizer.token, { type: "submit-response", agendaId: a.id, expectedRevision: saved.result.revision, expectedSummaryRevision: null });
  }
  await page.reload();
  // 모두 냈으면 끝난 단계: 접힘 한 줄("직접 답변 8/8 · 모두 제출"), Slack 수집 알림 버튼은 없다
  const allInFold = collection.getByRole("button", { name: /직접 답변 수집.*직접 답변 8\/8 · 모두 제출/ });
  await expect(allInFold).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "Slack 수집 알림 보내기" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "정렬 실행", exact: true })).toHaveCount(0);
  // 개요의 다음 행동은 탭 머리 주 버튼이 정렬 실행으로 이끈다(내 입장 탭과 같은 할 일·같은 글자)
  const leadButton = page.locator("#overview-todos").getByRole("button", { name: /^정렬 실행: / });
  await expect(leadButton).toBeVisible();
  await expect(page.locator("#overview-todos").getByRole("heading", { level: 2 })).toHaveText("정렬을 실행할 차례입니다");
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
  await openFold(page, "직접 답변 수집", collection);
  // 아무도 내지 않았으면 안건마다 같은 안내는 행마다 되풀이하지 않고 목록 아래 한 번(합계 문장은 행의 수와 같은 말이라 없다)
  await expect(collection.getByText("아직 제출한 사람이 없습니다.", { exact: false })).toHaveCount(1);
  await expect(collection.getByText("아직 제출한 사람이 없습니다. 답변이 모이면 정렬할 수 있습니다.", { exact: true })).toBeVisible();
  await expect(collection.getByText(/개 제출$/)).toHaveCount(0);
  // 직접 답변 수집의 자리는 어느 상태에서나 안건·참석자 아래(만든 직후에도)
  const topOf = async (id: string) => page.locator(id).evaluate((el) => el.getBoundingClientRect().top);
  expect(await topOf("#overview-collection"), "만든 직후에도 직접 답변 수집은 참석자 아래").toBeGreaterThan(await topOf("#overview-people"));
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

// 아래 테스트는 씨앗 회의를 읽기만 하므로(뷰 응답만 바꿔 본다) 위 두 테스트와 같은 회의를 쓴다.
test.describe("읽기 검사(씨앗 회의 하나)", () => {
  let meeting: Seeded;
  test.beforeAll(async ({ playwright }, info) => {
    const api = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
    meeting = await seedApproved(api);
    await api.dispose();
  });

  test("한 줄 제목이면 탭 아래까지 133px 이하이고, 회의 단계는 머리 상태 하나, 현재 위치는 선택된 탭 하나로 보인다(ui-rules 13절)", async ({ page }) => {
    const rail = page.getByRole("tablist", { name: "회의 작업공간", exact: true });
    const head = page.locator("main header").first();
    const PHASE = /^(준비 중|입장 수집 중|비교 중|분류 중|브리프 준비 중|브리프 게시|결정 중|완료)$/;
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const tab of ["overview", "brief", "decisions"] as const) {
      await page.goto(`${meeting.organizer.link}?tab=${tab}`);
      await expect(rail.locator(`#ws-tab-${tab}`)).toHaveAttribute("aria-selected", "true");
      // 씨앗 회의의 제목은 한 줄이다. 화면 위(테스트 모드 띠 1개 포함)부터 탭 줄 아래까지 133px 이하(ui-rules 13절 틀, 지금 약 117). 회의 제목은 문서 제목(22px, E4 5차).
      const bottom = await rail.evaluate((el) => el.getBoundingClientRect().bottom);
      expect(bottom, `${tab}: 머리 높이(탭 아래 ${Math.round(bottom)}px)`).toBeLessThanOrEqual(133);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "22px");
      // 탐색은 탭 한 층: 단계 줄이 없고, 회의 단계는 머리의 상태 하나다.
      await expect(page.getByRole("navigation", { name: "회의 진행 단계" })).toHaveCount(0);
      await expect(head.getByText(PHASE)).toHaveCount(1);
      // 씨앗 회의는 안건 1 승인, 안건 2는 결정권자가 있고 결정 전이라 서버 단계 "결정 중"이다(칩의 다른 두 경우는 아래 "머리 칩은 뷰 값으로 사실대로")
      await expect(head.getByText(PHASE), `${tab}: 상태 칩`).toHaveText("결정 중");
      // 현재 위치는 선택된 탭 하나: 선택 표시(먹색 600 글자 + 먹색 밑줄, E4 5차)는 그 탭에만, 옅은 바탕은 없다.
      const marks = await rail.evaluate((el) => [...el.querySelectorAll<HTMLElement>('[role="tab"]')].map((t) => ({
        selected: t.getAttribute("aria-selected") === "true",
        color: getComputedStyle(t).color,
        before: getComputedStyle(t, "::before").backgroundColor,
        underline: getComputedStyle(t, "::after").content !== "none" && getComputedStyle(t, "::after").content !== "normal",
      })));
      expect(marks.filter((m) => m.selected), `${tab}: 선택된 탭 하나`).toHaveLength(1);
      expect(marks.filter((m) => m.underline).length, `${tab}: 밑줄은 선택된 탭에만`).toBe(1);
      expect(new Set(marks.filter((m) => !m.selected).map((m) => m.color)).size, `${tab}: 선택되지 않은 탭 글자색은 하나`).toBe(1);
      expect(marks.filter((m) => !m.selected).some((m) => m.color === marks.find((x) => x.selected)!.color), `${tab}: 선택 글자색은 선택된 탭에만`).toBe(false);
      expect(marks.every((m) => m.before === "rgba(0, 0, 0, 0)"), `${tab}: 탭에 바탕 면이 없다`).toBe(true);
    }
    // 탭 줄은 한 줄이고 탭 상자 높이가 고르다(선택된 탭도 같은 상자, 글자 색·굵기와 밑줄만 다르다).
    // 탭끼리는 여백으로 붙어 있어 상자 사이 간격은 늘 0이다. 글자 사이 간격은 탭 숫자 자리 때문에 고르지 않다(E5에서 다룬다).
    const boxes = await rail.evaluate((el) => [...el.querySelectorAll<HTMLElement>('[role="tab"]')].map((t) => {
      const r = t.getBoundingClientRect();
      return { top: Math.round(r.top), height: Math.round(r.height) };
    }));
    expect(new Set(boxes.map((b) => b.top)).size, `탭 줄이 한 줄: 위끝 ${boxes.map((b) => b.top).join(", ")}`).toBe(1);
    expect(new Set(boxes.map((b) => b.height)).size, `탭 높이가 고르다: ${boxes.map((b) => b.height).join(", ")}`).toBe(1);
    // "회의 정보"는 경로 줄이 아니라 ⋯ 왼쪽의 펼침(아래 화살표)이다.
    const toggle = head.getByRole("button", { name: "회의 정보", exact: true });
    const more = head.getByRole("button", { name: "회의 동작" });
    const [t, m, h1] = [await toggle.boundingBox(), await more.boundingBox(), await page.getByRole("heading", { level: 1 }).boundingBox()];
    expect(t!.x, "회의 정보는 제목 뒤 오른쪽").toBeGreaterThan(h1!.x + h1!.width);
    expect(m!.x - (t!.x + t!.width), "회의 정보 바로 오른쪽이 ⋯").toBeLessThanOrEqual(24);
    await expectNoHorizontalOverflow(page, "1440px 머리");

    // 진행 수는 각 탭이 한 번 말한다(머리에 두지 않는다): 제출 수는 개요의 참석자 요약, 브리프 판은 브리프 탭, 승인 수는 결정 탭 머리.
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto(meeting.organizer.link);
    await expect(page.locator("#overview-people")).toContainText(/\d+명 · 입장 제출 \d+/);
    await page.goto(`${meeting.organizer.link}?tab=brief`);
    await expect(page.getByText(/^게시본 v\d+/).first()).toBeVisible();
    await page.goto(`${meeting.organizer.link}?tab=decisions`);
    await expect(page.locator("#decisions-lead")).toContainText(/안건 \d+개 중 \d+개 승인/);
    await expectNoHorizontalOverflow(page, "900px 머리");

    // 좁은 화면: 메타·목적은 "회의 정보" 한 줄로 접히고(누르면 펼침) AI 기본법 안내는 보인다. 첫 화면에 탭 머리 큰 문장과 다음 행동이 함께 있다.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(meeting.organizer.link);
    const lead = page.locator("#overview-todos");
    await expect(lead.getByRole("heading", { level: 2 })).toBeInViewport();
    await expect(lead.getByRole("button").first()).toBeInViewport();
    await expect(head.getByText("생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다", { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(head.getByText(/^목적 \S/)).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(head.getByText(/^목적 \S/)).toBeVisible();
    await expectNoHorizontalOverflow(page, "390px 머리");
    await expect(rail.locator("#ws-tab-decisions")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "회의 진행 단계" })).toHaveCount(0);
    await expect(head.getByText(PHASE)).toBeVisible();
  });

  test("머리 칩은 뷰 값으로 사실대로: 서버 '완료'여도 결정 안 된 안건이 남으면 '결정 중', 분류 끝·게시 전이면 '브리프 준비 중'이고 홈 회의 목록도 같은 말", async ({ page }) => {
    // 씨앗 회의의 뷰 응답만 바꾼다(서버 쓰기 없음, 새 회의 없음). 칩은 format.headPhase, 홈 목록은 format.readinessLabel.
    const head = page.locator("main header").first();
    type Shape = { readiness: { phase: string; agendas: { accepted: number; candidates: number; decision: string }[] }; brief: { published: unknown }; todos: unknown[]; alignments: unknown[] };
    let shape: ((v: Shape) => void) | null = null;
    await page.route("**/api/view", async (route) => {
      const res = await route.fetch();
      const json = (await res.json()) as { view?: Shape };
      if (json.view && shape) shape(json.view);
      await route.fulfill({ response: res, json });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    // 서버 '완료'(결정권자가 있는 안건은 모두 승인)인데 승인된 결정이 없는 안건이 남음
    shape = (v) => { v.readiness.phase = "done"; v.readiness.agendas.forEach((a, i) => { a.decision = i === 0 ? "approved" : "none"; }); };
    await page.goto(meeting.organizer.link);
    await expect(head.getByText("결정 중", { exact: true })).toBeVisible();
    await expect(head.getByText("완료", { exact: true })).toHaveCount(0);
    // 분류를 끝내고 게시 전(수락한 항목 있음, 남은 후보 없음): 서버 '비교 중' → '브리프 준비 중'
    shape = (v) => {
      v.readiness.phase = "comparing";
      v.brief.published = null;
      v.readiness.agendas.forEach((a, i) => { a.accepted = i === 0 ? 1 : 0; a.candidates = 0; });
      v.alignments = [];
      v.todos = [];
    };
    await page.goto(meeting.organizer.link);
    await expect(head.getByText("브리프 준비 중", { exact: true })).toBeVisible();
    await expect(head.getByText("비교 중", { exact: true })).toHaveCount(0);
    // 홈 회의 목록(할 일이 없을 때 오른쪽 칸은 회의 단계)도 같은 말
    await page.goto("/");
    const row = page.getByRole("list", { name: "이 브라우저에 저장된 회의" }).getByRole("listitem").first();
    await expect(row).toContainText("브리프 준비 중");
    await expect(row).not.toContainText("비교 중");
    await page.unroute("**/api/view");
  });

  test("탭 숫자(1440): 없음과 한 자리는 탭 오른쪽 여백이 같아 탭이 움직이지 않고, 두 자리와 \"99+\"도 탭 이름과 겹치지 않는다", async ({ page }) => {
    const rail = page.getByRole("tablist", { name: "회의 작업공간", exact: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    // 뷰의 할 일 수를 탭마다 정한다: 개요 0, 내 입장 1, 사례 12, 브리프 123(100 이상은 "99+").
    const counts: Record<string, number> = { overview: 0, stance: 1, cases: 12, brief: 123 };
    type TodoJson = { kind: string; label: string; tab: string; targetId: string | null };
    await page.route("**/api/view", async (route) => {
      const res = await route.fetch();
      const json = (await res.json()) as { view?: { todos: TodoJson[] } };
      if (json.view) {
        const base: TodoJson = json.view.todos[0] ?? { kind: "approve-decision", label: "할 일", tab: "decisions", targetId: null };
        json.view.todos = Object.entries(counts).flatMap(([tab, n]) => Array.from({ length: n }, () => ({ ...base, tab, targetId: null })));
      }
      await route.fulfill({ response: res, json });
    });
    await page.goto(`${meeting.organizer.link}?tab=decisions`);
    await expect(rail.getByRole("tab", { name: "브리프 내 할 일 123개", exact: true })).toBeVisible();
    await expect(rail.locator("#ws-tab-brief [data-digits] > [aria-hidden]")).toHaveText("99+");
    await expect(rail.locator("#ws-tab-cases [data-digits] > [aria-hidden]")).toHaveText("12");
    const geo = Object.fromEntries(await rail.evaluate((el) => [...el.querySelectorAll<HTMLElement>('[role="tab"]')].map((t) => {
      const text = [...t.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!;
      const range = document.createRange();
      range.selectNodeContents(text);
      const label = range.getBoundingClientRect();
      const counter = t.querySelector<HTMLElement>("[data-digits]")?.getBoundingClientRect() ?? null;
      const tab = t.getBoundingClientRect();
      return [t.id.replace(/^ws-tab-/, ""), { space: tab.right - label.right, gap: counter ? counter.left - label.right : null, inside: counter ? counter.right <= tab.right : null }] as const;
    })));
    expect(Math.abs(geo.overview.space - geo.stance.space), `숫자 없음(${geo.overview.space}) ↔ 한 자리(${geo.stance.space}) 탭 오른쪽 여백이 같다`).toBeLessThanOrEqual(0.5);
    for (const tab of ["stance", "cases", "brief"] as const) {
      expect(geo[tab].gap!, `${tab}(${counts[tab]}): 숫자가 탭 이름과 겹치지 않는다(간격 ${geo[tab].gap})`).toBeGreaterThanOrEqual(2);
      expect(geo[tab].inside, `${tab}: 숫자가 탭 안에 있다`).toBe(true);
    }
    await page.unroute("**/api/view");
  });

  test("탭 줄(390·375, 여는 사람 일곱 탭, 숫자 셋): 선택한 탭은 흐림 밖에 온전히 보이고 스크롤 막대가 없다", async ({ page }) => {
    // #43 검토 M1: 600px 이하 탭 여백 4로 16px 탭 글자의 일곱 탭 + 숫자 셋이 375에서도 한 줄에 든다(탭 폭 합 329 ≤ 335).
    // 390에서는 한 줄에 드는 것까지 잰다(여유 21px). 375는 여유가 6px라 글꼴 차이를 생각해 "선택한 탭이 흐림 밖에 온전히 보이고
    // 스크롤 막대가 없다"만 잰다(넘치면 가려진 쪽 끝만 24px 흐리고 선택 탭은 흐림 밖으로 옮긴다).
    const rail = page.getByRole("tablist", { name: "회의 작업공간", exact: true });
    type TodoJson = { kind: string; label: string; tab: string; targetId: string | null };
    await page.route("**/api/view", async (route) => {
      const res = await route.fetch();
      const json = (await res.json()) as { view?: { todos: TodoJson[] } };
      if (json.view) {
        const base: TodoJson = json.view.todos[0] ?? { kind: "approve-decision", label: "할 일", tab: "decisions", targetId: null };
        json.view.todos = ["cases", "brief", "decisions"].map((tab) => ({ ...base, tab, targetId: null }));
      }
      await route.fulfill({ response: res, json });
    });
    for (const width of [390, 375]) {
      await page.setViewportSize({ width, height: 844 });
      for (const tab of ["overview", "cases", "decisions"] as const) {
        await page.goto(`${meeting.organizer.link}?tab=${tab}`);
        await expect(rail.getByRole("tab")).toHaveCount(7);
        await expect(rail.locator("[data-digits]")).toHaveCount(3);
        await expect(rail.getByRole("tab", { selected: true })).toHaveAttribute("id", `ws-tab-${tab}`);
        await expect.poll(() => rail.evaluate((list: HTMLElement) => {
          const sel = list.querySelector<HTMLElement>('[aria-selected="true"]')!.getBoundingClientRect();
          const r = list.getBoundingClientRect();
          const left = r.left + (list.hasAttribute("data-before") ? 24 : 0) - 0.5;
          const right = r.right - (list.hasAttribute("data-more") ? 24 : 0) + 0.5;
          return { clear: sel.left >= left && sel.right <= right, scrollbar: list.offsetHeight - list.clientHeight - parseFloat(getComputedStyle(list).borderTopWidth) - parseFloat(getComputedStyle(list).borderBottomWidth), fits: list.scrollWidth <= list.clientWidth + 1 };
        }).then((g) => ({ clear: g.clear, scrollbar: g.scrollbar, ...(width === 390 ? { fits: g.fits } : {}) })),
        { message: `${width}px ${tab}: 선택한 탭이 흐림 밖에 온전히 보이고 스크롤 막대가 없다${width === 390 ? ", 일곱 탭이 한 줄에 든다" : ""}` })
          .toEqual({ clear: true, scrollbar: 0, ...(width === 390 ? { fits: true } : {}) });
      }
    }
    await expectNoHorizontalOverflow(page, "375px 탭 줄");
    await page.unroute("**/api/view");
  });

  test("직접 답변 마감이 있어도 집계 범위 문장(16)을 그리고 마감은 그 아래 메타 한 줄(13)", async ({ page }) => {
    const closesAt = "2026-11-19T18:00:00+09:00";
    for (const cards of [true, false]) {
      await page.route("**/api/view", async (route) => {
        const res = await route.fetch();
        const body = await res.json() as { view?: { collection: { closesAt: string | null }; readiness: { submitted: number } } };
        if (body.view) {
          body.view.collection.closesAt = closesAt;
          // 입장 카드를 낸 사람이 없는 회의(직접 답변 경로)로도 본다
          if (!cards) body.view.readiness.submitted = 0;
        }
        await route.fulfill({ response: res, json: body });
      });
      await page.goto(meeting.organizer.link);
      const collection = page.locator("#overview-collection");
      const scope = cards ? "카드로 준비한 입장은 사례에서 비교하고, 여기서는 안건에 직접 작성해 제출한 답변만 집계합니다." : "안건에 직접 작성해 제출한 답변만 집계합니다.";
      await expect(collection.getByText(scope, { exact: true }), `${cards ? "카드" : "직접 답변"} 회의: 집계 범위`).toHaveCSS("font-size", "16px");
      await expect(collection.getByText(/^직접 답변 마감 /), `${cards ? "카드" : "직접 답변"} 회의: 마감`).toHaveCSS("font-size", "13px");
      await page.unroute("**/api/view");
    }
  });

  test("두 줄 제목(긴 제목)에서도 제목·상태 칩·회의 정보·AI 안내·동작·탭이 겹치거나 넘치지 않는다", async ({ page }) => {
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
      // AI 기본법 안내: 넓으면 제목 줄 오른쪽(제목과 ⋯ 사이), 좁으면 제목 아래. 어느 쪽이든 제목과 겹치지 않는다.
      const beside = law.x >= t.x + t.width - 1 && law.x + law.width <= menu.x + 1;
      const below = law.y >= t.y + t.height - 1;
      expect(beside || below, `${width}px: AI 안내가 제목과 겹치지 않는다(오른쪽 또는 아래)`).toBe(true);
      if (width === 1440) expect(beside, "1440px: AI 안내는 제목 줄 오른쪽").toBe(true);
      else expect(below, `${width}px: AI 안내는 제목 아래`).toBe(true);
      expect(tabs.y, `${width}px: 탭 줄은 머리 아래`).toBeGreaterThanOrEqual(law.y + law.height - 1);
      await expectNoHorizontalOverflow(page, `${width}px 두 줄 제목`);
    }
  });

  // ── 결정 탭·판례(ui-rules 2절 "결정 문장", 12절). 같은 씨앗 회의를 뷰 응답만 바꿔 읽는다(서버 쓰기 없음).
  const Q1 = "결제 응답이 10초 안에 오지 않으면 사용자에게 무엇을 보여 주나?";
  const Q2 = "재시도는 몇 번, 어떤 간격으로 하나?";
  interface DecisionJson { id: string; agendaId: string; ownerId: string; status: string; statement: string; rationale: string; dissent: string | null; consequences: string | null; confirmation: string | null; reviewAt: string | null; approvedAt: string | null; approvedRevision: number | null; precedentId: string | null }
  interface ViewJson { agenda: { id: string; position: number; ownerId: string | null }[]; decisions: DecisionJson[] }
  const byPosition = (v: ViewJson) => [...v.agenda].sort((a, b) => a.position - b.position);
  async function routeView(page: Page, mutate: (view: ViewJson) => void) {
    await page.route("**/api/view", async (route) => {
      const res = await route.fetch();
      const body = await res.json() as { view?: ViewJson };
      if (body.view) mutate(body.view);
      await route.fulfill({ response: res, json: body });
    });
  }
  const agendaCard = (page: Page, question: string) => page.locator("article").filter({ has: page.getByRole("heading", { level: 3, name: question, exact: true }) });
  // 결정 문장(h4, 포커스 자리). 카드 안의 다른 h4(결정 기록·후속 작업 접기 줄)와 구분한다.
  const statementOf = (card: ReturnType<typeof agendaCard>) => card.locator("h4[tabindex='-1']");
  // 탭 머리는 다른 탭과 같은 StageLead(E4 6차). 결정 문장은 카드 안에서 가장 큰 글자로 구분한다(카드 안의 다른 글자는 결정 문장보다 크지 않다).
  const statementIsLargest = (card: ReturnType<typeof agendaCard>) => card.evaluate((el) => {
    const st = el.querySelector("h4[tabindex='-1']");
    if (!st) return false;
    const px = (e: Element) => Number.parseFloat(getComputedStyle(e).fontSize);
    // offsetParent가 null인 것(접힌 칸·hidden·display:none)은 보이지 않는 글자라 비교에서 뺀다. 접힘을 펼치면 그 안의 글자도 비교 대상이 된다.
    const others = [...el.querySelectorAll("h3, h4, h5, p, li, button, span, dd, dt")].filter((e) => e !== st && !st.contains(e) && (e as HTMLElement).offsetParent !== null);
    return others.every((e) => px(e) <= px(st));
  });

  test("결정: 승인 전 AI 초안은 이유·결정 기록을 모두 펼친 채 보이고 그 아래에 승인 버튼이 있다(초안 22, 카드 안에서 가장 큰 글자), 고쳐 쓰기·고치기 취소", async ({ page }) => {
    const reason = "디자인은 10초가 지나면 결제 확인 중 화면으로 바꾸자고 했고, 백엔드는 실패로 끊으면 실제로 승인된 결제를 실패로 보여 주게 된다고 했다. ".repeat(3).trim();
    const record: [string, string][] = [["반대 의견", "디자인: 확인 중 화면이 길면 사용자가 떠난다."], ["손해 보는 역할", "디자인 · 대기 애니메이션을 줄인다"], ["확인 방법", "출시 뒤 2주간 중복 결제 0건"], ["재검토일", "2027-01-15"]];
    await routeView(page, (v) => {
      const d = v.decisions.find((x) => x.agendaId === byPosition(v)[0].id)!;
      Object.assign(d, { status: "draft", approvedAt: null, approvedRevision: null, precedentId: null, rationale: reason, dissent: record[0][1], consequences: record[1][1], confirmation: record[2][1], reviewAt: record[3][1] });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${meeting.organizer.link}?tab=decisions`);
    const card = agendaCard(page, Q1);
    await expect(card.getByText("AI 초안 · 아직 확정 아님", { exact: true })).toBeVisible();
    const statement = statementOf(card);
    await expect(statement).toHaveCSS("font-size", "22px");
    await expect(statement).toHaveCSS("font-weight", "600");
    expect(await statementIsLargest(card), "결정 문장이 카드 안에서 가장 큰 글자").toBe(true);
    // 이유는 접지 않고(펼치기 버튼 없음), 결정 기록의 각 칸이 보이는 상태에서 그 아래에 승인 버튼이 있다.
    await expect(card.getByText(reason)).toBeVisible();
    await expect(card.getByRole("button", { name: /이유 펼치기$/ })).toHaveCount(0);
    const shown: [string, string | RegExp][] = [record[0], record[1], record[2], ["재검토일", /^2027년 1월 15일/]];
    for (const [key, value] of shown) {
      await expect(card.getByText(key, { exact: true }), `결정 기록 ${key}`).toBeVisible();
      await expect(card.getByText(value, { exact: typeof value === "string" ? true : undefined }), `결정 기록 ${key} 값`).toBeVisible();
    }
    const approve = card.getByRole("button", { name: "이 결정 승인", exact: true });
    await expect(approve).toBeVisible();
    const lastRecord = (await card.getByText(/^2027년 1월 15일/).boundingBox())!;
    expect((await approve.boundingBox())!.y, "승인 버튼은 결정 기록 아래").toBeGreaterThan(lastRecord.y + lastRecord.height);
    // 고치는 중: 양식이 열리고, 고치기 취소면 읽기로 돌아가 결정 문장에 포커스
    await card.getByRole("button", { name: "고쳐 쓰기", exact: true }).click();
    await expect(card.getByRole("textbox", { name: "결정", exact: true })).toBeVisible();
    await expect(card.getByText(/^판 \d+ 초안 · 고치는 중$/)).toBeVisible();
    await card.getByRole("button", { name: "고치기 취소", exact: true }).click();
    await expect(statementOf(card)).toBeFocused();
    // 넓은 화면: 탭 머리의 다음 행동 "초안 읽고 승인하기"가 첫 화면에 있고, 누르면 그 안건 카드로 간다.
    await page.goto(`${meeting.organizer.link}?tab=decisions`);
    const next = page.locator("#decisions-lead").getByRole("button", { name: "초안 읽고 승인하기", exact: true });
    await expect(next).toBeInViewport();
    await next.click();
    await expect(agendaCard(page, Q1)).toBeFocused();
    // 좁은 화면(540 이하, 검토 B2): 승인 줄이 결정 카드 안에서 화면 아래에 붙어 첫 화면에 있으므로 건너뛰기 버튼은 두지 않고,
    // 승인 줄의 안내 문장도 숨긴다(누르면 뜨는 확인 창이 같은 말을 한다). 승인 버튼은 첫 화면 안이다.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${meeting.organizer.link}?tab=decisions`);
    await expect(card.getByText("AI 초안 · 아직 확정 아님", { exact: true })).toBeVisible();
    await expect(next).toBeHidden();
    await expect(approve).toBeInViewport();
    await expect(card.getByText(/^승인하면 판례가 되어/)).toBeHidden();
    await expectNoHorizontalOverflow(page, "390px 결정 초안");
  });

  test("결정: 승인된 결정이 하나이고 80자 이하면 28/700, 둘 이상이거나 길면 22/700, 500자·4,000자는 8줄에서 접고 결정 기록 접힘 줄이 첫 화면에 남는다", async ({ page }) => {
    const card = agendaCard(page, Q1);
    const statement = statementOf(card);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${meeting.organizer.link}?tab=decisions`);
    await expect(card.getByText(/^승인됨/)).toBeVisible();
    await expect(statement).toHaveCSS("font-size", "28px");
    await expect(statement).toHaveCSS("font-weight", "700");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(statement).toHaveCSS("font-size", "22px");
    expect(await statementIsLargest(card), "390: 결정 문장이 카드 안에서 가장 큰 글자").toBe(true);

    // 승인된 결정이 둘이면 둘 다 20/700(한 화면에 28/700은 하나)
    await page.setViewportSize({ width: 1440, height: 900 });
    await routeView(page, (v) => {
      const [a1, a2] = byPosition(v);
      const d = v.decisions.find((x) => x.agendaId === a1.id)!;
      v.decisions.push({ ...d, id: `${d.id}-2`, agendaId: a2.id, ownerId: a2.ownerId!, precedentId: null, statement: "재시도는 3번, 2초·4초·8초 간격으로 한다." });
    });
    await page.goto(`${meeting.organizer.link}?tab=decisions`);
    await expect(statement).toHaveCSS("font-size", "22px");
    await expect(statementOf(agendaCard(page, Q2))).toHaveCSS("font-size", "22px");
    await expect(statementOf(agendaCard(page, Q2))).toHaveCSS("font-weight", "700");
    await page.unrouteAll({ behavior: "wait" });

    for (const length of [500, 4000]) {
      await routeView(page, (v) => {
        const d = v.decisions.find((x) => x.agendaId === byPosition(v)[0].id)!;
        d.statement = `${"결제 응답이 늦을 때의 화면과 다시 결제 동작을 하나로 맞춘다. ".repeat(Math.ceil(length / 33))}`.slice(0, length);
      });
      await page.goto(`${meeting.organizer.link}?tab=decisions`);
      await expect(statement).toHaveCSS("font-size", "22px");
      const more = card.getByRole("button", { name: "안건 1 결정 문장 더 보기", exact: true });
      await expect(more, `${length}자: 8줄을 넘어 더 보기`).toBeVisible();
      expect((await statement.boundingBox())!.height, `${length}자: 8줄(30px × 8)에서 접힌다`).toBeLessThanOrEqual(8 * 30 + 2);
      await statement.scrollIntoViewIfNeeded();
      // 승인 뒤 결정 경로는 접힌 "결정 기록" 안(E4 6차). 그 접힘 줄이 같은 화면에 남는다
      await expect(card.getByRole("button", { name: /^결정 기록/ }), `${length}자: 결정 기록 접힘 줄이 같은 화면에 남는다`).toBeInViewport();
      await more.click();
      await expect(card.getByRole("button", { name: "안건 1 결정 문장 접기", exact: true })).toHaveAttribute("aria-expanded", "true");
      expect((await statement.boundingBox())!.height, `${length}자: 펼치면 전문`).toBeGreaterThan(8 * 30 + 2);
      await page.unrouteAll({ behavior: "wait" });
    }
    await expectNoHorizontalOverflow(page, "긴 결정 문장");
  });

  test("결정: 결정이 없는 안건은 결정권자에게 초안 없음과 다음 행동을 보이고, 다른 사람에게는 근거가 아니라 갈린 지점으로 부른다", async ({ page }) => {
    // 다온(백엔드)은 안건 2의 결정권자이고 결정이 아직 없다.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${meeting.participants[2].link}?tab=decisions`);
    const next = page.locator("#decisions-lead").getByRole("button", { name: "결정 쓰러 가기", exact: true });
    await expect(next).toBeInViewport();
    const card = agendaCard(page, Q2);
    await expect(card.getByText(/^결정문 없음 · 다음:/)).toBeVisible();
    await next.click();
    await expect(card).toBeFocused();
    // 여는 사람(결정권자 아님)에게 안건 2는 "결정권자가 쓰고 승인하면…"이고, 접기 줄 이름은 "근거"가 아니다.
    await page.goto(`${meeting.organizer.link}?tab=decisions`);
    const other = agendaCard(page, Q2);
    await expect(other.getByText(/^결정권자가 쓰고 승인하면 여기에 결정문이 나옵니다\. 결정권자: /)).toBeVisible();
    await expect(other.getByRole("button", { name: /^근거/ })).toHaveCount(0);
  });

  test("판례: 대체된 판례는 승인 표시 옆에 \"대체됨 → 코드\", 긴 결정 문장은 22/700에서 8줄로 접는다", async ({ page }) => {
    const code = meeting.precedentCode!;
    await page.goto(meeting.organizer.link); // 이 브라우저에 링크를 저장한다(판례집 접근)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.route(`**/api/casebook/${code}`, async (route) => {
      const res = await route.fetch();
      const body = await res.json() as { detail?: { status: string; supersededByCode: string | null; snapshot: { decision: { statement: string } } } };
      if (body.detail) {
        body.detail.status = "superseded";
        body.detail.supersededByCode = "BM-0099";
        body.detail.snapshot.decision.statement = "결제 응답이 늦을 때의 화면과 다시 결제 동작을 하나로 맞춘다. ".repeat(16);
      }
      await route.fulfill({ response: res, json: body });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/casebook/${code}`);
    const summary = page.getByRole("region", { name: "승인된 결정" });
    await expect(summary.getByText(/^대체됨 →/)).toBeVisible();
    await expect(summary.getByRole("link", { name: "BM-0099", exact: true })).toBeVisible();
    const statement = summary.locator("p").filter({ hasText: /^결제 응답이 늦을 때/ }).first();
    await expect(statement).toHaveCSS("font-size", "22px");
    expect((await statement.boundingBox())!.height).toBeLessThanOrEqual(8 * 30 + 2);
    await expect(summary.getByRole("button", { name: `${code} 결정 문장 더 보기`, exact: true })).toBeVisible();
  });
});
