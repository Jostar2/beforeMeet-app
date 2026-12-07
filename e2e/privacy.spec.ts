// 화면 수준 누출 검사(domain.md 불변 조건 1·2, product.md "원문은 본인만").
// 참석자마다 작업물에 고유 표식을 붙여 넣고, 다른 참석자 페이지의 page.content()와 그 페이지가 받은
// 모든 /api/* 응답 본문에 표식이 없는지 본다. 제출 전·후, 공개 전·후, 판례 뒤.
// 같은 검사에서 본인 화면에는 표식이 있는지도 본다(검사가 헛돌지 않게).
import { expect, test, type Browser, type Page, type Request, type Response, type Route } from "@playwright/test";
import { call, cmd, confirmAiRun, getView, issuedPeople, waitRun } from "./helpers";

const RUN = Date.now().toString(36);
const mark = (kind: string, role: string) => `ZQ${kind}${role}${RUN}`; // ASCII만: JSON·HTML 이스케이프에 안 걸린다

interface Person {
  key: string; // 표식용 ASCII 이름
  name: string;
  role: string;
  token: string;
  id: string;
  page: Page;
  watch: Watch;
  art: string; // 작업물 1번 줄(입장 후보 근거 인용으로도 들어간다)
  artTail: string; // 작업물 2번 줄(인용되지 않는다)
  file: string; // 작업물 이름
  card: string; // 제출 전 카드 문장
  answer: string; // 공개 전 답
}

const isApi = (url: string | URL) => new URL(url).pathname.startsWith("/api/");

/**
 * 페이지가 보낸 /api/* 요청을 가로채, 응답 본문을 테스트 쪽에서 먼저 받아(route.fetch) 기록한 뒤 페이지에 그대로 넘긴다.
 * 응답 이벤트에서 본문을 나중에 읽으면 탭 이동(page.goto)과 겨룬다: 이동 직전에 이전 문서가 보낸 폴링 응답은
 * 문서가 바뀌면 브라우저가 본문을 버려 읽기가 끝나지 않았다(main CI 47630502453). 이 방식은 문서 수명과 상관없이 본문을 갖는다.
 * 엄격함은 그대로다: 본문을 받지 못한 요청이 있으면, 또는 페이지가 받은 /api 응답 중 기록되지 않은 것이 있으면 drain이 실패한다.
 * 본문 받기 1건에 상한(BODY_LIMIT_MS)을 둔다: 멈춘 응답이 테스트 제한 시간까지 끌지 않고, 그 주소와 원인과 함께 바로 실패한다.
 */
const BODY_LIMIT_MS = 20_000;
type Captured = { url: string; body: string } | { url: string; error: string };

class Watch {
  private pending: Promise<Captured>[] = [];
  private recorded = new WeakSet<Request>();
  private unrecorded: string[] = [];

  static async attach(page: Page): Promise<Watch> {
    const watch = new Watch();
    await page.route(isApi, (route) => { watch.pending.push(watch.record(route)); });
    // 대조: 페이지가 실제로 받은 /api 응답은 모두 위 가로채기를 거쳐 기록돼 있어야 한다.
    page.on("response", (res: Response) => {
      if (isApi(res.url()) && !watch.recorded.has(res.request())) watch.unrecorded.push(res.url());
    });
    return watch;
  }

  private async record(route: Route): Promise<Captured> {
    const req = route.request();
    this.recorded.add(req);
    const url = req.url();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`본문 받기가 ${BODY_LIMIT_MS / 1000}초를 넘었다`)), BODY_LIMIT_MS);
    });
    let response;
    let body: string;
    try {
      response = await Promise.race([route.fetch({ timeout: BODY_LIMIT_MS }), limit]);
      body = await Promise.race([response.text(), limit]);
    } catch (error) {
      // 본문을 받지 못했다: 원인과 함께 기록한다(drain이 실패한다). 페이지 요청은 실패로 끝낸다.
      void route.abort().catch(() => undefined);
      return { url, error: error instanceof Error ? error.message.split("\n")[0] : String(error) };
    } finally {
      clearTimeout(timer);
    }
    // 본문은 이미 기록했다. 그 사이 페이지가 다른 문서로 옮겨 요청이 취소됐으면 넘길 곳이 없을 뿐이다(기록을 기다리게 하지 않는다).
    void route.fulfill({ response }).catch(() => undefined);
    return { url, body };
  }

  async drain(): Promise<{ url: string; body: string }[]> {
    const list = this.pending;
    this.pending = [];
    const got = await Promise.all(list);
    const unread = got.flatMap((x) => ("error" in x ? [`${new URL(x.url).pathname}: ${x.error}`] : []));
    expect(unread, "읽지 못한 /api 응답").toEqual([]);
    const unrecorded = this.unrecorded;
    this.unrecorded = [];
    expect(unrecorded, "가로채기 없이 받은 /api 응답").toEqual([]);
    return got.flatMap((x) => ("body" in x ? [x] : []));
  }
}

