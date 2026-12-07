// 화면 스크린샷 기준선(docs/spec/ui-rules.md). 여는 사람이 보는 approved 회의의 주요 탭(분류함은 후보가 남은 장면도)을 1280px에서 찍어
// 기준 이미지와 비교한다. 화면 배치가 뜻하지 않게 바뀌면 여기서 걸린다.
// 결정적으로 만드는 장치:
// - 고정 AI 응답(테스트 모드) + helpers.seedMeeting의 같은 합성 회의.
// - /api/* 응답의 시각(ISO 문자열)을 순서를 지킨 채 고정 시각으로 바꾸고, 브라우저 시계를 고정한다("n분 전"·"갱신 방금"이 매번 같게).
// - 그래도 바뀔 수 있는 글자(시각, 판례 코드: 서버 전체에서 차례로 붙는다)는 mask로 가린다.
// 기준 이미지는 운영체제별(e2e/__screenshots__/…-<platform>.png)이다. 이 운영체제의 기준 이미지가 없으면 처음 실행이 만들고,
// CI에서는 없으면 건너뛴다(글꼴 렌더링이 달라 다른 운영체제의 기준 이미지로 비교할 수 없다).
// 기준 이미지 갱신: BM_DIST_DIR 등 평소대로 빌드한 뒤 `npx playwright test e2e/visual.spec.ts --update-snapshots`.
import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page, type Route } from "@playwright/test";
import { cmd, getView, seedMeeting, waitRun, type Seeded, type SeedOptions, type Stage } from "./helpers";

const BASE = Date.parse("2026-11-01T00:00:00Z"); // 서울 오전 9시
const CLOCK = new Date("2026-11-01T09:00:00Z"); // 서울 오후 6시(바꾼 시각들보다 뒤)
const ISO = /"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)"/g;

/** 응답 안 ISO 시각을 정렬 순서대로 BASE + n분으로 바꾼다(같은 시각은 같은 값, 순서는 그대로). */
function pinTimes(body: string): string {
  const unique = [...new Set(Array.from(body.matchAll(ISO), (m) => m[1]))].sort((a, b) => Date.parse(a) - Date.parse(b));
  const to = new Map(unique.map((t, i) => [t, new Date(BASE + i * 60_000).toISOString()]));
  return body.replace(ISO, (_, t: string) => `"${to.get(t)}"`);
}

async function pinApi(route: Route) {
  const res = await route.fetch();
  const type = res.headers()["content-type"] ?? "";
  if (!type.includes("application/json")) return route.fulfill({ response: res });
  return route.fulfill({ response: res, body: pinTimes(await res.text()) });
}

// 사례 화면은 첫 사례만 공개하고 둘째 사례는 잠가 둔 씨앗을 쓴다. 비교 입력의 사례가 하나라 고정 응답의 갈린 지점이 붙는
// 사례가 실행마다 같다(두 사례를 모두 공개하면 생성 시각이 같아 어느 사례에 붙을지가 실행마다 바뀐다). 갈린 행·잠긴 행이 함께 보인다.
const ONE_REVEALED: SeedOptions = { revealOnlyFirstCase: true };
const caseRows = (p: Page) => p.getByRole("list", { name: "안건 1의 사례" }).getByRole("listitem");

type Screen = {
  tab: string; file: string; name: string; seed?: SeedOptions; ready: (p: Page) => Promise<void>;
  /** 씨앗 단계(기본 approved)와 찍기 전 준비(명령) */
  stage?: Stage; prepare?: (api: APIRequestContext, seeded: Seeded) => Promise<void>;
  /** 같은 값을 가진 장면끼리 씨앗 회의 하나를 같이 쓴다(보기만 하고 서버 상태를 바꾸지 않는 장면만). e2e 서버의 회의 만들기 한도(시간당 30) 때문이다. */
  share?: string;
};

const shared = new Map<string, Seeded>();

