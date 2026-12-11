// 화면 접근성·가로 넘침(docs/spec/harness.md 완료 기준 4). 회의 단계별로 주요 화면을 320px·1280px에서
// axe(wcag2a, wcag2aa, wcag21aa) 위반 0, 문서 가로 넘침 0. 씨앗은 helpers.seedMeeting(API)로 만든다.
import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow, expectTestModeBanner, seedDemo, seedMeeting, type DemoStage, type Stage } from "./helpers";

// cases-open: 공개 전 현황(개요)·잠긴 사례의 공개 전 상태판(사례). triaged 이후: 갈린 사례 행을 펼친 답 표까지 검사한다.
const STAGES: Stage[] = ["created", "submitted", "cases-open", "revealed", "triaged", "published", "approved"];
const WIDTHS = [320, 1280] as const;
const TABS = ["overview", "stance", "cases", "triage", "brief", "decisions"] as const;

/** 화면이 다 그려질 때까지(불러오는 중 문장이 사라질 때까지) 기다린다. */
async function settle(page: Page, textCheck = true) {
  await expect(page.locator("main")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /불러오는 중|확인 중/ })).toHaveCount(0);
  // 체험 회의의 합성 시나리오 문장에는 "결제 상태 확인 중" 같은 말이 있어 글자 검사는 건너뛴다(상태 표시 검사로 충분).
  if (textCheck) await expect(page.getByText(/불러오는 중|상태 확인 중/)).toHaveCount(0);
}

/** 갈린 지점이 걸린 사례 행(요지 한 줄 "갈린 지점 n · …")을 모두 펼친다. 펼친 답 표·요지 목록까지 axe·넘침 검사에 넣는다. */
async function expandSplitCases(page: Page) {
  const rows = page.getByRole("list", { name: /^안건 \d+의 사례$/ }).getByRole("listitem").filter({ hasText: /갈린 지점 \d+ · / });
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) {
    const toggle = row.locator("button[aria-expanded]").first();
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(row.getByRole("list", { name: "이 사례의 갈린 지점" })).toBeVisible();
  }
}

async function check(page: Page, label: string, textCheck = true) {
  await settle(page, textCheck);
  await expectTestModeBanner(page);
  await expectNoAxeViolations(page, label);
  await expectNoHorizontalOverflow(page, label);
}

test("첫 방문 홈의 접근성과 회의 시작·초대 링크 진입", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /AI가 쓰고 AI가 반박하는 시대,\s*숨겨진 사람의 의도부터 맞춥니다/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "혼자 체험해 보기" })).toBeVisible();
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await check(page, `[첫 방문 ${width}px] 내 회의`);
  }
  await page.getByRole("button", { name: "초대 링크로 참여", exact: true }).click();
  await expect(page.getByLabel("받은 링크", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "열기", exact: true }).click();
  await expect(page.getByText("받은 링크를 붙여 넣으세요.", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "새 회의 만들기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "새 회의", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "파일 선택", exact: true })).toBeVisible();
});

// 혼자 체험: 체험 회의의 단계별 화면(체험 안내 n/5가 붙은 탭)과 하던·마친 체험이 저장된 홈을 320·1280에서 검사한다.
const DEMO_SCREENS: { stage: DemoStage; tabs: string[]; step: string }[] = [
  { stage: "start", tabs: ["overview", "stance"], step: "체험 1/5" },
  { stage: "cases-open", tabs: ["overview", "cases"], step: "체험 2/5" },
  { stage: "revealed", tabs: ["cases"], step: "체험 3/5" },
  { stage: "triage", tabs: ["cases", "triage"], step: "체험 4/5" },
  { stage: "decide", tabs: ["brief", "decisions"], step: "체험 5/5" },
  { stage: "done", tabs: ["overview", "decisions"], step: "체험을 마쳤습니다" },
];