const TABS = ["overview", "stance", "cases", "triage", "brief", "decisions"] as const;

/** 관찰자 화면의 모든 탭을 새로 열고 DOM과 /api 응답을 모은다. */
async function capture(p: Person, organizer: boolean, extraPaths: string[] = []): Promise<{ html: string[]; api: { url: string; body: string }[] }> {
  const html: string[] = [];
  const api: { url: string; body: string }[] = [];
  const link = `/p/${p.token}`;
  const visits = [...TABS.filter((t) => t !== "triage" || organizer).map((t) => `${link}?tab=${t}`), ...extraPaths];
  for (const path of visits) {
    await p.page.goto(path);
    if (path.startsWith("/p/")) {
      const tab = new URL(path, "http://x").searchParams.get("tab")!;
      await expect(p.page.locator(`#ws-tab-${tab}`)).toHaveAttribute("aria-selected", "true");
    } else {
      await expect(p.page.getByRole("heading", { level: 1 })).toBeVisible();
    }
    await expect(p.page.getByText(/불러오는 중/)).toHaveCount(0);
    html.push(await p.page.content());
    const got = await p.watch.drain();
    api.push(...got);
  }
  expect(api.some((r) => new URL(r.url).pathname === "/api/view"), `${p.role}: /api/view 응답을 받지 못함`).toBe(true);
  return { html, api };
}

/** 관찰자 화면(DOM·API 응답)에 forbidden이 하나도 없고 required는 모두 있다. */
async function expectScreen(p: Person, organizer: boolean, opts: { forbidden: string[]; required: string[]; extraPaths?: string[]; label: string }) {
  const { html, api } = await capture(p, organizer, opts.extraPaths);
  const all = [...html, ...api.map((r) => r.body)];
  for (const f of opts.forbidden) {
    const domHits = html.filter((h) => h.includes(f)).length;
    const apiHits = api.filter((r) => r.body.includes(f)).map((r) => new URL(r.url).pathname);
    expect({ mark: f, domHits, apiHits }, `${opts.label}: ${p.role} 화면에 남의 표식`).toEqual({ mark: f, domHits: 0, apiHits: [] });
  }
  for (const r of opts.required) expect(all.some((h) => h.includes(r)), `${opts.label}: ${p.role} 화면에 있어야 할 ${r}`).toBe(true);
}

async function newPerson(browser: Browser, base: Omit<Person, "page" | "watch" | "art" | "artTail" | "file" | "card" | "answer">): Promise<Person> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  return {
    ...base, page, watch: await Watch.attach(page),
    art: `${mark("ART", base.key)} 결제 실패 때 이 역할이 먼저 보는 조건이다.`,
    artTail: `${mark("TAIL", base.key)} 내부 메모, 인용되지 않는 줄.`,
    file: `memo-${mark("FILE", base.key)}.md`,
    card: `${mark("CARD", base.key)} 이 역할은 결제 실패를 사용자에게 바로 알린다.`,
    answer: `${mark("ANS", base.key)} 이 역할의 답.`,
  };
}

/** forbidden 전용: 원문(ART·TAIL)은 API 응답에도 오지 않으므로 이름(FILE)만 누출을 검사한다. */
const artifactForbidden = (p: Person) => [mark("FILE", p.key)];
/** required 전용: 본인 화면에 작업물 이름이 보이는지 확인한다(원문은 화면에 렌더되지 않는다). */
const artifactRequired = (p: Person) => [mark("FILE", p.key)];

