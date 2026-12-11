import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { PrecedentListItem } from "../src/domain/view-types";
import { expectNoAxeViolations, expectNoHorizontalOverflow, seedMeeting, type Seeded, type SeededPerson } from "./helpers";
import { chooseOption } from "./controls";

// 이 파일의 테스트는 씨앗 회의를 읽기만 하므로(저장 링크·응답 가로채기는 브라우저 안) 회의 하나를 같이 쓴다
// (e2e 서버의 회의 만들기 한도: 시간당 30개).
let created: Promise<Seeded> | undefined;
const seedCreated = (request: APIRequestContext) => (created ??= seedMeeting(request, "created"));

async function saveLinks(page: Page, seeded: Seeded, people: SeededPerson[] = [seeded.organizer]) {
  await page.addInitScript((links) => localStorage.setItem("beforemeet.links", JSON.stringify(links)), people.map((person) => ({
    token: person.token,
    meetingId: seeded.meetingId,
    title: "[합성] 결제 실패 처리 사전 조율",
    roleLabel: person.roleLabel,
    savedAt: "2026-11-16T00:00:00.000Z",
  })));
}

test("홈 조회 실패를 다시 불러와도 저장한 회의 링크는 유지된다", async ({ page, request }) => {
  const seeded = await seedCreated(request);
  await saveLinks(page, seeded);
  let attempts = 0;
  await page.route("**/api/view", async (route) => {
    attempts += 1;
    if (attempts === 1) await route.abort("failed");
    else await route.continue();
  });

  await page.goto("/");
  // 실제 회의 링크가 저장된 상태에서도 상시 히어로 쇼케이스(h1 + 합성 예시 미리보기)와 저장된 회의 목록을 함께 보인다.
  await expect(page.getByRole("heading", { level: 1, name: /AI가 쓰고 AI가 반박하는 시대,\s*숨겨진 사람의 의도부터 맞춥니다/ })).toBeVisible();
  await expect(page.getByRole("figure", { name: /예시 시나리오/ })).toBeVisible();
  const meetings = page.getByRole("list", { name: "이 브라우저에 저장된 회의" });
  await expect(meetings).toBeVisible();
  await expect(meetings.getByRole("alert")).toHaveText("서버에 연결하지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.");
  await expect(meetings.getByText("불러오지 못함", { exact: true })).toBeVisible();
  await expect(meetings.getByText("열 수 없는 링크", { exact: true })).toHaveCount(0);
  const failureStatus = meetings.getByText("불러오지 못함", { exact: true }).locator("..");
  await expect(failureStatus).not.toHaveAttribute("title", /.+/);
  await failureStatus.focus();
  await expect(page.getByRole("tooltip")).toHaveText("서버에 연결하지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.");
  await failureStatus.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(failureStatus).toBeFocused();
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoAxeViolations(page, `홈 조회 실패 ${width}px`);
    await expectNoHorizontalOverflow(page, `홈 조회 실패 ${width}px`);
  }

  await meetings.getByRole("button", { name: /^다시 불러오기/ }).click();
  await expect(meetings.getByRole("alert")).toHaveCount(0);
  await expect(meetings.getByText("0/4명 입장 제출", { exact: true })).toBeVisible();
  await expect(meetings.getByRole("link", { name: "[합성] 결제 실패 처리 사전 조율", exact: true })).toBeFocused();
  expect(attempts).toBe(2);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("beforemeet.links") ?? "[]").map((link: { token: string }) => link.token))).toEqual([seeded.organizer.token]);
});

