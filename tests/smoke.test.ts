import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTestCtx } from "./helpers";
import { insert, get, list } from "@/server/repo";

test("스키마가 열리고 JSON·boolean 열이 왕복한다", () => {
  const ctx = makeTestCtx();
  insert(ctx.db, "meetings", { id: "mtg_1", title: "t", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null, createdAt: ctx.now() });
  insert(ctx.db, "participants", { id: "par_1", meetingId: "mtg_1", name: "a", roleLabel: "디자인", isOrganizer: true, tokenVersion: 1, createdAt: ctx.now(), removedAt: null });
  insert(ctx.db, "cases", { id: "case_1", meetingId: "mtg_1", agendaId: "agd_1", scenario: "s", question: "q", rationale: "r", predicted: [{ participantId: "par_1", answer: "x", cardIds: [] }], discriminating: true, origin: "ai", aiRunId: null, revision: 1, status: "draft", outcome: null, answerTargets: [], revealedAt: null, missingAtReveal: [], createdAt: ctx.now() });
  const c = get(ctx.db, "cases", { id: "case_1" });
  assert.equal(c?.discriminating, true);
  assert.deepEqual(c?.predicted[0].participantId, "par_1");
  assert.equal(list(ctx.db, "participants", { meetingId: "mtg_1", removedAt: null }).length, 1);
});