test("다른 참석자 화면에 작업물·제출 전 카드·공개 전 답이 새지 않는다", async ({ browser, request }) => {
  // 모든 /api 응답 본문을 가로채 받아 기록하므로(Watch) 느린 CI에서 길어진다(가로채기 전 CI 43~60초, 뒤 84초).
  // 이 테스트에만 둔다. 읽지 못한 응답은 여전히 실패이고, 멈춘 응답은 1건당 BODY_LIMIT_MS에서 바로 드러난다.
  test.setTimeout(240_000);
  const created = await call(request, "/api/meetings", {
    body: {
      title: "[합성] 누출 검사 회의",
      scheduledAt: null,
      goal: "결제 실패 때 동작을 맞춘다.",
      nonGoals: null,
      successCriteria: null,
      organizer: { name: "가온", roleLabel: "PM" },
      participants: [{ name: "나린", roleLabel: "디자인" }, { name: "도담", roleLabel: "백엔드" }, { name: "로아", roleLabel: "인프라" }],
      agenda: [{ question: "결제 응답이 늦으면 무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" }],
    },
  });
  const orgView = await getView(request, created.organizerToken as string);
  const agendaId = orgView.agenda[0].id;
  const keys = ["PM", "DESIGN", "BACKEND", "INFRA"];
  const people: Person[] = [];
  // 링크는 뷰에 없다. 회의 생성 응답의 토큰을 쓴다.
  for (const [i, p] of issuedPeople(created, orgView).entries()) {
    people.push(await newPerson(browser, { key: keys[i], name: p.name, role: p.roleLabel, id: p.id, token: p.token }));
  }
  const [pm] = people;
  const others = (me: Person) => people.filter((x) => x !== me);
  const cardMark = (p: Person) => mark("CARD", p.key);
  const answerMark = (p: Person) => mark("ANS", p.key);

  await test.step("각자 화면에서 작업물을 붙여 넣고 후보를 뽑는다. 첫 후보는 표식 문장으로 고쳐 포함", async () => {
    for (const p of people) {
      const page = p.page;
      await page.goto(`/p/${p.token}?tab=stance`);
      await page.getByRole("button", { name: /자료에서 추출/ }).click();
      const paste = page.getByRole("form", { name: "붙여넣기로 올리기" });
      await paste.getByLabel("이름").fill(p.file);
      await paste.getByLabel("내용").fill(`${p.art}\n${p.artTail}`);
      await paste.getByRole("button", { name: "올리기" }).click();
      await expect(page.getByText(`"${p.file}"을(를) 올렸습니다.`)).toBeVisible();
      await page.getByRole("button", { name: /^입장 후보 뽑기/ }).click();
      await confirmAiRun(page);
      await expect(page.getByText("입장 후보 뽑기 완료")).toBeVisible({ timeout: 20_000 });

      // 고쳐서 포함(E): 카드 문장에 표식
      const first = page.locator("#stance-candidates article[data-candidate]").first();
      await first.focus();
      await page.keyboard.press("e");
      const edit = first.getByRole("form", { name: "고쳐서 포함" });
      await edit.getByLabel("문장").fill(p.card);
      await edit.getByRole("button", { name: "포함" }).click();
      await expect(page.locator("#stance-share").getByText(p.card)).toBeVisible();

      // 나머지 후보는 제외, 목적 카드는 API로(이 검사의 대상이 아님)
      for (const c of (await getView(request, p.token)).candidates.filter((x) => x.status === "pending")) {
        await cmd(request, p.token, { type: "resolve-candidate", candidateId: c.id, action: "exclude", text: null, kind: null, agendaId: null });
      }
      await cmd(request, p.token, { type: "create-card", agendaId: null, kind: "goal", text: `${p.role}: 결제 실패 때 동작을 하나로 맞춘다.` });
    }
  });

  await test.step("아무도 제출하기 전: 남의 작업물·카드 표식이 없다", async () => {
    for (const p of people) {
      await expectScreen(p, p === pm, {
        label: "제출 전",
        forbidden: others(p).flatMap((o) => [...artifactForbidden(o), cardMark(o)]),
        required: [...artifactRequired(p), cardMark(p)],
      });
    }
  });

  await test.step("여는 사람만 제출: 여는 사람도 남의 제출 전 카드를 못 보고, 미제출자는 여는 사람 카드를 못 본다", async () => {
    await cmd(request, pm.token, { type: "submit-stance" });
    for (const p of people) {
      await expectScreen(p, p === pm, {
        label: "여는 사람 제출 뒤",
        forbidden: others(p).flatMap((o) => [...artifactForbidden(o), cardMark(o)]),
        required: [...artifactRequired(p), cardMark(p)],
      });
    }
  });

  await test.step("모두 제출 뒤: 카드는 보이고 작업물은 여전히 안 보인다", async () => {
    for (const p of others(pm)) await cmd(request, p.token, { type: "submit-stance" });
    for (const p of people) {
      await expectScreen(p, p === pm, {
        label: "모두 제출 뒤",
        forbidden: others(p).flatMap(artifactForbidden),
        required: [...artifactRequired(p), ...people.map(cardMark)],
      });
    }
  });

  await test.step("사례 공개 전: 남의 답이 없다", async () => {
    const gen = await cmd(request, pm.token, { type: "generate-cases", agendaId });
    await waitRun(request, pm.token, gen.result.runId as string);
    const draft = (await getView(request, pm.token)).cases.find((c) => c.status === "draft")!;
    await cmd(request, pm.token, { type: "open-case", caseId: draft.id, answerTargets: null });
    // 마지막 사람(인프라)을 빼고 화면에서 답한다.
    for (const p of people.slice(0, 3)) {
      await p.page.goto(`/p/${p.token}?tab=cases`);
      const form = p.page.getByRole("form", { name: "내 답 내기" }).first();
      await form.getByRole("textbox", { name: "답", exact: true }).fill(p.answer);
      await form.getByRole("textbox", { name: "이유", exact: true }).fill(`${p.role}의 기준이다.`);
      await form.getByRole("button", { name: "답 제출" }).click();
      await expect(p.page.getByText("답을 냈습니다. 공개 전까지 고칠 수 있습니다.")).toBeVisible();
      await p.watch.drain();
    }
    for (const p of people) {
      const answered = people.slice(0, 3).includes(p);
      await expectScreen(p, p === pm, {
        label: "공개 전",
        forbidden: [...others(p).flatMap(artifactForbidden), ...others(p).map(answerMark)],
        required: [...artifactRequired(p), ...(answered ? [answerMark(p)] : [])],
      });
    }
  });

  const infra = people[3];
  await test.step("공개 뒤: 답은 모두 보이고 작업물은 여전히 안 보인다", async () => {
    const v = await getView(request, infra.token);
    const c = v.cases.find((x) => x.status === "open")!;
    await cmd(request, infra.token, { type: "answer-case", caseId: c.id, stance: "answer", answer: infra.answer, reason: "인프라의 기준이다.", cardIds: [] });
    expect((await getView(request, pm.token)).cases.find((x) => x.id === c.id)?.status).toBe("revealed");
    for (const p of people) {
      await expectScreen(p, p === pm, {
        label: "공개 뒤",
        forbidden: others(p).flatMap(artifactForbidden),
        required: [...artifactRequired(p), ...people.map(answerMark)],
      });
    }
  });

  await test.step("판례가 된 뒤: 판례집 목록·상세·Markdown에도 작업물 표식이 없다", async () => {
    const cmp = await cmd(request, pm.token, { type: "run-comparison", agendaId });
    await waitRun(request, pm.token, cmp.result.runId as string);
    for (const d of (await getView(request, pm.token)).divergences.filter((x) => x.status === "candidate")) {
      const inform = d.route === "inform" ? { fromId: people[2].id, toIds: [pm.id], what: "결제사 응답 한도를 공유한다." } : null;
      await cmd(request, pm.token, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform, reason: null, mergeInto: null });
    }
    const brief = (await getView(request, pm.token)).brief.draft!;
    await cmd(request, pm.token, { type: "publish-brief", organizerNote: null, expectedInputHash: brief.inputHash });
    const dd = await cmd(request, pm.token, { type: "draft-decision", agendaId });
    await waitRun(request, pm.token, dd.result.runId as string);
    const dec = (await getView(request, pm.token)).decisions.find((d) => d.agendaId === agendaId)!;
    const approved = await cmd(request, pm.token, { type: "approve-decision", decisionId: dec.id, expectedRevision: dec.revision });
    const code = approved.result.code as string;
    expect(code).toMatch(/^BM-\d{4}$/);

    for (const p of people) {
      const md = await p.page.request.get(`/api/casebook/${code}?format=md`, { headers: { authorization: `Bearer ${p.token}` } });
      expect(md.ok()).toBe(true);
      const mdText = await md.text();
      expect(mdText).toContain(code);
      // Markdown에도 작업물 이름이 없어야 한다(원문은 뷰에 포함되지 않는다)
      for (const f of people.flatMap(artifactForbidden)) expect(mdText.includes(f), `Markdown에 ${f}`).toBe(false);

      await expectScreen(p, p === pm, {
        label: "판례 뒤",
        extraPaths: ["/casebook", `/casebook/${code}`],
        forbidden: others(p).flatMap(artifactForbidden),
        required: [code, ...artifactRequired(p)],
      });
    }
  });

  for (const p of people) await p.page.context().close();
});
