import { expect, test, type Page } from "@playwright/test";
import type { MeetingDraft } from "../src/domain/meeting-draft";
import type { CreateMeetingInput } from "../src/domain/commands";
import type { CreatedMeetingResponse } from "../src/ui/api";
import { expectNoAxeViolations, expectNoHorizontalOverflow, expectTestModeBanner, openFold } from "./helpers";
import { chooseOption } from "./controls";

const RAW_MARKER = "PRIVATE_SOURCE_ONLY_8f61";
const SOURCE_NAME = "출시-논의.md";
const SOURCE = [
  "이번 출시 범위와 결제 실패 처리 우선순위를 함께 검토한다.",
  "결제사 응답은 최대 10초 기다리며, 같은 키로 중복 결제를 막는다.",
  "디자인과 개발이 대기 화면의 안내와 재시도 정책을 맞춰야 한다.",
  `${RAW_MARKER}: 회의에 자동으로 옮기면 안 되는 원문 메모.`,
].join("\n");

const resultPanel = (page: Page) => page.locator('[aria-label="자료에서 만든 회의 초안"]');
const agendaRow = (page: Page, n: number) => page.getByRole("listitem", { name: `안건 ${n}`, exact: true });

async function inspectWidths(page: Page, label: string) {
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoAxeViolations(page, `${label} ${width}px`);
    await expectNoHorizontalOverflow(page, `${label} ${width}px`);
  }
}

async function openNew(page: Page) {
  await page.goto("/new");
  await expectTestModeBanner(page);
  await expect(page.getByRole("button", { name: "파일 선택", exact: true })).toBeEnabled();
}

async function addSource(page: Page) {
  const reopen = page.getByRole("button", { name: "자료 추가하기", exact: true });
  if (await reopen.isVisible()) await reopen.click();
  await page.locator('input[type="file"][aria-label="회의 준비 자료"]').setInputFiles({
    name: SOURCE_NAME, mimeType: "text/markdown", buffer: Buffer.from(SOURCE),
  });
  await expect(page.getByRole("list", { name: "선택한 자료" })).toContainText(SOURCE_NAME);
}

