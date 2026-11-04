// POST /api/command: 본문 Command(zod 검증) → dispatch → 새 뷰.
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import { handle, ok, readJson, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { getMeetingView } from "@/server/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    const command = parseCommand(await readJson(request));
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);
    const { result } = dispatch(ctx, actor, command);
    return ok({ result, view: getMeetingView(ctx, actor) });
  });
}