/** 공개된 사례(첫 사례만)로 안건의 갈린 지점 찾기를 돌려 후보를 남긴다(고정 응답, 분류하지 않는다). */
async function compareFirstAgenda(api: APIRequestContext, seeded: Seeded) {
  const token = seeded.organizer.token;
  const agendaId = (await getView(api, token)).agenda[0].id;
  const run = await cmd(api, token, { type: "run-comparison", agendaId });
  await waitRun(api, token, run.result.runId as string);
}
const SCREENS: Screen[] = [
  { tab: "overview", file: "overview", name: "개요", share: "approved", ready: (p: Page) => expect(p.getByRole("region", { name: "안건" })).toBeVisible() },
  { tab: "stance", file: "stance", name: "내 입장", share: "approved", ready: (p: Page) => expect(p.locator("#stance-share")).toBeVisible() },
  {
    tab: "cases", file: "cases", name: "사례(갈린 행·잠긴 행)", seed: ONE_REVEALED, share: "one-revealed",
    ready: async (p: Page) => { await expect(caseRows(p).filter({ hasText: /갈린 지점 \d+ · / })).toHaveCount(1); await expect(caseRows(p).filter({ hasText: "제출 3/4" })).toHaveCount(1); },
  },
  {
    tab: "cases", file: "cases-split", name: "사례 갈린 행 펼침(요지 목록·갈림 칸)", seed: ONE_REVEALED, share: "one-revealed",
    ready: async (p: Page) => {
      const row = caseRows(p).filter({ hasText: /갈린 지점 \d+ · / });
      await row.locator("button[aria-expanded]").first().click();
      await expect(row.getByRole("list", { name: "이 사례의 갈린 지점" })).toBeVisible();
    },
  },
  { tab: "triage", file: "triage", name: "분류함", share: "approved", ready: (p: Page) => expect(p.getByRole("heading", { level: 2 }).first()).toBeVisible() },
  {
    tab: "triage", file: "triage-candidates", name: "분류함(후보 남음: 갈린 지점 카드·인용·수락)", stage: "revealed", seed: ONE_REVEALED, prepare: compareFirstAgenda,
    ready: async (p: Page) => { await expect(p.locator("#triage-accept-submit")).toBeVisible(); await expect(p.getByRole("list", { name: "갈렸다고 본 근거" })).toBeVisible(); },
  },
  { tab: "brief", file: "brief", name: "브리프", share: "approved", ready: (p: Page) => expect(p.getByText("게시본 v1").first()).toBeVisible() },
  { tab: "decisions", file: "decisions", name: "결정", share: "approved", ready: (p: Page) => expect(p.locator("#decisions-lead").getByRole("heading", { level: 2 })).toBeVisible() },
];

/** 시각·판례 코드·실행 시간처럼 바뀔 수 있는 글자. 판례 코드는 서버 전체에서 차례로 붙어 실행 순서에 따라 달라진다(타임라인 글자 포함). */
const masks = (p: Page) => [
  p.locator("time"),
  p.getByRole("link", { name: /^BM-\d{4}/ }),
  p.locator("#overview-timeline li").filter({ hasText: /BM-\d{4}/ }),
  p.getByText(/\d+초 걸림/),
];

test.describe("화면 기준선: 여는 사람 · approved · 1280px", () => {
  test.use({ viewport: { width: 1280, height: 860 } });

  for (const s of SCREENS) {
    test(`${s.name}`, async ({ page, request }, info) => {
      const file = `${s.file}.png`;
      test.skip(!!process.env.CI && !fs.existsSync(info.snapshotPath(file)), `${process.platform} 기준 이미지가 없습니다(${path.relative(process.cwd(), info.snapshotPath(file))}).`);
      const seeded = (s.share && shared.get(s.share)) || await seedMeeting(request, s.stage ?? "approved", s.seed);
      if (s.share) shared.set(s.share, seeded);
      if (s.prepare) await s.prepare(request, seeded);
      await page.clock.setFixedTime(CLOCK);
      await page.route("**/api/**", pinApi);
      await page.goto(`${seeded.organizer.link}?tab=${s.tab}`);
      await expect(page.locator(`#ws-tab-${s.tab}`)).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText(/불러오는 중|상태 확인 중/)).toHaveCount(0);
      await s.ready(page);
      await page.mouse.move(0, 0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect(page).toHaveScreenshot(file, { fullPage: true, mask: masks(page), animations: "disabled", caret: "hide" });
    });
  }
});