async function confirmDraft(page: Page, again = false): Promise<MeetingDraft> {
  await page.getByRole("button", { name: again ? "자료로 다시 초안 만들기" : "자료로 초안 만들기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "이 자료로 초안을 만들까요?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(SOURCE_NAME);
  const response = page.waitForResponse((r) => r.url().endsWith("/api/meeting-draft") && r.request().postDataJSON()?.action === "generate");
  await dialog.getByRole("button", { name: "확인하고 초안 만들기", exact: true }).click();
  const body = await (await response).json() as { ok: boolean; draft: MeetingDraft };
  expect(body.ok).toBe(true);
  await expect(resultPanel(page)).toBeVisible();
  await expect(dialog).toBeHidden();
  return body.draft;
}

test("자료에서 만든 초안을 검토한 뒤 회의를 생성하고 원문은 공유하지 않는다", async ({ page, request }) => {
  const creations: CreateMeetingInput[] = [];
  let generations = 0;
  page.on("request", (r) => {
    if (r.method() !== "POST") return;
    if (r.url().endsWith("/api/meetings")) creations.push(r.postDataJSON() as CreateMeetingInput);
    if (r.url().endsWith("/api/meeting-draft") && r.postDataJSON()?.action === "generate") generations++;
  });
  await openNew(page);
  await expect(page.locator("#title")).toHaveCount(0);
  await inspectWidths(page, "새 회의 자료 입력");
  await addSource(page);

  await page.getByRole("button", { name: "자료로 초안 만들기", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "이 자료로 초안을 만들까요?" });
  await expect(confirmation.getByText("이번 처리량", { exact: true })).toBeVisible();
  await expect(confirmation).toContainText("테스트 모드에서는 외부 AI를 호출하지 않고 고정된 초안을 보여줍니다.");
  await inspectWidths(page, "초안 생성 전 확인");
  expect(generations).toBe(0);
  await confirmation.getByRole("button", { name: "취소", exact: true }).click();
  await expect(page.getByRole("list", { name: "선택한 자료" })).toContainText(SOURCE_NAME);

  const draft = await confirmDraft(page);
  expect(generations).toBe(1);
  expect(creations).toHaveLength(0);
  await expect(page.locator("#title")).toHaveCount(0);
  await expect(resultPanel(page).getByRole("heading", { name: draft.title, exact: true })).toBeFocused();
  await resultPanel(page).locator("summary").first().click();
  await expect(resultPanel(page).locator("blockquote").first()).toContainText(SOURCE.split("\n")[0]);
  await inspectWidths(page, "자료에서 만든 회의 초안");
  await resultPanel(page).getByRole("button", { name: "이 초안으로 작성", exact: true }).click();
  await expect(page.locator("#title")).toHaveValue(draft.title);
  await expect(page.locator("#title")).toBeFocused();
  await expect(page.locator("#goal")).toHaveValue(draft.goal ?? "");
  await expect(page.locator("#me-name")).toHaveValue("");
  await expect(page.locator("#when")).toHaveValue("");
  for (let i = 0; i < draft.agenda.length; i++) {
    const row = agendaRow(page, i + 1);
    await expect(row.getByLabel("질문")).toHaveValue(draft.agenda[i].question);
    await expect(row.getByLabel("배경")).toHaveValue(draft.agenda[i].context ?? "");
    await openFold(page, "결정 방식", row);
    await expect(row.getByLabel("최종 결정할 사람")).toHaveText("아직 정하지 않음");
    await expect(row.getByLabel("결정 후 되돌릴 수 있나요?")).toHaveText("모름");
  }
  await inspectWidths(page, "AI 초안 검토 양식");
  await page.getByRole("button", { name: "확인하고 회의 만들기", exact: true }).click();
  await expect(page.locator("#me-name")).toBeFocused();
  expect(creations).toHaveLength(0);
  await page.locator("#title").fill("[합성] 사람이 검토한 출시 회의");
  await page.locator("#me-name").fill("가람");
  await page.locator("#me-role").fill("PM");
  await page.locator("#p0-name").fill("나래");
  await page.locator("#p0-role").fill("개발");
  await page.keyboard.press("Escape");
  const createdResponse = page.waitForResponse((r) => r.url().endsWith("/api/meetings") && r.request().method() === "POST");
  await page.getByRole("button", { name: "확인하고 회의 만들기", exact: true }).click();
  const created = await (await createdResponse).json() as CreatedMeetingResponse & { ok: boolean };
  expect(created.ok).toBe(true);
  await page.waitForURL(/\/p\/[^/?]+\?tab=overview/);
  expect(creations).toHaveLength(1);
  expect(creations[0].title).toBe("[합성] 사람이 검토한 출시 회의");
  expect(JSON.stringify(creations[0])).not.toContain(RAW_MARKER);
  expect(creations[0]).not.toHaveProperty("files");
  expect(creations[0].agenda.every((a) => a.ownerIndex === null && a.reversibility === "unknown")).toBe(true);
  const member = created.participants.find((p) => !p.isOrganizer)!;
  const viewResponse = await request.get("/api/view", { headers: { authorization: `Bearer ${member.token}` } });
  const view = await viewResponse.json();
  expect(view.ok).toBe(true);
  expect(JSON.stringify(view)).not.toContain(RAW_MARKER);
  expect(view.view.artifacts).toEqual([]);
  await expect(page.getByRole("heading", { level: 1, name: creations[0].title })).toBeVisible();
});

test("초안을 다시 생성하고 추가해도 수동 작성과 결정권자 선택을 보존한다", async ({ page }) => {
  await openNew(page);
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();
  await page.locator("#title").fill("수동으로 정한 제목");
  // 목표·비목표·성공 기준은 선택이라 한 접힘 안에 있다(E4 6차 덜어내기). 펼친 뒤 쓴다.
  await openFold(page, "목표 · 비목표 · 성공 기준");
  await page.locator("#goal").fill("사람이 정한 목표");
  await page.locator("#when").fill("2026-12-01T10:00");
  await page.locator("#me-name").fill("가람");
  await page.locator("#me-role").fill("PM");
  await page.locator("#p0-name").fill("나래");
  await page.locator("#p0-role").fill("개발");
  await page.keyboard.press("Escape");
  const manual = agendaRow(page, 1);
  await manual.getByLabel("질문").fill("사람이 먼저 적은 질문인가요?");
  await openFold(page, "배경", manual);
  await manual.getByLabel("배경").fill("사람이 먼저 적은 배경");
  await openFold(page, "결정 방식", manual);
  await chooseOption(page, manual.getByLabel("최종 결정할 사람"), "가람 · PM (나)");
  await chooseOption(page, manual.getByLabel("결정 후 되돌릴 수 있나요?"), "되돌리기 어려움");
  await addSource(page);
  const firstDraft = await confirmDraft(page);
  await expect(page.locator("#title")).toHaveValue("수동으로 정한 제목");
  await resultPanel(page).getByRole("button", { name: "기존 작성 유지하고 초안 추가", exact: true }).click();
  const added = agendaRow(page, 2);
  await expect(added.getByLabel("질문")).toHaveValue(firstDraft.agenda[0].question);
  await added.getByLabel("질문").fill("사람이 다듬은 AI 질문인가요?");
  await added.getByLabel("배경").fill("사람이 다듬은 AI 배경");
  await openFold(page, "결정 방식", added);
  await chooseOption(page, added.getByLabel("최종 결정할 사람"), "나래 · 개발");
  await chooseOption(page, added.getByLabel("결정 후 되돌릴 수 있나요?"), "되돌리기 쉬움");

  await page.getByRole("button", { name: "자료·초안 다시 보기", exact: true }).click();
  await confirmDraft(page, true);
  await expect(added.getByLabel("질문")).toHaveValue("사람이 다듬은 AI 질문인가요?");
  await resultPanel(page).getByRole("button", { name: "기존 작성 유지하고 초안 추가", exact: true }).click();
  await expect(page.locator("#title")).toHaveValue("수동으로 정한 제목");
  await expect(page.locator("#goal")).toHaveValue("사람이 정한 목표");
  await expect(page.locator("#when")).toHaveValue("2026-12-01 10:00");
  await expect(manual.getByLabel("질문")).toHaveValue("사람이 먼저 적은 질문인가요?");
  await expect(manual.getByLabel("배경")).toHaveValue("사람이 먼저 적은 배경");
  await expect(manual.getByLabel("최종 결정할 사람")).toHaveText("가람 · PM (나)");
  await expect(manual.getByLabel("결정 후 되돌릴 수 있나요?")).toHaveText("되돌리기 어려움");
  await expect(added.getByLabel("질문")).toHaveValue("사람이 다듬은 AI 질문인가요?");
  await expect(added.getByLabel("배경")).toHaveValue("사람이 다듬은 AI 배경");
  await expect(added.getByLabel("최종 결정할 사람")).toHaveText("나래 · 개발");
  await expect(added.getByLabel("결정 후 되돌릴 수 있나요?")).toHaveText("되돌리기 쉬움");
  await expect(agendaRow(page, 3).getByLabel("질문")).toHaveValue(firstDraft.agenda[0].question);
  await page.getByRole("button", { name: "자료·초안 다시 보기", exact: true }).click();
  await expect(resultPanel(page).getByRole("button", { name: "양식에 반영함", exact: true })).toBeDisabled();
});

test("AI 초안 생성 실패 뒤에도 자료와 수동 입력을 유지하고 다시 시도할 수 있다", async ({ page }) => {
  await openNew(page);
  await page.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click();
  await page.locator("#title").fill("실패해도 남아야 하는 제목");
  await page.locator("#a0-question").fill("실패해도 남아야 하는 질문인가요?");
  await addSource(page);
  await page.route("**/api/meeting-draft", async (route) => {
    if (route.request().postDataJSON()?.action !== "generate") return route.continue();
    await route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "ai_failed", message: "검증용 AI 연결 실패" } }) });
  });
  await page.getByRole("button", { name: "자료로 초안 만들기", exact: true }).click();
  await page.getByRole("dialog", { name: "이 자료로 초안을 만들까요?" }).getByRole("button", { name: "확인하고 초안 만들기", exact: true }).click();
  await expect(page.getByText("검증용 AI 연결 실패", { exact: false })).toBeVisible();
  await expect(page.locator("#title")).toHaveValue("실패해도 남아야 하는 제목");
  await expect(page.locator("#a0-question")).toHaveValue("실패해도 남아야 하는 질문인가요?");
  await expect(page.getByRole("list", { name: "선택한 자료" })).toContainText(SOURCE_NAME);
  await page.unroute("**/api/meeting-draft");
  await confirmDraft(page);
  await resultPanel(page).getByRole("button", { name: "기존 작성 유지하고 초안 추가", exact: true }).click();
  await expect(page.locator("#title")).toHaveValue("실패해도 남아야 하는 제목");
  await expect(page.locator("#a0-question")).toHaveValue("실패해도 남아야 하는 질문인가요?");
});
