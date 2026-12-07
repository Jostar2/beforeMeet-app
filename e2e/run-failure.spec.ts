// AI 실행 실패 한 줄(screens.md "AI 실행 상태", ai.md "실패 분류와 재시도"). 실행 기록의 retryable이 false(운영자 조치)면
// "다시 시도" 없이 문장과 "닫기"만, true이거나 필드가 없으면(과거 실패) 지금처럼 "다시 시도". 화면은 문장을 비교하지 않는다.
// 실패 실행은 /api/view 응답을 가로채 넣는다(실제 AI·제공사 오류를 만들지 않는다). 다음 할 일(사례 만들기)인 단계의 실패로 본다.
import { expect, test, type Page } from "@playwright/test";
import { AI_FAILURE_MESSAGES } from "../src/ai/failure";
import { expectNoAxeViolations, expectNoHorizontalOverflow, getView, seedMeeting } from "./helpers";

type Json = Record<string, unknown>;

/** 이 실행 하나를 뷰의 실행 기록 맨 앞에 넣는다. 다시 부르면 앞의 가로채기를 바꾼다. */
async function injectRun(page: Page, run: Json) {
  await page.unroute("**/api/view");
  await page.route("**/api/view", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { view: { runs: Json[] } };
    body.view.runs = [run, ...body.view.runs];
    await route.fulfill({ response: res, json: body });
  });
}

test("운영자 조치 실패(retryable false)는 문장과 닫기만, 다시 시도 가능 실패와 필드 없는 과거 실패는 다시 시도", async ({ page, request }) => {
  const meeting = await seedMeeting(request, "submitted");
  const view = await getView(request, meeting.organizer.token);
  const agendaId = view.agenda[0].id;
  const at = new Date().toISOString();
  const failed = (id: string, error: string, retryable?: boolean): Json => ({
    id, meetingId: meeting.meetingId, stage: "cases", targetId: agendaId, model: "claude-sonnet-5-5", effort: "medium", status: "failed", error,
    actorId: meeting.organizer.id, privateTo: null, inputHash: "e2e", staleInput: false, created: 0, dropped: 0, skipped: 0, inputChars: 0, usage: null,
    startedAt: at, finishedAt: at, ...(retryable === undefined ? {} : { retryable }),
  });
  const agenda = page.locator(`section[id="${agendaId}"]`);
  const failure = agenda.getByRole("alert").filter({ hasText: "사례 만들기 실패" });

  // 운영자 조치: 문장 그대로, "다시 시도" 없음, "닫기"만(다음 할 일인 단계여도 닫을 수 있다). 320px·1280px axe.
  const operator = AI_FAILURE_MESSAGES.operator(401);
  await injectRun(page, failed("run_e2e_operator", operator, false));
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${meeting.organizer.link}?tab=cases`);
    await expect(failure).toBeVisible();
    await expect(failure).toContainText(operator);
    await expect(failure.getByRole("button", { name: "다시 시도" })).toHaveCount(0);
    await expect(failure.getByRole("button", { name: /^닫기/ })).toBeVisible();
    await expectNoAxeViolations(page, `운영자 조치 실패 ${width}px`);
    await expectNoHorizontalOverflow(page, `운영자 조치 실패 ${width}px`);
  }
  await failure.getByRole("button", { name: /^닫기/ }).click();
  await expect(failure).toHaveCount(0);

  // 다시 시도 가능(retryable true)과 필드 없는 과거 실패: "다시 시도"가 있고, 다음 할 일이라 닫기 대신 다시 시도한다(지금과 같다).
  for (const [id, retryable] of [["run_e2e_retry", true], ["run_e2e_legacy", undefined]] as const) {
    await injectRun(page, failed(id, AI_FAILURE_MESSAGES.busy(503), retryable));
    await page.goto(`${meeting.organizer.link}?tab=cases`);
    await expect(failure).toBeVisible();
    await expect(failure).toContainText(AI_FAILURE_MESSAGES.busy(503));
    await expect(failure.getByRole("button", { name: "다시 시도" })).toBeVisible();
    await expect(failure.getByRole("button", { name: /^닫기/ })).toHaveCount(0);
  }
});
