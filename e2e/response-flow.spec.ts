import { expect, test } from "@playwright/test";
import { call, expectNoAxeViolations, expectNoHorizontalOverflow, getView, openFold } from "./helpers";

test("두 안건의 답변을 확인 후 각각 제출하고 준비를 마친다", async ({ page, request }) => {
  const created = await call(request, "/api/meetings", { body: {
    title: "[합성] 다안건 준비 검증", scheduledAt: null, goal: "출시 범위 결정", nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "개발" }],
    agenda: [
      { question: "결제를 포함할까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
      { question: "다국어를 포함할까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
    ],
  } });
  const people = created.participants as { token: string }[];
  const token = people[1].token;

  // 탭의 정본은 화면(사람이 고른 탭), 주소는 따라간다: 주소 응답이 늦어도(탐색 요청 150ms 지연) 탭 줄 화살표를 빠르게 세 번 누르면
  // 지나간 탭으로 되돌아가지 않고, 도착한 탭(내 입장)에서 바로 쓰기 시작한 글이 남는다(탭 내용이 다시 붙지 않는다).
  await page.goto(`/p/${token}?tab=brief`);
  await page.route(/[?&]_rsc=/, async (route) => { await new Promise((r) => setTimeout(r, 150)); await route.continue(); });
  await page.evaluate(() => {
    const w = window as unknown as { __tabs: string[] };
    w.__tabs = [];
    new MutationObserver(() => {
      const id = document.querySelector('[role="tab"][aria-selected="true"]')?.id ?? "";
      if (w.__tabs[w.__tabs.length - 1] !== id) w.__tabs.push(id);
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
  });
  await page.getByRole("tab", { name: /^브리프/ }).focus();
  // 사람이 화살표를 누르는 간격(100ms)으로: 앞서 바꾼 탭의 주소 응답(150ms 뒤)이 다음 선택 뒤에 도착하게 한다.
  for (let i = 0; i < 3; i += 1) {
    if (i > 0) await page.waitForTimeout(100);
    await page.keyboard.press("ArrowLeft"); // 정렬 → 사례 → 내 입장
  }
  const firstThought = page.getByRole("article", { name: "안건 1: 결제를 포함할까요?" }).getByLabel("현재 생각");
  await firstThought.fill("결제 안정화가 먼저입니다.");
  await expect.poll(() => page.evaluate(() => location.search)).toBe("?tab=stance");
  await page.waitForLoadState("networkidle"); // 늦게 오는 주소 응답이 있다면 모두 도착한 뒤
  expect(await page.evaluate(() => (window as unknown as { __tabs: string[] }).__tabs), "지나간 탭으로 되돌아가지 않는다").toEqual(["ws-tab-align", "ws-tab-cases", "ws-tab-stance"]);
  await expect(firstThought, "탭 내용이 다시 붙지 않아 쓰던 글이 남는다").toHaveValue("결제 안정화가 먼저입니다.");
  await page.unroute(/[?&]_rsc=/);

  await page.goto(`/p/${token}?tab=stance`);
  await expect(page.getByRole("heading", { name: "각자 입장을 비공개로 냅니다" })).toBeVisible();
  const first = page.getByRole("article", { name: "안건 1: 결제를 포함할까요?" });
  // 탭 머리의 다음 행동(제출로 가는 주 행동): 열린 안건의 첫 입력칸으로 옮긴다. 비공개 영역을 가리면 옮길 곳이 없어 두지 않는다.
  await page.getByRole("button", { name: "입장 쓰러 가기", exact: true }).click();
  await expect(first.getByLabel("현재 생각")).toBeFocused();
  await expect(first.getByLabel("현재 생각")).toBeInViewport();
  await first.getByLabel("현재 생각").fill("결제 안정화가 먼저입니다.");
  // "결정 필요한 것"은 선택 칸이라 접힘 안에 있다(E4 6차 덜어내기). 펼친 뒤 쓴다.
  await openFold(page, "결정 필요한 것", first);
  await first.getByLabel("결정 필요한 것").fill("범위를 정해 주세요.");
  await page.getByRole("button", { name: "비공개 영역 가리기" }).click();
  await expect(first).toBeHidden();
  await expect(page.getByRole("button", { name: "입장 쓰러 가기", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "비공개 영역 가리기" }).click();
  await expect(first.getByLabel("현재 생각")).toHaveValue("결제 안정화가 먼저입니다.");
  await page.getByRole("button", { name: /자료에서 추출/ }).click();
  await page.getByRole("button", { name: /직접 작성/ }).click();
  await expect(first.getByLabel("현재 생각")).toHaveValue("결제 안정화가 먼저입니다.");
  await first.getByRole("button", { name: "이 답변 제출" }).click();
  const confirm = page.getByRole("dialog", { name: "이 답변을 공유할까요?" });
  await expect(confirm.getByText("결제 안정화가 먼저입니다.", { exact: false })).toBeVisible();
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    await expectNoAxeViolations(page, `답변 공유 확인 ${width}px`);
    await expectNoHorizontalOverflow(page, `답변 공유 확인 ${width}px`);
  }
  await confirm.getByRole("button", { name: "취소", exact: true }).click();
  await expect(first.getByLabel("현재 생각")).toHaveValue("결제 안정화가 먼저입니다.");
  await first.getByRole("button", { name: "이 답변 제출" }).click();
  await confirm.getByRole("button", { name: "확인하고 제출" }).click();
  await expect(first.getByText("제출함", { exact: true })).toBeVisible();
  const partial = await getView(request, token);
  expect((partial.me as { submitted?: boolean }).submitted).toBe(false);

  const second = page.getByRole("article", { name: "안건 2: 다국어를 포함할까요?" });
  await expect(second.getByLabel("현재 생각")).toBeVisible();
  await second.getByLabel("현재 생각").fill("다국어는 다음 배포에서 진행합니다.");
  await second.getByRole("button", { name: "이 답변 제출" }).click();
  await confirm.getByRole("button", { name: "확인하고 제출" }).click();
  // 낸 뒤 탭 머리(#stance-share)의 큰 문장은 낸 상태 셋 중 하나("준비를 마쳤습니다" 줄은 E4 4차에 뺐다)
  await expect(page.locator("#stance-share").getByRole("heading", { level: 2 })).toHaveText(/^(모두 냈습니다|낸 사람의 입장이 보입니다|아직 나만 냈습니다)/);
  await expect(first.getByRole("button", { name: /결제를 포함/ })).toBeVisible();
  await expect(second.getByRole("button", { name: /다국어를 포함/ })).toBeVisible();
  const completed = await getView(request, token);
  expect((completed.me as { submitted?: boolean }).submitted).toBe(true);

  // 주소와 탭(같은 회의): 직접 주소, 새로고침, 뒤로·앞으로 가기는 탭을 바꾸고, 모르는 값·권한 없는 탭은 개요.
  const selected = page.locator('[role="tab"][aria-selected="true"]');
  const organizer = people[0].token;
  await page.goto(`/p/${organizer}?tab=brief`);
  await expect(selected, "직접 주소").toHaveAttribute("id", "ws-tab-brief");
  await page.reload();
  await expect(selected, "새로고침").toHaveAttribute("id", "ws-tab-brief");
  await page.evaluate(() => window.history.pushState(null, "", "?tab=cases"));
  await expect(selected, "주소가 바뀌면(앞 항목 추가) 그 탭").toHaveAttribute("id", "ws-tab-cases");
  await page.evaluate(() => window.history.back());
  await expect(selected, "뒤로 가기").toHaveAttribute("id", "ws-tab-brief");
  await page.evaluate(() => window.history.forward());
  await expect(selected, "앞으로 가기").toHaveAttribute("id", "ws-tab-cases");
  await page.goto(`/p/${organizer}?tab=zzz`);
  await expect(selected, "모르는 탭 값").toHaveAttribute("id", "ws-tab-overview");
  await page.goto(`/p/${token}?tab=triage`);
  await expect(selected, "참석자에게 권한 없는 탭(분류함)").toHaveAttribute("id", "ws-tab-overview");
  await expect(page.getByRole("tab", { name: /^분류함/ })).toHaveCount(0);
});
