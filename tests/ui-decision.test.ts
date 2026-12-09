// 결정·판례 화면의 순수 판정(ui-rules 2절 "결정 문장", 12절): 결정 문장 크기 단계, 8줄 접기의 넘침 판정, 근거 수, 승인 전 Label.
// 부품은 react-dom/server로 그려 문자열을 본다. CSS 모듈은 클래스 이름을 그대로 돌려주는 가짜 모듈로 바꾼다(아래 register).
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Decision, Divergence } from "@/domain/types";
import type { RefView } from "@/domain/view-types";
import { isOverflowing } from "@/ui/kit/useOverflow";
import { DECISION_TEXT } from "@/ui/labels";
import { approvedStatementSize, STATEMENT_CLAMP_LINES, STATEMENT_LARGE_MAX, statementLength } from "@/ui/workspace/decisions/statement";

registerHooks({
  load(url, context, next) {
    if (url.endsWith(".module.css")) return { format: "module", shortCircuit: true, source: "export default new Proxy({}, { get: (_, k) => typeof k === 'string' ? k : undefined });" };
    return next(url, context);
  },
});

const parts = async () => ({
  ...(await import("@/ui/workspace/decisions/DecisionBasis")),
  ...(await import("@/ui/workspace/decisions/DecisionRead")),
  ...(await import("@/ui/workspace/decisions/DecisionStatement")),
});

test("결정 문장 크기: 그 화면의 승인된 결정이 하나이고 80자 이하일 때만 28/700(large), 그 밖은 20/700(section)", () => {
  assert.equal(STATEMENT_LARGE_MAX, 80);
  const at80 = "가".repeat(80);
  const at81 = "가".repeat(81);
  assert.equal(approvedStatementSize(at80, 1), "large");
  assert.equal(approvedStatementSize(at81, 1), "section");
  // 승인된 결정이 둘 이상이면 짧아도 20(한 화면에 28/700은 하나)
  assert.equal(approvedStatementSize("짧은 결정", 2), "section");
  assert.equal(approvedStatementSize("짧은 결정", 3), "section");
  // 앞뒤 공백은 세지 않고, 한글·이모지는 한 글자
  assert.equal(statementLength(`  ${"가".repeat(80)}  `), 80);
  assert.equal(statementLength("✅결정"), 3);
  assert.equal(approvedStatementSize(`${"가".repeat(79)}✅`, 1), "large");
  // 판례 상세(결정 하나)는 같은 길이 규칙: 500자·4,000자는 20
  assert.equal(approvedStatementSize("나".repeat(500), 1), "section");
  assert.equal(approvedStatementSize("나".repeat(4000), 1), "section");
});

test("8줄 접기: 접힌 높이보다 1px 넘게 길 때만 넘침(\"더 보기\"), 버튼 이름에 안건 구분", () => {
  assert.equal(STATEMENT_CLAMP_LINES, 8);
  assert.equal(isOverflowing(200, 200), false);
  assert.equal(isOverflowing(201, 200), false); // 반올림 오차
  assert.equal(isOverflowing(202, 200), true);
  assert.equal(DECISION_TEXT.statementToggle("안건 1 결정 문장", false), "안건 1 결정 문장 더 보기");
  assert.equal(DECISION_TEXT.statementToggle("안건 2 결정 1 결정 문장", true), "안건 2 결정 1 결정 문장 접기");
});

test("DecisionStatement: 크기 클래스와 8줄 접기 클래스로 그리고, 빈 문장은 회색 한 줄", async () => {
  const { DecisionStatement } = await parts();
  const long = renderToStaticMarkup(h(DecisionStatement, { text: "다".repeat(4000), size: "section", label: "안건 1 결정 문장" }));
  assert.match(long, /<h4[^>]*class="section"/);
  assert.match(long, /class="body clamped"/);
  const large = renderToStaticMarkup(h(DecisionStatement, { text: "결제 확인 중 화면을 보인다.", size: "large", as: "p", label: "BM-0001 결정 문장" }));
  assert.match(large, /<p class="large">/);
  const empty = renderToStaticMarkup(h(DecisionStatement, { text: "", size: "draft", label: "안건 1 결정 문장" }));
  assert.ok(empty.includes(DECISION_TEXT.emptyStatement));
  assert.ok(!empty.includes("clamped"));
});

const ref = (type: "card" | "answer" | "paraphrase", id: string) => ({ type, id, revision: 1 });
const div = (id: string, citations: ReturnType<typeof ref>[]) => ({ id, citations }) as unknown as Divergence;
const view = (key: string, kind: RefView["kind"], withdrawn = false) => ({ [key]: { kind, withdrawn } as RefView });

