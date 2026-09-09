import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import type { Project } from "../src/core/model";
import type { AiDraft } from "../src/core/ai";

// M2.1 user-mediated exchange tests. Replies below are test-authored contract
// fixtures, not actual model output. No AI endpoint or model transport is mocked.
const original = "# 함께 검토할 자료\n원문은 현재 브라우저에 저장한다.\n사용자는 읽힌 범위를 확인하고 맥락을 검토한다.\n공유 기능의 도입 시점은 아직 정하지 않았다.";
const sourceName = "공유 검토.md";
const question = "읽힌 범위를 어떻게 안내할까요?";
const draftText = "원문은 현재 브라우저에 저장한다.";
const editedText = "원문과 검토 기록은 현재 브라우저에 보관합니다.";
const sourceLabel = "테스트 사용자가 기록한 서비스";
const fixture = (text = original) => ({ name: sourceName, mimeType: "text/markdown", buffer: Buffer.from(text) });
const panel = (page: Page) => page.getByRole("dialog", { name: "원문은 함께, 답변은 검토하며.", exact: true });
const packInput = (page: Page) => panel(page).getByRole("textbox", { name: "검토팩 전체 내용", exact: true });
const replyInput = (page: Page) => panel(page).getByRole("textbox", { name: "AI 답변", exact: true });
const sourceInput = (page: Page) => panel(page).getByRole("textbox", { name: "사용한 서비스·모델 이름 선택", exact: true });
const applyButton = (page: Page) => panel(page).getByRole("button", { name: "초안을 맥락 검토에 담기", exact: true });
const nav = (page: Page) => page.getByRole("navigation", { name: "작업 단계" });
const testReply = (requestId: string, findings: AiDraft[] = [{ kind: "fact", text: draftText, sourceLine: 2 }]) => JSON.stringify({ contractVersion: 1, requestId, findings });

async function readProject(page: Page): Promise<Project> {
  return page.evaluate(() => new Promise<Project>((resolve, reject) => {
    const opening = indexedDB.open("beforemeet-projects", 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result;
      const transaction = database.transaction("projects", "readonly");
      const request = transaction.objectStore("projects").get("active");
      transaction.oncomplete = () => { database.close(); resolve(request.result); };
      transaction.onabort = transaction.onerror = () => { database.close(); reject(transaction.error); };
    };
  }));
}

async function prepare(page: Page) {
  await page.goto("/");
  await page.getByLabel("자료 파일 선택", { exact: true }).setInputFiles(fixture());
  await expect(page.getByRole("region", { name: `${sourceName} 줄 번호 원문`, exact: true })).toBeVisible();
  await nav(page).getByRole("button", { name: /맥락 검토/ }).click();
  await page.getByRole("textbox", { name: "결정할 질문", exact: true }).fill(question);
  await page.getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect(page.getByRole("button", { name: "질문 저장", exact: true })).toBeDisabled();
  await nav(page).getByRole("button", { name: /^자료/ }).click();
  await page.getByLabel("시작 줄", { exact: true }).fill("2");
  await page.getByLabel("끝 줄", { exact: true }).fill("4");
  await page.getByRole("button", { name: "선택 구간으로 검토팩 준비", exact: true }).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toContainText("2–4행");
  return readPack(page);
}

async function readPack(page: Page) {
  const text = await packInput(page).inputValue();
  const requestId = text.match(/"requestId"\s*:\s*"([0-9a-f-]{36})"/i)?.[1];
  expect(requestId, "the copied pack includes its actual request identity").toBeTruthy();
  return { text, requestId: requestId! };
}

async function previewReply(page: Page, raw: string) {
  await replyInput(page).fill(raw);
  await panel(page).getByRole("button", { name: "답변 검증하기", exact: true }).click();
  await expect(panel(page).getByRole("heading", { name: "검토할 초안 1개", exact: true })).toBeVisible();
  await expect(applyButton(page)).toBeEnabled();
}

