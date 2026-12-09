// 작업공간 탭 머리들이 함께 쓰는 다음 할 일 거름(src/ui/workspace/nextTodo.ts)의 세 분기(#47 검토 M3).
// 서버 할 일 순서는 그대로 두고, 화면에서 지금 실행할 수 없는 중복·완료 안내만 뺀다.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { MeetingView, Todo } from "@/domain/view-types";
import { currentNextTodo, isCurrentNextTodo } from "@/ui/workspace/nextTodo";

const ME = "p_de";
const agenda = (o: Partial<{ agendaId: string; submitterCount: number; mode: string; canRunAlign: boolean }> = {}) =>
  ({ agendaId: "a1", submitterCount: 4, participantCount: 4, missingNames: [], mode: "full", canRunAlign: true, message: null, ...o });
const view = (o: Record<string, unknown> = {}) => ({
  me: { participantId: ME },
  readiness: { submitted: 4 },
  collection: { agendas: [agenda()] },
  cases: [], decisions: [], alignments: [], todos: [],
  ...o,
}) as unknown as MeetingView;
const todo = (kind: Todo["kind"], targetId: string | null): Todo => ({ kind, label: kind, tab: "overview", targetId });

test("isCurrentNextTodo answer-case: 내가 답할 사람이고 아직 안 낸 잠긴 사례만", () => {
  const c = (o: Record<string, unknown> = {}) => ({ id: "c1", agendaId: "a1", status: "open", answerTargets: ["p_pm", ME], answeredIds: [], myAnswer: null, ...o });
  const t = todo("answer-case", "c1");
  assert.equal(isCurrentNextTodo(view({ cases: [c()] }), t), true, "답할 잠긴 사례");
  assert.equal(isCurrentNextTodo(view({ cases: [c({ myAnswer: { stance: "answer" } })] }), t), false, "이미 냈다(내 답)");
  assert.equal(isCurrentNextTodo(view({ cases: [c({ answeredIds: [ME] })] }), t), false, "이미 냈다(낸 사람 목록)");
  assert.equal(isCurrentNextTodo(view({ cases: [c({ status: "revealed" })] }), t), false, "이미 공개됐다");
  assert.equal(isCurrentNextTodo(view({ cases: [c({ answerTargets: ["p_pm"] })] }), t), false, "내가 답할 사람이 아니다");
  assert.equal(isCurrentNextTodo(view({ cases: [] }), t), false, "그 사례가 없다");
});

test("isCurrentNextTodo generate-cases: 카드로 낸 사람이 있는 안건(직접 답변 수 < 제출 수)이고 사례·승인된 결정이 없을 때만", () => {
  const t = todo("generate-cases", "a1");
  const cards = { collection: { agendas: [agenda({ submitterCount: 1 })] } };
  assert.equal(isCurrentNextTodo(view(cards), t), true, "카드 제출이 있고 사례가 없다");
  assert.equal(isCurrentNextTodo(view(), t), false, "모두 직접 답변으로 냈다(정렬로 비교)");
  assert.equal(isCurrentNextTodo(view({ ...cards, cases: [{ id: "c1", agendaId: "a1", status: "draft" }] }), t), false, "이미 사례가 있다");
  assert.equal(isCurrentNextTodo(view({ ...cards, decisions: [{ agendaId: "a1", status: "approved" }] }), t), false, "이미 승인된 결정이 있다");
});

test("isCurrentNextTodo run-align: 실행할 수 있고(강제 포함) 결과가 없거나 근거가 바뀌었을 때만, 승인된 결정이 있으면 아님", () => {
  const t = todo("run-align", "a1");
  const result = (o: Record<string, unknown> = {}) => ({ id: "al1", agendaId: "a1", status: "proposed", evidenceChanged: false, ...o });
  assert.equal(isCurrentNextTodo(view(), t), true, "실행할 수 있고 결과가 없다");
  assert.equal(isCurrentNextTodo(view({ alignments: [result()] }), t), false, "이미 결과가 있다");
  assert.equal(isCurrentNextTodo(view({ alignments: [result({ status: "dismissed" })] }), t), true, "기각한 결과만 있으면 결과가 없는 것과 같다");
  assert.equal(isCurrentNextTodo(view({ alignments: [result({ evidenceChanged: true })] }), t), true, "근거가 바뀌어 다시 정렬");
  assert.equal(isCurrentNextTodo(view({ collection: { agendas: [agenda({ canRunAlign: false, mode: "insufficient", submitterCount: 2 })] } }), t), false, "참여율이 낮고 결과도 없다(강제 실행은 다시 정렬일 때만)");
  assert.equal(isCurrentNextTodo(view({ collection: { agendas: [agenda({ canRunAlign: false, mode: "insufficient", submitterCount: 2 })] }, alignments: [result({ evidenceChanged: true })] }), t), true, "참여율이 낮아도 2명 이상이고 근거가 바뀌었으면 다시 정렬");
  assert.equal(isCurrentNextTodo(view({ decisions: [{ agendaId: "a1", status: "approved" }] }), t), false, "이미 승인된 결정이 있다");
});

test("isCurrentNextTodo: 거르지 않는 할 일은 그대로, currentNextTodo는 서버 순서에서 거름을 통과한 첫 것", () => {
  assert.equal(isCurrentNextTodo(view(), todo("triage", "a1")), true);
  const todos = [todo("answer-case", "c_none"), todo("run-align", "a1"), todo("triage", "a1")];
  assert.equal(currentNextTodo(view({ todos }))?.kind, "run-align", "없는 사례의 답하기는 건너뛴다");
  assert.equal(currentNextTodo(view({ todos: [todo("answer-case", "c_none")] })), undefined);
});
