// 입장 제출 API (웹·MCP 공용)
// - artifacts만 넘기면 작업물을 올리고 submit-stance를 실행한다(목적 이해 카드가 이미 있거나 goal을 함께 넘긴 경우 완료).
// - responses(안건별 직접 답변)를 함께 넘기면 save-response + submit-response 경로로 제출·원문 파기까지 완료한다.
import { assertMutationCsrf, handle, ok, readJson, parseWith, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { applyCommand, parseCommand } from "@/server/commands/dispatch";
import { transaction } from "@/server/db";
import { get, query } from "@/server/repo";
import { isTextFileName } from "@/domain/file";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cardKindSchema = z.enum(["requirement", "constraint", "priority", "assumption", "question", "goal"]);

/**
 * 이름은 화면(ArtifactPanel)과 같은 규칙으로 서버에서 다시 검사한다. 클라이언트 검사는 우회할 수 있고,
 * MCP처럼 에이전트가 직접 부르는 경로는 화면 검사를 거치지 않는다.
 */
const stanceSchema = z.object({
  artifacts: z.array(
    z.object({
      name: z.string().min(1).max(200).refine(isTextFileName, {
        message: "텍스트 파일만 올릴 수 있습니다(.md .txt .json .ts 등). PDF·이미지·압축 파일은 지원하지 않습니다.",
      }),
      kind: z.enum(["doc", "code", "config", "design-note", "ai-chat", "other"]),
      content: z.string(),
    }),
  ).default([]),
  message: z.string().optional(),
  goal: z.string().trim().min(1).max(1000).optional(),
  cards: z.array(
    z.object({
      agendaId: z.string().min(3).max(80).nullable(),
      kind: cardKindSchema,
      text: z.string().trim().min(1).max(1000),
    }),
  ).max(100).optional(),
  responses: z.array(
    z.object({
      agendaId: z.string().min(3).max(80),
      thought: z.string().trim().min(1).max(1000),
      blocker: z.string().trim().max(200).nullable().optional(),
    }),
  ).max(30).optional(),
});

export async function POST(request: Request): Promise<Response> {
  return handle(async () => {
    assertMutationCsrf(request);
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);

    const body = await readJson(request);
    const { artifacts, goal, cards, responses } = parseWith(stanceSchema, body);

    const afterCommits: (() => void)[] = [];
    let deferredPurgeVacuum: (() => void) | null = null;

    // 1. 작업물은 한 묶음 트랜잭션으로 올린다(하나라도 거부되면 전체 롤백, 이후 제출 실패 시에도 올린 작업물은 유지).
    if (artifacts.length > 0) {
      transaction(ctx.db, () => {
        for (const art of artifacts) {
          const addCmd = parseCommand({
            type: "add-artifact",
            name: art.name,
            kind: art.kind,
            content: art.content,
          });
          afterCommits.push(...applyCommand(ctx, actor, addCmd).afterCommit);
        }
      });
    }

    // 2~5. 입장 카드·직접 답변·제출은 단일 트랜잭션으로 원자적으로 처리한다.
    const result = transaction(ctx.db, () => {
      // 2. goal 문자열이 주어졌고 아직 목적 이해 카드가 없으면 생성
      if (goal) {
        const existingGoals = query(
          ctx.db,
          "cards",
          "participantId = ? AND status IN ('draft', 'shared') AND kind = 'goal'",
          [actor.participantId],
        );
        if (existingGoals.length === 0) {
          afterCommits.push(...applyCommand(ctx, actor, parseCommand({
            type: "create-card",
            agendaId: null,
            kind: "goal",
            text: goal,
          })).afterCommit);
        }
      }

      // 3. 명시적 입장 카드 추가
      if (cards && cards.length > 0) {
        for (const c of cards) {
          afterCommits.push(...applyCommand(ctx, actor, parseCommand({
            type: "create-card",
            agendaId: c.agendaId,
            kind: c.kind,
            text: c.text,
          })).afterCommit);
        }
      }

      // 4. 안건별 직접 답변(responses) 경로가 주어지면 save-response → submit-response 수행
      if (responses && responses.length > 0) {
        let submittedCount = 0;
        for (const r of responses) {
          const existing = get(ctx.db, "responses", { agendaId: r.agendaId, participantId: actor.participantId });
          if (existing?.state === "submitted") continue;
          const savedOut = applyCommand(ctx, actor, parseCommand({
            type: "save-response",
            agendaId: r.agendaId,
            thought: r.thought,
            blocker: r.blocker ?? null,
            expectedRevision: existing?.revision ?? null,
          }));
          afterCommits.push(...savedOut.afterCommit);
          const saved = savedOut.result as { revision: number };
          const submitOut = applyCommand(ctx, actor, parseCommand({
            type: "submit-response",
            agendaId: r.agendaId,
            expectedRevision: saved.revision,
            expectedSummaryRevision: null,
          }));
          // 여러 안건을 한 번에 제출할 때 purgeVacuum 후처리가 안건 수만큼 반복되지 않도록 1회로 병합한다.
          if (submitOut.afterCommit.length > 0) {
            deferredPurgeVacuum = submitOut.afterCommit[0];
            if (submitOut.afterCommit.length > 1) afterCommits.push(...submitOut.afterCommit.slice(1));
          }
          submittedCount++;
        }
        const submittedAt = get(ctx.db, "submissions", { participantId: actor.participantId })?.submittedAt ?? null;
        return { submittedResponses: submittedCount, submittedAt };
      }

      // 5. 기존 카드 기반 입장 제출(submit-stance)
      const submitCmd = parseCommand({ type: "submit-stance" });
      const submitOut = applyCommand(ctx, actor, submitCmd);
      afterCommits.push(...submitOut.afterCommit);
      return submitOut.result;
    });

    if (deferredPurgeVacuum) afterCommits.push(deferredPurgeVacuum);
    for (const fn of afterCommits) fn();
    return ok({ result });
  });
}
