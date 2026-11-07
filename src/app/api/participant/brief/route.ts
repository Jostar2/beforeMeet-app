// 브리프 조회 API
import { handle, ok, errorResponse, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { getMeetingView } from "@/server/view";
import { recordBriefView } from "@/server/brief-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handle(async () => {
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);
    const view = getMeetingView(ctx, actor);

    if (!view.brief.published) {
      return errorResponse("not_found", "Brief not ready yet", 404);
    }

    // 404로 끝나면 열람이 아니다. 내려줄 때만 남긴다.
    recordBriefView(ctx, actor, view.brief.published);
    return ok({ brief: view.brief });
  });
}
