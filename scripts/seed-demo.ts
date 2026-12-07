// 테스트 모드 서버에 합성 회의를 만들고 원하는 단계까지 진행한다(화면 확인·e2e 준비용).
// 사용: BM_ADMIN=1 BM_TEST_MODE=1 BM_AI_TRANSPORT=fixture 로 띄운 서버에 대해(회의 만들기는 관리자만)
//   npx tsx scripts/seed-demo.ts http://127.0.0.1:3010 <stage>
// stage: created | submitted | cases-open | revealed | triaged | published | approved (기본 approved)
//   혼자 체험 회의(POST /api/demo, 관리자 불필요): demo-start | demo-cases-open | demo-revealed | demo-triage | demo-decide | demo-done
//   (방문자가 화면에서 누르는 것과 같은 명령으로 그 단계까지 간다. 출력의 참석자는 방문자 한 명)
// 출력: 참석자별 링크(JSON). 링크는 뷰에 없으므로 회의 생성 응답의 participants[].token으로 만든다.
// BM_ADMIN_TOKEN이 있으면 x-admin-token으로 보낸다(LAN 실행 서버). 실제 사람·회사 자료를 넣지 않는다.

type Json = Record<string, unknown>;
const STAGES = ["created", "submitted", "cases-open", "revealed", "triaged", "published", "approved"] as const;
type Stage = (typeof STAGES)[number];
const DEMO_STAGES = ["demo-start", "demo-cases-open", "demo-revealed", "demo-triage", "demo-decide", "demo-done"] as const;
type DemoStage = (typeof DEMO_STAGES)[number];

const base = process.argv[2] ?? "http://127.0.0.1:3010";
const target = (process.argv[3] ?? "approved") as Stage;
const isDemo = (DEMO_STAGES as readonly string[]).includes(target);
if (!STAGES.includes(target) && !isDemo) throw new Error(`알 수 없는 단계: ${target}`);
const reached = (s: Stage) => STAGES.indexOf(target) >= STAGES.indexOf(s);
const demoReached = (s: DemoStage) => DEMO_STAGES.indexOf(target as unknown as DemoStage) >= DEMO_STAGES.indexOf(s);

