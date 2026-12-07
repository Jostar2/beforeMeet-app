// 핵심 화면 단언(docs/spec/screens.md 개요 "공개 전 현황", 사례 "갈린 지점").
// - 공개 전: 누가 냈는지와 수만 보이고, 남의 답 내용은 화면(DOM)에 없다. 공개 조건 문장은 안건마다 한 번.
// - 공개 뒤: 갈린 지점이 근거로 인용한 답 칸에만 "갈림"이 붙는다(고정 응답 1번 후보 = 첫 답 PM, 세 번째 답 백엔드).
import { expect, test, type Locator, type Page } from "@playwright/test";
import { cmd, getView, seedMeeting } from "./helpers";

const CONDITION = "답할 사람이 모두 내거나 여는 사람이 먼저 공개하면 한꺼번에 열립니다.";

const caseList = (page: Page) => page.getByRole("list", { name: /^안건 \d+의 사례$/ });

test("공개 전 현황과 잠긴 사례: 수·이름만 있고 답 내용은 DOM에 없다", async ({ page, request }) => {
  const seeded = await seedMeeting(request, "cases-open");
  const [pm, design, backend, infra] = seeded.participants;
  const target = (await getView(request, pm.token)).cases[0] as { id: string; question?: string };
  const question = target.question ?? "";
  const marks: string[] = [];
  for (const p of [design, backend]) {
    const answer = `LOCKED-ANSWER-${p.roleLabel}-7f3a`;
    const reason = `LOCKED-REASON-${p.roleLabel}-7f3a`;
    marks.push(answer, reason);
    await cmd(request, p.token, { type: "answer-case", caseId: target.id, stance: "answer", answer, reason, cardIds: [] });
  }

  // 여는 사람의 개요: 잠긴 사례마다 한 행(수 2/4, 아직 낸 사람 이름), 공개 조건은 섹션에 한 번
  await page.goto(pm.link);
  const section = page.getByRole("region", { name: "공개 전 현황" });
  await expect(section).toBeVisible();
  await expect(section.getByText(CONDITION, { exact: false })).toHaveCount(1);
  const row = section.getByRole("listitem").filter({ hasText: question.slice(0, 20) });
  await expect(row).toContainText("2/4");
  await expect(row).toContainText(`${pm.roleLabel} ${pm.name}`);
  await expect(row).toContainText(`${infra.roleLabel} ${infra.name}`);
  await expect(row).not.toContainText(`${design.roleLabel} ${design.name}`);
  const overviewHtml = await page.content();
  for (const m of marks) expect(overviewHtml, "공개 전 개요에 남의 답 내용이 없다").not.toContain(m);

  // 여는 사람의 사례 탭: 행 메타 "제출 2/4", 펼친 역할 카드 줄에서 낸 사람은 잠김("비공개로 냈음"), 아직은 "아직", 나는 내 카드.
  // 공개 조건은 안건마다 한 번
  await page.goto(`${pm.link}?tab=cases`);
  const caseRow = caseList(page).getByRole("listitem").filter({ hasText: question }).first();
  await expect(caseRow).toContainText("제출 2/4");
  const roles = caseRow.getByRole("list", { name: "답할 사람" }).getByRole("listitem");
  await expect(roles).toHaveCount(4);
  for (const p of [design, backend]) {
    await expect(roles.filter({ hasText: p.name }), `${p.roleLabel}: 낸 사람은 잠김`).toHaveAttribute("data-state", "locked");
    await expect(roles.filter({ hasText: p.name })).toContainText("비공개로 냈음");
  }
  await expect(roles.filter({ hasText: infra.name }), "아직 안 낸 사람").toHaveAttribute("data-state", "pending");
  await expect(roles.filter({ hasText: infra.name })).toContainText("아직");
  await expect(roles.filter({ hasText: pm.name }), "나는 내 카드(답 쓰기)").toHaveAttribute("data-state", "mine");
  await expect(roles.filter({ hasText: pm.name }).getByRole("form", { name: "내 답 내기" })).toBeVisible();
  await expect(page.getByText(CONDITION, { exact: false })).toHaveCount(1);
  const casesHtml = await page.content();
  for (const m of marks) expect(casesHtml, "공개 전 사례 탭에 남의 답 내용이 없다").not.toContain(m);

  // 아직 안 낸 참석자도 같다
  await page.goto(`${infra.link}?tab=cases`);
  await expect(caseList(page).getByRole("listitem").filter({ hasText: question })).toContainText("제출 2/4");
  const infraHtml = await page.content();
  for (const m of marks) expect(infraHtml, "공개 전 참석자 화면에 남의 답 내용이 없다").not.toContain(m);
});