test("키보드로 저장 링크를 지우면 다음 행·이전 행·페이지 제목으로 돌아간다", async ({ page, request }) => {
  const seeded = await seedCreated(request);
  const people = seeded.participants.slice(0, 3);
  await saveLinks(page, seeded, people);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: /AI가 쓰고 AI가 반박하는 시대,\s*숨겨진 사람의 의도부터 맞춥니다/ })).toBeVisible();
  const meetings = page.getByRole("list", { name: "이 브라우저에 저장된 회의" });
  await expect(meetings.getByText("상태 확인 중…")).toHaveCount(0);

  async function removeAt(index: number) {
    const trigger = meetings.getByRole("button", { name: new RegExp(`^${index}번째 회의 동작:`) });
    await trigger.focus();
    await trigger.press("Enter");
    await page.getByRole("menuitem", { name: "이 브라우저 목록에서 지우기" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "저장된 링크 지우기" });
    await expect(dialog.getByRole("button", { name: "취소", exact: true })).toBeFocused();
    await dialog.getByRole("button", { name: "지우기", exact: true }).press("Enter");
    await expect(dialog).toBeHidden();
  }

  await removeAt(1);
  await expect(meetings.locator(`a[href="/p/${people[1].token}"]`)).toBeFocused();
  await expect(meetings.locator(":scope > li")).toHaveCount(2);
  await removeAt(2);
  await expect(meetings.locator(`a[href="/p/${people[1].token}"]`)).toBeFocused();
  await removeAt(1);
  // 저장된 회의가 모두 빠지면 첫 방문 소개 면이 되고, 그 제목(h1)으로 포커스가 간다.
  await expect(page.getByRole("heading", { level: 1, name: /AI가 쓰고 AI가 반박하는 시대,\s*숨겨진 사람의 의도부터 맞춥니다/ })).toBeFocused();
  await expect(meetings).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("beforemeet.links"))).toBeNull();
});

const precedent: PrecedentListItem = {
  id: "prc_navigation_recovery", code: "BM-9876", agendaQuestion: "실패 후 다시 시도할까요?",
  caseSummary: "[합성] 일시적인 연결 실패", statement: "[합성] 재시도는 사용자가 시작한다.",
  categories: ["constraint"], owner: { name: "가람", roleLabel: "PM" }, roles: ["PM", "백엔드"],
  status: "active", supersededByCode: null, actionsReflected: 0, actionsTotal: 0,
  evidenceChanged: false, createdAt: "2026-11-16T00:00:00.000Z",
};

test("결정 노트 검색 중에는 이전 결과를 숨기고 초기화·실패 재시도 후 검색 위치를 유지한다", async ({ page, request }) => {
  const seeded = await seedCreated(request);
  await saveLinks(page, seeded);
  let releaseSearch!: () => void;
  let searchStarted!: () => void;
  const searchPending = new Promise<void>((resolve) => { releaseSearch = resolve; });
  const started = new Promise<void>((resolve) => { searchStarted = resolve; });
  let supersededAttempts = 0;
  await page.route("**/api/casebook?**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("q")) {
      searchStarted();
      await searchPending;
      await route.fulfill({ json: { ok: true, items: [] } });
    } else if (params.get("status") === "superseded") {
      supersededAttempts += 1;
      if (supersededAttempts === 1) await route.fulfill({ status: 503, json: { ok: false, error: { code: "internal", message: "[합성] 잠시 뒤 다시 불러오세요." } } });
      else await route.fulfill({ json: { ok: true, items: [{ ...precedent, status: "superseded", supersededByCode: "BM-9877" }] } });
    } else await route.fulfill({ json: { ok: true, items: [precedent] } });
  });

  await page.goto("/casebook");
  const search = page.getByRole("searchbox", { name: "검색", exact: true });
  const list = page.getByRole("list", { name: "결정 노트 목록" });
  await expect(list.getByRole("link", { name: /BM-9876/ })).toBeVisible();
  await search.fill("찾을 수 없는 결정");
  try {
    await started;
    await expect(page.getByRole("status").filter({ hasText: "결정 노트를 불러오는 중입니다." })).toBeVisible();
    await expect(list).toHaveCount(0);
    await expect(page.getByText("검색 범위를 넓혀 보세요", { exact: true })).toHaveCount(0);
    await expect(search).toBeFocused();
  } finally {
    releaseSearch();
  }
  await expect(page.getByRole("heading", { name: "검색 범위를 넓혀 보세요" })).toBeVisible();
  await page.getByRole("button", { name: "필터 초기화", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(list.getByRole("link", { name: /BM-9876/ })).toBeVisible();

  await chooseOption(page, page.getByLabel("상태", { exact: true }), "대체됨");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("[합성] 잠시 뒤 다시 불러오세요.");
  await expect(list).toHaveCount(0);
  await page.getByRole("button", { name: "다시 불러오기", exact: true }).click();
  await expect(list.getByText("대체됨 → BM-9877", { exact: true })).toBeVisible();
  await expect(search).toBeFocused();
  expect(supersededAttempts).toBe(2);
});
