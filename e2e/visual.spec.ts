// 화면 스크린샷 기준선(docs/spec/ui-rules.md). 여는 사람이 보는 approved 회의의 주요 탭 6개를 1280px에서 찍어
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
import { expect, test, type Page, type Route } from "@playwright/test";
import { seedMeeting } from "./helpers";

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

const SCREENS = [
  { tab: "overview", name: "개요", ready: (p: Page) => expect(p.getByRole("region", { name: "안건" })).toBeVisible() },
  { tab: "stance", name: "내 입장", ready: (p: Page) => expect(p.locator("#stance-share")).toBeVisible() },
  { tab: "cases", name: "사례", ready: (p: Page) => expect(p.getByText(/^사례 \d+개 · 모두 공개됨$/).first()).toBeVisible() },
  { tab: "triage", name: "분류함", ready: (p: Page) => expect(p.getByRole("heading", { level: 2 }).first()).toBeVisible() },
  { tab: "brief", name: "브리프", ready: (p: Page) => expect(p.getByText("게시본 v1").first()).toBeVisible() },
  { tab: "decisions", name: "결정", ready: (p: Page) => expect(p.getByRole("heading", { level: 2, name: "안건별 결정" })).toBeVisible() },
] as const;

/** 시각·판례 코드·실행 시간처럼 바뀔 수 있는 글자. */
const masks = (p: Page, tab?: string) => [
  p.locator("time"),
  p.getByRole("link", { name: /^BM-\d{4}/ }),
  p.getByText(/\d+초 걸림/),
  // 사례 탭: 고정 AI 응답의 갈린 지점이 붙는 사례(fixture의 $cases[0])가 실행마다 두 사례 중 하나로 바뀐다.
  // 갈린 사례 행은 옅은 코랄 면과 요지 한 줄로 그려지므로 행 내용만 가린다(목록 머리·배치·높이는 그대로 비교).
  ...(tab === "cases" ? [p.getByRole("list", { name: /^안건 \d+의 사례$/ }).getByRole("listitem")] : []),
];

test.describe("화면 기준선: 여는 사람 · approved · 1280px", () => {
  test.use({ viewport: { width: 1280, height: 860 } });

  for (const s of SCREENS) {
    test(`${s.name}`, async ({ page, request }, info) => {
      const file = `${s.tab}.png`;
      test.skip(!!process.env.CI && !fs.existsSync(info.snapshotPath(file)), `${process.platform} 기준 이미지가 없습니다(${path.relative(process.cwd(), info.snapshotPath(file))}).`);
      const seeded = await seedMeeting(request, "approved");
      await page.clock.setFixedTime(CLOCK);
      await page.route("**/api/**", pinApi);
      await page.goto(`${seeded.organizer.link}?tab=${s.tab}`);
      await expect(page.locator(`#ws-tab-${s.tab}`)).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText(/불러오는 중|상태 확인 중/)).toHaveCount(0);
      await s.ready(page);
      await page.mouse.move(0, 0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect(page).toHaveScreenshot(file, { fullPage: true, mask: masks(page, s.tab), animations: "disabled", caret: "hide" });
    });
  }
});
