// 체험 안내(src/ui/demo/model.ts demoProgress)가 가리키는 다음 행동은 언제나 실제로 실행할 수 있어야 한다(막다른 길 없음).
// 실제 서버 경로(:memory: DB + dispatch + 재생 AI)로 체험 회의를 만들고, 바른길에서 한 걸음씩 벗어난 상태
// (기각·보류·병합·일부 수락·경로 바꿔 수락, 이의, 두 번째 사례 미공개, 분류 전 게시, 게시 뒤 되돌리기, 초안 뒤 기각)를 만든 뒤
// 안내가 가리키는 행동을 화면이 보내는 명령 그대로 보낸다. 모든 명령이 거부 없이 통하고 판례까지 가야 한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import type { Actor, Ctx } from "@/server/context";
import { createDemoMeeting } from "@/server/demo/lifecycle";
import { dispatch } from "@/server/commands/dispatch";
import { getMeetingView } from "@/server/view";
import { resolveActor } from "@/server/auth";
import { createAiRunner } from "@/ai/jobs";
import { FixtureTransport, type AiTransport } from "@/ai/transport";
import type { Command } from "@/domain/commands";
import { isContentDecision, uncoveredTargets } from "@/domain/decision-basis";
import type { Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { demoProgress, type DemoProgress, type DemoStepKey } from "@/ui/demo/model";
import { latestRun } from "@/ui/format";

function setup() {
  let ctxRef: Ctx | null = null;
  const fixture: AiTransport = { callStructured: (req) => new FixtureTransport("e2e/fixtures/ai").callStructured(req) };
  const ctx = makeTestCtx({ ai: createAiRunner({ getCtx: () => ctxRef!, transport: fixture }) });
  ctxRef = ctx;
  const created = createDemoMeeting(ctx);
  return { ctx, visitor: resolveActor(ctx, created.token) };
}

const triage = (divergenceId: string, action: "accept" | "edit" | "decline" | "merge" | "snooze" | "reopen", extra: Partial<Extract<Command, { type: "triage-divergence" }>> = {}): Command => ({
  type: "triage-divergence", divergenceId, action, category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null, ...extra,
});

/** 그 안건에서 아직 결정에 연결되지 않은 내용 결정 항목(결정 탭의 새 결정 기본 선택과 같다). */
function freeTargets(view: MeetingView, agendaId: string): string[] {
  const accepted = view.divergences.filter((d) => d.agendaId === agendaId && d.status === "accepted");
  return uncoveredTargets(accepted, view.decisions.filter((d) => d.agendaId === agendaId)).map((d) => d.id);
}

/** 안내가 가리키는 행동 = 그 화면의 버튼이 보내는 명령. */
function commandFor(view: MeetingView, p: DemoProgress): Command {
  const id = p.targetId!;
  const key = p.key as DemoStepKey;
  switch (key) {
    case "submit": return { type: "submit-stance" };
    case "generate": return { type: "generate-cases", agendaId: id };
    case "open": return { type: "open-case", caseId: id, answerTargets: null };
    case "answer": return { type: "answer-case", caseId: id, stance: "answer", answer: "체험 방문자의 답", reason: "체험 방문자의 이유", cardIds: [] };
    case "compare": return { type: "run-comparison", agendaId: id };
    case "triage": return triage(id, "accept");
    case "reopen": return triage(id, "reopen");
    case "reroute": {
      const d = view.divergences.find((x) => x.id === id)!;
      const category = d.category === "owner" || d.category === "goal" ? "priority" : null;
      return triage(id, "edit", { route: "decide", category });
    }
    case "publish": case "republish": return { type: "publish-brief", organizerNote: null, expectedInputHash: view.brief.draft!.inputHash };
    case "draft": return { type: "draft-decision", agendaId: id, divergenceIds: freeTargets(view, id) };
    case "write": return {
      type: "save-decision", agendaId: id, decisionId: null, expectedRevision: null, divergenceIds: freeTargets(view, id),
      statement: "방문자가 직접 쓴 결정", rationale: "방문자가 직접 쓴 이유", dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null,
    };
    case "resave": {
      const d = view.decisions.find((x) => x.id === id)!;
      const accepted = new Set(view.divergences.filter((x) => x.status === "accepted").map((x) => x.id));
      return {
        type: "save-decision", agendaId: d.agendaId, decisionId: d.id, expectedRevision: d.revision, divergenceIds: d.divergenceIds.filter((x) => accepted.has(x)),
        statement: d.statement || "다시 저장한 결정", rationale: d.rationale || "다시 저장한 이유", dissent: d.dissent, consequences: d.consequences,
        confirmation: d.confirmation, reviewAt: d.reviewAt, appliesWhen: d.appliesWhen, supersedes: d.supersedes,
      };
    }
    case "concern": return { type: "resolve-concern", concernId: id };
    case "approve": {
      const d = view.decisions.find((x) => x.id === id)!;
      return { type: "approve-decision", decisionId: d.id, expectedRevision: d.revision };
    }
    case "wait": throw new Error("체험에서 기다림 단계가 남으면 막다른 길이다(합성 참석자는 열 때 이미 답했다)");
  }
}

const AI_STAGE: Partial<Record<DemoStepKey, "cases" | "compare" | "decision-draft">> = { generate: "cases", compare: "compare", draft: "decision-draft" };

type Hook = (h: { ctx: Ctx; visitor: Actor; view: MeetingView; p: DemoProgress; send: (c: Command) => unknown }) => boolean;

/**
 * 안내를 따라간다. hook이 true를 돌려주면 그 차례에는 방문자가 안내와 다른 일을 한 것이다(벗어나기). 한 번만.
 * 돌려주는 값: 지나간 안내 키 순서.
 */
async function follow(hook?: Hook): Promise<{ keys: string[]; view: MeetingView }> {
  const { ctx, visitor } = setup();
  const send = (c: Command) => dispatch(ctx, visitor, c).result;
  const keys: string[] = [];
  let hooked = false;
  for (let i = 0; i < 40; i++) {
    const view = getMeetingView(ctx, visitor);
    const p = demoProgress(view);
    assert.ok(p, "체험 회의의 방문자에게는 안내가 있다");
    if (p.done) return { keys, view };
    if (hook && !hooked && hook({ ctx, visitor, view, p, send })) {
      hooked = true;
      await ctx.ai.drain();
      continue;
    }
    keys.push(p.key!);
    assert.ok(p.targetId || p.key === "submit" || p.key === "publish" || p.key === "republish", `${p.key}: 대상이 있어야 화면이 그 자리로 옮긴다`);
    const command = commandFor(view, p);
    assert.doesNotThrow(() => send(command), `${p.step}/5 ${p.key}: 안내가 가리킨 행동(${command.type})이 거부됐다`);
    await ctx.ai.drain();
    const stage = AI_STAGE[p.key!];
    if (stage && stage !== "decision-draft") {
      const after = getMeetingView(ctx, visitor);
      assert.equal(latestRun(after.runs, stage, p.targetId)?.status, "succeeded", `${p.key}: 재생 실행이 끝나야 한다`);
    }
  }
  assert.fail(`40번 안에 판례까지 가지 못했다: ${keys.join(" → ")}`);
}

const byCategory = (view: MeetingView, category: string) => view.divergences.find((d) => d.category === category && d.agendaId !== null) as Divergence;

test("바른길: 안내만 따라 판례까지(사례 하나만 열고 두 번째 사례는 초안으로 둔다)", async () => {
  const { keys, view } = await follow();
  assert.deepEqual(keys, ["submit", "generate", "open", "answer", "compare", "triage", "triage", "triage", "publish", "draft", "approve"]);
  assert.ok(view.cases.some((c) => c.status === "draft"), "두 번째 사례가 공개 전이어도 끝난다");
  assert.equal(demoProgress(view)!.precedentCodes.length, 1);
});

test("4/5에서 결정 항목(우선순위 갈림)을 기각하면: 되돌리기 → 다시 수락 → 게시 → 초안 → 승인", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "triage") return false;
    send(triage(byCategory(view, "priority").id, "decline", { reason: "방문자가 기각" }));
    return true;
  });
  assert.ok(keys.includes("reopen"), keys.join(" → "));
  assert.equal(keys.at(-1), "approve");
  assert.ok(keys.includes("draft"), "되살린 항목으로 AI 초안을 받는다");
});