test("test-authored reply: real clipboard → restored pack → explicit pending save → human review and export", async ({ page, context }) => {
  const outgoing: string[] = [];
  page.on("request", (request) => { if (["POST", "PUT", "PATCH"].includes(request.method())) outgoing.push(request.url()); });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const prepared = await prepare(page);
  await panel(page).getByRole("button", { name: "검토팩 복사", exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(prepared.text);
  expect(prepared.text).toContain(question);
  expect(prepared.text).toContain(original.split("\n")[1]);
  expect(prepared.text).not.toContain(original.split("\n")[0]);
  await page.reload();
  await page.getByRole("button", { name: "검토팩 열기", exact: true }).click();
  await expect(packInput(page)).toHaveValue(prepared.text);
  await panel(page).getByRole("textbox", { name: "사용한 서비스·모델 이름 선택", exact: true }).fill(sourceLabel);
  await expect(panel(page)).toContainText("실제 사용한 서비스·모델이나 실행 여부는 beforeMeet이 확인하지 않습니다");
  await previewReply(page, testReply(prepared.requestId));
  await expect(panel(page).getByRole("blockquote")).toContainText(draftText);
  await expect(panel(page).getByRole("blockquote")).toContainText("버전 1 · 2행");
  expect((await readProject(page)).findings).toEqual([]);
  await panel(page).getByRole("button", { name: "검토팩 접어두기", exact: true }).click();
  await nav(page).getByRole("button", { name: /맥락 검토/ }).click();
  await expect(page.getByText("아직 남긴 맥락이 없습니다.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "검토팩 열기", exact: true }).click();
  await applyButton(page).click();
  await expect(panel(page)).toBeHidden();
  await nav(page).getByRole("button", { name: /맥락 검토/ }).click();
  await expect(page.getByRole("button", { name: "내용 확인", exact: true })).toHaveCount(1);
  expect((await readProject(page)).findings[0].review).toBe("pending");
  await expect(page.getByRole("button", { name: "현재 검토본 확정", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "문장 다듬기", exact: true }).click();
  await page.getByRole("textbox", { name: "맥락 내용", exact: true }).fill(editedText);
  await page.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(page.getByText(/AI 답변 가져오기 · 외부 실행 출처 미확인.*사람이 편집함/)).toBeVisible();
  await page.getByRole("button", { name: "내용 확인", exact: true }).click();
  await expect(page.getByRole("button", { name: "현재 검토본 확정", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "현재 검토본 확정", exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Markdown 다운로드", exact: true }).click();
  const download = await downloading;
  const markdown = await readFile((await download.path())!, "utf8");
  for (const value of [editedText, draftText, sourceLabel, "외부 실행 출처 미확인", "앱에서 확인하지 않음", "review-pack-v1", prepared.requestId]) expect(markdown).toContain(value);
  await page.reload();
  await nav(page).getByRole("button", { name: "검토본", exact: true }).click();
  await expect(page.getByText(/AI 답변 가져오기 · 외부 실행 출처 미확인.*사람이 편집 후 확인/)).toContainText(sourceLabel);
  const saved = await readProject(page);
  await page.getByRole("button", { name: "검토팩 열기", exact: true }).click();
  await expect(replyInput(page)).toHaveJSProperty("readOnly", true);
  await expect(replyInput(page)).toBeEnabled();
  await expect(sourceInput(page)).toHaveJSProperty("readOnly", true);
  await expect(panel(page)).toContainText("이미 이 검토팩의 답변을 담았습니다");
  await panel(page).getByRole("button", { name: "보관한 검토팩 삭제", exact: true }).click();
  await expect(panel(page)).toContainText("사람의 편집·확인 기록은 그대로 남습니다");
  await panel(page).getByRole("button", { name: "검토팩 삭제 확인", exact: true }).click();
  await expect(page.getByRole("button", { name: "검토팩 열기", exact: true })).toHaveCount(0);
  expect(await readProject(page)).toEqual(saved);
  expect(outgoing, "exchange does not send source text or invoke an AI API").toEqual([]);
});

test("test-authored malformed replies are rejected, edits invalidate previews, and an empty reply is not saved", async ({ page }) => {
  const { requestId } = await prepare(page);
  const before = await readProject(page);
  const invalidReplies = ["{ invalid JSON", testReply("11111111-1111-4111-8111-111111111111"), testReply(requestId, [{ kind: "fact", text: draftText, sourceLine: 1 }])];
  for (const raw of invalidReplies) {
    await replyInput(page).fill(raw);
    await panel(page).getByRole("button", { name: "답변 검증하기", exact: true }).click();
    await expect(panel(page).getByRole("alert")).toBeVisible();
    await expect(replyInput(page)).toHaveValue(raw);
    await expect(applyButton(page)).toHaveCount(0);
  }
  await previewReply(page, testReply(requestId));
  await replyInput(page).fill(`${testReply(requestId)}\n`);
  await expect(panel(page).getByRole("heading", { name: "검토할 초안 1개", exact: true })).toHaveCount(0);
  await expect(applyButton(page)).toHaveCount(0);
  await previewReply(page, testReply(requestId));
  await panel(page).getByRole("textbox", { name: "사용한 서비스·모델 이름 선택", exact: true }).fill(sourceLabel);
  await expect(applyButton(page)).toHaveCount(0);
  await replyInput(page).fill(testReply(requestId, []));
  await panel(page).getByRole("button", { name: "답변 검증하기", exact: true }).click();
  await expect(panel(page).getByRole("heading", { name: "가져올 초안이 없습니다.", exact: true })).toBeVisible();
  await expect(applyButton(page)).toBeDisabled();
  expect(await readProject(page)).toEqual(before);
});

test("clipboard refusal offers selection and TXT download without losing the pasted test reply", async ({ page }) => {
  const prepared = await prepare(page);
  const raw = testReply(prepared.requestId);
  await replyInput(page).fill(raw);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new DOMException("Test clipboard refusal", "NotAllowedError")) } });
  });
  await panel(page).getByRole("button", { name: "검토팩 복사", exact: true }).click();
  await expect(panel(page).getByRole("alert")).toContainText("자동 복사를 사용할 수 없습니다");
  await expect(packInput(page)).toHaveJSProperty("readOnly", true);
  await panel(page).getByRole("button", { name: "전체 선택", exact: true }).click();
  expect(await packInput(page).evaluate((node) => node instanceof HTMLTextAreaElement && node.selectionStart === 0 && node.selectionEnd === node.value.length)).toBe(true);
  await expect(replyInput(page)).toHaveValue(raw);
  const downloading = page.waitForEvent("download");
  await panel(page).getByRole("button", { name: "검토팩 파일 다운로드", exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`beforeMeet-review-pack-${prepared.requestId}.txt`);
  expect(await readFile((await download.path())!, "utf8")).toBe(prepared.text);
  await expect(replyInput(page)).toHaveValue(raw);
});

test("a quota failure preserves the test reply and preview for an explicit save retry", async ({ page }) => {
  const { requestId } = await prepare(page);
  const raw = testReply(requestId);
  await previewReply(page, raw);
  const before = await readProject(page);
  await page.evaluate(() => {
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof originalPut>) {
      IDBObjectStore.prototype.put = originalPut;
      void args;
      throw new DOMException("Test quota failure", "QuotaExceededError");
    };
  });
  await applyButton(page).click();
  await expect(panel(page).getByRole("alert")).toContainText("초안을 저장하지 못했습니다");
  await expect(replyInput(page)).toHaveValue(raw);
  await expect(applyButton(page)).toBeEnabled();
  expect(await readProject(page)).toEqual(before);
  await applyButton(page).click();
  await expect(panel(page)).toBeHidden();
  await nav(page).getByRole("button", { name: /맥락 검토/ }).click();
  await expect(page.getByRole("button", { name: "내용 확인", exact: true })).toHaveCount(1);
});

test("a changed source blocks an old test reply while preserving its original preview", async ({ page }) => {
  const { requestId } = await prepare(page);
  const raw = testReply(requestId);
  const longLabel = "S".repeat(100);
  await sourceInput(page).fill(longLabel);
  await previewReply(page, raw);
  await panel(page).getByRole("button", { name: "검토팩 접어두기", exact: true }).click();
  await page.getByLabel("자료 파일 선택", { exact: true }).setInputFiles(fixture(original.replace("현재 브라우저에", "각 사용자의 브라우저에")));
  await expect(page.getByRole("combobox", { name: /원문 버전/ })).toContainText("버전 2 · 현재");
  await page.getByRole("button", { name: "검토팩 열기", exact: true }).click();
  await expect(panel(page).getByRole("alert")).toContainText("이 팩의 답변은 현재 검토에 담을 수 없습니다");
  await expect(replyInput(page)).toHaveValue(raw);
  await expect(replyInput(page)).toHaveJSProperty("readOnly", true);
  await expect(replyInput(page)).toBeEnabled();
  await expect(sourceInput(page)).toHaveJSProperty("readOnly", true);
  await expect(sourceInput(page)).toHaveValue(longLabel);
  await sourceInput(page).click();
  await sourceInput(page).press("ControlOrMeta+A");
  expect(await sourceInput(page).evaluate((node) => node instanceof HTMLInputElement && node.selectionStart === 0 && node.selectionEnd === node.value.length)).toBe(true);
  await expect(applyButton(page)).toBeDisabled();
  await expect(panel(page).getByRole("blockquote")).toContainText(draftText);
  expect((await readProject(page)).findings).toEqual([]);
});

test("a second tab's saved question wins the project CAS without erasing the first tab's test reply", async ({ page, context }) => {
  const { requestId } = await prepare(page);
  const raw = testReply(requestId);
  await previewReply(page, raw);
  const other = await context.newPage();
  await other.goto("/");
  await nav(other).getByRole("button", { name: /맥락 검토/ }).click();
  await other.getByRole("textbox", { name: "결정할 질문", exact: true }).fill("다른 탭에서 저장한 새 질문");
  await other.getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect.poll(async () => (await readProject(other)).question).toBe("다른 탭에서 저장한 새 질문");
  await applyButton(page).click();
  await expect(panel(page).getByRole("alert")).toContainText("초안을 저장하지 못했습니다");
  await expect(replyInput(page)).toHaveValue(raw);
  await expect(replyInput(page)).toHaveJSProperty("readOnly", true);
  await expect(replyInput(page)).toBeEnabled();
  await expect(panel(page).getByRole("heading", { name: "검토할 초안 1개", exact: true })).toBeVisible();
  const saved = await readProject(other);
  expect(saved.question).toBe("다른 탭에서 저장한 새 질문");
  expect(saved.findings).toEqual([]);
});

test("the mobile exchange dialog and test-reply preview are accessible without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { requestId } = await prepare(page);
  await expect(panel(page).getByText(/아직 맥락 검토에 담지 않은 답변·서비스 이름·미리보기는 사라집니다/)).toBeVisible();
  expect((await new AxeBuilder({ page }).include("dialog").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
  const longLabel = "S".repeat(100);
  await sourceInput(page).fill(longLabel);
  await previewReply(page, testReply(requestId));
  expect((await new AxeBuilder({ page }).include("dialog").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
  expect(await panel(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await applyButton(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(page.getByText(/AI 답변 가져오기 · 외부 실행 출처 미확인/)).toContainText(longLabel);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("a pack-only CAS conflict keeps its refresh action after project reload and recovers with the new pack", async ({ page, context }) => {
  const first = await prepare(page);
  const raw = testReply(first.requestId);
  await previewReply(page, raw);
  const originalProject = await readProject(page);
  const other = await context.newPage();
  await other.goto("/");
  await other.getByRole("button", { name: "검토팩 열기", exact: true }).click();
  await panel(other).getByRole("button", { name: "보관한 검토팩 삭제", exact: true }).click();
  await panel(other).getByRole("button", { name: "검토팩 삭제 확인", exact: true }).click();
  await expect(panel(other)).toBeHidden();
  await other.getByRole("button", { name: /공유 검토\.md/ }).click();
  await other.getByLabel("시작 줄", { exact: true }).fill("2");
  await other.getByLabel("끝 줄", { exact: true }).fill("4");
  await other.getByRole("button", { name: "선택 구간으로 검토팩 준비", exact: true }).click();
  await expect(panel(other)).toBeVisible();
  const replacement = await readPack(other);
  expect(replacement.requestId).not.toBe(first.requestId);
  expect(await readProject(other)).toEqual(originalProject);

  await applyButton(page).click();
  await expect(panel(page).getByRole("alert")).toContainText("초안을 저장하지 못했습니다");
  await expect(replyInput(page)).toHaveValue(raw);
  await expect(replyInput(page)).toHaveJSProperty("readOnly", true);
  await replyInput(page).click();
  await replyInput(page).press("ControlOrMeta+A");
  expect(await replyInput(page).evaluate((node) => node instanceof HTMLTextAreaElement && node.selectionStart === 0 && node.selectionEnd === node.value.length)).toBe(true);
  await panel(page).getByRole("button", { name: "검토팩 접어두기", exact: true }).click();
  const refresh = page.getByRole("button", { name: "보관된 검토팩 다시 불러오기", exact: true });
  await expect(refresh).toBeVisible();
  await page.getByRole("button", { name: "저장된 내용 불러오기", exact: true }).click();
  await expect(page.getByRole("button", { name: "저장된 내용 불러오기", exact: true })).toHaveCount(0);
  await expect(refresh).toBeVisible();
  await page.getByRole("button", { name: "검토팩 열기", exact: true }).click();
  await expect(replyInput(page)).toHaveValue(raw);
  await expect(packInput(page)).toHaveValue(first.text);
  await panel(page).getByRole("button", { name: "검토팩 접어두기", exact: true }).click();
  await refresh.click();
  await expect(refresh).toHaveCount(0);
  await page.getByRole("button", { name: "검토팩 열기", exact: true }).click();
  await expect(packInput(page)).toHaveValue(replacement.text);
  await expect(replyInput(page)).toHaveValue("");
  await previewReply(page, testReply(replacement.requestId));
  await applyButton(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "내용 확인", exact: true })).toHaveCount(1);
});

test("a corrupt pack is backed up intact and explicitly reset without changing its project or imported findings", async ({ page }) => {
  const { requestId } = await prepare(page);
  await previewReply(page, testReply(requestId));
  await applyButton(page).click();
  await expect(panel(page)).toBeHidden();
  const originalProject = await readProject(page);
  const corrupt = { contractVersion: 999, retainedText: "백업에서 보존할 검토팩 원본", nested: { value: [1, false, null] } };
  await page.evaluate(({ projectId, value }) => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open("beforemeet-projects", 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result;
      const transaction = database.transaction("projects", "readwrite");
      transaction.objectStore("projects").put(value, `review-pack:${projectId}`);
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onabort = transaction.onerror = () => { database.close(); reject(transaction.error); };
    };
  }), { projectId: originalProject.id, value: corrupt });
  await page.reload();
  const recovery = page.getByRole("region", { name: "검토팩 보관 상태", exact: true });
  await expect(recovery).toBeVisible();
  const confirmation = recovery.getByRole("checkbox", { name: "원본 파일을 보관했으며, 읽지 못한 검토팩만 지우는 데 동의합니다.", exact: true });
  const reset = recovery.getByRole("button", { name: "읽지 못한 검토팩 정리", exact: true });
  await expect(confirmation).toBeDisabled();
  await expect(reset).toBeDisabled();
  expect(await readProject(page)).toEqual(originalProject);
  const downloading = page.waitForEvent("download");
  await recovery.getByRole("button", { name: "검토팩 원본 다운로드", exact: true }).click();
  const download = await downloading;
  expect(JSON.parse(await readFile((await download.path())!, "utf8"))).toEqual(corrupt);
  await expect(reset).toBeDisabled();
  await confirmation.check();
  await reset.click();
  await expect(recovery).toHaveCount(0);
  expect(await readProject(page)).toEqual(originalProject);
  await page.reload();
  await expect(page.getByRole("button", { name: "검토팩 열기", exact: true })).toHaveCount(0);
  await nav(page).getByRole("button", { name: /맥락 검토/ }).click();
  await expect(page.getByRole("button", { name: "내용 확인", exact: true })).toHaveCount(1);
  expect(await readProject(page)).toEqual(originalProject);
});
