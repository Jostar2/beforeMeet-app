// 참석자 API: 내 회의 보기
import { handle, ok, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { get } from "@/server/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/participant — 참여자의 회의 목록 (Authorization: Bearer 토큰 필요) */
export async function GET(request: Request): Promise<Response> {
  return handle(async () => {
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);

    const participant = get(ctx.db, "participants", { id: actor.participantId });
    if (!participant) return ok({ meetings: [] });

    const meeting = get(ctx.db, "meetings", { id: participant.meetingId });
    if (!meeting) return ok({ meetings: [] });

    return ok({
      meetings: [
        {
          meetingId: meeting.id,
          title: meeting.title,
          participantId: participant.id,
        },
      ],
    });
  });
}