test("결정 항목을 보류하면 보류한 항목을 다시 분류하게 한다", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "triage") return false;
    send(triage(byCategory(view, "priority").id, "snooze"));
    return true;
  });
  assert.equal(keys.at(-1), "approve");
});

test("결정 항목을 알림 항목에 병합하면: 남은 수락 항목의 경로를 결정으로 고치게 한다(병합한 근거로 초안을 받는다)", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "triage") return false;
    send(triage(byCategory(view, "priority").id, "merge", { mergeInto: byCategory(view, "constraint").id }));
    return true;
  });
  assert.ok(keys.includes("reroute"), keys.join(" → "));
  assert.equal(keys.at(-1), "approve");
});

test("결정 항목을 경로 '알림'으로 바꿔 수락하면: 경로 고치기로 되돌린다", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "triage") return false;
    const priority = byCategory(view, "priority");
    send(triage(priority.id, "accept", { route: "inform", inform: { fromId: priority.participantIds[0], toIds: [view.me.participantId], what: "방문자가 알림으로 바꿈" } }));
    return true;
  });
  assert.ok(keys.includes("reroute"), keys.join(" → "));
});

test("일부만 수락하고 브리프를 먼저 게시해도: 남은 후보 분류 → 다시 게시 → 결정", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "triage" || view.divergences.filter((d) => d.status === "accepted").length !== 1) return false;
    send({ type: "publish-brief", organizerNote: null, expectedInputHash: view.brief.draft!.inputHash });
    return true;
  });
  assert.ok(keys.includes("republish"), keys.join(" → "));
  assert.equal(keys.at(-1), "approve");
});

