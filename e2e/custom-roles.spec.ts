import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "./helpers";

const DOMAIN_TABS = [
  "공통·운영",
  "사업·마케팅",
  "재무·인사·행정",
  "교육·연구·현장",
  "콘텐츠·디자인",
  "데이터·IT",
] as const;

test("새 회의에서 6대 분야별 역할 선택과 직접 추가·유지·삭제가 동작하고 접근성을 통과한다", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/new");
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();

  const titlePlaceholder = await page.locator("#title").getAttribute("placeholder");
  expect(titlePlaceholder ?? "").not.toContain("출시");

  const tablist = page.getByRole("tablist", { name: "역할 분야" });
  await expect(tablist).toBeVisible();
  for (const label of DOMAIN_TABS) {
    await expect(tablist.getByRole("tab", { name: label, exact: true })).toBeVisible();
  }

  await tablist.getByRole("tab", { name: "재무·인사·행정", exact: true }).click();
  await page.getByRole("button", { name: "재무·회계", exact: true }).click();
  await expect(page.locator("#me-role")).toHaveValue("재무·회계");

  await page.getByRole("button", { name: "새 역할 추가" }).click();
  const customInput = page.getByLabel("새 역할 이름");
  await customInput.fill("원무과");
  await customInput.press("Enter");

  await expect(tablist.getByRole("tab", { name: "내 역할 (1)", exact: true })).toBeVisible();
  await expect(page.locator("#p0-role")).toHaveValue("원무과");

  // 새로고침 후에도 localStorage에서 "내 역할 (1)"이 유지된다.
  await page.reload();
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();
  await expect(page.getByRole("tablist", { name: "역할 분야" }).getByRole("tab", { name: "내 역할 (1)", exact: true })).toBeVisible();
  await page.getByRole("tablist", { name: "역할 분야" }).getByRole("tab", { name: "내 역할 (1)", exact: true }).click();
  await expect(page.getByRole("button", { name: "원무과", exact: true })).toBeVisible();

  // 1280px 및 320px 접근성·가로 넘침 검사
  await expectNoAxeViolations(page, "custom-roles-1280");
  await expectNoHorizontalOverflow(page, "custom-roles-1280");

  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoAxeViolations(page, "custom-roles-320");
  await expectNoHorizontalOverflow(page, "custom-roles-320");

  // 사용자 정의 역할 삭제
  await page.getByRole("button", { name: "원무과 역할 목록에서 지우기", exact: true }).click();
  await expect(page.getByRole("tablist", { name: "역할 분야" }).getByRole("tab", { name: /^내 역할/ })).toHaveCount(0);
});
