// GET /api/meetings/export : 여는 사람이 현재 회의의 공유 산출물 백업 JSON을 내보낸다.
import { exportMeetingBundle } from "@/server/backup";
import { handle, ok, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handle(() => {
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);
    return ok({ bundle: exportMeetingBundle(ctx, actor) });
  });
}
