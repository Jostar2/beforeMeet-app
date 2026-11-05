// 입장 제출 API
import { handle, ok, readJson, parseWith, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { isTextFileName } from "@/domain/file";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 이름은 화면(ArtifactPanel)과 같은 규칙으로 서버에서 다시 검사한다. 클라이언트 검사는 우회할 수 있고,
 * MCP처럼 에이전트가 직접 부르는 경로는 화면 검사를 거치지 않는다.
 * 확장자를 잘라 낸 이름("보고서" 같은 것)과 비밀 정보가 담길 이름은 add-artifact·limits가 따로 막는다.
 */
const stanceSchema = z.object({
  artifacts: z.array(
    z.object({
      name: z.string().min(1).max(200).refine(isTextFileName, {
        message: "텍스트 파일만 올릴 수 있습니다(.md .txt .json .ts 등). PDF·이미지·압축 파일은 지원하지 않습니다.",
      }),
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