test("비교 직후(분류 전) 브리프를 게시해도 4/5 분류로 돌아간다", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "triage") return false;
    send({ type: "publish-brief", organizerNote: null, expectedInputHash: view.brief.draft!.inputHash });
    return true;
  });
  const afterHook = keys.slice(keys.indexOf("triage"));
  assert.equal(afterHook[0], "triage");
  assert.ok(keys.includes("republish"));
});

test("게시한 뒤 수락한 항목을 되돌려도(이탈) 분류로 돌아오고, 브리프가 게시본과 달라졌을 때만 다시 게시", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "draft") return false;
    send(triage(byCategory(view, "term").id, "reopen"));
    return true;
  });
  const tail = keys.slice(keys.indexOf("publish") + 1); // 벗어난 차례(초안 받기 직전)는 keys에 없다
  assert.equal(tail[0], "triage", keys.join(" → "));
  assert.ok(!tail.includes("republish"), "같은 항목을 다시 수락하면 브리프가 게시본과 같아 다시 게시하지 않는다");
  assert.equal(keys.at(-1), "approve");
});

test("결정 초안에 이의를 걸면 이의 처리 → 승인", async () => {
  const { keys } = await follow(({ p, send }) => {
    if (p.key !== "approve") return false;
    send({ type: "raise-concern", targetType: "decision", targetId: p.targetId!, text: "방문자가 건 이의" });
    return true;
  });
  assert.ok(keys.includes("concern"), keys.join(" → "));
  assert.equal(keys.at(-1), "approve");
});

test("결정 초안을 받은 뒤 그 근거를 기각하면: 다시 게시 → 다시 저장 → 승인", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "approve") return false;
    send(triage(byCategory(view, "priority").id, "decline", { reason: "초안 뒤 기각" }));
    return true;
  });
  assert.ok(keys.includes("resave"), keys.join(" → "));
  assert.equal(keys.at(-1), "approve");
});

test("결정 초안을 미루기로 바꿔도 새 초안을 받을 수 있다", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "approve") return false;
    const d = view.decisions.find((x) => x.id === p.targetId)!;
    send({ type: "set-decision-status", decisionId: d.id, status: "postponed", expectedRevision: d.revision });
    return true;
  });
  assert.equal(keys.at(-1), "approve");
});

test("세 후보를 모두 기각해도 막히지 않는다(결정 항목부터 되살린다)", async () => {
  const { keys } = await follow(({ view, p, send }) => {
    if (p.key !== "triage") return false;
    for (const d of view.divergences.filter((x) => x.status === "candidate")) send(triage(d.id, "decline", { reason: "모두 기각" }));
    return true;
  });
  assert.equal(keys[keys.indexOf("compare") + 1], "reopen");
  assert.equal(keys.at(-1), "approve");
});

test("안내 키마다 실행 가능 조건이 서버 판정과 맞다: draft는 결정할 내용 항목이 있을 때만", async () => {
  // 모든 변형에서 draft가 가리켜진 순간에는 그 안건에 연결되지 않은 내용 결정 항목이 있었다(위 follow가 거부 없이 통과).
  const { view } = await follow();
  const agendaId = view.agenda[0].id;
  assert.ok(view.divergences.some((d) => d.agendaId === agendaId && d.status === "accepted" && isContentDecision(d)));
});
