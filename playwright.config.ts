import { defineConfig, devices } from "@playwright/test";

// e2e는 고정 AI 응답 테스트 모드 서버를 새로 띄워 돈다(docs/spec/harness.md "e2e").
// - 빌드는 먼저 돼 있어야 한다: `npm run build` 뒤 `npm run test:e2e` (`npm run verify`가 이 순서로 돈다).
//   webServer는 `next start`만 하므로 빌드가 없거나 옛 빌드면 그 빌드로 돈다.
// - 데이터는 매번 지우는 `.e2e-data/`(gitignore)에 둔다. 실제 `.data/`를 건드리지 않는다.
// - 포트 3020: 개발 서버(3010)와 겹치지 않게. reuseExistingServer는 끈다. 이미 떠 있는 서버가
//   테스트 모드가 아니면(실제 게이트웨이, 실제 데이터) 그 서버로 돌면 안 되기 때문이다.
//   여러 작업 사본에서 e2e를 함께 돌릴 때는 BM_E2E_PORT로 포트를 나눈다(예: 3020·3021·3022).
const PORT = e2ePort(process.env.BM_E2E_PORT);

function e2ePort(raw: string | undefined): number {
  if (!raw) return 3020;
  const port = Number(raw);
  // 상한은 ui-audit.mjs와 같다(감사 포트 = 이 값 + 370).
  if (!Number.isInteger(port) || port < 1024 || port > 65535 - 370) throw new Error(`BM_E2E_PORT는 1024~${65535 - 370} 정수여야 합니다: ${raw}`);
  return port;
}
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 120_000,
  // 화면 기준선(e2e/visual.spec.ts): 운영체제마다 글꼴 렌더링이 달라 기준 이미지를 platform별로 둔다.
  // maxDiffPixelRatio는 글자 가장자리 안티앨리어싱 흔들림만 넘길 만큼(배치가 바뀌면 이보다 훨씬 크다).
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.002 } },
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFilePath}/{arg}-{platform}{ext}",
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: BASE_URL, trace: "retain-on-failure", screenshot: "only-on-failure", locale: "ko-KR", timezoneId: "Asia/Seoul" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // BM_ADMIN=1: 회의 만들기·설정 쓰기는 관리자만 된다(npm run start와 같은 이 컴퓨터 전용 관리자 실행).
    command: `rm -rf .e2e-data && BM_ADMIN=1 BM_TEST_MODE=1 BM_AI_TRANSPORT=fixture BM_DATA_DIR=.e2e-data npx next start -H 127.0.0.1 --port ${PORT}`,
    url: `${BASE_URL}/api/settings`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
