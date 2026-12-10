// 핵심 화면 단언(docs/spec/screens.md 개요 "공개 전 현황", 사례 "갈린 지점").
// - 공개 전: 누가 냈는지와 수만 보이고, 남의 답 내용은 화면(DOM)에 없다. 공개 조건 문장은 개요의 공개 전 현황에 한 번(사례 탭에는 없다, E4 4차).
// - 공개 뒤: 갈린 지점이 근거로 인용한 답 칸에만 "갈림"이 붙는다(고정 응답 1번 후보 = 첫 답 PM, 세 번째 답 백엔드).
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { chooseByKeyboard, cmd, openFold, expectAcceptInFirstScreen, expectFocusNotLost, expectTriageLeadOnScreen, getView, seedMeeting, type SeededPerson } from "./helpers";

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
  // 공개 전 현황은 안건 아래 접기 줄(E4 6차, 요약 "잠긴 사례 n개"): 펼쳐서 본다
  const section = page.locator("#overview-lock");
  await expect(section.getByRole("button", { name: /공개 전 현황.*잠긴 사례 \d+개/ })).toBeVisible();
  await openFold(page, "공개 전 현황", section);
  await expect(section.getByText(CONDITION, { exact: false })).toHaveCount(1);
  const row = section.getByRole("listitem").filter({ hasText: question.slice(0, 20) });
  await expect(row).toContainText("2/4");
  await expect(row).toContainText(`${pm.roleLabel} ${pm.name}`);
  await expect(row).toContainText(`${infra.roleLabel} ${infra.name}`);
  await expect(row).not.toContainText(`${design.roleLabel} ${design.name}`);
  const overviewHtml = await page.content();
  for (const m of marks) expect(overviewHtml, "공개 전 개요에 남의 답 내용이 없다").not.toContain(m);

  // 여는 사람의 사례 탭: 행 메타 "제출 2/4", 펼친 역할 카드 줄에서 낸 사람은 잠김("비공개로 냈음"), 아직은 "아직", 나는 내 카드.
  // 사례 탭에는 공개 조건 문단(두 문장)을 두지 않는다(E4 4차: 개요의 공개 전 현황에 한 번, 미제출 기록은 공개 확인 창이 말한다).
  // 답할 차례에는 탭 머리 설명이 "공개 전에는 여는 사람도 …"이고, 답을 낸 뒤 기다리는 동안에만 공개 조건 한 문장이 머리 설명에 온다(아래).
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
  await expect(page.locator("#cases-lead")).toContainText("공개 전에는 여는 사람도 남의 답을 볼 수 없습니다.");
  await expect(page.getByText(CONDITION, { exact: false }), "답할 차례의 사례 탭에는 공개 조건 문장이 없다").toHaveCount(0);
  const casesHtml = await page.content();
  for (const m of marks) expect(casesHtml, "공개 전 사례 탭에 남의 답 내용이 없다").not.toContain(m);

  // 아직 안 낸 참석자도 같다
  await page.goto(`${infra.link}?tab=cases`);
  await expect(caseList(page).getByRole("listitem").filter({ hasText: question })).toContainText("제출 2/4");
  const infraHtml = await page.content();
  for (const m of marks) expect(infraHtml, "공개 전 참석자 화면에 남의 답 내용이 없다").not.toContain(m);
  // 답할 사례가 둘이면 첫 사례만 펼친다. 접힌 둘째 행에도 "답할 사례"가 보이고 행 버튼 이름에 든다(#47 검토 낮음 1).
  const toAnswer = page.getByRole("button", { name: /^사례 \d+\. 답할 사례\. / });
  await expect(toAnswer).toHaveCount(2);
  await expect(toAnswer.first()).toHaveAttribute("aria-expanded", "true");
  await expect(toAnswer.last()).toHaveAttribute("aria-expanded", "false");
  const secondRow = toAnswer.last().locator("xpath=ancestor::li[@id][1]");
  await expect(secondRow.getByText("답할 사례", { exact: true }), "접힌 행의 '답할 사례' 표시(보이는 글자)").toBeVisible();
  // 답 양식이 보이는 사례에는 상황 문장이 질문 바로 아래 펼친 채 보인다(질문은 상황 없이 뜻을 알 수 없다. #50 검토 높음). 판별 이유만 접힘.
  const firstRow = toAnswer.first().locator("xpath=ancestor::li[@id][1]");
  await expect(firstRow.getByRole("form", { name: "내 답 내기" })).toBeVisible();
  const firstId = await firstRow.getAttribute("id");
  const scenario = ((await getView(request, infra.token)).cases as unknown as { id: string; scenario: string }[]).find((c) => c.id === firstId)!.scenario;
  await expect(firstRow.getByText(scenario, { exact: true }), "답 양식과 함께 상황 문장이 보인다").toBeVisible();

  // 답을 다 낸 참석자(디자인)는 기다린다: 사례 탭 머리 설명에 공개 조건 한 문장(보이는 글자), 같은 "잠긴 사례 n개" 줄은 머리 한 번.
  // 참석자의 개요 공개 전 현황에도 공개 조건이 보인다(E4 4차 검토 M2·L6).
  const designView = await getView(request, design.token);
  for (const c of designView.cases.filter((x) => x.status === "open" && x.answerTargets.includes(design.id) && !x.myAnswer)) {
    await cmd(request, design.token, { type: "answer-case", caseId: c.id, stance: "answer", answer: `WAIT-ANSWER-${design.roleLabel}`, reason: "기다림 확인", cardIds: [] });
  }
  await page.goto(`${design.link}?tab=cases`);
  const lead = page.locator("#cases-lead");
  await expect(lead.getByRole("heading", { level: 2 })).toHaveText(/^잠긴 사례 \d+개 · 답을 기다리는 중$/);
  await expect(lead.getByText(CONDITION, { exact: false }), "기다리는 동안 사례 탭에 공개 조건 한 문장").toBeVisible();
  await expect(page.getByText(/^잠긴 사례 \d+개 · 답을 기다리는 중$/), "같은 문장을 안건 줄에서 다시 쓰지 않는다").toHaveCount(1);
  await page.goto(design.link);
  await openFold(page, "공개 전 현황", page.locator("#overview-lock"));
  await expect(page.locator("#overview-lock").getByText(CONDITION, { exact: false }), "참석자 개요의 공개 조건").toBeVisible();

  // 여는 사람도 답을 다 내면 머리는 기다림이다. 사례가 없는 안건 2의 사례 만들기는 머리 옆 보조 버튼으로 첫 화면(1440·390)에 남고,
  // 안건 2 구역에는 상태 줄("사례 없음")만 두고 같은 버튼을 다시 두지 않는다(#47 검토 M2).
  const pmView = await getView(request, pm.token);
  for (const c of pmView.cases.filter((x) => x.status === "open" && x.answerTargets.includes(pm.id) && !x.myAnswer)) {
    await cmd(request, pm.token, { type: "answer-case", caseId: c.id, stance: "answer", answer: `WAIT-ANSWER-${pm.roleLabel}`, reason: "기다림 확인", cardIds: [] });
  }
  const agenda2 = pmView.agenda[1].id;
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`${pm.link}?tab=cases`);
    const pmLead = page.locator("#cases-lead");
    await expect(pmLead.getByRole("heading", { level: 2 })).toHaveText(/^잠긴 사례 \d+개 · 답을 기다리는 중$/);
    await expect(pmLead.getByRole("button", { name: "안건 2 · AI로 사례 만들기", exact: true }), `${width}: 안건 2 사례 만들기가 첫 화면에`).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: /AI로 사례 만들기$/ }), `${width}: 같은 버튼을 안건 구역에 다시 두지 않는다`).toHaveCount(1);
    await expect(page.locator(`[id="${agenda2}"]`).getByText("사례 없음", { exact: true }), `${width}: 안건 2 구역의 상태 줄`).toBeVisible();
  }

  // 내가 답할 사례가 남은 동안은 공개된 사례를 펼치지 않는다: 위의 공개 행이 답 칸을 밀어내지 않는다(#47 검토 M1).
  await cmd(request, pm.token, { type: "reveal-case", caseId: target.id, force: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${infra.link}?tab=cases`);
  await expect(page.locator("#cases-lead").getByRole("heading", { level: 2 })).toHaveText("답할 사례 1개");
  const revealedToggle = page.locator(`[id="${target.id}"]`).locator("button[aria-expanded]").first();
  await expect(revealedToggle, "답할 사례가 남았으면 공개된 사례는 접혀 있다").toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("list", { name: "역할별 답" })).toBeHidden();
  const form = page.getByRole("form", { name: "내 답 내기" });
  await expect(form).toHaveCount(1);
  await expect(form, "남은 사례의 답 양식이 펼쳐져 있다").toBeVisible();
});

test("공개 뒤 갈린 지점: 근거로 인용된 답 칸에만 '갈림'이 붙는다", async ({ page, request }) => {
  test.setTimeout(240_000);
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
    // 요지 항목(바로 아래 li)은 2개. 인용 카드는 접혀 있고 "근거 n개 보기"로 펼친다(이름에 어느 요지인지 들어 있다).
    // 펼치면 그 갈린 지점이 근거로 인용한 것만 인용 카드로 있다(1번: PM·백엔드의 공개된 답).
    const splitItems = split.getByRole("list", { name: "이 사례의 갈린 지점" }).locator(":scope > li");
    await expect(splitItems).toHaveCount(2);
    const firstItem = splitItems.filter({ hasText: "한 참석자만 아는 제약" });
    const firstQuotes = firstItem.getByRole("list", { name: "갈렸다고 본 근거" }).getByRole("listitem");
    await expect(firstQuotes, "접힌 요지에는 인용 카드가 보이지 않는다").toHaveCount(0);
    const quoteToggle = firstItem.getByRole("button", { name: /^근거 2개 보기\s*: \[고정 응답\] 한 참석자만/ });
    await expect(quoteToggle).toHaveAttribute("aria-expanded", "false");
    await quoteToggle.click();
    await expect(firstItem.getByRole("button", { name: /^접기\s*: / })).toHaveAttribute("aria-expanded", "true");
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

    // 요지의 인용 카드와 아래 답 카드는 같은 사람을 같은 역할 톤으로 가리키고, "갈림" 표시는 요지가 인용한 답의 카드에만 있다.
    const toneOf = (l: Locator) => l.first().evaluate((el) => (el.matches("[data-role-tone]") ? el : el.querySelector("[data-role-tone]"))?.getAttribute("data-role-tone") ?? null);
    const answerCard = (who: { name: string }) => split.getByRole("list", { name: "역할별 답" }).getByRole("listitem").filter({ hasText: who.name });
    for (const who of [pm, backend]) {
      const quote = firstQuotes.filter({ hasText: `${who.roleLabel} · ${who.name} · 공개된 답` });
      const tone = await toneOf(quote);
      expect(tone, `${who.roleLabel}: 인용 카드 톤`).not.toBeNull();
      expect(await toneOf(answerCard(who)), `${who.roleLabel}: 인용 카드와 답 카드의 역할 톤이 같다`).toBe(tone);
    }
    const quotedAnswers = await firstQuotes.filter({ hasText: "공개된 답" }).count();
    const markedCards = await split.getByRole("list", { name: "역할별 답" }).locator("[data-split-mark]").count();
    expect(markedCards, "답 카드의 '갈림' 수 = 요지가 인용한 공개된 답 수(카드만 인용한 2번 요지는 답 카드에 표시를 더하지 않는다)").toBe(quotedAnswers);
    // 사례 탭의 큰 문장은 사례 질문: 답 카드 줄 위의 요지 문장은 질문보다 작다
    const questionSize = await split.getByRole("heading", { level: 3 }).first()
      .evaluate((el) => Math.max(...[el, ...el.querySelectorAll("*")].map((n) => Number.parseFloat(getComputedStyle(n).fontSize))));
    const summarySize = await splitItems.first().locator("[data-divergence-summary]")
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
    expect(summarySize, `요지 ${summarySize}px < 사례 질문 ${questionSize}px`).toBeLessThan(questionSize);
  }

  // 분류함 상세(여는 사람): 처리된 1번 항목의 관련 사례 답에서도 같은 칸만. 씨앗은 모두 분류한 상태라 처리됨 목록이 바로 보인다.
  await page.goto(`${pm.link}?tab=triage`);
  await expect(page.locator("#triage-queue-done").getByRole("heading", { name: /^처리됨 \d+개$/ })).toBeVisible();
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

  // 같은 씨앗 회의로 분류함 흐름을 이어서 본다(e2e 서버의 회의 만들기 한도 때문에 회의를 새로 만들지 않는다).
  await triageFlows(page, request, pm);
});

type TriageItem = { id: string; status: string; summary: string; mergedInto: string | null; inform: { what: string } | null };
const NO_ARGS = { category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null } as const;

/**
 * 분류함(여는 사람): 연속 수락이 첫 화면 안에서 끊기지 않고, 끝나면 완료 상태, ⋯ 동작은 키보드로 닿으며, 상태 4종이 보인다.
 * 처리된 항목을 되돌려 가며 본다. 고정 응답의 갈린 지점은 3개: 한 참석자만 아는 제약(정보 공유), 무엇을 앞에 둘지(회의에서 정함), 회의 목적(목적 확인).
 */
async function triageFlows(page: Page, request: APIRequestContext, pm: SeededPerson) {
  const items = async () => (await getView(request, pm.token)).divergences as unknown as TriageItem[];
  const reopenAll = async () => {
    for (const d of (await items()).filter((x) => x.status !== "candidate" && x.status !== "merged")) {
      await cmd(request, pm.token, { type: "triage-divergence", divergenceId: d.id, ...NO_ARGS, action: "reopen" });
    }
  };
  const lead = page.locator("#triage-lead");
  const switcher = page.getByRole("tablist", { name: "분류함 목록" });
  // 지금 카드(수락 버튼이 든 갈린 지점 카드)와 그 위끝 y. 다음 카드 등장 전환(.enter-rise, 8px)이 끝난 뒤에 잰다.
  const currentCard = page.locator("section[id]").filter({ has: page.locator("#triage-accept-submit") });
  const cardTop = async () => {
    await expect(page.locator("[data-enter]"), "카드 등장 전환이 끝난 뒤에 잰다").toHaveCount(0);
    return (await currentCard.boundingBox())?.y ?? -1;
  };
  // 카드 등장 전환(enter-rise)이 시작된 카드의 id를 모은다(시작 이벤트라 짧은 전환도 놓치지 않는다).
  const recordEnter = () => page.evaluate(() => {
    const w = window as unknown as { __enter?: string[] };
    w.__enter = [];
    document.addEventListener("animationstart", (e) => { if (e.animationName === "enter-rise") w.__enter!.push((e.target as HTMLElement).id); }, true);
  });
  const entered = () => page.evaluate(() => (window as unknown as { __enter: string[] }).__enter.splice(0));
  const twoFrames = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

  await test.step("1440×900에서 후보 3개를 잇달아 수락: 수락 버튼은 매번 첫 화면 안(여백 40px 이상), 처리 결과와 다음 카드 등장이 카드를 밀지 않는다", async () => {
    await reopenAll();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${pm.link}?tab=triage`);
    await expect(lead).toContainText("후보 3개 중 0개 분류함");
    await expect(switcher, "처리됨이 0개면 후보/처리됨 전환을 그리지 않는다").toHaveCount(0);
    await recordEnter();
    const top0 = await cardTop();
    // 수락 전 화면에서 "수락해야 브리프에 들어간다"는 한 곳에만
    await expect(page.getByText(/브리프에 들어/), "수락 전: 브리프에 들어가는 조건은 한 번").toHaveCount(1);
    // 그 한 곳은 탭 머리 받침(E4 6차, 카드 바닥 문장은 뺐다)
    await expect(lead.getByText("AI가 찾은 후보입니다. 수락한 것만 브리프에 들어갑니다.", { exact: true })).toBeVisible();
    for (let n = 1; n <= 3; n += 1) {
      // 둘째 수락은 움직임 줄이기(prefers-reduced-motion)에서: 다음 카드가 떠오르지 않는다
      await page.emulateMedia({ reducedMotion: n === 2 ? "reduce" : "no-preference" });
      await expectAcceptInFirstScreen(page, `일반 회의 수락 ${n}`);
      await page.locator("#triage-accept-submit").click();
      await expectTriageLeadOnScreen(page, n < 3 ? `후보 3개 중 ${n}개 분류함` : "모두 분류했습니다", `일반 회의 수락 ${n} 뒤`);
      if (n === 3) break;
      // 처리 결과는 머리 설명 자리에 성공색·600으로, 누른 수락 버튼이 사라지면 포커스는 다음 카드로
      const status = lead.getByRole("status");
      await expect(status).toHaveText("수락했습니다. 브리프에 들어갑니다.");
      await expect(status.getByText("수락했습니다. 브리프에 들어갑니다.")).toHaveCSS("font-weight", "600");
      await expect(page.locator("section:focus")).toHaveCount(1);
      const nextId = await page.locator("section:focus").getAttribute("id");
      expect(await cardTop(), `수락 ${n} 뒤 다음 카드가 같은 자리(처리 결과·전환·처리됨 전환이 카드를 밀지 않는다)`).toBe(top0);
      expect(await entered(), n === 1 ? "수락 뒤 들어온 다음 카드가 한 번 떠오른다" : "움직임 줄이기면 떠오르지 않는다").toEqual(n === 1 ? [nextId] : []);
      // 처리됨이 생기면 탭 머리 오른쪽에 조각 선택(E4 6차: 14px, 고르지 않은 조각은 면 없음). 탭 역할·이름은 그대로
      const doneTab = switcher.getByRole("tab", { name: `처리됨 ${n}개` });
      await expect(doneTab).toHaveAttribute("aria-selected", "false");
      await expect(switcher.getByRole("tab", { name: `후보 ${3 - n}개` })).toHaveAttribute("aria-selected", "true");
      await expect(doneTab).toHaveCSS("font-size", "14px");
      await expect(doneTab).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      if (n === 1) {
        // J/K 이동에는 등장 전환이 없다
        await page.keyboard.press("KeyJ");
        await expect(page.locator("section:focus")).not.toHaveAttribute("id", nextId ?? "");
        await twoFrames();
        expect(await entered(), "J/K로 옮긴 카드는 떠오르지 않는다").toEqual([]);
        await expect(page.locator("[data-enter]")).toHaveCount(0);
        await page.keyboard.press("KeyK");
        await expect(page.locator("section:focus")).toHaveAttribute("id", nextId ?? "");
        // 전환은 탭이다: 누르면 그 탭이 열리고(aria-selected, 패널 이름), ←/→·Home/End로 옮기며 바로 연다. 옮겨도 카드 등장 전환은 없다
        const queueTab = switcher.getByRole("tab", { name: "후보 2개" });
        await doneTab.click();
        await expect(doneTab).toHaveAttribute("aria-selected", "true");
        await expect(doneTab).toBeFocused();
        await expect(page.locator("#triage-panel-done")).toHaveAttribute("aria-labelledby", "triage-tab-done");
        await expect(page.locator("#triage-panel-done").getByRole("list", { name: "처리한 갈린 지점" })).toBeVisible();
        await page.keyboard.press("ArrowLeft");
        await expect(queueTab).toHaveAttribute("aria-selected", "true");
        await expect(queueTab).toBeFocused();
        await expect(page.locator("#triage-panel-queue")).toHaveAttribute("aria-labelledby", "triage-tab-queue");
        await page.keyboard.press("End");
        await expect(doneTab).toHaveAttribute("aria-selected", "true");
        await expect(doneTab).toBeFocused();
        await page.keyboard.press("Home");
        await expect(queueTab).toHaveAttribute("aria-selected", "true");
        await expect(queueTab).toBeFocused();
        await page.keyboard.press("ArrowRight");
        await expect(doneTab).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("ArrowRight");
        await expect(queueTab).toHaveAttribute("aria-selected", "true");
        await expect(page.locator(`section[id="${nextId}"]`), "후보 탭으로 돌아오면 고르던 카드 그대로").toBeVisible();
        await twoFrames();
        expect(await entered(), "후보/처리됨 전환에는 카드 등장 전환이 없다").toEqual([]);
      }
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // 마지막 후보를 처리한 직후: 빈 패널이 아니라 다 분류한 화면. 28/700 큰 문장 + 서버 값 요약(결과 문장 대신) + 처리됨 목록을 바로,
    // 후보가 0개라 전환은 없다. 머리의 다음 행동은 브리프(게시 전). 포커스는 처리됨 목록 묶음으로.
    await expect(lead.getByRole("heading", { level: 2 })).toHaveCSS("font-size", "21px");
    await expect(lead.getByRole("status")).not.toContainText("수락했습니다");
    await expect(lead.getByRole("status")).toContainText("정보 공유 1");
    await expect(switcher).toHaveCount(0);
    const queueDone = page.locator("#triage-queue-done");
    await expect(queueDone).toBeFocused();
    await expect(queueDone.getByRole("heading", { name: "처리됨 3개" })).toBeVisible();
    await expect(queueDone.getByRole("list", { name: "처리한 갈린 지점" }).getByRole("listitem")).toHaveCount(3);
    await expect(lead.getByRole("button", { name: "브리프 탭으로 가기" })).toBeVisible();
    // 목록에서 고르면 그 처리 항목 카드가 위에 열리고 포커스
    await queueDone.getByRole("button").first().click();
    await expect(page.locator("section:focus")).toHaveCount(1);
  });

  await test.step("브리프를 게시한 뒤에는 끝난 단계를 다음 행동으로 안내하지 않는다", async () => {
    const draft = (await getView(request, pm.token)).brief.draft;
    await cmd(request, pm.token, { type: "publish-brief", organizerNote: "회의 첫 10분은 브리프를 읽습니다.", expectedInputHash: draft?.inputHash ?? "" });
    await page.reload();
    await expect(lead.getByRole("heading", { level: 2 })).toHaveText("모두 분류했습니다");
    await expect(lead).toContainText("브리프 v1에 반영됨");
    await expect(lead.getByRole("button", { name: "브리프 탭으로 가기" })).toHaveCount(0);
  });

  await test.step("직접 추가 양식을 취소하면 포커스는 body가 아니라 연 자리('직접 추가')로 돌아온다", async () => {
    const add = lead.getByRole("button", { name: "직접 추가" });
    await add.click();
    await expect(add).toHaveAttribute("aria-expanded", "true");
    const form = page.getByRole("form", { name: "분류 항목 직접 추가" });
    await form.getByRole("button", { name: "취소", exact: true }).click();
    await expect(form).toHaveCount(0);
    await expectFocusNotLost(page, "직접 추가 취소 뒤");
    await expect(add).toBeFocused();
    await expect(add).toHaveAttribute("aria-expanded", "false");
  });

  await test.step("목록에서 고르면 카드로 포커스, ⋯ 뒤 동작(요지 고치기·전달 내용 고치기·보류·병합)은 키보드로 닿고 같은 명령을 보낸다", async () => {
    await reopenAll();
    await page.goto(`${pm.link}?tab=triage`);
    const all = await items();
    const constraint = all.find((d) => d.summary.includes("한 참석자만 아는 제약"))!;
    const priority = all.find((d) => d.summary.includes("무엇을 앞에 둘지"))!;
    const goal = all.find((d) => d.summary.includes("회의 목적"))!;
    const pick = async (d: TriageItem, listed = true) => {
      const card = page.locator(`section[id="${d.id}"]`);
      if (listed) {
        await page.getByRole("region", { name: "분류할 항목" }).getByRole("button").filter({ hasText: d.summary.slice(8, 24) }).click();
        await expect(card, "목록에서 고르면 그 카드로 포커스").toBeFocused();
      } else {
        // 후보가 하나 남아 그 카드가 위에 열려 있으면 아래 목록은 그리지 않는다(같은 항목). 앞 처리 뒤 포커스는 이미 그 카드에 있다
        await expect(page.getByRole("region", { name: "분류할 항목" })).toHaveCount(0);
        await expect(card, "남은 하나의 카드로 포커스").toBeFocused();
      }
      // html은 부드러운 스크롤이라 맞춤이 끝날 때까지 기다린다
      await expect.poll(async () => (await card.boundingBox())?.y ?? -1, { message: "카드 머리가 화면 안" }).toBeGreaterThanOrEqual(0);
      return card;
    };
    const more = (card: Locator) => card.getByRole("button", { name: "이 항목 다른 동작" });

    // 요지 고치기: 요지 칸이 열리고 포커스, 칸 다음 Tab이 곧 수락(입력 → 수락 순서)
    let card = await pick(priority);
    await chooseByKeyboard(page, more(card), /요지 고치기/, "요지 고치기");
    const summaryBox = card.getByLabel("요지");
    await expect(summaryBox).toBeFocused();
    await summaryBox.fill("결제 확인 중 화면과 다시 결제 막기 중 무엇을 먼저 둘지가 갈린다.");
    await page.keyboard.press("Tab");
    await expect(card.getByRole("button", { name: "수락", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await items()).find((d) => d.id === priority.id)).toMatchObject({ status: "accepted", summary: "결제 확인 중 화면과 다시 결제 막기 중 무엇을 먼저 둘지가 갈린다." });

    // 전달 내용 고치기: 전달 내용 입력이 열리고 그 안으로 포커스, 고친 내용으로 수락
    card = await pick(constraint);
    await chooseByKeyboard(page, more(card), /전달 내용 고치기/, "전달 내용 고치기");
    const informFields = card.getByRole("group", { name: /정보 공유/ });
    await expect(informFields.locator(":focus")).toHaveCount(1);
    await informFields.getByLabel("무엇을").fill("결제사 응답은 최대 30초까지 늦을 수 있다는 한도");
    await card.getByRole("button", { name: "수락", exact: true }).click();
    await expect.poll(async () => (await items()).find((d) => d.id === constraint.id)).toMatchObject({ status: "accepted", inform: { what: "결제사 응답은 최대 30초까지 늦을 수 있다는 한도" } });

    // 보류 → 보류 풀기 → 수락
    card = await pick(goal, false);
    await chooseByKeyboard(page, more(card), /^보류/, "보류");
    await expect.poll(async () => (await items()).find((d) => d.id === goal.id)?.status).toBe("snoozed");
    card = page.locator(`section[id="${goal.id}"]`);
    await chooseByKeyboard(page, more(card), /보류 풀기/, "보류 풀기");
    await expect.poll(async () => (await items()).find((d) => d.id === goal.id)?.status).toBe("candidate");
    await card.getByRole("button", { name: "수락", exact: true }).click();
    await expect(page.locator("#triage-queue-done")).toContainText("처리됨 3개");

    // 병합: 같은 안건의 수락 항목만 대상으로 보이고, 고르면 이 항목은 병합으로 처리된다(정보 공유 항목을 다시 후보로 돌려서)
    await cmd(request, pm.token, { type: "triage-divergence", divergenceId: constraint.id, ...NO_ARGS, action: "reopen" });
    await page.reload();
    card = page.locator(`section[id="${constraint.id}"]`);
    await expect(card).toBeVisible();
    await card.focus();
    await chooseByKeyboard(page, more(card), /^병합/, "병합");
    await card.getByLabel("합칠 대상").click();
    await expect(page.getByRole("option", { name: /회의 목적/ }), "다른 안건(회의 목적)의 항목은 대상에 없다").toHaveCount(0);
    await page.getByRole("option", { name: /무엇을 먼저 둘지/ }).click();
    await card.getByRole("button", { name: "병합", exact: true }).click();
    await expect.poll(async () => (await items()).find((d) => d.id === constraint.id)).toMatchObject({ status: "merged", mergedInto: priority.id });
    await expect(page.locator("#triage-queue-done")).toContainText("처리됨 3개");
  });

  await test.step("상태: 찾았는데 0개(빈 상태), 찾기 실패(다시 찾기 / 운영자 조치), 찾는 중(자리 표시)", async () => {
    type RunJson = { id: string; stage: string; targetId: string | null; status: string; error: string | null; retryable: boolean; finishedAt: string | null };
    const shape = async (mutate: (v: { divergences: unknown[]; paraphrases: unknown[]; runs: RunJson[] }) => void) => {
      await page.unroute("**/api/view");
      await page.route("**/api/view", async (route) => {
        const res = await route.fetch();
        const json = (await res.json()) as { view?: { divergences: unknown[]; paraphrases: unknown[]; runs: RunJson[] } };
        if (json.view) mutate(json.view);
        await route.fulfill({ response: res, json });
      });
      await page.goto(`${pm.link}?tab=triage`);
    };
    const withRun = (over: Partial<RunJson>) => (v: { divergences: unknown[]; paraphrases: unknown[]; runs: RunJson[] }) => {
      const base = v.runs.find((r) => r.stage === "compare" && r.targetId !== null)!;
      v.divergences = [];
      v.paraphrases = [];
      v.runs = [...v.runs.filter((r) => r.stage !== "compare"), { ...base, id: "run_e2e_state", ...over }];
    };

    // 갈린 지점은 모두 분류했고 바꿔 말하기 거절 신호 1건이 큐에 남은 때: 머리는 다 분류한 화면(28/700 + 서버 값 요약)이고
    // "남은 후보는 보류한 것뿐" 같은 틀린 설명을 쓰지 않는다. 신호는 큐(분류할 항목)에 그대로 남는다.
    await shape((v) => {
      const people = (v as unknown as { participants: { id: string }[] }).participants;
      v.paraphrases = [{ id: "para_e2e_signal", cardId: "card_e2e_none", cardRevision: 1, authorId: people[1].id, text: "바꿔 말한 문장", status: "rejected",
        reason: "뜻이 다릅니다", createdAt: "2026-11-01T00:00:00Z", respondedAt: "2026-11-01T00:01:00Z" }];
    });
    const leadTitle = lead.getByRole("heading", { level: 2 });
    await expect(leadTitle).toHaveText("모두 분류했습니다");
    await expect(leadTitle).toHaveCSS("font-size", "21px");
    await expect(lead.getByRole("status")).not.toContainText("보류");
    await expect(lead.getByRole("status")).toContainText("회의에서 정함");
    await expect(page.getByRole("region", { name: "분류할 항목" })).toContainText("바꿔 말하기 거절");

    await shape((v) => { v.divergences = []; v.paraphrases = []; });
    await expect(page.getByText("찾은 갈린 지점이 없습니다")).toBeVisible();
    await expect(page.getByRole("button", { name: "사례 탭으로 가기" })).toBeVisible();

    await shape(withRun({ status: "failed", error: "갈린 지점을 찾지 못했습니다. 잠시 뒤 다시 시도하세요.", retryable: true }));
    const failure = page.getByRole("alert").filter({ hasText: "갈린 지점을 찾지 못했습니다" });
    await expect(failure).toContainText("잠시 뒤 다시 시도하세요.");
    await expect(failure.getByRole("button", { name: "사례 탭에서 다시 찾기" })).toBeVisible();

    await shape(withRun({ status: "failed", error: "운영자가 AI 설정을 확인해야 합니다.", retryable: false }));
    await expect(failure).toContainText("운영자가 AI 설정을 확인해야 합니다.");
    await expect(failure.getByRole("button", { name: "사례 탭에서 다시 찾기" })).toHaveCount(0);
    await expect(failure.getByRole("button", { name: "사례 탭으로 가기" })).toBeVisible();

    await shape(withRun({ status: "running", error: null, finishedAt: null }));
    await expect(page.getByRole("status").filter({ hasText: "갈린 지점을 찾는 중입니다." })).toBeVisible();
    await page.unroute("**/api/view");
  });
}

// E4 6차: 브리프의 게시 자리는 문서 끝이다. 개요 할 일 "게시하러 가기"는 브리프 탭을 맨 위로 열지 않고 게시 버튼으로 스크롤·포커스를 옮긴다(1440, 검토 높음).
test("개요 '게시하러 가기'는 문서 끝의 게시 버튼을 화면 안에 보이고 포커스를 옮긴다", async ({ page, request }) => {
  const seeded = await seedMeeting(request, "triaged");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(seeded.organizer.link);
  await page.locator("#overview-todos").getByRole("button", { name: /^게시하러 가기/ }).click();
  const submit = page.locator("#brief-publish").getByRole("button", { name: "게시", exact: true });
  await expect(submit, "게시 버튼에 포커스").toBeFocused();
  await expect(submit, "게시 버튼이 화면 안").toBeInViewport();
});
