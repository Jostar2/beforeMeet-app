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

async function readStoredRecord(page: Page): Promise<unknown> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const opening = indexedDB.open("beforemeet-projects", 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result; const transaction = database.transaction("projects", "readonly");
      const request = transaction.objectStore("projects").get("active");
      transaction.oncomplete = () => { database.close(); resolve(request.result); };
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    };
  }));
}

async function writeStoredRecord(page: Page, record: unknown) {
  await page.evaluate((value) => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open("beforemeet-projects", 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result; const transaction = database.transaction("projects", "readwrite");
      transaction.objectStore("projects").put(value, "active");
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    };
  }), record);
}

const incompatibleRecord = { schemaVersion: 999, id: "recover-this-record", retainedText: "지워지기 전에 원본 그대로 보관할 기록", revision: 7 };

async function downloadRecoveryRecord(page: Page) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "원본 기록 다운로드", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^beforeMeet-recovery-.*\.json$/);
  return JSON.parse(await readFile((await download.path())!, "utf8"));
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
    await expect(page.getByRole("status")).toContainText("새 버전을 만들지 않았습니다");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("a stale browser tab cannot overwrite a new saved question", async ({ page, context }) => {
  await openApp(page); await importFile(page); await createNote(page);
  const other = await context.newPage(); await openApp(other);
  await other.getByRole("navigation", { name: "작업 단계" }).getByRole("button", { name: /맥락 검토/ }).click();
  await page.getByRole("textbox", { name: "결정할 질문", exact: true }).fill("먼저 저장된 질문");
  await page.getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("질문을 저장했습니다");
  await other.getByRole("textbox", { name: "결정할 질문", exact: true }).fill("  오래된 탭의 질문\n");
  await other.getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect(other.getByRole("main").getByRole("alert")).toContainText("다른 탭에서 작업이 변경되었습니다");
  await expect(other.getByRole("textbox", { name: "결정할 질문", exact: true })).toHaveValue("  오래된 탭의 질문\n");
  await other.getByRole("button", { name: "저장된 내용 불러오기" }).click();
  await expect(other.getByRole("status")).toContainText("저장된 작업을 다시 불러왔습니다");
  await other.getByRole("navigation", { name: "작업 단계" }).getByRole("button", { name: /맥락 검토/ }).click();
  await expect(other.getByRole("textbox", { name: "결정할 질문", exact: true })).toHaveValue("먼저 저장된 질문");
});

test("question normalization follows successful saves without clearing unrelated drafts", async ({ page }) => {
  await openApp(page); await importFile(page); await createNote(page);
  const question = page.getByRole("textbox", { name: "결정할 질문", exact: true });
  await question.fill("저장 전 작성 중인 질문");
  await page.getByRole("button", { name: "내용 확인", exact: true }).click();
  await expect(page.getByRole("button", { name: "확인 취소", exact: true })).toBeEnabled();
  await expect(question).toHaveValue("저장 전 작성 중인 질문");
  await question.fill("  첫 화면에 읽기 범위 안내를 넣을까요?\n\n");
  await page.getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect(question).toHaveValue("첫 화면에 읽기 범위 안내를 넣을까요?");
  await expect(page.getByRole("button", { name: "현재 검토본 확정", exact: true })).toBeEnabled();
  const saved = await readStoredRecord(page);
  await question.fill("\n첫 화면에 읽기 범위 안내를 넣을까요?  ");
  await page.getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect(question).toHaveValue("첫 화면에 읽기 범위 안내를 넣을까요?");
  await expect(page.getByRole("status")).toContainText("변경된 내용이 없습니다");
  expect(await readStoredRecord(page)).toEqual(saved);
  await page.getByRole("button", { name: "현재 검토본 확정", exact: true }).click();
  await expect(page.getByRole("heading", { name: "함께 볼 맥락이 준비되었습니다." })).toBeVisible();
});

test("blank evidence is explained before submit and input failures do not claim storage failure", async ({ page }) => {
  await openApp(page); await importFile(page, "# 원문\n\n   \n내용이 있는 마지막 줄");
  await page.getByLabel("시작 줄", { exact: true }).fill("2");
  await page.getByLabel("끝 줄", { exact: true }).fill("3");
  await page.getByLabel("맥락 내용", { exact: true }).fill("입력한 문장은 유지되어야 합니다.");
  await expect(page.getByText("선택한 구간에는 공백만 있습니다. 내용이 있는 원문 구간을 선택해 주세요.")).toBeVisible();
  await expect(page.getByRole("button", { name: "맥락 남기기", exact: true })).toBeDisabled();
  await page.getByLabel("끝 줄", { exact: true }).fill("4");
  await expect(page.getByRole("button", { name: "맥락 남기기", exact: true })).toBeEnabled();
  const saved = await readStoredRecord(page);
  await page.getByLabel("자료 파일 선택", { exact: true }).setInputFiles(Array.from({ length: 201 }, (_, index) => ({ ...fixture("한 줄"), name: `한도-${index}.txt` })));
  await expect(page.getByRole("main").getByRole("alert")).toContainText("입력 내용을 확인해 주세요");
  await expect(page.getByText("변경 내용을 저장하지 못함", { exact: true })).toHaveCount(0);
  await expect(page.getByText("이 브라우저에 저장", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "맥락 내용", exact: true })).toHaveValue("입력한 문장은 유지되어야 합니다.");
  expect(await readStoredRecord(page)).toEqual(saved);
});

test("incompatible saved records are downloaded intact before an explicit reset", async ({ page }) => {
  await openApp(page); await importFile(page);
  await writeStoredRecord(page, incompatibleRecord); await page.reload();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("저장된 작업을 불러오지 못했습니다");
  const reset = page.getByRole("button", { name: "기존 기록 지우고 새 작업 시작", exact: true });
  const confirmation = page.getByRole("checkbox", { name: /원본 파일을 보관했으며/ });
  await expect(reset).toBeDisabled(); await expect(confirmation).toBeDisabled();
  expect(await readStoredRecord(page)).toEqual(incompatibleRecord);
  expect(await downloadRecoveryRecord(page)).toEqual(incompatibleRecord);
  await expect(reset).toBeDisabled();
  await confirmation.check(); await reset.click();
  await expect(page.getByRole("heading", { name: /흩어진 작업을/ })).toBeVisible();
  expect(await readStoredRecord(page)).toBeUndefined();
  await importFile(page);
  await page.reload();
  await expect(page.getByRole("button", { name: /검토.md/ })).toBeVisible();
});

test("recovery refuses to delete a record another tab replaced after the snapshot", async ({ page, context }) => {
  await openApp(page); await importFile(page); const validRecord = await readStoredRecord(page);
  await writeStoredRecord(page, incompatibleRecord); await page.reload();
  await expect(page.getByRole("heading", { name: "원본을 보관한 뒤, 새로 시작할 수 있습니다." })).toBeVisible();
  await downloadRecoveryRecord(page);
  await page.getByRole("checkbox", { name: /원본 파일을 보관했으며/ }).check();
  const other = await context.newPage(); await other.goto("/");
  await writeStoredRecord(other, validRecord);
  await page.getByRole("button", { name: "기존 기록 지우고 새 작업 시작", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("다른 탭에서 작업이 변경되었습니다");
  expect(await readStoredRecord(page)).toEqual(validRecord);
  await expect(page.getByRole("button", { name: "기존 기록 지우고 새 작업 시작", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "저장된 내용 불러오기", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("저장된 작업을 다시 불러왔습니다");
  await expect(page.getByRole("button", { name: /검토.md/ })).toBeVisible();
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
