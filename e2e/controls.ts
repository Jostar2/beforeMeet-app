import { expect, type Locator, type Page } from "@playwright/test";

/** 실제 DS 메뉴를 열고 보이는 선택지를 고른다. 숨겨진 native select에 값을 넣지 않는다. */
export async function chooseOption(page: Page, control: Locator | string, text: string) {
  // A popup can share its trigger's label; keep the locator scoped to the input.
  const trigger = typeof control === "string" ? page.getByRole("combobox", { name: control, exact: true }) : control.and(page.getByRole("combobox"));
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const popupId = await trigger.getAttribute("aria-controls");
  if (!popupId) throw new Error("선택 메뉴에 연결된 목록이 없습니다.");
  await page.locator(`[id="${popupId}"]`).getByRole("option", { name: text, exact: true }).click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
}
