// GET /api/view: 행위자 기준 MeetingView.
import { handle, ok, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { getMeetingView } from "@/server/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handle(() => {
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);
    return ok({ view: getMeetingView(ctx, actor) });
  });
}
