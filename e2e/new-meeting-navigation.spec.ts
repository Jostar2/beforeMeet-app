import { expect, test } from "@playwright/test";
import { openFold } from "./helpers";

test("새 회의 작성 중 메뉴 이동을 취소하면 입력을 유지하고 확인한 뒤에만 이동한다", async ({ page }) => {
  await page.goto("/new");
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();
  await page.locator("#title").fill("보존할 회의 제목");
  // 목표·비목표·성공 기준은 선택이라 한 접힘 안에 있다(E4 6차 덜어내기). 펼친 뒤 쓴다.
  await openFold(page, "목표 · 비목표 · 성공 기준");
  await page.locator("#goal").fill("함께 검토할 목표");
  await page.getByRole("navigation", { name: "주 메뉴" }).getByRole("link", { name: "설정", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "작성 중인 내용을 버리고 이동할까요?" });
  await expect(confirmation).toBeVisible();
  await expect(confirmation.getByRole("button", { name: "계속 작성" })).toBeFocused();
  await confirmation.getByRole("button", { name: "계속 작성" }).click();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.locator("#title")).toHaveValue("보존할 회의 제목");
  await expect(page.locator("#goal")).toHaveValue("함께 검토할 목표");
  await page.getByRole("main").getByRole("link", { name: "내 회의", exact: true }).click();
  await confirmation.getByRole("button", { name: "내용 버리고 이동" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("원문 메모만 있어도 이동을 확인하며 메모를 비우면 빈 화면은 바로 나갈 수 있다", async ({ page }) => {
  await page.goto("/new");
  await page.getByRole("button", { name: /^텍스트 붙여넣기/ }).click();
  await page.locator("#draft-paste").fill("이 탭에만 둘 검토 메모");
  const settings = page.getByRole("navigation", { name: "주 메뉴" }).getByRole("link", { name: "설정", exact: true });
  await settings.click();
  const confirmation = page.getByRole("dialog", { name: "작성 중인 내용을 버리고 이동할까요?" });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "계속 작성" }).click();
  await expect(page.locator("#draft-paste")).toHaveValue("이 탭에만 둘 검토 메모");
  await page.locator("#draft-paste").fill("");
  await settings.click();
  await expect(page).toHaveURL(/\/settings$/);
});

test("권한 확인의 일시적 실패에서 페이지를 새로고침하지 않고 재시도한다", async ({ page }) => {
  await page.route("**/api/settings", route => route.fulfill({
    status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "unavailable", message: "잠시 연결할 수 없습니다." } }),
  }));
  await page.goto("/new");
  await expect(page.getByText("권한을 확인하지 못했습니다", { exact: true })).toBeVisible();
  await page.unroute("**/api/settings");
  await page.getByRole("button", { name: "다시 확인", exact: true }).click();
  await expect(page.getByRole("button", { name: "파일 선택", exact: true })).toBeEnabled();
});