test("axe·가로 넘침: 혼자 체험 단계별 화면과 이어서 하기·마친 체험 홈", async ({ browser, request }) => {
  test.setTimeout(240_000);
  for (const { stage, tabs, step } of DEMO_SCREENS) {
    const seeded = await seedDemo(request, stage);
    const ctx = await browser.newContext({ viewport: { width: WIDTHS[1], height: 900 } });
    const page = await ctx.newPage();
    for (const tab of tabs) {
      await page.goto(tab === "overview" ? seeded.link : `${seeded.link}?tab=${tab}`);
      await expect(page.getByRole("note", { name: "체험 모드" })).toBeVisible();
      await expect(page.getByRole("region", { name: /체험 안내|체험을 마쳤습니다/ })).toContainText(step);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await check(page, `[체험 ${stage} ${tab} ${width}px]`, false);
      }
      await page.setViewportSize({ width: WIDTHS[1], height: 900 });
    }
    // 하던 체험이 저장된 홈(이어서 하기)과 마친 체험이 저장된 홈(처음부터 다시 체험)
    if (stage === "decide" || stage === "done") {
      await page.goto("/");
      const primary = stage === "done" ? page.getByRole("button", { name: "처음부터 다시 체험" }) : page.getByRole("link", { name: "하던 체험 이어서 하기" });
      await expect(primary).toBeVisible();
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await check(page, `[${stage === "done" ? "마친 체험" : "이어서 하기"} 홈 ${width}px]`);
      }
    }
    await ctx.close();
  }
});

