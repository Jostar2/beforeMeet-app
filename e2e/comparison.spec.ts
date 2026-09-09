import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import type { ComparisonKind, Project } from "../src/core/model";

// These replies are test-authored v2 contract fixtures, not actual AI output.
// Files enter through the real importer; no AI service or transport is called.
const sourceA = { name: "화면 기획.md", text: "# 첫 화면 기획\n원문은 현재 브라우저에 보관한다.\n자료를 가져오기 전에 읽기 범위를 안내한다.\n공유 기능의 도입 시점은 정하지 않았다." };
const sourceB = { name: "사용 흐름.txt", text: "첫 사용 흐름 검토\n원문과 검토 기록을 현재 브라우저에 저장한다.\n자료를 가져온 뒤 읽힌 범위를 안내한다.\n공유 기능을 언제 넣을지는 추가 검토가 필요하다." };
const question = "첫 사용자의 자료 읽기 범위를 어떻게 안내할까요?";
const commonText = "두 자료 모두 원문을 현재 브라우저에 보관하도록 제안한다.";
const differenceText = "읽기 범위를 안내하는 시점은 자료를 가져오기 전과 후로 다르다.";
const openText = "공유 기능의 도입 시점은 두 자료 모두 정하지 않았다.";
const sourceLabel = "테스트 사용자가 입력한 서비스";
const kindLabels: Record<ComparisonKind, string> = { common: "공통점", difference: "이견", open: "미결정사항" };
const nav = (page: Page) => page.getByRole("navigation", { name: "작업 단계" });
const comparisonRegion = (page: Page) => page.getByRole("region", { name: "같은 질문으로, 자료를 비교합니다.", exact: true });
const card = (page: Page, text: string) => comparisonRegion(page).getByRole("article", { name: text, exact: true });
const composer = (page: Page) => comparisonRegion(page).getByRole("textbox", { name: "비교 내용", exact: true });
const approvalButton = (page: Page) => page.getByRole("button", { name: "현재 검토본 확정", exact: true });
const panel = (page: Page) => page.getByRole("dialog", { name: "여러 자료를, 하나의 질문으로.", exact: true });
const packInput = (page: Page) => panel(page).getByRole("textbox", { name: "비교팩 전체 내용", exact: true });
const replyInput = (page: Page) => panel(page).getByRole("textbox", { name: "AI 답변", exact: true });
const sourceInput = (page: Page) => panel(page).getByRole("textbox", { name: "사용한 서비스·모델 이름 선택", exact: true });
const applyButton = (page: Page) => panel(page).getByRole("button", { name: "비교 초안을 검토에 담기", exact: true });
const previewHeading = (page: Page) => panel(page).getByRole("heading", { name: "검토할 비교 초안 1개", exact: true });
const fixtureReply = (requestId: string, secondSourceKey = "S2") => JSON.stringify({
  contractVersion: 2, requestId,
  comparisons: [{ kind: "common", text: commonText, evidence: [{ sourceKey: "S1", sourceLine: 2 }, { sourceKey: secondSourceKey, sourceLine: 2 }] }],
});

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

async function goComparison(page: Page) {
  await nav(page).getByRole("button", { name: /^비교/ }).click();
  await expect(comparisonRegion(page)).toBeVisible();
}

async function saveQuestion(page: Page, value: string) {
  await comparisonRegion(page).getByRole("textbox", { name: "비교의 결정 질문", exact: true }).fill(value);
  await comparisonRegion(page).getByRole("button", { name: "질문 저장", exact: true }).click();
  await expect(comparisonRegion(page).getByRole("button", { name: "질문 저장", exact: true })).toBeDisabled();
  await expect.poll(async () => (await readProject(page)).question).toBe(value);
}

async function selectSources(page: Page) {
  for (const source of [sourceA, sourceB]) {
    await comparisonRegion(page).getByRole("checkbox", { name: `${source.name} 비교에 포함`, exact: true }).check();
    await comparisonRegion(page).getByRole("spinbutton", { name: `${source.name} 시작 줄`, exact: true }).fill("2");
    await comparisonRegion(page).getByRole("spinbutton", { name: `${source.name} 끝 줄`, exact: true }).fill("4");
  }
  await expect(comparisonRegion(page).getByRole("button", { name: "선택 자료로 AI 비교팩 준비", exact: true })).toBeEnabled();
}

