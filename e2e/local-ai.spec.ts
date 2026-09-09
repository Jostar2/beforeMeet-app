import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { responseFor, originalText } from "../tests/ai-fixtures";
import type { AiDraftRequest } from "../src/core/ai";

// Explicit transport doubles for UI failure/state tests; real Ollama QA is recorded separately.
async function prepare(page: Page) {
  await page.route("**/api/local-ai", async (route) => {
    if (route.request().method() === "GET") await route.fulfill({ json: { available: true } });
    else await route.fallback();
  });
  await page.goto("/");
  await page.getByLabel("자료 파일 선택", { exact: true }).setInputFiles({ name: "AI 검토.md", mimeType: "text/markdown", buffer: Buffer.from(originalText) });
  await page.getByLabel("시작 줄", { exact: true }).fill("2");
  await page.getByLabel("끝 줄", { exact: true }).fill("4");
  await page.getByRole("button", { name: "선택 구간으로 AI 초안 준비", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("2–4행");
}
const generate = (page: Page) => page.getByRole("button", { name: "이 구간으로 AI 초안 만들기", exact: true }).click();
const apply = (page: Page) => page.getByRole("button", { name: "초안을 맥락 검토에 담기", exact: true });
async function mockResult(page: Page) {
  await page.route("**/api/local-ai", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({ json: await responseFor(route.request().postDataJSON()) });
  });
}

test("AI preview → explicit save → human edit and confirmation → export and restoration", async ({ page }) => {
  await mockResult(page); await prepare(page); await generate(page);
  await expect(page.getByRole("heading", { name: "검토할 초안 2개" })).toBeVisible();
  await page.getByRole("button", { name: "AI 요청 접어두기" }).click();
  const nav = page.getByRole("navigation", { name: "작업 단계" });
  await nav.getByRole("button", { name: /맥락 검토/ }).click();
  await expect(page.getByText("아직 남긴 맥락이 없습니다.")).toBeVisible();
  await page.getByRole("button", { name: "요청 열기" }).click(); await apply(page).click();
  await expect(page.getByRole("button", { name: "내용 확인", exact: true })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "현재 검토본 확정", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "문장 다듬기" }).first().click();
  await page.getByRole("textbox", { name: "맥락 내용", exact: true }).fill("원문은 현재 브라우저의 저장소에 보관합니다.");
  await page.getByRole("button", { name: "수정 저장" }).click();
  await expect(page.getByText(/로컬 AI · qwen3.5:9b · 사람이 편집함/)).toBeVisible();
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "내용 확인", exact: true }).first().click();
    await expect(page.getByRole("button", { name: "확인 취소", exact: true })).toHaveCount(i + 1);
  }
  await page.getByRole("textbox", { name: "결정할 질문", exact: true }).fill("공유를 언제 시작할까요?");
  await page.getByRole("button", { name: "질문 저장" }).click();
  await page.getByRole("button", { name: "현재 검토본 확정", exact: true }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Markdown 다운로드" }).click();
  const downloaded = await downloadPromise;
  const markdown = await readFile((await downloaded.path())!, "utf8");
  expect(markdown).toContain("qwen3.5:9b"); expect(markdown).toContain("local-source-lines-v1");
  expect(markdown).toContain("원문은 브라우저에 저장한다."); expect(markdown).toContain("사람이 편집");
  await page.reload(); await nav.getByRole("button", { name: "검토본", exact: true }).click();
  await expect(page.getByRole("heading", { name: "함께 볼 맥락이 준비되었습니다." })).toBeVisible();
  await expect(page.getByText(/로컬 AI · qwen3.5:9b · 사람이 편집 후 확인/)).toBeVisible();
});

test("a result arriving after a source update remains visible but cannot be saved", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let requested!: () => void;
  const arrival = new Promise<void>((resolve) => { requested = resolve; });
  await page.route("**/api/local-ai", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const result = await responseFor(route.request().postDataJSON()); requested(); await gate;
    await route.fulfill({ json: result });
  });
  await prepare(page); await generate(page); await arrival;
  await page.getByRole("button", { name: "AI 요청 접어두기" }).click();
  await page.getByLabel("자료 파일 선택", { exact: true }).setInputFiles({ name: "AI 검토.md", mimeType: "text/markdown", buffer: Buffer.from(originalText.replace("미정", "보류")) });
  await expect(page.getByLabel("원문 버전")).toContainText("버전 2 · 현재");
  release(); await page.getByRole("button", { name: "요청 열기" }).click();
  await expect(page.getByRole("heading", { name: "검토할 초안 2개" })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("이 결과는 현재 검토에 담을 수 없습니다");
  await expect(apply(page)).toBeDisabled();
});

test("storage failure keeps the generated batch available for an explicit retry", async ({ page }) => {
  await mockResult(page); await prepare(page); await generate(page); await expect(apply(page)).toBeEnabled();
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof original>) {
      IDBObjectStore.prototype.put = original;
      void args;
      throw new DOMException("Test quota failure", "QuotaExceededError");
    };
  });
  await apply(page).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("초안을 저장하지 못했습니다");
  await expect(page.getByRole("heading", { name: "검토할 초안 2개" })).toBeVisible();
  await apply(page).click();
  await expect(page.getByRole("button", { name: "내용 확인", exact: true })).toHaveCount(2);
});

test("unverified output never appears as a draft; the mobile request dialog is accessible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/local-ai", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const result = await responseFor(route.request().postDataJSON());
    await route.fulfill({ json: { ...result, selectionHash: "0".repeat(64) } });
  });
  await prepare(page);
  const scan = await new AxeBuilder({ page }).include("dialog").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(scan.violations).toEqual([]);
  expect(await page.locator("dialog").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await generate(page);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("요청한 원문 구간과 다릅니다");
  await expect(apply(page)).toHaveCount(0);
});

test("a lost response can retrieve the same request without changing its identity", async ({ page }) => {
  const requests: AiDraftRequest[] = [];
  await page.route("**/api/local-ai", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) { await route.abort("aborted"); return; }
    await route.fulfill({ json: await responseFor(requests[0]) });
  });
  await prepare(page); await generate(page);
  await expect(page.getByRole("button", { name: "같은 요청의 결과 다시 확인" })).toBeEnabled();
  await page.getByRole("button", { name: "같은 요청의 결과 다시 확인" }).click();
  await expect(apply(page)).toBeEnabled();
  expect(requests).toHaveLength(2); expect(requests[1]).toEqual(requests[0]);
});
