// 입장 제출 API
import { handle, ok, readJson, parseWith, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stanceSchema = z.object({
  artifacts: z.array(
    z.object({
      name: z.string(),
      kind: z.enum(["doc", "code", "config", "design-note", "ai-chat", "other"]),
      content: z.string(),
    })
  ),
  message: z.string().optional(),
});

export async function POST(request: Request): Promise<Response> {
  return handle(async () => {
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);

    const body = await readJson(request);
    const { artifacts } = parseWith(stanceSchema, body);

    // 각 artifact를 add-artifact command로 추가
    for (const art of artifacts) {
      const addCmd = parseCommand({
        type: "add-artifact",
        name: art.name,
        kind: art.kind,
        content: art.content,
      });
      dispatch(ctx, actor, addCmd);
    }

    // submit-stance command 실행
    const submitCmd = parseCommand({ type: "submit-stance" });
    const { result } = dispatch(ctx, actor, submitCmd);

    return ok({ result });
  });
}
