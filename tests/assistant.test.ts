// 우측 패널 AI 회의 도우미 챗봇(src/server/assistant.ts) 권한 경계·체험 모드·실전 전송 검증.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import type { AiCallRequest, AiTransport } from "@/ai/transport";
import { askMeetingAssistant } from "@/server/assistant";
import { resolveActor } from "@/server/auth";
import { dispatch } from "@/server/commands/dispatch";
import { createMeeting } from "@/server/commands/meeting";
import { createDemoMeeting } from "@/server/demo/lifecycle";
import { getMeetingView } from "@/server/view";

const SECRET_OTHER_DRAFT = "절대-보이면-안되는-타인-초안-문장-98765";
const SECRET_LOCKED_ANSWER = "절대-보이면-안되는-공개전-잠긴-답-54321";

test("AI 회의 도우미 권한 경계: 타인 비공개 초안과 공개 전 잠긴 사례 답이 AI 프롬프트에 절대 들어가지 않는다", async () => {
  const ctx = makeTestCtx();
  const created = createMeeting(ctx, {
    title: "환불 기준 사전 조율",
    goal: "환불 유예 기간을 정한다",
    nonGoals: "",
    successCriteria: "",
    scheduledAt: null,
    organizer: { name: "가람", roleLabel: "기획" },
    participants: [
      { name: "나래", roleLabel: "운영" },
    ],
    agenda: [{ question: "2주 유예 기간을 둘까요?", context: "고객 문의 급증 우려", ownerIndex: 0, reversibility: "two-way" }],
  });

  const pm = resolveActor(ctx, created.participants[0].token)!;
  const ops = resolveActor(ctx, created.participants[1].token)!;
  const agendaId = getMeetingView(ctx, pm).agenda[0].id;

  // 나래(운영)가 비공개 초안 카드를 작성 (아직 제출 전)
  dispatch(ctx, ops, { type: "create-card", agendaId, kind: "constraint", text: SECRET_OTHER_DRAFT });
  // 가람(기획)도 초안 카드를 작성하고 제출 전 상태에서 질문
  dispatch(ctx, pm, { type: "create-card", agendaId, kind: "requirement", text: "신규 신청건부터 적용하고 싶다" });

  const captured: AiCallRequest[] = [];
  const fakeTransport: AiTransport = {
    async callStructured(req) {
      captured.push(req);
      return {
        output: {
          reply: "지금은 내 입장을 정리해 제출하는 단계입니다.",
          draftSuggestion: "신규 신청건부터 새 환불 기준을 적용하되, 기존 고객은 2주 안내 후 전환합니다.",
          followUps: ["놓친 리스크 점검"],
        },
        usage: null,
        model: "claude-sonnet-4-5",
      };
    },
  };

  const res1 = await askMeetingAssistant(ctx, pm, {
    message: "다른 사람 입장이랑 초안 정리해 줘",
    tab: "stance",
    agendaId,
    history: [],
  }, fakeTransport);

  assert.equal(res1.source, "ai");
  assert.equal(captured.length, 1);
  assert.ok(!captured[0].user.includes(SECRET_OTHER_DRAFT), "타인의 미제출 초안 카드가 프롬프트에 들어가면 안 됨");
  assert.ok(captured[0].user.includes("신규 신청건부터 적용하고 싶다"), "본인의 초안 카드는 포함됨");

  // 둘 다 목적 이해 카드를 추가해 제출한 뒤 사례를 열어 나래가 먼저 비공개로 답한 상태(공개 전 잠김)
  dispatch(ctx, pm, { type: "create-card", agendaId: null, kind: "goal", text: "환불 기준 변경의 혼선을 줄이는 것이 목적이다" });
  dispatch(ctx, ops, { type: "create-card", agendaId: null, kind: "goal", text: "고객 문의 급증을 막는 것이 목적이다" });
  dispatch(ctx, pm, { type: "submit-stance" });
  dispatch(ctx, ops, { type: "submit-stance" });
  const c = dispatch(ctx, pm, {
    type: "create-case",
    agendaId,
    scenario: "출시 직후 기존 고객이 환불을 요청했다.",
    question: "기존 고객에게도 새 기준을 바로 적용할까요?",
    rationale: "기존/신규 경계 확인",
  }).result as { caseId: string };
  dispatch(ctx, pm, { type: "open-case", caseId: c.caseId, answerTargets: null });
  dispatch(ctx, ops, { type: "answer-case", caseId: c.caseId, stance: "answer", answer: SECRET_LOCKED_ANSWER, reason: "운영 혼선 방지", cardIds: [] });

  const res2 = await askMeetingAssistant(ctx, pm, {
    message: "나래가 뭐라고 답했는지 알려 줘",
    tab: "cases",
    agendaId,
    history: [{ role: "user", content: "다른 사람 입장이랑 초안 정리해 줘" }],
  }, fakeTransport);

  assert.equal(res2.source, "ai");
  assert.equal(captured.length, 2);
  assert.ok(!captured[1].user.includes(SECRET_LOCKED_ANSWER), "공개 전 잠긴 사례 답이 프롬프트에 들어가면 안 됨");
  assert.ok(captured[1].user.includes("비공개 잠금"), "잠긴 사례는 잠금 상태만 전달됨");
});

test("AI 회의 도우미 체험 모드: 외부 AI 전송을 호출하지 않고 즉시 체험 예시 응답과 초안을 돌려준다", async () => {
  const ctx = makeTestCtx();
  const demo = createDemoMeeting(ctx);
  const visitor = resolveActor(ctx, demo.token)!;

  let transportCalled = false;
  const forbiddenTransport: AiTransport = {
    async callStructured() {
      transportCalled = true;
      throw new Error("체험 회의에서 외부 AI 전송이 호출되면 안 됨");
    },
  };

  const res = await askMeetingAssistant(ctx, visitor, {
    message: "내 입장 문장 다듬어 줘",
    tab: "overview",
    agendaId: null,
    history: [],
  }, forbiddenTransport);

  assert.equal(transportCalled, false);
  assert.equal(res.source, "demo");
  assert.ok(res.reply.length > 10);
  assert.ok(typeof res.draftSuggestion === "string" && res.draftSuggestion.length > 10);
  assert.ok(res.followUps.length >= 1);
});
