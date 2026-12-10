import { expect, test, type APIRequestContext } from "@playwright/test";
import { expectNoHorizontalOverflow, seedMeeting, type Seeded } from "./helpers";

let approved: Promise<Seeded> | undefined;
const seedApproved = (request: APIRequestContext) => (approved ??= seedMeeting(request, "approved"));

test.describe("작업공간 3단 스티키 스플릿 레일", () => {
  let meeting: Seeded;

  test.beforeAll(async ({ playwright }, info) => {
    const api = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
    meeting = await seedApproved(api);
    await api.dispose();
  });

  test("작업공간 3단 스티키 스플릿 레일(좌측 요약·우측 안건 맥락 인스펙터)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${meeting.organizer.link}?tab=brief`);

    const leftRail = page.locator('aside[aria-label="회의 요약 현황"]');
    const rightRail = page.locator('aside[aria-label="안건 맥락 및 실시간 근거"]');
    const centerPane = page.locator('[class*="__wsMain"]').first();

    await expect(leftRail).toBeVisible();
    await expect(rightRail).toBeVisible();
    await expect(centerPane).toBeVisible();

    // 1. 3단 가로 배치 순서(좌측 레일 → 중앙 본문 → 우측 인스펙터)
    const leftBox = (await leftRail.boundingBox())!;
    const mainBoxBefore = (await centerPane.boundingBox())!;
    const rightBox = (await rightRail.boundingBox())!;
    expect(leftBox.x + leftBox.width).toBeLessThanOrEqual(mainBoxBefore.x + 2);
    expect(mainBoxBefore.x + mainBoxBefore.width).toBeLessThanOrEqual(rightBox.x + 2);

    // 2. 가운데 본문을 스크롤해 내려도 좌/우측 도크가 뷰포트 상단에 고정되어 따라온다
    const needsShortViewport = await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 320);
    if (needsShortViewport) {
      await page.setViewportSize({ width: 1440, height: 560 });
    }
    await page.evaluate(() => window.scrollTo({ top: 280, behavior: "instant" }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(200);

    const leftDockBox = (await leftRail.locator("> div").first().boundingBox())!;
    const rightDockBox = (await rightRail.locator("> div").first().boundingBox())!;
    expect(leftDockBox.y).toBeGreaterThanOrEqual(40);
    expect(leftDockBox.y).toBeLessThanOrEqual(130);
    expect(rightDockBox.y).toBeGreaterThanOrEqual(40);
    expect(rightDockBox.y).toBeLessThanOrEqual(130);

    // 3. 우측 맥락 패널 접기/펼치기 전환 및 중앙 본문 폭 확장 확인
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));

    const collapseBtn = rightRail.getByRole("button", { name: "맥락 패널 접기" });
    await expect(collapseBtn).toBeVisible();
    await collapseBtn.click();

    const expandBtn = rightRail.getByRole("button", { name: "맥락 패널 펼치기" });
    await expect(expandBtn).toBeVisible();
    await expect(expandBtn).toHaveAttribute("aria-expanded", "false");

    const mainBoxAfter = (await centerPane.boundingBox())!;
    expect(mainBoxAfter.width).toBeGreaterThan(mainBoxBefore.width + 150);

    await expandBtn.click();
    await expect(rightRail.getByRole("button", { name: "맥락 패널 접기" })).toHaveAttribute("aria-expanded", "true");

    // 4. 우측 AI 회의 도우미 챗봇 질문 → 응답 → 1-클릭 초안 채우기 → 단일 포커스 링(이중 검은 윤곽선 없음) 확인
    const assistant = rightRail.locator('section[aria-labelledby="ws-assistant-title"]');
    await expect(assistant).toBeVisible();
    await assistant.getByRole("link", { name: "갈린 지점 핵심 요약" }).click();
    await expect(assistant.getByText("초안 제안", { exact: true })).toBeVisible();
    await assistant.getByRole("link", { name: /아래 메모·의견칸에 채우기/ }).click();

    const composeInput = rightRail.getByLabel(/보완 의견/);
    await expect(composeInput).toBeVisible();
    await expect(composeInput).toBeFocused();
    await expect(composeInput).not.toHaveValue("");
    const focusStyle = await composeInput.evaluate((el) => {
      const s = getComputedStyle(el);
      return { outlineStyle: s.outlineStyle, boxShadow: s.boxShadow };
    });
    expect(focusStyle.outlineStyle).toBe("none");
    expect(focusStyle.boxShadow).not.toBe("none");

    // 5. 우측 인스펙터 하단 빠른 비동기 작성칸('보완 의견 · 이의 남기기')이 실제 백엔드에 저장된다
    await composeInput.fill("예외 케이스 재시도 상한 3회 조건을 명시합시다");
    await rightRail.getByRole("button", { name: "남기기" }).click();
    await expect(rightRail.getByText(/의견을 등록했습니다|입장 카드에 추가했습니다/)).toBeVisible();
    await expect(composeInput).toHaveValue("");

    // 6. 가로 넘침 0
    await expectNoHorizontalOverflow(page, "1440px 3단 스티키 작업공간");
  });
});
