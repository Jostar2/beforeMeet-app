// 기본 화면 수치뿐 아니라 변형·열린 레이어의 실제 외관과 조작 경계를 검증한다.
// 새 기준 이미지는 실제 화면을 비교·검토한 뒤 채택한다. 이 테스트는 실제 회의에 쓰지 않는다.
import fs from "node:fs";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

const WIDTHS = [320, 1280] as const;
const CLOCK = new Date("2026-11-16T03:00:00.000Z");

async function openCatalog(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/design-system");
  await expect(page.getByRole("heading", { level: 1, name: "디자인 시스템", exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

/** 문서 폭뿐 아니라 실제 팝업의 4면과 내부 가로 넘침을 검사한다. */
async function expectFitsViewport(element: Locator, label: string) {
  await expect(element, label).toBeVisible();
  await expect.poll(async () => element.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return box.left >= 11 && box.top >= 11 && box.right <= document.documentElement.clientWidth - 11 && box.bottom <= window.innerHeight - 11
      && node.scrollWidth <= node.clientWidth + 1;
  }), { message: `${label}: 네 면에 최소 12px 여백을 두고 내용이 화면 폭 안에 있어야 합니다` }).toBe(true);
}

/** danger 등의 변형에 한쪽 굵은 강조선을 덧붙이면 여기서 실패한다. */
async function expectNeutralPerimeter(element: Locator, label: string) {
  const border = await element.evaluate((node) => {
    const css = getComputedStyle(node);
    const colors = [css.borderTopColor, css.borderRightColor, css.borderBottomColor, css.borderLeftColor];
    const channels = colors[0].match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
    return {
      widths: [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth],
      styles: [css.borderTopStyle, css.borderRightStyle, css.borderBottomStyle, css.borderLeftStyle],
      colors,
      // 중립 회색의 약한 색조는 허용하되 코랄/위험색으로 둘레를 강조하지 않는다.
      channelSpread: channels.length === 3 ? Math.max(...channels) - Math.min(...channels) : Infinity,
    };
  });
  expect(border.widths, `${label}: 위·오른쪽·아래·왼쪽 테두리`).toEqual(["1px", "1px", "1px", "1px"]);
  expect(border.styles, `${label}: 네 면의 선 형태`).toEqual(["solid", "solid", "solid", "solid"]);
  expect(new Set(border.colors).size, `${label}: 한쪽만 다른 강조색 금지`).toBe(1);
  expect(border.channelSpread, `${label}: 중립색 외곽선`).toBeLessThanOrEqual(24);
}

/**
 * 테두리 없는 카드(E4 5차, ui-rules 14절): 네 면 모두 선이 없고(한쪽 강조선도 없음) 그림자도 없으며,
 * 경계는 흰 면과 페이지 바탕의 명도 차로 유지한다(카드 면 ≠ 바탕).
 */
async function expectFlatSurface(element: Locator, label: string) {
  const surface = await element.evaluate((node) => {
    const css = getComputedStyle(node);
    const page = getComputedStyle(document.body).backgroundColor;
    return {
      widths: [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth],
      shadow: css.boxShadow,
      background: css.backgroundColor,
      page,
      white: css.backgroundColor === "rgb(255, 255, 255)",
    };
  });
  expect(surface.widths, `${label}: 위·오른쪽·아래·왼쪽 테두리 없음(한쪽 강조선도 없음)`).toEqual(["0px", "0px", "0px", "0px"]);
  expect(surface.shadow, `${label}: 그림자 없음`).toBe("none");
  expect(surface.white, `${label}: 흰 면`).toBe(true);
  // 값이 다르기만 하면 통과한다. 실제로는 흰 면(#ffffff)과 종이 바탕(#f7f6f1)의 명도 대비 1.08(토스·애플의 카드/바탕과 같은 범위, 검토 A-4).
  expect(surface.background, `${label}: 바탕과 다른 면으로 경계를 유지`).not.toBe(surface.page);
}

async function appearance(element: Locator) {
  return element.evaluate((node) => {
    const css = getComputedStyle(node);
    return { color: css.color, background: css.backgroundColor, weight: css.fontWeight, border: css.borderColor };
  });
}

async function screenshot(page: Page, name: string, info: TestInfo) {
  const file = `${name}.png`;
  if (process.env.CI && !fs.existsSync(info.snapshotPath(file))) return;
  await expect(page).toHaveScreenshot(file, { animations: "disabled", caret: "hide", fullPage: false });
}

test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(CLOCK); });