async function prepareWorkspace(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "파일 가져오기", exact: true })).toBeEnabled();
  await page.getByLabel("자료 파일 선택", { exact: true }).setInputFiles([sourceA, sourceB].map((source) => ({ name: source.name, mimeType: source.name.endsWith(".md") ? "text/markdown" : "text/plain", buffer: Buffer.from(source.text) })));
  await expect(page.getByText("새 자료 2 · 새 버전 0 · 동일한 자료 0 · 제외·실패 0", { exact: true })).toBeVisible();
  await goComparison(page);
  await saveQuestion(page, question);
  await selectSources(page);
}

async function addDirect(page: Page, kind: ComparisonKind, text: string) {
  await comparisonRegion(page).getByRole("radio", { name: kindLabels[kind], exact: true }).check();
  await composer(page).fill(text);
  await comparisonRegion(page).getByRole("button", { name: "비교 남기기", exact: true }).click();
  await expect(card(page, text)).toBeVisible();
  await expect(card(page, text).getByText("확인 전", { exact: true })).toBeVisible();
  await expect(composer(page)).toHaveValue("");
}

async function confirmComparison(page: Page, text: string) {
  await card(page, text).getByRole("button", { name: "비교 내용 확인", exact: true }).click();
  await expect(card(page, text).getByRole("button", { name: "확인 취소", exact: true })).toBeEnabled();
}

async function readPack(page: Page) {
  const text = await packInput(page).inputValue();
  const requestId = text.match(/"requestId"\s*:\s*"([0-9a-f-]{36})"/i)?.[1];
  expect(requestId, "the fixture reply must reference the actual saved comparison pack").toBeTruthy();
  return { text, requestId: requestId! };
}

async function preparePack(page: Page) {
  await comparisonRegion(page).getByRole("button", { name: "선택 자료로 AI 비교팩 준비", exact: true }).click();
  await expect(panel(page)).toBeVisible();
  return readPack(page);
}

async function previewReply(page: Page, raw: string) {
  await replyInput(page).fill(raw);
  await panel(page).getByRole("button", { name: "비교 답변 검증하기", exact: true }).click();
  await expect(previewHeading(page)).toBeVisible();
  await expect(applyButton(page)).toBeEnabled();
  await expect(panel(page).getByRole("blockquote")).toHaveCount(2);
  await expect(panel(page).getByRole("blockquote").nth(0)).toContainText(sourceA.text.split("\n")[1]);
  await expect(panel(page).getByRole("blockquote").nth(1)).toContainText(sourceB.text.split("\n")[1]);
}

async function downloadMarkdown(page: Page) {
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Markdown 다운로드", exact: true }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toMatch(/\.md$/);
  return readFile((await download.path())!, "utf8");
}

test("two real sources support three direct comparison kinds, separate confirmation and a comparisons-only approved export that restores", async ({ page }) => {
  await prepareWorkspace(page);
  for (const [kind, text] of [["common", commonText], ["difference", differenceText], ["open", openText]] as const) {
    await addDirect(page, kind, text);
    await expect(card(page, text).getByRole("blockquote")).toHaveCount(2);
    for (const source of [sourceA, sourceB]) await expect(card(page, text).getByRole("blockquote", { name: `${source.name} 2–4행 원문 인용`, exact: true })).toHaveText(source.text.split("\n").slice(1).join("\n"));
  }
  const pending = await readProject(page);
  expect(pending.schemaVersion).toBe(2);
  expect(pending.findings).toEqual([]);
  expect(pending.comparisons?.map((comparison) => comparison.review)).toEqual(["pending", "pending", "pending"]);
  expect(pending.comparisons?.every((comparison) => comparison.evidence.length === 2 && comparison.question === question)).toBe(true);
  await expect(approvalButton(page)).toBeDisabled();
  for (const text of [commonText, differenceText, openText]) await confirmComparison(page, text);
  await expect(approvalButton(page)).toBeEnabled();
  await approvalButton(page).click();
  await expect(page.getByRole("heading", { name: "함께 볼 맥락이 준비되었습니다.", exact: true })).toBeVisible();
  const approved = await readProject(page);
  expect(approved.approval?.findings).toEqual([]);
  expect(approved.approval?.comparisons).toHaveLength(3);
  const markdown = await downloadMarkdown(page);
  for (const text of [question, commonText, differenceText, openText, sourceA.name, sourceB.name, "비교한 전체 기준", "실제로 연결한 인용", "SHA-256:"]) expect(markdown).toContain(text);
  expect(markdown).toContain("자료 작성자들이 합의하거나 동의했다는 뜻은 아닙니다.");
  await page.reload();
  await nav(page).getByRole("button", { name: "검토본", exact: true }).click();
  await expect(page.getByRole("heading", { name: "함께 볼 맥락이 준비되었습니다.", exact: true })).toBeVisible();
  for (const text of [commonText, differenceText, openText]) await expect(page.getByRole("heading", { name: text, exact: true })).toBeVisible();
  expect(await readProject(page)).toEqual(approved);
  expect(await downloadMarkdown(page)).toBe(markdown);
});

