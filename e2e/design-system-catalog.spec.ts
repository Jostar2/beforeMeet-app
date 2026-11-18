import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "./helpers";

test("디자인 시스템은 두 화면 폭에서 접근 가능하고 비활성 선택을 적용하지 않는다", async ({ page }) => {
  await page.goto("/design-system");
  await expect(page.getByRole("heading", { level: 1, name: "디자인 시스템", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(4);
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