async function call(path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<Json> {
  const res = await fetch(base + path, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: {
      "content-type": "application/json",
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...(process.env.BM_ADMIN_TOKEN && !init.token ? { "x-admin-token": process.env.BM_ADMIN_TOKEN } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const json = (await res.json()) as Json;
  if (!json.ok) throw new Error(`${path} ${res.status}: ${JSON.stringify(json.error)}`);
  return json;
}

type View = {
  me: { participantId: string; name: string; roleLabel: string; isOrganizer: boolean };
  participants: { id: string; name: string; roleLabel: string }[];
  agenda: { id: string; ownerId: string | null }[];
  artifacts: { id: string }[];
  candidates: { id: string; status: string; agendaId: string | null }[];
  myCards: { id: string; kind: string; status: string; agendaId: string | null }[];
  cases: { id: string; status: string; agendaId: string; answerTargets: string[]; myAnswer: unknown }[];
  divergences: { id: string; status: string; route: string; agendaId: string | null; inform?: { fromId: string; toIds: string[]; what: string } | null }[];
  decisions: { id: string; agendaId: string; status: string; revision: number }[];
  brief: { draft: { inputHash: string } | null };
  runs: { id: string; status: string; error: string | null }[];
};

const view = async (token: string) => (await call("/api/view", { token })).view as View;
const cmd = async (token: string, body: Json) => (await call("/api/command", { token, body })) as { result: Json; view: View };

async function waitRun(token: string, runId: string): Promise<void> {
  // 고정 응답은 바로 끝나지만 실제 게이트웨이는 단계에 따라 수십 초~몇 분 걸린다(최대 10분).
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    const run = (await view(token)).runs.find((r) => r.id === runId);
    if (run?.status === "succeeded") return;
    if (run?.status === "failed") throw new Error(`AI 실행 실패: ${run.error}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("AI 실행이 끝나지 않음");
}

const ARTIFACTS: Record<string, string> = {
  PM: "결제 실패 시 재시도 안내를 첫 화면에서 보여 준다.\n출시일은 11월 20일로 고정한다.",
  디자인: "결제 대기 화면에 진행 애니메이션을 넣는다.\n오류 문구는 사용자 탓으로 읽히지 않게 쓴다.",
  백엔드: "결제 승인 요청은 3번까지 재시도하고 같은 키로 중복을 막는다.\n외부 결제사 응답은 최대 10초 기다린다.",
  인프라: "결제 서버는 동시 연결 500개를 넘으면 큐로 보낸다.\n재시도 폭주를 막기 위해 지수 백오프를 쓴다.",
};

/** 혼자 체험 회의를 만들고 방문자의 명령으로 원하는 단계까지 간다(체험 AI는 재생, 관리자 불필요). */
async function demo() {
  const created = await call("/api/demo", { body: {} });
  const token = created.token as string;
  const v0 = await view(token);
  const out = () => console.log(JSON.stringify({ stage: target, participants: [{ name: v0.me.name, roleLabel: v0.me.roleLabel, link: `/p/${token}` }] }, null, 2));
  if (!demoReached("demo-cases-open")) return out();

  await cmd(token, { type: "submit-stance" });
  const agendaId = v0.agenda[0].id;
  const gen = await cmd(token, { type: "generate-cases", agendaId });
  await waitRun(token, gen.result.runId as string);
  const first = (await view(token)).cases.find((c) => c.status === "draft")!;
  await cmd(token, { type: "open-case", caseId: first.id, answerTargets: null });
  if (!demoReached("demo-revealed")) return out();

  const mine = (await view(token)).myCards.find((c) => c.agendaId === agendaId && c.status === "shared");
  await cmd(token, { type: "answer-case", caseId: first.id, stance: "answer", answer: "10초가 지나도 실패 화면 대신 확인 중 화면을 보이고 다시 결제는 막는다.", reason: "실패로 보이면 사용자가 다시 결제해 두 번 청구된다.", cardIds: mine ? [mine.id] : [] });
  if (!demoReached("demo-triage")) return out();

  const cmp = await cmd(token, { type: "run-comparison", agendaId });
  await waitRun(token, cmp.result.runId as string);
  if (!demoReached("demo-decide")) return out();

  for (const d of (await view(token)).divergences.filter((x) => x.status === "candidate")) {
    await cmd(token, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform: d.route === "inform" ? d.inform ?? null : null, reason: null, mergeInto: null });
  }
  const draft = (await view(token)).brief.draft!;
  await cmd(token, { type: "publish-brief", organizerNote: null, expectedInputHash: draft.inputHash });
  const dd = await cmd(token, { type: "draft-decision", agendaId });
  await waitRun(token, dd.result.runId as string);
  if (!demoReached("demo-done")) return out();

  const dec = (await view(token)).decisions.find((d) => d.agendaId === agendaId && d.status === "draft")!;
  await cmd(token, { type: "approve-decision", decisionId: dec.id, expectedRevision: dec.revision });
  out();
}

async function main() {
  if (isDemo) return demo();
  const created = await call("/api/meetings", {
    body: {
      title: "[합성] 결제 실패 처리 사전 조율",
      scheduledAt: "2026-11-20T10:00:00+09:00",
      goal: "결제 중 네트워크가 끊겼을 때의 동작을 출시 전에 하나로 맞춘다.",
      nonGoals: "결제사 교체는 다루지 않는다.",
      successCriteria: "역할마다 같은 상황에 같은 동작을 기대한다.",
      organizer: { name: "가람", roleLabel: "PM" },
      participants: [{ name: "나래", roleLabel: "디자인" }, { name: "다온", roleLabel: "백엔드" }, { name: "라온", roleLabel: "인프라" }],
      agenda: [
        { question: "결제 응답이 10초 안에 오지 않으면 사용자에게 무엇을 보여 주나?", context: null, ownerIndex: 0, reversibility: "two-way" },
        { question: "재시도는 몇 번, 어떤 간격으로 하나?", context: null, ownerIndex: 2, reversibility: "one-way" },
      ],
    },
  });
  const orgToken = created.organizerToken as string;
  const orgView = await view(orgToken);
  // 링크는 생성 응답에서만 온다. 뷰의 참석자 순서(여는 사람 먼저)대로 맞춘다.
  const issued = created.participants as { participantId: string; token: string }[];
  const tokens = orgView.participants.map((p) => {
    const token = issued.find((x) => x.participantId === p.id)?.token;
    if (!token) throw new Error(`생성 응답에 ${p.name}의 링크 토큰이 없습니다.`);
    return { ...p, token, link: `/p/${token}` };
  });
  const out = () => console.log(JSON.stringify({ stage: target, participants: tokens.map(({ name, roleLabel, link }) => ({ name, roleLabel, link })) }, null, 2));
  if (!reached("submitted")) return out();

  for (const p of tokens) {
    const { result } = await cmd(p.token, { type: "add-artifact", name: `${p.roleLabel}-메모.md`, kind: "doc", content: ARTIFACTS[p.roleLabel] });
    const run = await cmd(p.token, { type: "run-extraction", artifactIds: [result.artifactId ?? (await view(p.token)).artifacts[0].id] });
    await waitRun(p.token, run.result.runId as string);
    for (const c of (await view(p.token)).candidates.filter((x) => x.status === "pending")) {
      await cmd(p.token, { type: "resolve-candidate", candidateId: c.id, action: "include", text: null, kind: null, agendaId: c.agendaId ?? orgView.agenda[0].id });
    }
    await cmd(p.token, { type: "create-card", agendaId: orgView.agenda[1].id, kind: "priority", text: `${p.roleLabel} 입장에서 재시도는 사용자 경험보다 시스템 안정이 먼저다.` });
    await cmd(p.token, { type: "create-card", agendaId: null, kind: "goal", text: `${p.roleLabel}: 이 회의는 결제 실패 때의 동작을 하나로 맞추는 자리다.` });
    await cmd(p.token, { type: "submit-stance" });
  }
  if (!reached("cases-open")) return out();

  const agendaId = orgView.agenda[0].id;
  const gen = await cmd(orgToken, { type: "generate-cases", agendaId });
  await waitRun(orgToken, gen.result.runId as string);
  const drafts = (await view(orgToken)).cases.filter((c) => c.status === "draft");
  for (const c of drafts) await cmd(orgToken, { type: "open-case", caseId: c.id, answerTargets: null });
  if (!reached("revealed")) return out();

  for (const p of tokens) {
    const v = await view(p.token);
    for (const c of v.cases.filter((x) => x.status === "open" && x.answerTargets.includes(v.me.participantId))) {
      const card = v.myCards.find((x) => x.agendaId === c.agendaId && x.status === "shared");
      await cmd(p.token, { type: "answer-case", caseId: c.id, stance: "answer", answer: `${p.roleLabel}: ${p.roleLabel === "백엔드" ? "재시도 중이라고 보여 준다" : "실패로 보여 주고 다시 시도 버튼을 둔다"}`, reason: `${p.roleLabel}의 기준 때문이다.`, cardIds: card ? [card.id] : [] });
    }
  }
  if (!reached("triaged")) return out();

  const cmp = await cmd(orgToken, { type: "run-comparison", agendaId });
  await waitRun(orgToken, cmp.result.runId as string);
  const goal = await cmd(orgToken, { type: "run-comparison", agendaId: null });
  await waitRun(orgToken, goal.result.runId as string);
  const ov = await view(orgToken);
  const [p0, , p2] = ov.participants;
  for (const d of ov.divergences.filter((x) => x.status === "candidate")) {
    const inform = d.route === "inform" ? { fromId: p2.id, toIds: [p0.id], what: "결제사 응답은 최대 10초까지 기다린다는 제약" } : null;
    await cmd(orgToken, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform, reason: null, mergeInto: null });
  }
  if (!reached("published")) return out();

  const draft = (await view(orgToken)).brief.draft!;
  await cmd(orgToken, { type: "publish-brief", organizerNote: "회의 첫 10분은 브리프를 읽습니다.", expectedInputHash: draft.inputHash });
  if (!reached("approved")) return out();

  const dd = await cmd(orgToken, { type: "draft-decision", agendaId });
  await waitRun(orgToken, dd.result.runId as string);
  const dec = (await view(orgToken)).decisions.find((d) => d.agendaId === agendaId)!;
  await cmd(orgToken, { type: "add-action", decisionId: dec.id, assigneeId: tokens[1].id, text: "결제 대기 화면 문구를 결정대로 고친다" });
  await cmd(orgToken, { type: "approve-decision", decisionId: dec.id, expectedRevision: dec.revision });
  out();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
