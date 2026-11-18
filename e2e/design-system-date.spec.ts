import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow, seedMeeting } from "./helpers";

async function openManual(page: Page) {
  await page.goto("/new");
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();
  return page.locator("#when");
}
const newCalendar = (page: Page) => page.getByRole("dialog", { name: "일시 (서울 시각) 날짜 선택", exact: true });
const newTrigger = (page: Page) => page.getByRole("button", { name: "일시 (서울 시각) 달력 열기", exact: true });

test("달력의 월말·윤년 키보드 이동과 시각은 적용할 때만 반영한다", async ({ page }) => {
  const input = await openManual(page);
  await expect(input).toHaveAttribute("type", "text");
  await input.fill("2028-01-31 09:30");
  await newTrigger(page).click();
  const calendar = newCalendar(page);
  const jan31 = calendar.getByRole("button", { name: "2028년 1월 31일", exact: true });
  await expect(jan31).toBeFocused();
  const previousMonth = calendar.getByRole("button", { name: "이전 달", exact: true });
  const apply = calendar.getByRole("button", { name: "적용", exact: true });
  await previousMonth.focus();
  await previousMonth.press("Shift+Tab");
  await expect(apply).toBeFocused();
  await apply.press("Tab");
  await expect(previousMonth).toBeFocused();
  await previousMonth.press("Tab");
  await expect(calendar.getByRole("button", { name: "다음 달", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(jan31).toBeFocused();
  await jan31.press("PageDown");
  const leap = calendar.getByRole("button", { name: "2028년 2월 29일", exact: true });
  await expect(leap).toBeFocused();
  await leap.press("ArrowRight");
  const march1 = calendar.getByRole("button", { name: "2028년 3월 1일", exact: true });
  await expect(march1).toBeFocused();
  await march1.press("ArrowLeft");
  await expect(leap).toBeFocused();
  await leap.press("Enter");
  await calendar.getByRole("textbox", { name: "시간 (24시간)", exact: true }).fill("1435");
  await expect(calendar.getByRole("textbox", { name: "시간 (24시간)", exact: true })).toHaveValue("14:35");
  await expect(input).toHaveValue("2028-01-31 09:30");
  await calendar.getByRole("button", { name: "적용", exact: true }).click();
  await expect(input).toHaveValue("2028-02-29 14:35");
  await expect(newTrigger(page)).toBeFocused();

  await newTrigger(page).click();
  await calendar.getByRole("button", { name: "다음 달", exact: true }).click();
  await calendar.getByRole("button", { name: "2028년 3월 15일", exact: true }).click();
  await calendar.getByRole("button", { name: "취소", exact: true }).click();
  await expect(input).toHaveValue("2028-02-29 14:35");

  await input.fill("2027-01-31 09:30");
  await newTrigger(page).click();
  await calendar.getByRole("button", { name: "2027년 1월 31일", exact: true }).press("PageDown");
  await expect(calendar.getByRole("button", { name: "2027년 2월 28일", exact: true })).toBeFocused();
  await expect(calendar.getByRole("button", { name: "2027년 2월 29일", exact: true })).toHaveCount(0);
});

test("좁은 화면에서 날짜 오류·시각 오류·지우기와 Escape를 구분한다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const input = await openManual(page);
  await input.fill("2027-02-29 10:00");
  await input.blur();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("실제 날짜와 시각을 YYYY-MM-DD HH:mm 형식으로 입력하세요.", { exact: true })).toBeVisible();
  await input.fill("2028-02-29 10:00");
  await newTrigger(page).click();
  const calendar = newCalendar(page);
  await expect(calendar).toBeVisible();
  await expectNoHorizontalOverflow(page, "320px 날짜 선택");
  await expectNoAxeViolations(page, "320px 날짜 선택 달력");
  const box = await calendar.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  await calendar.getByRole("textbox", { name: "시간 (24시간)", exact: true }).fill("25:00");
  await expect(calendar.getByRole("button", { name: "적용", exact: true })).toBeDisabled();
  await expect(calendar.getByText("00:00~23:59로 입력하세요.", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(calendar).toHaveCount(0);
  await expect(newTrigger(page)).toBeFocused();
  await expect(input).toHaveValue("2028-02-29 10:00");

  await newTrigger(page).click();
  await calendar.getByRole("button", { name: "지우기", exact: true }).click();
  await expect(input).toHaveValue("2028-02-29 10:00");
  await calendar.getByRole("button", { name: "적용", exact: true }).click();
  await expect(input).toHaveValue("");
});

test("회의 편집 중 달력을 Escape로 닫아도 편집 내용은 유지된다", async ({ page, request }) => {
  const meeting = await seedMeeting(request, "created");
  await page.goto(meeting.organizer.link);
  await page.getByRole("button", { name: "회의 동작", exact: true }).click();
  await page.getByRole("menuitem", { name: "회의 정보 고치기", exact: true }).click();
  const form = page.getByRole("form", { name: "회의 정보 고치기", exact: true });
  const input = form.getByRole("textbox", { name: /^일시/ });
  await input.fill("2028-02-29 11:00");
  const trigger = form.getByRole("button", { name: "일시 달력 열기", exact: true });
  await trigger.click();
  const calendar = page.getByRole("dialog", { name: "일시 날짜 선택", exact: true });
  const selected = calendar.getByRole("button", { name: "2028년 2월 29일", exact: true });
  await expect(selected).toBeFocused();
  await selected.press("Home");
  await expect(calendar.getByRole("button", { name: "2028년 2월 27일", exact: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(calendar.getByRole("button", { name: "2028년 3월 4일", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(calendar).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(input).toHaveValue("2028-02-29 11:00");
  await expect(trigger).toBeFocused();
});


test("수동 입력의 잘못된 날짜와 접힌 수집 기간 오류를 저장 전에 안내한다", async ({ page }) => {
  const input = await openManual(page);
  await page.locator("#title").fill("날짜 입력 검토");
  await input.fill("2027-02-29 10:00");
  await page.getByRole("button", { name: "회의 만들기", exact: true }).click();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toBeFocused();
  await input.fill("2028-02-29 10:00");
  const fold = page.getByRole("button", { name: /^답변 수집 창/ });
  await fold.click();
  await page.locator("#collection-opens").fill("2028-02-29 10:00");
  await page.locator("#collection-closes").fill("2028-02-29 09:00");
  await fold.click();
  await page.getByRole("button", { name: "회의 만들기", exact: true }).click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#collection-closes")).toBeFocused();
  await expect(page.getByText("수집 마감은 시작보다 뒤여야 합니다.", { exact: true })).toBeVisible();
});