test("changing the question from A to B to A does not restore a prior comparison confirmation", async ({ page }) => {
  await prepareWorkspace(page);
  await addDirect(page, "common", commonText);
  await confirmComparison(page, commonText);
  const original = (await readProject(page)).comparisons![0];
  await saveQuestion(page, "공유 기능의 도입 시점은 어떻게 정할까요?");
  await expect(card(page, commonText).getByText("다시 검토", { exact: true })).toBeVisible();
  await expect(card(page, commonText).getByRole("button", { name: "비교 내용 확인", exact: true })).toBeDisabled();
  await expect(approvalButton(page)).toBeDisabled();
  await saveQuestion(page, question);
  await expect(card(page, commonText).getByText("확인 전", { exact: true })).toBeVisible();
  await expect(card(page, commonText).getByRole("button", { name: "비교 내용 확인", exact: true })).toBeEnabled();
  await expect(approvalButton(page)).toBeDisabled();
  const restored = (await readProject(page)).comparisons![0];
  expect(restored.id).toBe(original.id);
  expect(restored.review).toBe("pending");
  expect(restored.question).toBe(question);
  expect(restored.basis).toEqual(original.basis);
  expect(restored.evidence).toEqual(original.evidence);
});

test("filters and original-source navigation preserve unfinished comparison edits, including a failed save and retry", async ({ page }) => {
  await prepareWorkspace(page);
  await addDirect(page, "common", commonText);
  await confirmComparison(page, commonText);
  const editingText = "두 자료는 원문을 현재 브라우저에 보관하는 방향이 같다.";
  const newDraft = "추가 확인이 필요한 비교 문장을 작성 중입니다.";
  await expect(approvalButton(page)).toBeEnabled();
  await card(page, commonText).getByRole("button", { name: "문장 다듬기", exact: true }).click();
  const editInput = page.getByRole("textbox", { name: "비교 내용 수정", exact: true });
  await editInput.fill(editingText);
  await expect(approvalButton(page)).toBeDisabled();
  await comparisonRegion(page).getByRole("button", { name: "수정 취소", exact: true }).click();
  await expect(approvalButton(page)).toBeEnabled();
  await card(page, commonText).getByRole("button", { name: "문장 다듬기", exact: true }).click();
  await editInput.fill(editingText);
  await composer(page).fill(newDraft);
  await comparisonRegion(page).getByRole("combobox", { name: "비교 종류로 보기", exact: true }).selectOption("difference");
  await expect(editInput).toBeHidden();
  await comparisonRegion(page).getByRole("combobox", { name: "비교 종류로 보기", exact: true }).selectOption("all");
  await expect(editInput).toHaveValue(editingText);
  await comparisonRegion(page).getByRole("button", { name: `${sourceA.name} · 버전 1 · 2–4행`, exact: true }).click();
  await expect(page.getByRole("region", { name: `${sourceA.name} 줄 번호 원문`, exact: true })).toBeVisible();
  await goComparison(page);
  await expect(editInput).toHaveValue(editingText);
  await expect(composer(page)).toHaveValue(newDraft);
  await expect(approvalButton(page)).toBeDisabled();
  await expect(comparisonRegion(page).getByRole("spinbutton", { name: `${sourceA.name} 시작 줄`, exact: true })).toHaveValue("2");
  const savedBefore = await readProject(page);
  // One real IndexedDB write fails; the next write uses the original method.
  await page.evaluate(() => {
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof originalPut>) {
      IDBObjectStore.prototype.put = originalPut;
      void args;
      throw new DOMException("Test quota failure", "QuotaExceededError");
    };
  });
  await comparisonRegion(page).getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(comparisonRegion(page).getByRole("alert")).toContainText("비교의 변경 내용을 저장하지 못했습니다");
  await expect(editInput).toHaveValue(editingText);
  await expect(composer(page)).toHaveValue(newDraft);
  expect(await readProject(page)).toEqual(savedBefore);
  await comparisonRegion(page).getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(card(page, editingText).getByText("확인 전", { exact: true })).toBeVisible();
  await expect(composer(page)).toHaveValue(newDraft);
  await expect(approvalButton(page)).toBeDisabled();
  expect((await readProject(page)).comparisons![0].review).toBe("pending");
  await composer(page).fill("");
  await expect(approvalButton(page)).toBeDisabled();
  await confirmComparison(page, editingText);
  await expect(approvalButton(page)).toBeEnabled();
});

