import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "./helpers";

test("디자인 시스템은 두 화면 폭에서 접근 가능하고 비활성 선택을 적용하지 않는다", async ({ page }) => {
  await page.goto("/design-system");
  await expect(page.getByRole("heading", { level: 1, name: "디자인 시스템", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(5);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoAxeViolations(page, `디자인 시스템 ${width}px`);
    await expectNoHorizontalOverflow(page, `디자인 시스템 ${width}px`);
    const select = page.getByRole("combobox", { name: "선택 목록 예시", exact: true });
    await select.click();
    const list = page.getByRole("listbox", { name: "선택 목록 예시", exact: true });
    await expect(list).toBeVisible();
    const disabled = list.getByRole("option", { name: "완료 · 비활성 예시", exact: true });
    await expect(disabled).toHaveAttribute("aria-disabled", "true");
    await disabled.click({ force: true });
    await expect(select).toHaveText("초안 검토");
    await expect(list).toBeVisible();
    await expectNoHorizontalOverflow(page, `열린 선택 목록 ${width}px`);
    await select.press("End");
    const activeId = await select.getAttribute("aria-activedescendant");
    expect(activeId).not.toBeNull();
    await expect(list.locator('[role="option"]').filter({ hasText: "입장 비교" })).toHaveAttribute("id", activeId!);
    await select.press("Escape");
    await expect(list).toBeHidden();
    await expect(select).toBeFocused();
  }
});

test("대화상자 안 선택과 달력은 상위 대화상자를 유지하고 단계별로 포커스를 돌려준다", async ({ page }) => {
  await page.goto("/design-system");
  await page.setViewportSize({ width: 320, height: 900 });
  const opener = page.getByRole("button", { name: "대화상자 열기", exact: true });
  await opener.click();
  const outer = page.getByRole("dialog", { name: "확인 대화상자 예시", exact: true });
  await expect(outer).toBeVisible();
  const select = outer.getByRole("combobox", { name: "대화상자 선택 예시", exact: true });
  await select.focus();
  await select.press("Enter");
  const list = outer.getByRole("listbox", { name: "대화상자 선택 예시", exact: true });
  await expect(list).toBeVisible();
  await expect(select).toBeFocused();
  await select.press("ArrowDown");
  await select.press("Enter");
  await expect(select).toHaveText("각자 준비");
  await expect(list).toBeHidden();
  await expect(outer).toBeVisible();
  await select.press("Enter");
  await expect(list).toBeVisible();
  await expectNoAxeViolations(page, "대화상자 안 선택 목록");
  await expectNoHorizontalOverflow(page, "대화상자 안 선택 목록");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(outer).toBeVisible();
  await expect(select).toBeFocused();

  const calendarButton = outer.getByRole("button", { name: "대화상자 날짜 예시 달력 열기", exact: true });
  await calendarButton.click();
  const calendar = outer.getByRole("dialog", { name: "대화상자 날짜 예시 날짜 선택", exact: true });
  await expect(calendar).toBeVisible();
  const focusedDay = calendar.locator('[role="grid"] button[tabindex="0"]');
  await expect(focusedDay).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(focusedDay).toBeFocused();
  await expect(calendar.getByRole("textbox", { name: "시간 (24시간)", exact: true })).toHaveCount(0);
  await expectNoAxeViolations(page, "대화상자 안 날짜 전용 달력");
  await expectNoHorizontalOverflow(page, "대화상자 안 날짜 전용 달력");
  await page.keyboard.press("Escape");
  await expect(calendar).toBeHidden();
  await expect(outer).toBeVisible();
  await expect(calendarButton).toBeFocused();

  await calendarButton.click();
  await expect(focusedDay).toBeFocused();
  await page.keyboard.press("Enter");
  await calendar.getByRole("button", { name: "적용", exact: true }).click();
  await expect(outer.getByRole("textbox", { name: "대화상자 날짜 예시", exact: false })).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await expect(calendar).toBeHidden();
  await expect(calendarButton).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(outer).toBeHidden();
  await expect(opener).toBeFocused();
});

test("역할 카드: 공개 전 남의 내용은 DOM에 없고 장식 줄은 고정 모양, 공개 뒤 한꺼번에 내용, 폭에 따라 4·2·1열", async ({ page }) => {
  // 예시 문장(DesignSystemScreen ROLE_PEOPLE). 잠김(기획·디자인·CS 운영)과 아직(백엔드)의 내용은 공개 전 DOM에 없어야 한다.
  const lockedText = ["10초가 지나면 '결제 실패'", "'결제 확인 중' 화면을 띄우고", "'실패' 대신 결과를 확인해"];
  const pendingText = "실패로 끊지 않고 30초까지";
  await page.goto("/design-system");
  const row = page.getByRole("list", { name: "역할 카드 예시", exact: true });
  const cards = row.locator(":scope > li");
  await expect(cards).toHaveCount(5);
  const html = await page.content();
  for (const text of [...lockedText, pendingText]) expect(html, `공개 전 DOM에 "${text}"가 없어야 합니다`).not.toContain(text);
  await expect(row.locator('[data-state="locked"]')).toHaveCount(3);
  await expect(row.locator('[data-state="locked"]').filter({ hasText: "비공개로 냈음" })).toHaveCount(3);
  await expect(row.locator('[data-state="pending"]')).toHaveText(/아직/);
  await expect(row.locator('[data-state="mine"]')).toContainText("게이트웨이 재시도는 한 번만");

  for (const [width, columns] of [[1280, 4], [700, 2], [320, 1]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await row.scrollIntoViewIfNeeded();
    // 장식 줄: 잠긴 카드마다 같은 3줄(내용 길이와 무관). 여러 열에서는 폭 비율도 같다. 1열에서는 숨기지만 DOM 모양은 같다.
    const shapes = await row.locator('[data-state="locked"]').evaluateAll((els) => els.map((el) => {
      const lines = el.querySelector('div[aria-hidden="true"]');
      const spans = Array.from(lines?.children ?? []);
      const total = (lines as HTMLElement | null)?.getBoundingClientRect().width || 1;
      return spans.map((s) => Math.round((s.getBoundingClientRect().width / total) * 100)).join(",") + `|${spans.length}`;
    }));
    expect(new Set(shapes).size, `${width}px: 장식 줄 모양은 한 가지`).toBe(1);
    expect(shapes[0].endsWith("|3"), `${width}px: 장식 줄 3개`).toBe(true);
    // 열 수: 첫 줄에 놓인 카드 수. 같은 줄의 카드는 같은 높이.
    const boxes = await cards.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height) }; }));
    const firstRow = boxes.filter((b) => b.top === boxes[0].top);
    expect(firstRow.length, `${width}px 열 수`).toBe(columns);
    if (columns > 1) expect(new Set(firstRow.map((b) => b.height)).size, `${width}px 같은 줄 같은 높이`).toBe(1);
    await expectNoHorizontalOverflow(page, `역할 카드 ${width}px`);
    await expectNoAxeViolations(page, `역할 카드 ${width}px`);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "공개 뒤로 보기", exact: true }).click();
  await expect(page.getByRole("button", { name: "공개 전으로 보기", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(row).toHaveClass(/enter-rise/);
  await expect(row.locator('[data-state="revealed"]')).toHaveCount(3);
  for (const text of lockedText) await expect(row).toContainText(text);
  expect(await page.content(), "아직 안 낸 사람은 공개 뒤에도 내용이 없다").not.toContain(pendingText);
  await expectNoAxeViolations(page, "역할 카드 공개 뒤");

  // 긴 인용: 4줄에서 접고 펼치기·접기. 버튼 이름은 카드마다 다르다("역할 · 이름 인용 펼치기", 보이는 글자 포함). 짧은 인용에는 버튼이 없다.
  await expect(page.getByRole("button", { name: /인용 펼치기$/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "백엔드 · 다온 인용 펼치기" })).toHaveCount(0);
  const expand = page.getByRole("button", { name: "디자인 · 나래 인용 펼치기", exact: true });
  await expect(expand).toHaveText("펼치기");
  await expect(expand).toHaveCount(1);
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  const quoteId = await expand.getAttribute("aria-controls");
  const quote = page.locator(`[id="${quoteId}"]`);
  const clampedHeight = await quote.evaluate((el) => el.getBoundingClientRect().height);
  expect(clampedHeight, "4줄(24px × 4, E4 5차 본문 16/24) 이하").toBeLessThanOrEqual(24 * 4 + 1);
  await expand.click();
  const collapse = page.getByRole("button", { name: "디자인 · 나래 인용 접기", exact: true });
  await expect(collapse).toHaveText("접기");
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  expect(await quote.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(clampedHeight);
  await collapse.click();
  await expect(page.getByRole("button", { name: "디자인 · 나래 인용 펼치기", exact: true })).toBeVisible();
});