test("공개 뒤 갈린 지점: 근거로 인용된 답 칸에만 '갈림'이 붙는다", async ({ page, request }) => {
  const seeded = await seedMeeting(request, "triaged");
  const [pm, design, backend, infra] = seeded.participants;
  // 역할별 답 카드의 머리 표시("갈림"). 카드는 이름으로 찾는다(씨앗 답 문장에는 참석자 이름이 없다).
  const header = (p: Page | Locator, who: { roleLabel: string; name: string }) =>
    p.getByRole("list", { name: "역할별 답" }).getByRole("listitem").filter({ hasText: who.name }).locator("[data-split-mark]");

  for (const viewer of [pm, design]) {
    await page.goto(`${viewer.link}?tab=cases`);
    const rows = caseList(page).getByRole("listitem");
    const split = rows.filter({ hasText: /갈린 지점 \d+ · / });
    await expect(split, `${viewer.roleLabel}: 갈린 사례 행은 하나`).toHaveCount(1);
    await expect(rows.filter({ hasNotText: /갈린 지점 \d+ · / })).toHaveCount(1);
    await expect(split).toContainText("갈린 지점 2 · [고정 응답]");

    const toggle = split.locator("button[aria-expanded]").first();
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    // 요지 항목(바로 아래 li)은 2개. 각 항목 안에는 그 갈린 지점이 근거로 인용한 것만 인용 카드로 있다(1번: PM·백엔드의 공개된 답).
    const splitItems = split.getByRole("list", { name: "이 사례의 갈린 지점" }).locator(":scope > li");
    await expect(splitItems).toHaveCount(2);
    const firstQuotes = splitItems.filter({ hasText: "한 참석자만 아는 제약" }).getByRole("list", { name: "갈렸다고 본 근거" }).getByRole("listitem");
    await expect(firstQuotes).toHaveCount(2);
    await expect(firstQuotes.filter({ hasText: `${pm.roleLabel} · ${pm.name} · 공개된 답` })).toHaveCount(1);
    await expect(firstQuotes.filter({ hasText: `${backend.roleLabel} · ${backend.name} · 공개된 답` })).toHaveCount(1);
    // 1번 후보는 PM(첫 답)과 백엔드(세 번째 답)의 답을 인용했다. 2번 후보는 카드만 인용해 답 칸에는 붙지 않는다.
    await expect(header(split, pm)).toHaveText(/^갈림/);
    await expect(header(split, backend)).toHaveText(/^갈림/);
    await expect(header(split, design), "인용되지 않은 답에는 표시가 없다").toHaveCount(0);
    await expect(header(split, infra), "인용되지 않은 답에는 표시가 없다").toHaveCount(0);
    // 그 카드들은 공개된 답 카드로 그려져 있다(표시가 없는 것이 카드가 없어서가 아니다)
    await expect(split.getByRole("list", { name: "역할별 답" }).getByRole("listitem")).toHaveCount(4);
  }

  // 분류함 상세(여는 사람): 처리된 1번 항목의 관련 사례 답에서도 같은 칸만
  await page.goto(`${pm.link}?tab=triage`);
  await page.getByRole("tab", { name: /^처리됨/ }).click();
  await page.getByRole("button").filter({ hasText: "한 참석자만 아는 제약" }).first().click();
  const detail = page.getByRole("region", { name: /한 참석자만 아는 제약/ });
  // 근거 인용 카드가 먼저 보이고(인용한 PM·백엔드의 공개된 답), 관련 사례의 답 전체는 접기 줄 안에 있다.
  const quotes = detail.getByRole("list", { name: "갈렸다고 본 근거" }).getByRole("listitem");
  await expect(quotes).toHaveCount(2);
  await expect(quotes.filter({ hasText: `${pm.roleLabel} · ${pm.name} · 공개된 답` })).toHaveCount(1);
  await expect(quotes.filter({ hasText: `${backend.roleLabel} · ${backend.name} · 공개된 답` })).toHaveCount(1);
  await detail.getByRole("button", { name: /관련 사례의 답/ }).click();
  await expect(header(detail, pm)).toHaveText(/^갈림/);
  await expect(header(detail, backend)).toHaveText(/^갈림/);
  await expect(header(detail, design), "인용되지 않은 답에는 표시가 없다").toHaveCount(0);
  await expect(detail.getByRole("list", { name: "역할별 답" }).getByRole("listitem").filter({ hasText: design.name })).toHaveCount(1);

  // 카드를 인용한 항목(2번): 인용 카드 윗줄은 "역할 · 이름 · 입장 카드"까지만. 출처·본인 확정·시각은 "근거 출처 보기"를 펼쳐야 보인다.
  await page.getByRole("button").filter({ hasText: "무엇을 앞에 둘지" }).first().click();
  const cardDetail = page.getByRole("region", { name: /무엇을 앞에 둘지/ });
  const cardQuotes = cardDetail.getByRole("list", { name: "갈렸다고 본 근거" }).getByRole("listitem");
  await expect(cardQuotes).toHaveCount(2);
  await expect(cardQuotes.filter({ hasText: `${pm.roleLabel} · ${pm.name} · 입장 카드` })).toHaveCount(1);
  await expect(cardQuotes.filter({ hasText: "본인 확정" })).toHaveCount(0);
  const detailToggle = cardDetail.getByRole("button", { name: /^근거 출처 보기/ });
  await expect(detailToggle).toHaveAttribute("aria-expanded", "false");
  await detailToggle.click();
  await expect(cardQuotes.filter({ hasText: "본인 확정" })).toHaveCount(2);
});
