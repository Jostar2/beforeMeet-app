import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow, expectTestModeBanner, openFold } from "./helpers";

const SOURCE_NAME = "출시-논의.md";
const SOURCE = [
  "이번 출시 범위와 결제 실패 처리 우선순위를 함께 검토한다.",
  "결제사 응답은 최대 10초 기다리며, 같은 키로 중복 결제를 막는다.",
  "디자인과 개발이 대기 화면의 안내와 재시도 정책을 맞춰야 한다.",
].join("\n");
const sourceInput = (page: Page) => page.locator('input[type="file"][aria-label="회의 준비 자료"]');
const resultPanel = (page: Page) => page.locator('[aria-label="자료에서 만든 회의 초안"]');
const file = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });

async function generate(page: Page, again = false) {
  await page.getByRole("button", { name: again ? "변경한 자료로 다시 만들기" : "자료로 초안 만들기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "이 자료로 초안을 만들까요?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "확인하고 초안 만들기", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(resultPanel(page)).toBeVisible();
}

test("자료·메모·논의 범위가 바뀌면 이전 초안 적용을 막고 새 초안으로 복구한다", async ({ page }) => {
  await page.goto("/new");
  await expectTestModeBanner(page);
  await expect(page.getByRole("button", { name: "파일 선택", exact: true })).toBeEnabled();
  await sourceInput(page).setInputFiles(file(SOURCE_NAME, SOURCE));
  await openFold(page, "추가로 알려줄 내용");
  await page.locator("#draft-instruction").fill("출시 범위에 집중해 주세요.");
  await page.getByRole("button", { name: "자료로 초안 만들기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "이 자료로 초안을 만들까요?" });
  await expect(dialog).toContainText("출시 범위에 집중해 주세요.");
  await dialog.getByRole("button", { name: "확인하고 초안 만들기", exact: true }).click();
  await expect(dialog).toBeHidden();
  const apply = resultPanel(page).getByRole("button", { name: "이 초안으로 작성", exact: true });
  await expect(apply).toBeEnabled();

  await page.locator("#draft-instruction").fill("재시도 정책만 다뤄 주세요.");
  await expect(resultPanel(page)).toContainText("자료가 바뀌어 이전 초안입니다");
  await expect(apply).toBeDisabled();
  await page.locator("#draft-instruction").fill("출시 범위에 집중해 주세요.");
  await expect(apply).toBeEnabled();
  await openFold(page, "텍스트 붙여넣기");
  await page.locator("#draft-paste").fill("추가 메모: 출시 일정을 먼저 정해야 한다.");
  await expect(apply).toBeDisabled();
  await page.locator("#draft-paste").fill("");
  await expect(apply).toBeEnabled();

  await page.getByRole("button", { name: `${SOURCE_NAME} 제외`, exact: true }).click();
  const replacement = SOURCE.replace("이번 출시", "다음 출시");
  await sourceInput(page).setInputFiles(file(SOURCE_NAME, replacement));
  await expect(apply).toBeDisabled();
  await resultPanel(page).locator("summary").first().click();
  await expect(resultPanel(page).locator("blockquote").first()).toContainText("이번 출시");
  await page.setViewportSize({ width: 320, height: 900 });
  await expectNoAxeViolations(page, "바뀐 자료의 이전 초안");
  await expectNoHorizontalOverflow(page, "바뀐 자료의 이전 초안");
  await generate(page, true);
  await expect(resultPanel(page)).not.toContainText("자료가 바뀌어 이전 초안입니다");
  await expect(apply).toBeEnabled();
  await expect(resultPanel(page).locator("blockquote").first()).toContainText("다음 출시");
});

test("자료 설정 확인 실패를 다시 시도해도 메모와 수동 작성은 유지된다", async ({ page }) => {
  let failComposer = true;
  await page.route("**/api/settings", async route => {
    // 초기 권한·테스트 모드 조회는 통과시키고, 자료 패널이 연 뒤의 조회만 실패시킨다.
    if (failComposer && await page.locator("#draft-panel-title").count()) {
      await route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "internal", message: "검증용 설정 연결 실패" } }) });
    } else await route.continue();
  });
  await page.goto("/new");
  await expectTestModeBanner(page);
  await expect(page.getByText("자료 설정을 확인하지 못했습니다", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "파일 선택", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();
  await page.locator("#title").fill("설정 재시도 후에도 유지할 제목");
  await page.getByRole("button", { name: "자료 추가하기", exact: true }).click();
  await openFold(page, "텍스트 붙여넣기");
  await page.locator("#draft-paste").fill(SOURCE);
  await openFold(page, "추가로 알려줄 내용");
  await page.locator("#draft-instruction").fill("입력한 논의 범위");
  await page.setViewportSize({ width: 320, height: 900 });
  await expectNoAxeViolations(page, "자료 설정 오류와 재시도");
  await expectNoHorizontalOverflow(page, "자료 설정 오류와 재시도");
  failComposer = false;
  await page.getByRole("button", { name: "다시 확인", exact: true }).click();
  await expect(page.getByRole("button", { name: "파일 선택", exact: true })).toBeEnabled();
  await expect(page.getByText("자료 설정을 확인하지 못했습니다", { exact: true })).toBeHidden();
  await expect(page.locator("#title")).toHaveValue("설정 재시도 후에도 유지할 제목");
  await expect(page.locator("#draft-paste")).toHaveValue(SOURCE);
  await expect(page.locator("#draft-instruction")).toHaveValue("입력한 논의 범위");
  await expect(page.getByRole("button", { name: "자료로 초안 만들기", exact: true })).toBeEnabled();
});

test("중복 파일은 남은 자리를 차지하지 않고 메모 포함 한도를 넘으면 실행 전에 안내한다", async ({ page }) => {
  let estimateRequests = 0;
  page.on("request", request => {
    if (request.url().endsWith("/api/meeting-draft") && request.method() === "POST" && request.postDataJSON()?.action === "estimate") estimateRequests++;
  });
  await page.goto("/new");
  await expectTestModeBanner(page);
  await expect(page.getByRole("button", { name: "파일 선택", exact: true })).toBeEnabled();
  const initial = Array.from({ length: 19 }, (_, i) => file(`자료-${i}.md`, `자료 ${i}: ${SOURCE}`));
  await sourceInput(page).setInputFiles(initial);
  await expect(page.getByRole("list", { name: "선택한 자료" }).getByRole("listitem")).toHaveCount(19);
  await sourceInput(page).setInputFiles([file("중복.md", `자료 0: ${SOURCE}`), file("마지막-자료.md", `마지막 자료: ${SOURCE}`)]);
  const sources = page.getByRole("list", { name: "선택한 자료" });
  await expect(sources.getByRole("listitem")).toHaveCount(20);
  await expect(sources).toContainText("마지막-자료.md");
  await expect(page.locator("#draft-source-count")).toContainText("자료 20/20개");
  await openFold(page, "텍스트 붙여넣기");
  await page.locator("#draft-paste").fill("메모도 남겨 두어야 한다.");
  const makeDraft = page.getByRole("button", { name: "자료로 초안 만들기", exact: true });
  await expect(makeDraft).toBeDisabled();
  await expect(page.getByText("자료 수를 줄여 주세요", { exact: true })).toBeVisible();
  await expect(page.locator("#draft-source-count")).toContainText("자료 21/20개");
  expect(estimateRequests).toBe(0);
  await page.getByRole("button", { name: "자료-0.md 제외", exact: true }).click();
  await expect(makeDraft).toBeEnabled();
  await expect(page.getByText("자료 수를 줄여 주세요", { exact: true })).toBeHidden();
  await expect(page.locator("#draft-paste")).toHaveValue("메모도 남겨 두어야 한다.");
  await makeDraft.click();
  const dialog = page.getByRole("dialog", { name: "이 자료로 초안을 만들까요?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("붙여넣은 메모.txt");
  await expect(dialog.locator("li")).toHaveCount(20);
  await dialog.getByRole("button", { name: "취소", exact: true }).click();
});
