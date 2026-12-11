// 첫 방문 홈의 제품 미리보기(합성 예시): 3단계 인터랙티브 쇼케이스(1. 비공개 제출 → 2. 한꺼번에 공개 → 3. 갈린 지점만 회의)가
// 넓은·좁은 화면에서 가로로 넘치지 않는지, 1280px 기본 Step 1 모양(기준 이미지). 회의를 만들지 않는다(서버의 회의 만들기 한도와 무관).
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow } from "./helpers";

const preview = (page: Page) => page.getByRole("figure", { name: /예시 시나리오/ });

async function expectStep1Preview(page: Page, where: string) {
  const figure = preview(page);
  await expect(figure, where).toBeVisible();
  await expect(page.getByRole("tab", { name: "1. 비공개 제출" })).toHaveAttribute("aria-selected", "true");
  await expect(figure.getByText("공개 전 · 잠김")).toBeVisible();
  await expect(figure).not.toContainText("아직 기획(나)");
  await expect(figure.getByText(/Claude 대화/)).toBeVisible();
  await expect(figure.getByText(/내 AI 대화 \d+턴 · 의도 \d+건 추출/)).toBeVisible();
  await expect(figure.getByRole("button", { name: "마지막 1명 제출해 보기" })).toBeVisible();
  await expectNoHorizontalOverflow(page, `${where} Step 1`);
}

async function expectStep2Revealed(page: Page, where: string) {
  const figure = preview(page);
  const answers = figure.getByRole("list", { name: "공개된 답(예시 시나리오)" });
  await expect(answers.locator('[data-state="revealed"]')).toHaveCount(3);
  for (const card of await answers.locator('[data-state="revealed"]').all()) await expect(card, where).toBeVisible();
  await expect(answers.locator("[data-split-mark]")).toHaveCount(2);
  await expect(answers.getByText(/Claude 대화 .*에서 추출/)).toBeVisible();
  await expect(answers.getByText(/ChatGPT .*에서 추출/)).toBeVisible();
  await expect(answers.getByText(/Gemini .*에서 추출/)).toBeVisible();
  // 카드마다 글자가 카드 밖으로 나가지 않는다
  const spill = await answers.evaluate((list) =>
    Array.from(list.querySelectorAll<HTMLElement>('[data-state="revealed"]')).filter((card) => card.scrollWidth > card.clientWidth + 1).length);
  expect(spill, `${where}: 답 카드 가로 넘침`).toBe(0);
  // 미리보기의 답 문장과 갈린 지점 요약은 본문 크기(17px, E4 6차). 캡션처럼 작게 두지 않는다(기준 이미지 검사는 CI가 건너뛰므로 여기서 본다).
  const sizes = await figure.evaluate((fig) => ({
    answers: Array.from(fig.querySelectorAll<HTMLElement>('[data-state="revealed"] [class*="__answer"]')).map((el) => getComputedStyle(el).fontSize),
    split: getComputedStyle(Array.from(fig.querySelectorAll<HTMLElement>("p")).find((el) => Array.from(el.classList).some((c) => /__split$/.test(c)))!).fontSize,
  }));
  expect(sizes.answers, `${where}: 미리보기 답 문장 3개가 17px`).toEqual(["17px", "17px", "17px"]);
  expect(sizes.split, `${where}: 갈린 지점 요약이 17px`).toBe("17px");
  await expectNoHorizontalOverflow(page, `${where} Step 2`);
}

for (const width of [1440, 390]) {
  test(`첫 방문 홈 미리보기는 3단계 쇼케이스로 전환되며 넘치지 않는다(${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 800 ? 900 : 844 });
    await page.goto("/");
    const heading = page.getByRole("heading", { level: 1, name: /AI가 쓰고 AI가 반박하는 시대,\s*숨겨진 사람의 의도부터 맞춥니다/ });
    await expect(heading).toBeVisible();
    // 제목의 코랄 강조는 끝 낱말 하나(E4 3차 진단 4·10번)
    await expect(heading.locator("span"), "제목 강조는 한 낱말").toHaveCount(1);
    await expect(heading.locator("span")).toHaveText("맞춥니다");

    // Step 1: 1. 비공개 제출 (각 역할의 AI 작업물 출처 표시)
    await expectStep1Preview(page, `홈 미리보기 ${width}px`);
    await expect(preview(page).getByText("Claude 대화 · 환불 정산 초안")).toBeVisible();
    await expect(preview(page).getByText("ChatGPT 정리 · 현장 운영안")).toBeVisible();
    await expect(preview(page).getByText("Gemini 요약 · 민원 데이터")).toBeVisible();

    // Step 2: 2. 한꺼번에 공개
    await preview(page).getByRole("button", { name: "마지막 1명 제출해 보기" }).click();
    await expectStep2Revealed(page, `홈 미리보기 ${width}px`);

    // Step 3: 3. 갈린 지점만 회의 (같은 전제 정리 완료 요약 + 갈린 2명의 AI 작업 출처만 대조)
    await page.getByRole("tab", { name: "3. 갈린 지점만 회의" }).click();
    await expect(preview(page).getByText("AI 보고서 4건(원문 파기)을 다 읽는 대신, 같은 전제는 빼고 갈린 기준 1건만 회의에 올림", { exact: false })).toBeVisible();
    await expect(preview(page).getByText("Claude 대화 · 환불 정산 초안")).toBeVisible();
    await expect(preview(page).getByText("Gemini 요약 · 민원 데이터")).toBeVisible();
    await expect(preview(page).getByText("ChatGPT 정리 · 현장 운영안")).toHaveCount(0);
    await expect(preview(page).getByText("⇄")).toBeVisible();
    await expectNoHorizontalOverflow(page, `홈 미리보기 ${width}px Step 3`);

    // 상위 분야 탭 전환 시 항상 1단계(비공개 제출)로 초기화되고 해당 분야 AI 작업 출처로 바뀐다
    await page.getByRole("tab", { name: "공공·교육·행사" }).click();
    await expectStep1Preview(page, `홈 미리보기 ${width}px 분야 전환 초기화`);
    await expect(preview(page).getByText("Claude 대화 · 예비비 검토")).toBeVisible();
  });
}

test("서버 렌더 HTML이 첫 방문 배치를 온전히 담는다(세 단계·초대 링크·AI 안내)", async ({ request }) => {
  // hydration 전에도 소개 면 아래가 비지 않고, AI 기본법 안내는 어떤 경우에도 서버 렌더에 있다(E4 4차 검토 M3).
  const html = await (await request.get("/")).text();
  expect(html, "세 단계").toContain("왜 각자 AI로 10배 빨라졌는데, 회의는 더 길어질까요?");
  expect(html, "초대 링크로 참여").toContain("받은 개인 링크를 붙여 넣으면");
  expect(html, "AI 안내").toContain("생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다.");
});

test("첫 방문 홈 미리보기 기준 이미지(1280px)", async ({ page }, info) => {
  const file = "home-preview.png";
  test.skip(!!process.env.CI && !fs.existsSync(info.snapshotPath(file)), `${process.platform} 기준 이미지가 없습니다(${path.relative(process.cwd(), info.snapshotPath(file))}).`);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/");
  await expectStep1Preview(page, "홈 미리보기 1280px");
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await expect(preview(page)).toHaveScreenshot(file, { animations: "disabled", caret: "hide" });
});
