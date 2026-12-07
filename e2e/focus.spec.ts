// 대화상자·승인 뒤 키보드 포커스 자리(docs/spec/screens.md "사례 열기 대화상자", "승인 버튼").
// 느린 프레임에서도 성립하는지 이 테스트 안에서만 CPU를 4배 늦춰(CDP Emulation.setCPUThrottlingRate) 보고 끝에 푼다.
// 체험 회의 만들기는 서버 전체에 시간당 한도가 있어 demo.spec과 따로 둔다(이 파일은 회의 2개).
import { expect, test, type Locator, type Page } from "@playwright/test";
import { cmd, getView, seedDemo, tabTo, waitRun } from "./helpers";

const guide = (page: Page) => page.getByRole("region", { name: "체험 안내" });
const openDialog = (page: Page) => page.locator("dialog[open]");

/** 포커스가 target에 자리 잡고, 그 뒤 두 프레임이 지나도 그대로다(늦게 다른 곳이 빼앗지 않는다). 고정 시간 대기 없음. */
async function expectFocusSettled(page: Page, target: Locator, label: string) {
  await expect(target, label).toBeFocused();
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await target.evaluate((el) => el === document.activeElement), `${label}: 두 프레임 뒤에도 그 자리`).toBe(true);
}

/** Tab으로 대상에 닿아 Enter. */
async function press(page: Page, target: Locator, label: string) {
  await tabTo(page, target, label);
  await page.keyboard.press("Enter");
}

test("키보드 포커스 자리(CPU 4배 감속): 확인 창으로 열면 연 버튼 자리, 행 안의 열기면 그 사례 행, 승인 뒤 결정문 제목", async ({ page, request }) => {
  test.setTimeout(180_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  try {
    // 사례 초안 2개, 아직 열지 않음.
    const demo = await seedDemo(request, "start");
    await cmd(request, demo.token, { type: "submit-stance" });
    const agendaId = (await getView(request, demo.token)).agenda[0].id;
    const gen = await cmd(request, demo.token, { type: "generate-cases", agendaId });
    await waitRun(request, demo.token, gen.result.runId as string);
    expect((await getView(request, demo.token)).cases.filter((c) => c.status === "draft")).toHaveLength(2);

    await page.goto(`${demo.link}?tab=cases`);
    await expect(page.getByText("사례 초안 2개가 아직 열리지 않았습니다", { exact: true })).toBeVisible();

    // ① 맨 위 다음 행동 "열기" → 확인 창 "열기": 연 버튼 자리로 돌아온다(그 자리가 "답하기"가 된다).
    await press(page, page.getByRole("button", { name: "열기", exact: true }).first(), "맨 위 열기");
    await press(page, openDialog(page).getByRole("button", { name: "열기", exact: true }), "열기 확인(맨 위)");
    await expect(openDialog(page)).toHaveCount(0);
    await expectFocusSettled(page, page.getByRole("button", { name: "답하기" }), "확인 창으로 연 뒤 연 버튼 자리(답하기)");

    // ② 남은 초안 행을 펼쳐 그 안의 "열기" → 확인 창 "열기": 연 버튼이 사라지므로 그 사례 행(li)으로 간다(body가 아니다).
    const rest = (await getView(request, demo.token)).cases.find((c) => c.status === "draft")!;
    const row = page.locator(`li[id="${rest.id}"]`);
    await press(page, row.locator("button[aria-expanded='false']").first(), "남은 초안 행 펼치기");
    await press(page, row.getByRole("button", { name: "열기", exact: true }), "행 안의 열기");
    await press(page, openDialog(page).getByRole("button", { name: "열기", exact: true }), "열기 확인(행)");
    await expect(openDialog(page)).toHaveCount(0);
    await expectFocusSettled(page, row, "행 안의 열기로 연 뒤 그 사례 행");
    expect((await getView(request, demo.token)).cases.find((c) => c.id === rest.id)?.status).toBe("open");

    // ③ 결정 승인: 승인 버튼과 확인 창이 사라진 뒤 읽기 화면의 결정문 제목으로 간다.
    const decide = await seedDemo(request, "decide");
    const statement = (await getView(request, decide.token)).decisions.find((d) => d.status === "draft")!.statement;
    expect(statement.length).toBeGreaterThan(0);
    await page.goto(`${decide.link}?tab=decisions`);
    await press(page, guide(page).getByRole("button", { name: "바로 가기" }), "5/5 바로 가기");
    await expect(page.getByRole("button", { name: "판 1 승인" })).toBeFocused();
    await page.keyboard.press("Enter");
    await press(page, openDialog(page).getByRole("button", { name: "승인", exact: true }), "승인 확인");
    await expect(openDialog(page)).toHaveCount(0);
    await expectFocusSettled(page, page.getByRole("heading", { level: 4, name: statement, exact: true }), "승인 뒤 결정문 제목");
  } finally {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await cdp.detach();
  }
});
