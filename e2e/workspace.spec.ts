import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile, mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const original = "# 온보딩 개선 검토\n신규 사용자는 자료를 처음 가져오는 단계에서 주로 멈췄다.\n첫 화면에서 지원 형식과 읽힌 범위를 안내한다.\n다음 주에 사용자 5명과 흐름을 검증한다.";
const changed = original.replace("5명", "8명");
const fixture = (content = original) => ({ name: "검토.md", mimeType: "text/markdown", buffer: Buffer.from(content) });

async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "파일 가져오기", exact: true })).toBeEnabled();
}
async function importFile(page: Page, content = original) {
  await page.getByLabel("자료 파일 선택", { exact: true }).setInputFiles(fixture(content));
  await expect(page.getByRole("region", { name: "검토.md 줄 번호 원문" })).toBeVisible();
  await expect(page.getByText("전체 4줄 중 4줄 읽음")).toBeVisible();
}
async function createNote(page: Page) {
  await page.getByLabel("시작 줄", { exact: true }).fill("2");
  await page.getByLabel("끝 줄", { exact: true }).fill("3");
  await page.getByLabel("맥락 내용", { exact: true }).fill("첫 자료 가져오기에서 읽힌 범위를 안내해야 한다.");
  await page.getByRole("button", { name: "맥락 남기기", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("맥락을 저장했습니다");
  await page.getByRole("navigation", { name: "작업 단계" }).getByRole("button", { name: /맥락 검토/ }).click();
  await expect(page.getByText("첫 자료 가져오기에서 읽힌 범위를 안내해야 한다.", { exact: true })).toBeVisible();
}
async function approve(page: Page) {
  await page.getByRole("button", { name: "내용 확인", exact: true }).click();
  await page.getByRole("textbox", { name: "결정할 질문", exact: true }).fill("첫 화면에 읽기 범위 안내를 넣을까요?");
  await page.getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect(page.getByRole("button", { name: "현재 검토본 확정", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "현재 검토본 확정", exact: true }).click();
  await expect(page.getByRole("heading", { name: "함께 볼 맥락이 준비되었습니다." })).toBeVisible();
}

test("real file → evidence → human review → export → reload → changed source", async ({ page }) => {
  const outgoing: string[] = [];
  page.on("request", (request) => { if (["POST", "PUT", "PATCH"].includes(request.method())) outgoing.push(request.url()); });
  await openApp(page); await importFile(page); await createNote(page);
  await expect(page.getByRole("button", { name: "현재 검토본 확정", exact: true })).toBeDisabled();
  await approve(page);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Markdown 다운로드", exact: true }).click();
  const download = await downloadPromise;
  const text = await readFile((await download.path())!, "utf8");
  expect(text).toContain("신규 사용자는 자료를 처음 가져오는 단계에서 주로 멈췄다.");
  expect(text).toContain("SHA-256:");
  expect(text).toContain("첫 화면에 읽기 범위 안내를 넣을까요?");
  await page.reload();
  await page.getByRole("navigation", { name: "작업 단계" }).getByRole("button", { name: "검토본", exact: true }).click();
  await expect(page.getByRole("heading", { name: "함께 볼 맥락이 준비되었습니다." })).toBeVisible();
  await page.getByRole("navigation", { name: "작업 단계" }).getByRole("button", { name: /^자료/ }).click();
  await importFile(page, changed);
  await page.getByRole("navigation", { name: "작업 단계" }).getByRole("button", { name: /맥락 검토/ }).click();
  await expect(page.getByText("다시 검토", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "내용 확인", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: /검토.md · 버전 1 · 2–3행/ }).click();
  await expect(page.getByText("이전 버전의 원문입니다. 인용한 당시의 내용을 보여드립니다.")).toBeVisible();
  await expect(page.getByLabel("원문 버전")).toContainText("버전 2 · 현재");
  expect(outgoing, "M1 user source data never posts to a server").toEqual([]);
});

test("folder paths, unsupported files, sensitive paths, and same-file no-op", async ({ page }) => {
  const directory = await mkdtemp(join(tmpdir(), "beforemeet-fixture-"));
  try {
    await mkdir(join(directory, "notes")); await mkdir(join(directory, ".env"));
    await writeFile(join(directory, "notes", "검토.md"), original);
    await writeFile(join(directory, "scan.pdf"), "this is deliberately unsupported");
    await writeFile(join(directory, ".env", "secret.txt"), "DO_NOT_READ_THIS_FIXTURE");
    await openApp(page);
    await page.getByLabel("작업 폴더 선택", { exact: true }).setInputFiles(directory);
    await expect(page.getByText("새 자료 1 · 새 버전 0 · 동일한 자료 0 · 제외·실패 2")).toBeVisible();
    await expect(page.getByRole("region", { name: /notes\/검토.md 줄 번호 원문/ })).toBeVisible();
    await expect(page.getByText("DO_NOT_READ_THIS_FIXTURE")).toHaveCount(0);
    await page.getByLabel("작업 폴더 선택", { exact: true }).setInputFiles(directory);
    await expect(page.getByText("새 자료 0 · 새 버전 0 · 동일한 자료 1 · 제외·실패 2")).toBeVisible();
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("a stale browser tab cannot overwrite a new saved question", async ({ page, context }) => {
  await openApp(page); await importFile(page); await createNote(page);
  const other = await context.newPage(); await openApp(other);
  await other.getByRole("navigation", { name: "작업 단계" }).getByRole("button", { name: /맥락 검토/ }).click();
  await page.getByRole("textbox", { name: "결정할 질문", exact: true }).fill("먼저 저장된 질문");
  await page.getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("질문을 저장했습니다");
  await other.getByRole("textbox", { name: "결정할 질문", exact: true }).fill("오래된 탭의 질문");
  await other.getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect(other.getByRole("main").getByRole("alert")).toContainText("다른 탭에서 작업이 변경되었습니다");
  await other.getByRole("button", { name: "저장된 내용 불러오기" }).click();
  await expect(other.getByRole("status")).toContainText("저장된 작업을 다시 불러왔습니다");
  await other.getByRole("navigation", { name: "작업 단계" }).getByRole("button", { name: /맥락 검토/ }).click();
  await expect(other.getByRole("textbox", { name: "결정할 질문", exact: true })).toHaveValue("먼저 저장된 질문");
});

test("mobile real input, accessible controls, and deletion", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await openApp(page);
  await expect(page.getByRole("heading", { name: /흩어진 작업을/ })).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "대화 붙여넣기", exact: true }).click();
  await page.getByLabel("대화 원문").fill("나: 먼저 확인할 자료는 무엇일까?\nAI: 지원 범위가 적힌 기획 문서를 확인해 보세요.");
  await page.getByRole("button", { name: "텍스트 자료로 가져오기" }).click();
  await expect(page.getByText("전체 2줄 중 2줄 읽음")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "이 작업 삭제", exact: true }).click();
  await page.getByRole("button", { name: "작업 삭제", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("이 브라우저에서 작업을 삭제했습니다");
  await page.reload();
  await expect(page.getByRole("heading", { name: /흩어진 작업을/ })).toBeVisible();
});
