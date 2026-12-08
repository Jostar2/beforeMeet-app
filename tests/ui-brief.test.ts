// 브리프 탭의 순수 계산(src/ui/workspace/brief/model.ts)과 탭 머리 문장(BRIEF_TEXT.lead).
// 머리 큰 문장이 정리 전(분류를 기다리는 후보·"아직 안 된 것")에 "n개만"·"없습니다"로 단정하지 않는지,
// "나와 관련된 것 먼저"가 켰을 때 순서가 실제로 바뀌는 때에만 서는지 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BriefContent, BriefItem, BriefSection } from "@/domain/view-types";
import { BRIEF_TEXT } from "@/ui/labels";
import { leadCounts, mineFirstChangesOrder } from "@/ui/workspace/brief/model";

const item = (section: BriefSection, key: string, over: Partial<BriefItem> = {}): BriefItem => ({
  key, section, title: key, body: "", agendaId: null, refs: [], participantIds: [], divergenceIds: [], caseIds: [],
  ownerId: null, reversibility: null, inform: null, categories: [], ...over,
});

const content = (sections: Partial<Record<BriefSection, BriefItem[]>>, pendingCandidates = 0): BriefContent => ({
  meetingId: "m",
  sections: { goal: [], owner: [], aligned: [], inform: [], decide: [], pending: [], precedents: [], ...sections },
  metrics: {
    participants: 4, submitted: 4, casesOpen: 0, casesRevealed: 1,
    divergencesByCategory: { term: 0, constraint: 0, priority: 0, goal: 0, owner: 0 },
    agendasWithoutOwner: 0, openConcerns: 0, pendingCandidates,
  },
  inputHash: "h",
});

test("BRIEF_TEXT.lead: 정리가 끝났을 때만 \"n개만 정하면 됩니다\"·\"따로 정할 것이 없습니다\"", () => {
  assert.equal(BRIEF_TEXT.lead(1, true), "회의에서는 1개만 정하면 됩니다");
  assert.equal(BRIEF_TEXT.lead(0, true), "회의에서 따로 정할 것이 없습니다");
  assert.equal(BRIEF_TEXT.lead(2, false), "지금까지 회의에서 정할 것은 2개입니다");
  assert.equal(BRIEF_TEXT.lead(0, false), "회의에서 정할 것은 아직 정리되지 않았습니다");
});

test("leadCounts: 분류를 기다리는 후보나 \"아직 안 된 것\"이 하나라도 있으면 정리 전", () => {
  const decide = [item("decide", "decide:a1")];
  assert.deepEqual(leadCounts(content({ decide })), { decide: 1, settled: true });
  // 여는 사람의 초안: 분류함에 후보 3개(체험 4/5 분류 전)
  assert.deepEqual(leadCounts(content({}, 3)), { decide: 0, settled: false });
  // 참석자의 게시본: 비교하지 않은 안건이 "아직 안 된 것"으로 남음
  assert.deepEqual(leadCounts(content({ decide, pending: [item("pending", "pending:agenda:a2")] })), { decide: 1, settled: false });
  assert.deepEqual(leadCounts(content({ pending: [item("pending", "pending:submit:p2")] })), { decide: 0, settled: false });
});

test("mineFirstChangesOrder: 관련 없는 항목 뒤에 나와 관련된 항목이 있는 목록이 있을 때만", () => {
  const me = "p_me";
  const mine = (section: BriefSection, key: string) => item(section, key, { participantIds: [me] });
  const other = (section: BriefSection, key: string) => item(section, key, { participantIds: ["p_x"] });
  // 체험 4/5처럼 항목 3개가 모두 나와 관련(섹션마다 1개): 켜도 그대로
  assert.equal(mineFirstChangesOrder(content({ decide: [mine("decide", "d1")], inform: [mine("inform", "i1")], pending: [other("pending", "p1")] }), me), false);
  // 관련 항목 0개: 켜도 그대로
  assert.equal(mineFirstChangesOrder(content({ decide: [other("decide", "d1"), other("decide", "d2")] }), me), false);
  // 관련 항목이 이미 위: 그대로
  assert.equal(mineFirstChangesOrder(content({ decide: [mine("decide", "d1"), other("decide", "d2")] }), me), false);
  // 같은 섹션에서 관련 없는 항목 뒤에 관련 항목: 바뀐다(결정권자로 관련된 것도 같다)
  assert.equal(mineFirstChangesOrder(content({ inform: [other("inform", "i1"), mine("inform", "i2")] }), me), true);
  assert.equal(mineFirstChangesOrder(content({ decide: [other("decide", "d1"), item("decide", "d2", { ownerId: me })] }), me), true);
  // 판례 목록도 따로 정렬한다
  assert.equal(mineFirstChangesOrder(content({ precedents: [other("precedents", "BM-1"), mine("precedents", "BM-2")] }), me), true);
});