test("a saved v2 comparison pack restores, rejects wrong contracts and sources, and previews real quotes before explicit import", async ({ page }) => {
  await prepareWorkspace(page);
  const first = await preparePack(page);
  for (const text of ["comparison-pack-v1", question, sourceA.text.split("\n")[1], sourceB.text.split("\n")[1]]) expect(first.text).toContain(text);
  await replyInput(page).fill(fixtureReply(first.requestId));
  await sourceInput(page).fill(sourceLabel);
  await page.reload();
  await page.getByRole("button", { name: "비교팩 열기", exact: true }).click();
  await expect(packInput(page)).toHaveValue(first.text);
  await expect(replyInput(page)).toHaveValue("");
  await expect(sourceInput(page)).toHaveValue("");
  const originalProject = await readProject(page);
  await replyInput(page).fill(JSON.stringify({ contractVersion: 1, requestId: first.requestId, comparisons: [] }));
  await panel(page).getByRole("button", { name: "비교 답변 검증하기", exact: true }).click();
  await expect(panel(page).getByRole("alert")).toContainText("요청 ID와 답변 형식");
  const wrongSource = fixtureReply(first.requestId, "S99");
  await replyInput(page).fill(wrongSource);
  await panel(page).getByRole("button", { name: "비교 답변 검증하기", exact: true }).click();
  await expect(panel(page).getByRole("alert")).toContainText("원문 범위를 벗어났거나");
  await expect(replyInput(page)).toHaveValue(wrongSource);
  await expect(previewHeading(page)).toBeHidden();
  expect(await readProject(page)).toEqual(originalProject);
  await sourceInput(page).fill(sourceLabel);
  const raw = fixtureReply(first.requestId);
  await previewReply(page, raw);
  expect((await readProject(page)).comparisons ?? []).toEqual([]);
  await replyInput(page).fill(`${raw}\n`);
  await expect(previewHeading(page)).toBeHidden();
  await expect(applyButton(page)).toBeHidden();
  await previewReply(page, raw);
  // A permission prompt can leave writeText pending instead of rejecting.
  // Use the production timeout here; no page clock currently exists in this suite.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => new Promise<void>(() => {}) } });
  });
  await panel(page).getByRole("button", { name: "비교팩 복사", exact: true }).click();
  await expect(panel(page).getByRole("alert")).toContainText("자동 복사를 사용할 수 없습니다", { timeout: 8000 });
  await expect(panel(page).getByRole("button", { name: "비교팩 복사", exact: true })).toBeEnabled();
  await expect(replyInput(page)).toHaveValue(raw);
  await expect(applyButton(page)).toBeEnabled();
  const downloadWaiting = page.waitForEvent("download");
  await panel(page).getByRole("button", { name: "비교팩 파일 다운로드", exact: true }).click();
  const packDownload = await downloadWaiting;
  expect(await readFile((await packDownload.path())!, "utf8")).toBe(first.text);
  await applyButton(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(card(page, commonText).getByText("확인 전", { exact: true })).toBeVisible();
  await expect(card(page, commonText)).toContainText(`외부 실행 출처 미확인 · 사용자 입력: ${sourceLabel}`);
  const imported = (await readProject(page)).comparisons![0];
  expect(imported.review).toBe("pending");
  expect(imported.basis.map((reference) => [reference.startLine, reference.endLine])).toEqual([[2, 4], [2, 4]]);
  expect(imported.evidence.map((reference) => [reference.startLine, reference.endLine])).toEqual([[2, 2], [2, 2]]);
  expect(imported.provenance).toMatchObject({ type: "imported-comparison", provider: "user-exchange", requestId: first.requestId, templateVersion: "comparison-pack-v1", sourceLabel, editedByUser: false });
  await page.reload();
  await goComparison(page);
  await expect(card(page, commonText)).toContainText(sourceLabel);
  expect((await readProject(page)).comparisons![0]).toEqual(imported);
  await page.getByRole("button", { name: "비교팩 열기", exact: true }).click();
  await expect(panel(page)).toContainText("이미 이 비교팩의 답변을 담았습니다.");
  await expect(replyInput(page)).toHaveJSProperty("readOnly", true);
});

