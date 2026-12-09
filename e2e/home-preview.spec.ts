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
    const heading = page.getByRole("heading", { level: 1, name: /회의 전에,\s*각자의 입장부터 맞춥니다/ });
    await expect(heading).toBeVisible();
    // 제목의 코랄 강조는 끝 낱말 하나(E4 3차 진단 4·10번)
    await expect(heading.locator("span"), "제목 강조는 한 낱말").toHaveCount(1);
    await expect(heading.locator("span")).toHaveText("맞춥니다");
    await expectPreviewParts(page, `홈 미리보기 ${width}px`);
    // 미리보기의 답 문장과 갈린 지점 요약은 본문 크기(17px, E4 6차). 캡션처럼 작게 두지 않는다(기준 이미지 검사는 CI가 건너뛰므로 여기서 본다).
    const figure = preview(page);
    const sizes = await figure.evaluate((fig) => ({
      answers: Array.from(fig.querySelectorAll<HTMLElement>('[data-state="revealed"] [class*="__answer"]')).map((el) => getComputedStyle(el).fontSize),
      split: getComputedStyle(Array.from(fig.querySelectorAll<HTMLElement>("p")).find((el) => Array.from(el.classList).some((c) => /__split$/.test(c)))!).fontSize,
    }));
    expect(sizes.answers, "미리보기 답 문장 3개가 17px").toEqual(["17px", "17px", "17px"]);
    expect(sizes.split, "갈린 지점 요약이 17px").toBe("17px");
  });
}

test("서버 렌더 HTML이 첫 방문 배치를 온전히 담는다(세 단계·초대 링크·AI 안내)", async ({ request }) => {
  // hydration 전에도 소개 면 아래가 비지 않고, AI 기본법 안내는 어떤 경우에도 서버 렌더에 있다(E4 4차 검토 M3).
  const html = await (await request.get("/")).text();
  expect(html, "세 단계").toContain("좋은 결정을 위한 세 단계");
  expect(html, "초대 링크로 참여").toContain("받은 개인 링크를 붙여 넣으면");
  expect(html, "AI 안내").toContain("생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다.");
});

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
