// 대화상자·승인 뒤, 탭을 옮긴 뒤 키보드 포커스 자리(docs/spec/screens.md "사례 열기 대화상자", "승인 버튼", ui-rules 6절 포커스).
// 느린 프레임에서도 성립하는지 이 테스트 안에서만 CPU를 4배 늦춰(CDP Emulation.setCPUThrottlingRate) 보고 끝에 푼다.
// 체험 회의 만들기는 서버 전체에 시간당 한도가 있어 demo.spec과 따로 둔다(이 파일은 회의 2개).
import { expect, test, type Locator, type Page } from "@playwright/test";
import { advanceDemo, cmd, getView, seedDemo, tabTo } from "./helpers";

const guide = (page: Page) => page.getByRole("region", { name: "체험 안내" });
const openDialog = (page: Page) => page.locator("dialog[open]");

/** 포커스가 target에 자리 잡고, 그 뒤 두 프레임이 지나도 그대로다(늦게 다른 곳이 빼앗지 않는다). 고정 시간 대기 없음. */
async function expectFocusSettled(page: Page, target: Locator, label: string) {
  await expect(target, label).toBeFocused();
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await target.evaluate((el) => el === document.activeElement), `${label}: 두 프레임 뒤에도 그 자리`).toBe(true);
}

/** 지금(기다리지 않고) 포커스가 있는 요소의 id. 누른 직후에 보면 늦게 오는 포커스 이동을 잡는다. */
const activeId = (page: Page) => page.evaluate(() => document.activeElement?.id ?? "");

/** Tab으로 대상에 닿아 Enter. */
async function press(page: Page, target: Locator, label: string) {
  await tabTo(page, target, label);
  await page.keyboard.press("Enter");
}