test("a second tab replacing only the comparison pack preserves the old reply until explicit pack refresh resolves its CAS conflict", async ({ page, context }) => {
  await prepareWorkspace(page);
  const first = await preparePack(page);
  const raw = fixtureReply(first.requestId);
  await previewReply(page, raw);
  const originalProject = await readProject(page);
  const other = await context.newPage();
  await other.goto("/");
  await other.getByRole("button", { name: "비교팩 열기", exact: true }).click();
  await panel(other).getByRole("button", { name: "보관한 비교팩 삭제", exact: true }).click();
  await panel(other).getByRole("button", { name: "비교팩 삭제 확인", exact: true }).click();
  await expect(panel(other)).toBeHidden();
  await goComparison(other);
  await selectSources(other);
  const replacement = await preparePack(other);
  expect(replacement.requestId).not.toBe(first.requestId);
  expect(await readProject(other)).toEqual(originalProject);
  await applyButton(page).click();
  await expect(panel(page).getByRole("alert")).toContainText("초안을 저장하지 못했습니다");
  await expect(replyInput(page)).toHaveValue(raw);
  await expect(replyInput(page)).toHaveJSProperty("readOnly", true);
  await expect(replyInput(page)).toBeEnabled();
  await panel(page).getByRole("button", { name: "비교팩 접어두기", exact: true }).click();
  const refresh = page.getByRole("button", { name: "보관된 검토팩 다시 불러오기", exact: true });
  await expect(refresh).toBeVisible();
  await page.getByRole("button", { name: "저장된 내용 불러오기", exact: true }).click();
  await expect(page.getByRole("button", { name: "저장된 내용 불러오기", exact: true })).toHaveCount(0);
  await expect(refresh).toBeVisible();
  await page.getByRole("button", { name: "비교팩 열기", exact: true }).click();
  await expect(replyInput(page)).toHaveValue(raw);
  await expect(packInput(page)).toHaveValue(first.text);
  await panel(page).getByRole("button", { name: "비교팩 접어두기", exact: true }).click();
  await refresh.click();
  await expect(refresh).toHaveCount(0);
  await page.getByRole("button", { name: "비교팩 열기", exact: true }).click();
  await expect(packInput(page)).toHaveValue(replacement.text);
  await expect(replyInput(page)).toHaveValue("");
  await previewReply(page, fixtureReply(replacement.requestId));
  await applyButton(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(card(page, commonText).getByText("확인 전", { exact: true })).toBeVisible();
  expect((await readProject(page)).comparisons![0].provenance?.requestId).toBe(replacement.requestId);
});

test("320px comparison selection, saved evidence and pack preview remain accessible without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await prepareWorkspace(page);
  await addDirect(page, "difference", differenceText);
  await expect(card(page, differenceText).getByRole("blockquote")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
  const pack = await preparePack(page);
  await sourceInput(page).fill("S".repeat(100));
  await previewReply(page, fixtureReply(pack.requestId));
  expect(await panel(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include("dialog").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
  await panel(page).getByRole("button", { name: "비교팩 접어두기", exact: true }).click();
  await expect(page.getByRole("button", { name: "비교팩 열기", exact: true })).toBeFocused();
});
