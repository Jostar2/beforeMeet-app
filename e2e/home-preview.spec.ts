// 첫 방문 홈의 제품 미리보기(합성 예시): 실제 화면 부품(공개 전 상태판 + 공개 뒤 역할 카드 줄)으로 그려지는지,
// 넓은·좁은 화면에서 가로로 넘치지 않는지, 1280px 모양(기준 이미지). 회의를 만들지 않는다(서버의 회의 만들기 한도와 무관).
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow } from "./helpers";

const preview = (page: Page) => page.getByRole("figure", { name: /합성 예시/ });

async function expectPreviewParts(page: Page, where: string) {
  const figure = preview(page);
  await expect(figure, where).toBeVisible();
  // 공개 전: 상태판 한 줄(낸 사람 셋, 나는 아직)
  await expect(figure.getByText("공개 전 · 잠김")).toBeVisible();
  // 공개 뒤: 역할 카드 줄. 세 사람의 답 카드가 모두 보이고, 갈린 지점이 인용한 두 장에만 "갈림" 표시
  const answers = figure.getByRole("list", { name: "공개된 답(합성 예시)" });
  await expect(answers.locator('[data-state="revealed"]')).toHaveCount(3);
  for (const card of await answers.locator('[data-state="revealed"]').all()) await expect(card, where).toBeVisible();
  await expect(answers.locator("[data-split-mark]")).toHaveCount(2);
  // 카드마다 글자가 카드 밖으로 나가지 않는다
  const spill = await answers.evaluate((list) =>
    Array.from(list.querySelectorAll<HTMLElement>('[data-state="revealed"]')).filter((card) => card.scrollWidth > card.clientWidth + 1).length);
  expect(spill, `${where}: 답 카드 가로 넘침`).toBe(0);
  await expectNoHorizontalOverflow(page, where);
}

for (const width of [1440, 390]) {
  test(`첫 방문 홈 미리보기는 역할 카드로 그려지고 넘치지 않는다(${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 800 ? 900 : 844 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: /회의 전에,\s*각자의 입장부터 맞춥니다/ })).toBeVisible();
    await expectPreviewParts(page, `홈 미리보기 ${width}px`);
  });
}

test("첫 방문 홈 미리보기 기준 이미지(1280px)", async ({ page }, info) => {
  const file = "home-preview.png";
  test.skip(!!process.env.CI && !fs.existsSync(info.snapshotPath(file)), `${process.platform} 기준 이미지가 없습니다(${path.relative(process.cwd(), info.snapshotPath(file))}).`);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/");
  await expectPreviewParts(page, "홈 미리보기 1280px");
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await expect(preview(page)).toHaveScreenshot(file, { animations: "disabled", caret: "hide" });
});