test("키보드 포커스 자리(CPU 4배 감속): 탭을 옮긴 그 자리에서 대상으로, 제출 뒤 탭 머리, 확인 창으로 열면 답 칸(연 버튼 자리가 없어짐), 행 안의 열기면 그 사례 행, 승인 뒤 결정문 제목", async ({ page, request }) => {
  test.setTimeout(180_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  try {
    const demo = await seedDemo(request, "start");

    // ⓧ 개요의 다음 행동 "내 입장 쓰기": 누른 버튼이 사라지고 내 입장 탭은 따로 포커스를 주지 않는다 → 그 커밋에서 체험 안내로
    //    (고정 시간 뒤에 옮기면 그 사이 포커스가 body에 떠 있다).
    await page.goto(demo.link);
    await press(page, page.getByRole("button", { name: "내 입장 쓰기" }), "내 입장 쓰기");
    expect(await page.evaluate(() => document.activeElement?.hasAttribute("data-demo-step") ?? false), "누른 직후 이미 체험 안내에 포커스").toBe(true);
    await expectFocusSettled(page, guide(page), "내 입장 탭으로 옮긴 뒤 체험 안내");

    // ⓨ 안내 "바로 가기" → 제출 → 확인 창 "제출": 제출 버튼과 확인 창이 사라진 뒤 탭 머리(역할 카드 줄)로 간다(body로 떨어지지 않는다).
    await press(page, guide(page).getByRole("button", { name: "바로 가기" }), "1/5 바로 가기");
    await expect(page.locator("#stance-submit").getByRole("button", { name: "제출", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await press(page, openDialog(page).getByRole("button", { name: "제출", exact: true }), "제출 확인");
    await expect(openDialog(page)).toHaveCount(0);
    await expectFocusSettled(page, page.locator("#stance-roles"), "제출 뒤 탭 머리(역할 카드 줄)");
    expect(((await getView(request, demo.token)).me as { submitted?: boolean }).submitted).toBe(true);

    // 입장 제출 뒤, 사례 없음.
    const agendaId = (await getView(request, demo.token)).agenda[0].id;

    // ⓪ 안내 "사례 탭으로 가기": 탭을 옮긴 그 커밋에서 안건으로 포커스가 끝난다(누른 직후 이미 그 자리, 다음 프레임에 늦게 옮기지 않는다).
    //    곧바로 Shift+Tab·Enter로 맨 위 "AI로 사례 만들기"를 누르면 사례가 만들어진다(늦게 온 포커스 이동이 Enter를 가로채지 않는다).
    await page.goto(`${demo.link}?tab=stance`);
    await press(page, guide(page).getByRole("button", { name: "사례 탭으로 가기" }), "사례 탭으로 가기");
    expect(await activeId(page), "누른 직후 이미 안건에 포커스").toBe(agendaId);
    await expectFocusSettled(page, page.locator(`section[id="${agendaId}"]`), "사례 탭으로 옮긴 뒤 안건");
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "AI로 사례 만들기" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("사례 초안 2개가 아직 열리지 않았습니다", { exact: true })).toBeVisible({ timeout: 20_000 });
    expect((await getView(request, demo.token)).cases.filter((c) => c.status === "draft")).toHaveLength(2);

    // ① 맨 위 다음 행동 "열기" → 확인 창 "열기": 연 사례의 답 양식이 펼쳐져 탭 머리 "답하기"가 숨으므로(연 버튼 자리가 없어짐) 답 칸으로 간다.
    await press(page, page.getByRole("button", { name: "열기", exact: true }).first(), "맨 위 열기");
    await press(page, openDialog(page).getByRole("button", { name: "열기", exact: true }), "열기 확인(맨 위)");
    await expect(openDialog(page)).toHaveCount(0);
    await expectFocusSettled(page, page.locator("form[aria-label='내 답 내기'] textarea[id$='-answer']"), "확인 창으로 연 뒤 답 칸");
    await expect(page.getByRole("button", { name: "답하기" })).toHaveCount(0);

    // ② 남은 초안 행을 펼쳐 그 안의 "열기" → 확인 창 "열기": 연 버튼이 사라지므로 그 사례 행(li)으로 간다(body가 아니다).
    const rest = (await getView(request, demo.token)).cases.find((c) => c.status === "draft")!;
    const row = page.locator(`li[id="${rest.id}"]`);
    await press(page, row.locator("button[aria-expanded='false']").first(), "남은 초안 행 펼치기");
    await press(page, row.getByRole("button", { name: "열기", exact: true }), "행 안의 열기");
    await press(page, openDialog(page).getByRole("button", { name: "열기", exact: true }), "열기 확인(행)");
    await expect(openDialog(page)).toHaveCount(0);
    await expectFocusSettled(page, row, "행 안의 열기로 연 뒤 그 사례 행");
    expect((await getView(request, demo.token)).cases.find((c) => c.id === rest.id)?.status).toBe("open");

    // ⓐ 안내 "분류함 탭으로 가기": 누른 그 자리에서 대상 후보의 상세가 열리고 "수락" 버튼까지 간다(프레임마다 기다리지 않는다).
    const decide = await seedDemo(request, "triage");
    await page.goto(`${decide.link}?tab=cases`);
    await press(page, guide(page).getByRole("button", { name: "분류함 탭으로 가기" }), "분류함 탭으로 가기");
    expect(await activeId(page), "누른 직후 이미 수락 버튼에 포커스").toBe("triage-accept-submit");
    await expectFocusSettled(page, page.locator("#triage-accept-submit"), "분류함으로 옮긴 뒤 수락 버튼");

    // ⓑ 후보를 모두 수락한 뒤 안내 "브리프 탭으로 가기": 누른 안내 버튼 자리가 그대로 그 탭의 다음 행동("바로 가기")이 되고, 늦게 다른 곳으로 끌려가지 않는다.
    for (const d of (await getView(request, decide.token)).divergences.filter((x) => x.status === "candidate")) {
      await cmd(request, decide.token, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform: d.route === "inform" ? d.inform ?? null : null, reason: null, mergeInto: null });
    }
    await page.reload();
    await press(page, guide(page).getByRole("button", { name: "브리프 탭으로 가기" }), "브리프 탭으로 가기");
    await expectFocusSettled(page, guide(page).getByRole("button", { name: "바로 가기" }), "브리프 탭으로 옮긴 뒤 안내의 바로 가기");

    // ③ 결정 승인: 승인 버튼과 확인 창이 사라진 뒤 읽기 화면의 결정문 제목으로 간다.
    await advanceDemo(request, decide.token, "triage", "decide");
    const statement = (await getView(request, decide.token)).decisions.find((d) => d.status === "draft")!.statement;
    expect(statement.length).toBeGreaterThan(0);
    await page.goto(`${decide.link}?tab=decisions`);
    await press(page, guide(page).getByRole("button", { name: "바로 가기" }), "5/5 바로 가기");
    await expect(page.getByRole("button", { name: "이 결정 승인", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await press(page, openDialog(page).getByRole("button", { name: "승인", exact: true }), "승인 확인");
    await expect(openDialog(page)).toHaveCount(0);
    await expectFocusSettled(page, page.getByRole("heading", { level: 4, name: statement, exact: true }), "승인 뒤 결정문 제목");
  } finally {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await cdp.detach();
  }
});
