import { expect, test } from "@playwright/test";
import { call, expectNoAxeViolations, expectNoHorizontalOverflow, getView } from "./helpers";

test("두 안건의 답변을 확인 후 각각 제출하고 준비를 마친다", async ({ page, request }) => {
  const created = await call(request, "/api/meetings", { body: {
    title: "[합성] 다안건 준비 검증", scheduledAt: null, goal: "출시 범위 결정", nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "개발" }],
    agenda: [
      { question: "결제를 포함할까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
      { question: "다국어를 포함할까요?", context: null, ownerIndex: 0, reversibility: "two-way" },
    ],
  } });
  const people = created.participants as { token: string }[];
  const token = people[1].token;
  await page.goto(`/p/${token}?tab=stance`);
  await expect(page.getByRole("heading", { name: "각자 입장을 비공개로 냅니다" })).toBeVisible();
  const first = page.getByRole("article", { name: "안건 1: 결제를 포함할까요?" });
  // 탭 머리의 다음 행동(제출로 가는 주 행동): 열린 안건의 첫 입력칸으로 옮긴다. 비공개 영역을 가리면 옮길 곳이 없어 두지 않는다.
  await page.getByRole("button", { name: "입장 쓰러 가기", exact: true }).click();
  await expect(first.getByLabel("현재 생각")).toBeFocused();
  await expect(first.getByLabel("현재 생각")).toBeInViewport();
  await first.getByLabel("현재 생각").fill("결제 안정화가 먼저입니다.");
  await first.getByLabel("결정 필요한 것").fill("범위를 정해 주세요.");
  await page.getByRole("button", { name: "비공개 영역 가리기" }).click();
  await expect(first).toBeHidden();
  await expect(page.getByRole("button", { name: "입장 쓰러 가기", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "비공개 영역 가리기" }).click();
  await expect(first.getByLabel("현재 생각")).toHaveValue("결제 안정화가 먼저입니다.");
  await page.getByRole("button", { name: /자료에서 추출/ }).click();
  await page.getByRole("button", { name: /직접 작성/ }).click();
  await expect(first.getByLabel("현재 생각")).toHaveValue("결제 안정화가 먼저입니다.");
  await first.getByRole("button", { name: "이 답변 제출" }).click();
  const confirm = page.getByRole("dialog", { name: "이 답변을 공유할까요?" });
  await expect(confirm.getByText("결제 안정화가 먼저입니다.", { exact: false })).toBeVisible();
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    await expectNoAxeViolations(page, `답변 공유 확인 ${width}px`);
    await expectNoHorizontalOverflow(page, `답변 공유 확인 ${width}px`);
  }
  await confirm.getByRole("button", { name: "취소", exact: true }).click();
  await expect(first.getByLabel("현재 생각")).toHaveValue("결제 안정화가 먼저입니다.");
  await first.getByRole("button", { name: "이 답변 제출" }).click();
  await confirm.getByRole("button", { name: "확인하고 제출" }).click();
  await expect(first.getByText("제출함", { exact: true })).toBeVisible();
  const partial = await getView(request, token);
  expect((partial.me as { submitted?: boolean }).submitted).toBe(false);

  const second = page.getByRole("article", { name: "안건 2: 다국어를 포함할까요?" });
  await expect(second.getByLabel("현재 생각")).toBeVisible();
  await second.getByLabel("현재 생각").fill("다국어는 다음 배포에서 진행합니다.");
  await second.getByRole("button", { name: "이 답변 제출" }).click();
  await confirm.getByRole("button", { name: "확인하고 제출" }).click();
  await expect(page.getByText("준비를 마쳤습니다", { exact: true })).toBeVisible();
  await expect(first.getByRole("button", { name: /결제를 포함/ })).toBeVisible();
  await expect(second.getByRole("button", { name: /다국어를 포함/ })).toBeVisible();
  const completed = await getView(request, token);
  expect((completed.me as { submitted?: boolean }).submitted).toBe(true);
});