test("근거 수: 같은 인용은 한 번, 볼 수 없거나 철회된 인용·바꿔 말하기는 세지 않고, 0인 종류는 쓰지 않는다", async () => {
  const { basisCounts, basisSummary } = await parts();
  const linked = [
    div("d1", [ref("card", "c1"), ref("answer", "a1"), ref("card", "c2")]),
    div("d2", [ref("card", "c1"), ref("paraphrase", "p1"), ref("card", "c3")]),
  ];
  // refIndex 없이: 서버 인용 그대로(같은 인용 한 번)
  assert.deepEqual(basisCounts(linked), { divergences: 2, cards: 3, answers: 1 });
  const refIndex = { ...view("card:c1", "goal"), ...view("answer:a1", "answer"), ...view("card:c2", "goal", true), ...view("paraphrase:p1", "paraphrase") };
  // c2는 철회, c3는 볼 수 없음, p1은 바꿔 말하기 → 펼친 인용 카드 수와 같은 수
  assert.deepEqual(basisCounts(linked, refIndex), { divergences: 2, cards: 1, answers: 1 });
  assert.equal(basisSummary(linked, refIndex), "갈린 지점 2 · 입장 카드 1 · 공개된 답 1");
  assert.equal(basisSummary([div("d3", [])]), "갈린 지점 1");
});

const decision = (over: Partial<Decision>) => ({
  id: "dec", meetingId: "m", agendaId: "a", divergenceIds: [], ownerId: "p1", statement: "결정", rationale: "이유",
  dissent: null, consequences: null, confirmation: null, reviewAt: null, appliesWhen: null, supersedes: null,
  origin: "ai-draft", aiRunId: null, revision: 1, status: "draft", evidenceChanged: false, approvedRevision: null, approvedAt: null,
  precedentId: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", ...over,
}) as Decision;

test("승인 전 Label과 결정 기록: 출처 + 아직 확정 아님, 적은 칸만(펼친 채 그릴 칸)", async () => {
  const { draftLabelText, recordRows, recordSummary } = await parts();
  assert.equal(draftLabelText(decision({})), "AI 초안 · 아직 확정 아님");
  assert.equal(draftLabelText(decision({ origin: "manual" })), "직접 작성 · 아직 확정 아님");
  assert.equal(draftLabelText(decision({ status: "postponed" })), "미룸");
  const filled = decision({ dissent: "반대", consequences: "디자인 · 애니메이션을 줄인다", confirmation: " ", reviewAt: "2027-01-15" });
  assert.deepEqual(recordRows(filled).map(([k]) => k), ["반대 의견", "손해 보는 역할", "재검토일"]);
  // 승인 뒤 접힌 결정 기록의 요약: 판 번호 + 접힘 안 실제 항목(결정 경로 · 근거 · 안건 사실 · 기록 칸 · 대체할 판례)의 첫 이름과 나머지 수
  const approved = { ...filled, status: "approved", approvedRevision: 2, divergenceIds: ["d1"] } as Decision;
  assert.equal(recordSummary(approved, "BM-0002", [["안건", "안건 1"], ["되돌림", "되돌리기 쉬움"]]), "판 2 · 결정 경로 외 7");
  assert.equal(recordSummary(decision({}), null), "판 1 · 결정 경로");
  assert.equal(DECISION_TEXT.approvedOrigin["ai-draft"], "AI 초안 → 승인");
  assert.equal(DECISION_TEXT.trailOrigin.manual, "결정권자가 직접");
});

test("결정 탭 머리 큰 문장: 남은 안건이 모두 결정권자 없음이면 '결정권자를 정하지 않은 안건', 결정권자가 있는 안건이 남았을 때만 '승인을 기다리는'", async () => {
  const { decisionsLead } = await import("@/ui/workspace/decisions/model");
  const people = ["org", "pm", "dev"];
  const agenda = [{ id: "a1", ownerId: "pm" }, { id: "a2", ownerId: null }];
  const approved = (agendaId: string) => ({ agendaId, status: "approved" as const });
  // 안건 1 승인, 안건 2 결정권자 없음: 여는 사람·참석자·안건 1 결정권자 누구에게나 "결정권자를 정하지 않은"
  for (const me of people) assert.equal(decisionsLead(agenda, [approved("a1")], people, me), "no-owner");
  assert.equal(DECISION_TEXT.lead["no-owner"], "결정권자를 정하지 않은 안건이 있습니다");
  // 결정권자가 있는 안건이 남았으면 그 사람에게는 "내가 승인할", 다른 사람에게는 "승인을 기다리는"(결정권자 없는 안건이 함께 남아도)
  assert.equal(decisionsLead(agenda, [], people, "pm"), "mine");
  assert.equal(decisionsLead(agenda, [], people, "dev"), "waiting-owner");
  assert.equal(decisionsLead(agenda, [{ agendaId: "a1", status: "draft" }], people, "org"), "waiting-owner");
  // 결정권자가 회의에서 빠졌으면(뷰 participants에 없음) 결정권자 없음으로 본다(카드의 "결정을 쓸 수 없습니다"와 같은 판정)
  assert.equal(decisionsLead(agenda, [], ["org", "dev"], "dev"), "no-owner");
  assert.equal(decisionsLead(agenda, [approved("a1"), approved("a2")], people, "dev"), "all-decided");
  // 승인 주 버튼은 "이 결정 승인", 어느 판인지는 확인 창 설명이 말한다
  assert.equal(DECISION_TEXT.approve, "이 결정 승인");
  assert.match(DECISION_TEXT.approveConfirmBody(3), /판 3의 내용/);
});