test("확인·위험 대화상자의 둘레는 균일하고 좁고 낮은 화면에서도 취소·확인이 보인다", async ({ page }, info) => {
  for (const width of WIDTHS) {
    await openCatalog(page, width);
    for (const variant of [
      { name: "confirm", trigger: "대화상자 열기", title: "확인 대화상자 예시" },
      { name: "danger", trigger: "위험 동작 예시", title: "삭제 확인 예시" },
    ]) {
      await page.setViewportSize({ width, height: 900 });
      const opener = page.getByRole("button", { name: variant.trigger, exact: true });
      await opener.click();
      const dialog = page.getByRole("dialog", { name: variant.title, exact: true });
      await expectFitsViewport(dialog, `${variant.name} ${width}×900`);
      await expectNeutralPerimeter(dialog, `${variant.name} ${width}px`);
      const cancel = dialog.getByRole("button", { name: "취소", exact: true });
      const confirm = dialog.getByRole("button", { name: "예시 확인", exact: true });
      if (variant.name === "danger") await expect(cancel).toBeFocused();

      await page.setViewportSize({ width, height: 600 });
      await expectFitsViewport(dialog, `${variant.name} ${width}×600`);
      await expect(cancel, "본문이 길어도 취소를 찾을 수 있어야 합니다").toBeInViewport({ ratio: 1 });
      await expect(confirm, "본문이 길어도 확인을 찾을 수 있어야 합니다").toBeInViewport({ ratio: 1 });
      await screenshot(page, `dialog-${variant.name}-${width}-600`, info);
      const calendarButton = variant.name === "confirm" ? dialog.getByRole("button", { name: "대화상자 날짜 예시 달력 열기", exact: true }) : null;
      if (calendarButton) await calendarButton.focus();
      await page.setViewportSize({ width, height: 440 });
      await expectFitsViewport(dialog, `${variant.name} ${width}×440`);
      await expect(cancel, "높이가 440px이어도 취소가 화면 안에 남아야 합니다").toBeInViewport({ ratio: 1 });
      await expect(confirm, "높이가 440px이어도 확인이 화면 안에 남아야 합니다").toBeInViewport({ ratio: 1 });
      if (calendarButton) {
        await expect(calendarButton).toBeFocused();
        await expect.poll(async () => calendarButton.evaluate((node) => {
          const box = node.getBoundingClientRect();
          const body = node.closest("dialog")!.firstElementChild!.getBoundingClientRect();
          return box.top >= body.top && box.bottom <= body.bottom;
        }), { message: "화면을 줄여도 현재 입력의 포커스가 고정 하단에 가려지지 않습니다" }).toBe(true);
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
    }
  }
});

test("선택 목록은 선택값과 탐색 위치를 구별하고 포인터 열기에 키보드 강조선을 붙이지 않는다", async ({ page }, info) => {
  for (const width of WIDTHS) {
    await openCatalog(page, width);
    const trigger = page.getByRole("combobox", { name: "선택 목록 예시", exact: true });
    await trigger.click();
    const list = page.getByRole("listbox", { name: "선택 목록 예시", exact: true });
    await expectFitsViewport(list, `선택 목록 ${width}×900`);
    await page.setViewportSize({ width, height: 600 });
    await trigger.scrollIntoViewIfNeeded();
    await expectFitsViewport(list, `선택 목록 ${width}×600`);
    const pointerBorder = await trigger.evaluate((node) => {
      const css = getComputedStyle(node);
      return { widths: [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth], outline: css.outlineStyle, outlineWidth: parseFloat(css.outlineWidth), shadow: css.boxShadow };
    });
    expect(pointerBorder.widths).toEqual(["1px", "1px", "1px", "1px"]);
    expect(pointerBorder.outline === "none" || pointerBorder.outlineWidth === 0, "포인터로 여는 것만으로 두꺼운 focus outline을 붙이지 않습니다").toBe(true);
    expect(pointerBorder.shadow, "포인터 열린 상태에 2px 이상의 사방 focus ring을 겹치지 않습니다").not.toMatch(/0px 0px 0px [2-9]\d*(?:\.\d+)?px/);

    const selected = list.getByRole("option", { name: "초안 검토", exact: true });
    const hovered = list.getByRole("option", { name: "각자 준비", exact: true });
    await hovered.hover();
    await expect(selected).toHaveAttribute("aria-selected", "true");
    await expect(hovered).toHaveAttribute("aria-selected", "false");
    expect(await appearance(selected), "선택한 값과 마우스로 가리킨 항목은 구별됩니다").not.toEqual(await appearance(hovered));
    await expect(trigger).toHaveText("초안 검토");
    await screenshot(page, `select-pointer-${width}-600`, info);

    await trigger.press("ArrowDown");
    const keyboardActive = list.getByRole("option", { name: "입장 비교", exact: true });
    await expect(keyboardActive).toHaveAttribute("id", (await trigger.getAttribute("aria-activedescendant"))!);
    expect(await appearance(selected), "선택한 값과 키보드 탐색 위치도 구별됩니다").not.toEqual(await appearance(keyboardActive));
    await expect(trigger).toBeFocused();
    const keyboardOutline = await trigger.evaluate((node) => { const css = getComputedStyle(node); return { visible: node.matches(":focus-visible"), style: css.outlineStyle, width: parseFloat(css.outlineWidth) }; });
    expect(keyboardOutline.visible).toBe(true);
    expect(keyboardOutline.style).not.toBe("none");
    expect(keyboardOutline.width).toBeGreaterThanOrEqual(1);
    expect(keyboardOutline.width).toBeLessThanOrEqual(2);
    await screenshot(page, `select-keyboard-${width}-600`, info);
    await trigger.press("Escape");
    await expect(list).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveText("초안 검토");

    await trigger.click();
    await expect(list).toBeVisible();
    await page.mouse.click(4, 4); // 문서 모서리: 선택값을 고르지 않고 목록 바깥을 누른다.
    await expect(list).toBeHidden();
    await expect(trigger).toHaveText("초안 검토");
  }
});

test("모달 안 선택 목록·달력은 화면 안에 남고 Escape가 가장 위 레이어만 닫는다", async ({ page }, info) => {
  for (const width of WIDTHS) {
    await openCatalog(page, width);
    const opener = page.getByRole("button", { name: "대화상자 열기", exact: true });
    await opener.click();
    const outer = page.getByRole("dialog", { name: "확인 대화상자 예시", exact: true });
    const select = outer.getByRole("combobox", { name: "대화상자 선택 예시", exact: true });
    await select.click();
    const list = outer.getByRole("listbox", { name: "대화상자 선택 예시", exact: true });
    await expectFitsViewport(list, `모달 속 선택 ${width}×900`);
    await page.setViewportSize({ width, height: 600 });
    await expectFitsViewport(outer, `선택을 연 부모 모달 ${width}×600`);
    await expectFitsViewport(list, `모달 속 선택 ${width}×600`);
    await screenshot(page, `nested-select-${width}-600`, info);
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await expect(outer).toBeVisible();
    await expect(select).toBeFocused();

    await page.setViewportSize({ width, height: 900 });
    const calendarButton = outer.getByRole("button", { name: "대화상자 날짜 예시 달력 열기", exact: true });
    await calendarButton.click();
    const calendar = outer.getByRole("dialog", { name: "대화상자 날짜 예시 날짜 선택", exact: true });
    await expectFitsViewport(calendar, `모달 속 달력 ${width}×900`);
    await page.setViewportSize({ width, height: 600 });
    await expectFitsViewport(outer, `달력을 연 부모 모달 ${width}×600`);
    await expectFitsViewport(calendar, `모달 속 달력 ${width}×600`);
    await expect(calendar.getByRole("button", { name: "적용", exact: true })).toBeInViewport({ ratio: 1 });
    await screenshot(page, `nested-calendar-${width}-600`, info);
    await page.keyboard.press("Escape");
    await expect(calendar).toBeHidden();
    await expect(outer).toBeVisible();
    await expect(calendarButton).toBeFocused();
    await expect(outer.getByRole("textbox", { name: "대화상자 날짜 예시", exact: false })).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(outer).toBeHidden();
    await expect(opener).toBeFocused();
  }
});

test("긴 도움말은 320px 안에서 줄바꿈하고 마우스·키보드로 닫을 수 있다", async ({ page }, info) => {
  for (const width of WIDTHS) {
    await openCatalog(page, width);
    const trigger = page.getByRole("button", { name: "긴 도움말 예시", exact: true });
    await trigger.hover();
    const tooltip = page.getByRole("tooltip");
    await expectFitsViewport(tooltip, `긴 도움말 ${width}×900`);
    await page.mouse.move(4, 4);
    await expect(tooltip).toBeHidden();
    await page.setViewportSize({ width, height: 600 });
    await trigger.hover();
    await expectFitsViewport(tooltip, `긴 도움말 ${width}×600`);
    const geometry = await tooltip.evaluate((node) => {
      const css = getComputedStyle(node);
      return { width: node.getBoundingClientRect().width, contentHeight: node.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom), lineHeight: parseFloat(css.lineHeight), length: node.textContent?.length ?? 0 };
    });
    expect(geometry.length, "짧은 툴팁만으로 폭 문제를 숨기지 않습니다").toBeGreaterThanOrEqual(120);
    expect(geometry.width, "공통 Layer의 inline max-width가 tooltip 폭 제한을 덮으면 안 됩니다").toBeLessThanOrEqual(Math.min(320, width - 24) + 1);
    expect(geometry.contentHeight, "긴 설명은 실제 여러 줄로 읽을 수 있어야 합니다").toBeGreaterThanOrEqual(geometry.lineHeight * 2 - 1);
    await screenshot(page, `tooltip-long-${width}-600`, info);
    await page.mouse.move(4, 4);
    await expect(tooltip).toBeHidden();
    await trigger.focus();
    await expect(tooltip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await expect(trigger).toBeFocused();
  }
});

test("복구 카드는 장식선 없이 경계를 유지하고 긴 알림의 복구·닫기 동작은 겹치지 않는다", async ({ page }, info) => {
  for (const width of WIDTHS) {
    await openCatalog(page, width);
    await page.setViewportSize({ width, height: 600 });
    const card = page.locator("#ds-alert-card");
    await card.scrollIntoViewIfNeeded();
    await expectFitsViewport(card, `복구 안내 카드 ${width}px`);
    await expectFlatSurface(card, `복구 안내 카드 ${width}px`);
    await screenshot(page, `recovery-card-${width}-600`, info);

    const close = page.getByRole("button", { name: "알림 닫기", exact: true });
    const notice = close.locator("..");
    const action = notice.getByRole("button", { name: "복구 행동 예시", exact: true });
    await notice.scrollIntoViewIfNeeded();
    await expectFitsViewport(notice, `복구·닫기 알림 ${width}px`);
    await expect(action).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
    const actionBox = (await action.boundingBox())!;
    const closeBox = (await close.boundingBox())!;
    expect(actionBox.x + actionBox.width <= closeBox.x + 1
      || closeBox.x + closeBox.width <= actionBox.x + 1
      || actionBox.y + actionBox.height <= closeBox.y + 1
      || closeBox.y + closeBox.height <= actionBox.y + 1,
    "본문과 함께 배치한 복구·닫기 버튼은 서로 겹치지 않아야 합니다").toBe(true);
    await screenshot(page, `recovery-alert-${width}-600`, info);
    await action.click();
    await expect(page.getByRole("status").filter({ hasText: "복구 행동의 배치 예시입니다. 실제 요청은 보내지 않았습니다." })).toBeVisible();
    await expect(notice).toBeVisible();
    await close.click();
    await expect(close).toBeHidden();
    await expect(page.getByRole("button", { name: "알림 예시 다시 보기", exact: true })).toBeVisible();
  }
});
