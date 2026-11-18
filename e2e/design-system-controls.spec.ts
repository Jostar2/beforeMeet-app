import { expect, test } from "@playwright/test";
import { chooseOption } from "./controls";
import { expectNoAxeViolations, expectNoHorizontalOverflow, openFold } from "./helpers";

test("선택 메뉴는 키보드 탐색·취소·선택·Tab 이동을 지원한다", async ({ page }) => {
  await page.goto("/new");
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();
  await page.locator("#me-name").fill("Alpha");
  await page.locator("#me-role").fill("PM");
  await page.locator("#p0-name").fill("Beta");
  await page.locator("#p0-role").fill("개발");
  await page.keyboard.press("Escape");
  const agenda = page.getByRole("listitem", { name: "안건 1", exact: true });
  await openFold(page, "결정 방식", agenda);
  const owner = agenda.getByLabel("최종 결정할 사람");
  await expect(owner).toHaveAttribute("role", "combobox");
  // 이름은 라벨로 연결되고 메뉴를 열어도 DOM 포커스는 트리거에 남는다.
  await owner.focus();
  await owner.press("ArrowDown");
  await expect(page.getByRole("listbox")).toBeVisible();
  await expect(owner).toBeFocused();
  await owner.press("End");
  await owner.press("Escape");
  await expect(owner).toHaveText("아직 정하지 않음");
  await expect(owner).toBeFocused();

  await owner.press("Home");
  await owner.press("ArrowDown");
  await owner.press("Enter");
  await expect(owner).toHaveText("Alpha · PM (나)");
  await owner.press("b");
  await owner.press("Enter");
  await expect(owner).toHaveText("Beta · 개발");
  await chooseOption(page, owner, "아직 정하지 않음");
  await owner.press("ArrowDown");
  await owner.press("Tab");
  await expect(owner).toHaveAttribute("aria-expanded", "false");
  await expect(agenda.getByLabel("결정 후 되돌릴 수 있나요?")).toBeFocused();

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await owner.click();
    await expectNoAxeViolations(page, `DS 선택 메뉴 ${width}px`);
    await expectNoHorizontalOverflow(page, `DS 선택 메뉴 ${width}px`);
    await owner.press("Escape");
  }
  await expect(page.locator("select, datalist")).toHaveCount(0);
});

test("역할 제안은 키보드로 선택하고 목록 밖 자유 입력도 유지한다", async ({ page }) => {
  await page.goto("/new");
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();
  const role = page.locator("#me-role");
  await expect(role).toHaveAttribute("role", "combobox");
  await role.fill("디자");
  await expect(page.getByRole("option", { name: "디자인", exact: true })).toBeVisible();
  await role.press("ArrowDown");
  await role.press("Enter");
  await expect(role).toHaveValue("디자인");
  await expect(role).toHaveAttribute("aria-expanded", "false");
  await expect(role).toBeFocused();

  await role.fill("품질 책임자");
  await expect(page.getByText("일치하는 제안이 없습니다. 입력한 역할을 그대로 사용할 수 있어요.", { exact: true })).toBeVisible();
  await role.press("Escape");
  await expect(role).toHaveValue("품질 책임자");
  await role.fill("백");
  await page.getByRole("option", { name: "백엔드", exact: true }).click();
  await expect(role).toHaveValue("백엔드");
  await expect(role).toBeFocused();

  await role.fill("PM");
  await role.press("Tab");
  await expect(role).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#p0-name")).toBeFocused();
  await expect(role).toHaveValue("PM");

  // 새 행의 이름→역할로 바로 입력해도 뒤늦은 자동 포커스가 제안 목록을 닫지 않는다.
  for (const [index, name, roleName] of [[2, "구름", "백엔드"], [3, "들판", "인프라"]] as const) {
    await page.getByRole("button", { name: "참석자 추가", exact: true }).click();
    const row = page.getByRole("listitem", { name: `참석자 ${index}`, exact: true });
    await row.getByLabel("이름").fill(name);
    const addedRole = row.getByRole("combobox", { name: "역할", exact: true });
    await addedRole.fill(roleName);
    await expect(page.getByRole("listbox").getByRole("option", { name: roleName, exact: true })).toBeVisible();
    await expect(addedRole).toBeFocused();
  }
});
