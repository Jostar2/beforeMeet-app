// 입장 제출 API (웹·MCP 공용)
// - artifacts만 넘기면 작업물을 올리고 submit-stance를 실행한다(목적 이해 카드가 이미 있거나 goal을 함께 넘긴 경우 완료).
// - responses(안건별 직접 답변)를 함께 넘기면 save-response + submit-response 경로로 제출·원문 파기까지 완료한다.
import { handle, ok, readJson, parseWith, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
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
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);

    const body = await readJson(request);
    const { artifacts, goal, cards, responses } = parseWith(stanceSchema, body);

    // 1. 각 artifact를 add-artifact 명령으로 추가(민감 파일명·본문 민감정보·확장자·크기 모두 검사)
    for (const art of artifacts) {
      const addCmd = parseCommand({
        type: "add-artifact",
        name: art.name,
        kind: art.kind,
        content: art.content,
      });
      dispatch(ctx, actor, addCmd);
    }

    // 2. goal 문자열이 주어졌고 아직 목적 이해 카드가 없으면 생성
    if (goal) {
      const existingGoals = query(
        ctx.db,
        "cards",
        "participantId = ? AND status IN ('draft', 'shared') AND kind = 'goal'",
        [actor.participantId],
      );
      if (existingGoals.length === 0) {
        dispatch(ctx, actor, parseCommand({
          type: "create-card",
          agendaId: null,
          kind: "goal",
          text: goal,
        }));
      }
    }

    // 3. 명시적 입장 카드 추가
    if (cards && cards.length > 0) {
      for (const c of cards) {
        dispatch(ctx, actor, parseCommand({
          type: "create-card",
          agendaId: c.agendaId,
          kind: c.kind,
          text: c.text,
        }));
      }
    }

    // 4. 안건별 직접 답변(responses) 경로가 주어지면 save-response → submit-response 수행
    if (responses && responses.length > 0) {
      let submittedCount = 0;
      for (const r of responses) {
        const existing = get(ctx.db, "responses", { agendaId: r.agendaId, participantId: actor.participantId });
        if (existing?.state === "submitted") continue;
        const saved = dispatch(ctx, actor, parseCommand({
          type: "save-response",
          agendaId: r.agendaId,
          thought: r.thought,
          blocker: r.blocker ?? null,
          expectedRevision: existing?.revision ?? null,
        })).result as { revision: number };
        dispatch(ctx, actor, parseCommand({
          type: "submit-response",
          agendaId: r.agendaId,
          expectedRevision: saved.revision,
          expectedSummaryRevision: null,
        }));
        submittedCount++;
      }
      const submittedAt = get(ctx.db, "submissions", { participantId: actor.participantId })?.submittedAt ?? null;
      return ok({ result: { submittedResponses: submittedCount, submittedAt } });
    }

    // 5. 기존 카드 기반 입장 제출(submit-stance)
    const submitCmd = parseCommand({ type: "submit-stance" });
    const { result } = dispatch(ctx, actor, submitCmd);

    return ok({ result });
  });
}