for (const stage of STAGES) {
  test(`axe·가로 넘침: ${stage}`, async ({ browser, request }) => {
    const seeded = await seedMeeting(request, stage);
    const organizer = seeded.organizer;
    const member = seeded.participants[1]; // 디자인(여는 사람 아님, 결정권자 아님)

    // 참석자마다 브라우저를 따로 둔다(저장된 링크가 섞이지 않게).
    for (const who of [organizer, member]) {
      const ctx = await browser.newContext({ viewport: { width: WIDTHS[1], height: 900 } });
      const page = await ctx.newPage();
      if (who === organizer) {
        // 발급 직후 표: 한 명은 이 탭에 발급 링크가 있고(복사 칸), 나머지는 없어서 재발급 버튼이 보이는 상태를 함께 검사한다.
        const issued = { [seeded.participants[2].id]: seeded.participants[2].token };
        await ctx.addInitScript(([key, value]) => { window.sessionStorage.setItem(key, value); }, [`beforemeet.issued.${seeded.meetingId}`, JSON.stringify(issued)] as const);
      }
      // 작업공간을 한 번 열어 이 브라우저에 링크를 저장한다(판례집 접근에 필요).
      await page.goto(who.link);
      await expect(page.getByRole("tablist", { name: "회의 작업공간" })).toBeVisible();

      const tabs = TABS.filter((t) => t !== "triage" || who === organizer);
      const paths: { path: string; label: string; ready?: (p: Page) => Promise<void> }[] = [
        ...tabs.map((t) => ({
          path: `${who.link}?tab=${t}`,
          label: `${who.roleLabel} 작업공간 ${t}`,
          ready: async (p: Page) => {
            await expect(p.locator(`#ws-tab-${t}`)).toHaveAttribute("aria-selected", "true");
            if (t === "cases" && STAGES.indexOf(stage) >= STAGES.indexOf("triaged")) await expandSplitCases(p);
          },
        })),
      ];
      if (who === organizer) {
        paths.push(
          { path: "/", label: "내 회의" },
          { path: "/new", label: "새 회의 직접 작성", ready: async (p) => { await p.getByRole("button", { name: "자료 없이 직접 작성", exact: true }).click(); } },
          {
            path: "/casebook",
            label: "결정 노트",
            ready: async (p) => {
              // 결정 노트 목록 행 링크 이름은 "코드 결정문".
              if (seeded.precedentCode) await expect(p.getByRole("list", { name: "결정 노트 목록" }).getByRole("link", { name: new RegExp(`^${seeded.precedentCode} `) })).toHaveCount(1);
              else await expect(p.getByText(/결정 노트 \d+건|결정 노트가 쌓입니다/).first()).toBeVisible();
            },
          },
          // approved 단계는 방금 승인한 결정 노트. 그 전 단계는 BM-0001(앞 테스트가 만들었으면 상세, 없으면 "찾지 못함").
          {
            path: `/casebook/${seeded.precedentCode ?? "BM-0001"}`,
            label: "결정 노트 상세",
            ready: async (p) => {
              if (seeded.precedentCode) await expect(p.getByRole("heading", { level: 1, name: "결제 응답이 10초 안에 오지 않으면 사용자에게 무엇을 보여 주나?" })).toBeVisible();
              else await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
            },
          },
          { path: "/settings", label: "설정", ready: async (p) => { await expect(p.getByRole("heading", { level: 1, name: "설정" })).toBeVisible(); } },
        );
      }

      // 처음 연 참석자에게는 "내 링크 새로 받기" 안내 카드가 보인다(검사 대상에 들어간다).
      if (who !== organizer) await expect(page.getByRole("region", { name: "내 링크 안내" })).toBeVisible();
      if (who === organizer && stage === "created") {
        const send = page.getByRole("region", { name: "참석자에게 링크를 보내세요" });
        await expect(send.getByLabel(`${seeded.participants[2].name} · ${seeded.participants[2].roleLabel}`)).toHaveValue(new RegExp(`/p/${seeded.participants[2].token}$`));
        await expect(send.getByRole("button", { name: `${member.name} 링크 재발급` })).toBeVisible();
        await expect(send.getByText("이 주소는 이 컴퓨터에서만 열립니다.", { exact: false })).toBeVisible();
      }

      // 씨앗이 그 단계까지 갔는지 화면으로 확인(빈 화면을 검사하고 통과하지 않게).
      await page.goto(`${who.link}?tab=stance`);
      if (stage === "created") await expect(page.getByRole("heading", { name: "각자 입장을 비공개로 냅니다" })).toBeVisible();
      // 낸 뒤 탭 머리(#stance-share)의 큰 문장은 낸 상태 셋 중 하나("준비를 마쳤습니다" 줄은 E4 4차에 뺐다)
      else await expect(page.locator("#stance-share").getByRole("heading", { level: 2 })).toHaveText(/^(모두 냈습니다|낸 사람의 입장이 보입니다|아직 나만 냈습니다)/);
      if (stage !== "created") {
        await page.goto(`${who.link}?tab=cases`);
        const revealed = STAGES.indexOf(stage) >= STAGES.indexOf("revealed");
        // 공개 뒤: 목록 머리 "사례 n개 · 모두 공개됨". 열린 단계: "사례 n개 · 모두 잠김". 그 전: 사례가 없는 안건의 "사례 없음".
        await expect(page.getByText(revealed ? /^사례 \d+개 · 모두 공개됨$/ : stage === "cases-open" ? /^사례 \d+개 · 모두 잠김$/ : /사례 없음/).first()).toBeVisible();
        if (stage === "revealed") {
          // 공개됐고 갈린 지점을 찾기 전: 여는 사람·참석자 모두 공개된 사례 행이 펼쳐져 역할별 답이 보인다(E4 4차, 일반 회의 비평 3번 공개 순간).
          // 참석자의 탭 머리는 "지금 할 일이 없습니다" 대신 공개 사실.
          const toggles = page.getByRole("button", { name: /^사례 \d+\. / });
          await expect(toggles.first()).toBeVisible();
          for (const t of await toggles.all()) await expect(t, "공개된 사례 행은 펼쳐져 있다").toHaveAttribute("aria-expanded", "true");
          await expect(page.getByRole("list", { name: "역할별 답" }).first()).toBeVisible();
          if (who !== organizer) await expect(page.locator("#cases-lead").getByRole("heading", { level: 2 })).toHaveText(/^사례 \d+개의 답이 열렸습니다$/);
        }
      }

      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        for (const { path, label, ready } of paths) {
          await page.goto(path);
          if (ready) await ready(page);
          await check(page, `[${stage} ${width}px] ${label}`);
        }
      }
      await ctx.close();
    }
  });
}

test("없는 주소: 404 상태로 앱 틀 안에 한국어 안내와 내 회의로 가기만 두고 다시 시도는 없다(320·1280 axe·가로 넘침)", async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    const res = await page.goto("/no-such-screen");
    expect(res?.status(), "없는 주소는 404").toBe(404);
    await expect(page).toHaveTitle("찾는 화면이 없습니다 — beforeMeet");
    await expect(page.getByRole("heading", { level: 1, name: "찾는 화면이 없습니다" })).toBeVisible();
    await expect(page.getByText("주소가 바뀌었거나 없는 화면입니다.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "내 회의로 가기" })).toHaveAttribute("href", "/");
    await expect(page.getByRole("button", { name: /다시 시도/ })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "주 메뉴" })).toBeVisible();
    await check(page, `${width}px 없는 주소`);
  }
});

