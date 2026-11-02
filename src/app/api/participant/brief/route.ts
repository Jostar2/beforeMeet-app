// 브리프 조회 API
import { handle, ok, errorResponse, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { getMeetingView } from "@/server/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handle(async () => {
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);
    const view = getMeetingView(ctx, actor);

    if (!view.brief) {
      return errorResponse("not_found", "Brief not ready yet", 404);
    }

    return ok({ brief: view.brief });
  });
}
