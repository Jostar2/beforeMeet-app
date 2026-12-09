// POST /api/estimate: AI 명령을 실행하지 않고 처리량 예상을 돌려준다. 본문은 AI 명령(Command)과 같다.
// 응답 { ok:true, estimate: UsageEstimate }. 한도에 막히면 estimate.blocked에 실행할 때와 같은 문장이 들어 있다.
import { authorizeCommand, parseCommand } from "@/server/commands/dispatch";
import { assertMutationCsrf, handle, ok, readJson, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { estimateRun, runRequestOf } from "@/ai/jobs";
import { invalid } from "@/domain/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    assertMutationCsrf(request);
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);
    const command = parseCommand(await readJson(request));
    const fresh = authorizeCommand(ctx, actor, command);
    const run = runRequestOf(command);
    if (!run) throw invalid("AI 명령만 예상할 수 있습니다.");
    return ok({ estimate: estimateRun(ctx, fresh, run) });
  });
}
