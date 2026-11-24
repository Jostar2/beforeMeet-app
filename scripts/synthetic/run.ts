// 합성 시나리오 자체 테스트. 실제 서버(AI 켜짐)에 회의를 만들고 끝까지 진행한다. 실제 사람·회사 자료를 넣지 않는다.
// 사용: BM_ADMIN_TOKEN=... OPENAI_API_KEY=... npx tsx scripts/synthetic/run.ts <서버 주소> <시나리오.json> [출력 링크 파일]
// 제목은 시나리오의 "[페르소나 테스트]"(또는 "[합성]") 표시를 그대로 쓴다. 사용 기록 집계에서는 --exclude-title 합성,페르소나 로 거른다.
// 참석자 답은 시나리오의 페르소나를 받은 시뮬레이션 참석자(evals/lib/sim.ts)가 낸다. 사람이 입력한 기록이 아니다.
import { readFileSync, writeFileSync } from "node:fs";
import { OpenAiApiTransport } from "@/ai/transport";
import { callValidated } from "@/ai/stages/shared";
import { SIM_SCHEMA, simPrompt, validateSimAnswers, type SimInput } from "../../evals/lib/sim";

type Json = Record<string, unknown>;
const [base, scenarioPath, linksOut] = process.argv.slice(2);
if (!base || !scenarioPath) throw new Error("사용: tsx scripts/synthetic/run.ts <서버 주소> <시나리오.json> [출력 링크 파일]");
const adminToken = process.env.BM_ADMIN_TOKEN ?? "";
const scenario = JSON.parse(readFileSync(scenarioPath, "utf8"));
const log = (m: string) => console.error(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

async function call(path: string, init: { token?: string; body?: unknown } = {}): Promise<Json> {
  const res = await fetch(base + path, {
    method: init.body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...(adminToken && !init.token ? { "x-admin-token": adminToken } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(90_000),
  }).catch((e) => { throw new Error(`${path} 요청 실패: ${e instanceof Error ? `${e.name} ${(e.cause as { code?: string } | undefined)?.code ?? e.message}` : String(e)}`); });
  const json = (await res.json()) as Json;
  if (!json.ok) throw new Error(`${path} ${res.status}: ${JSON.stringify(json.error)}`);
  return json;
}

type View = {
  me: { participantId: string };
  participants: { id: string; name: string; roleLabel: string }[];
  agenda: { id: string; question: string; context: string | null; ownerId: string | null }[];
  candidates: { id: string; status: string; agendaId: string | null }[];
  myCards: { id: string; kind: string; text: string; status: string; agendaId: string | null }[];
  cases: { id: string; status: string; agendaId: string; scenario: string; question: string; answerTargets: string[] }[];
  divergences: { id: string; status: string; route: string; category: string; agendaId: string | null }[];
  decisions: { id: string; agendaId: string; revision: number; status: string; divergenceIds: string[] }[];
  brief: { draft: { inputHash: string } | null };
  runs: { id: string; status: string; error: string | null }[];
};
const view = async (token: string) => (await call("/api/view", { token })).view as View;
const cmd = async (token: string, body: Json) => (await call("/api/command", { token, body })) as { result: Json; view: View };

async function waitRun(token: string, runId: string) {
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    const run = (await view(token)).runs.find((r) => r.id === runId);
    if (run?.status === "succeeded") return;
    if (run?.status === "failed") throw new Error(`AI 실행 실패: ${run.error}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("AI 실행이 끝나지 않음");
}

type Role = { name: string; role: string; organizer?: boolean; persona: SimInput["persona"]; artifacts: { name: string; kind: string; lines: string[] }[] };

async function main() {
  const roles: Role[] = scenario.roles;
  const organizer = roles.find((r) => r.organizer) ?? roles[0];
  const others = roles.filter((r) => r !== organizer);
  const agendaDefs = scenario.agenda as { key: string; question: string; context: string | null; owner: string; reversibility: string }[];
  const created = await call("/api/meetings", {
    body: {
      ...scenario.meeting,
      organizer: { name: organizer.name, roleLabel: organizer.role },
      participants: others.map((r) => ({ name: r.name, roleLabel: r.role })),
      agenda: agendaDefs.map((a) => ({ question: a.question, context: a.context, ownerIndex: [organizer, ...others].findIndex((r) => r.role === a.owner), reversibility: a.reversibility })),
    },
  });
  log(`회의 생성: ${scenario.meeting.title}`);
  const orgToken = created.organizerToken as string;
  const orgView = await view(orgToken);
  const issued = created.participants as { participantId: string; token: string }[];
  const people = orgView.participants.map((p) => {
    const token = issued.find((x) => x.participantId === p.id)?.token;
    if (!token) throw new Error(`링크 토큰 없음: ${p.name}`);
    const role = roles.find((r) => r.name === p.name)!;
    return { ...p, token, role };
  });
  const agendaIds = orgView.agenda.map((a) => a.id);

  // 1) 각자 작업물 → 추출 → 후보 확인 → 목적 카드 → 제출
  for (const p of people) {
    const ids: string[] = [];
    for (const a of p.role.artifacts) {
      const r = await cmd(p.token, { type: "add-artifact", name: a.name, kind: a.kind, content: a.lines.join("\n") + "\n" });
      ids.push(r.result.artifactId as string);
    }
    const run = await cmd(p.token, { type: "run-extraction", artifactIds: ids });
    await waitRun(p.token, run.result.runId as string);
    const pending = (await view(p.token)).candidates.filter((c) => c.status === "pending");
    for (const c of pending) await cmd(p.token, { type: "resolve-candidate", candidateId: c.id, action: "include", text: null, kind: null, agendaId: c.agendaId ?? agendaIds[0] });
    await cmd(p.token, { type: "create-card", agendaId: null, kind: "goal", text: p.role.persona.goalUnderstanding });
    await cmd(p.token, { type: "submit-stance" });
    log(`${p.name}(${p.roleLabel}) 입장 제출: 후보 ${pending.length}건`);
  }

  // 2) 경계 사례 생성·열기
  for (const agendaId of agendaIds) {
    // 사용자도 AI 실행이 실패하면 버튼을 다시 누른다. 실패 횟수는 로그에 남긴다.
    for (let attempt = 1; ; attempt++) {
      try {
        const gen = await cmd(orgToken, { type: "generate-cases", agendaId });
        await waitRun(orgToken, gen.result.runId as string);
        break;
      } catch (e) {
        if (String(e).includes("1명뿐")) { log(`입장을 공유한 참석자가 1명뿐인 안건은 사례를 만들지 않음: ${agendaId}`); break; }
        if (attempt >= 2 || !String(e).includes("AI 실행 실패")) throw e;
        log(`경계 사례 생성 실패, 다시 시도: ${String(e).slice(0, 120)}`);
      }
    }
  }
  const drafts = (await view(orgToken)).cases.filter((c) => c.status === "draft");
  for (const c of drafts) await cmd(orgToken, { type: "open-case", caseId: c.id, answerTargets: null });
  log(`경계 사례 ${drafts.length}건 열림`);

  // 3) 시뮬레이션 참석자 답(페르소나 기반). 서버에는 사람이 제출한 것과 같은 명령으로 들어간다.
  const transport = new OpenAiApiTransport({ defaultModel: "gpt-6.1-terra" });
  for (const p of people) {
    const v = await view(p.token);
    for (const agendaId of agendaIds) {
      const open = v.cases.filter((c) => c.status === "open" && c.agendaId === agendaId && c.answerTargets.includes(v.me.participantId));
      if (open.length === 0) continue;
      const agenda = v.agenda.find((a) => a.id === agendaId)!;
      const input: SimInput = {
        meeting: { title: scenario.meeting.title, goal: scenario.meeting.goal, nonGoals: scenario.meeting.nonGoals, successCriteria: scenario.meeting.successCriteria },
        agenda: { id: agendaId, question: agenda.question, context: agenda.context },
        me: { participantId: v.me.participantId, name: p.name, role: p.roleLabel },
        persona: p.role.persona,
        artifacts: p.role.artifacts.map((a) => ({ name: a.name, content: a.lines.join("\n") })),
        myCards: v.myCards.filter((c) => c.status === "shared" && (c.agendaId === agendaId || c.agendaId === null)).map((c) => ({ cardId: c.id, kind: c.kind, text: c.text })),
        cases: open.map((c) => ({ caseId: c.id, scenario: c.scenario, question: c.question })),
      };
      const { value } = await callValidated(transport, { model: "gpt-6.1-terra", effort: "low" }, simPrompt(input), SIM_SCHEMA, input);
      const { answers, issues } = validateSimAnswers(value, input);
      for (const a of answers) await cmd(p.token, { type: "answer-case", caseId: a.caseId, stance: a.stance, answer: a.answer, reason: a.reason, cardIds: a.cardIds });
      log(`${p.name} 답 ${answers.length}건${issues.length ? ` (버린 것 ${issues.length})` : ""}`);
    }
  }
  for (const c of (await view(orgToken)).cases.filter((x) => x.status === "open")) await cmd(orgToken, { type: "reveal-case", caseId: c.id, force: true });

  // 4) 비교 → 갈린 지점 수락 → 브리프 → 결정 초안 → 승인
  for (const agendaId of agendaIds) {
    if (!(await view(orgToken)).cases.some((c) => c.agendaId === agendaId && c.status === "revealed")) continue;
    const cmp = await cmd(orgToken, { type: "run-comparison", agendaId });
    await waitRun(orgToken, cmp.result.runId as string);
  }
  const ov = await view(orgToken);
  const [p0, p1] = ov.participants;
  for (const d of ov.divergences.filter((x) => x.status === "candidate")) {
    const inform = d.route === "inform" ? { fromId: p1.id, toIds: [p0.id], what: "상대 역할이 알아야 할 제약" } : null;
    await cmd(orgToken, { type: "triage-divergence", divergenceId: d.id, action: "accept", category: null, route: null, summary: null, inform, reason: null, mergeInto: null });
  }
  const draft = (await view(orgToken)).brief.draft;
  if (draft) await cmd(orgToken, { type: "publish-brief", organizerNote: "회의 첫 10분은 브리프를 읽고 갈린 지점부터 정합니다.", expectedInputHash: draft.inputHash });
  for (const agendaId of agendaIds) {
    // 결정 초안·승인은 그 안건의 결정권자만 할 수 있다. 결정권자가 없으면 여는 사람이 한다.
    const ownerId = orgView.agenda.find((x) => x.id === agendaId)?.ownerId ?? null;
    const decider = people.find((p) => p.id === ownerId)?.token ?? orgToken;
    // 결정할 내용 항목(처리 경로 결정, 유형이 목적·결정권자가 아닌 것)마다 결정을 따로 쓰고 따로 승인한다.
    const targets = (await view(orgToken)).divergences.filter((d) => d.agendaId === agendaId && d.status === "accepted" && d.route === "decide" && d.category !== "owner" && d.category !== "goal");
    if (targets.length === 0) { log("결정할 내용 항목이 없어 결정 초안을 만들지 않음(알림·결정권자 항목뿐이거나 낮은 갈등 안건)"); continue; }
    for (const t of targets) {
      const dd = await cmd(decider, { type: "draft-decision", agendaId, divergenceIds: [t.id] });
      await waitRun(decider, dd.result.runId as string);
      const dec = (await view(decider)).decisions.find((d) => d.status === "draft" && d.divergenceIds.includes(t.id));
      if (!dec) throw new Error("결정 초안이 만들어지지 않음");
      await cmd(decider, { type: "approve-decision", decisionId: dec.id, expectedRevision: dec.revision });
    }
    log(`결정 ${targets.length}건 승인`);
  }
  log("완료");
  const out = { title: scenario.meeting.title, participants: people.map((p) => ({ name: p.name, roleLabel: p.roleLabel, link: `/p/${p.token}` })) };
  if (linksOut) writeFileSync(linksOut, JSON.stringify(out, null, 2), { mode: 0o600 });
  else console.log(JSON.stringify({ ...out, participants: out.participants.map(({ name, roleLabel }) => ({ name, roleLabel })) }, null, 2));
}

main().catch((e) => { console.error(e instanceof Error ? e.stack ?? e.message : e); process.exit(1); });
