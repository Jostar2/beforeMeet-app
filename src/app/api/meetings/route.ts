// POST /api/meetings: 회의 생성. 관리자만(BM_ADMIN=1 실행 또는 x-admin-token). 프로세스 메모리 기준 시간당 30개.
import { CreateMeetingSchema } from "@/domain/commands";
import { createMeeting } from "@/server/commands/meeting";
import { createRateLimiter, handle, ok, parseWith, readJson, requireAdmin } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = createRateLimiter({
  limit: 30,
  windowMs: 60 * 60 * 1000,
  message: "이 서버에서 한 시간에 만들 수 있는 회의 수(30개)를 넘었습니다. 잠시 뒤 다시 시도하세요.",
});

export async function POST(request: Request) {
  return handle(async () => {
    requireAdmin(request); // 같은 출처 검사 포함
    limiter.check();
    const input = parseWith(CreateMeetingSchema, await readJson(request));
    // 본문을 다 읽은 뒤에는 await 없이 확인·생성·기록해 동시 요청이 한도를 넘지 않게 한다.
    limiter.check();
    const created = createMeeting(getRuntime(), input);
    limiter.record();
    const organizer = created.participants.find((p) => p.isOrganizer);
    return ok({ meetingId: created.meetingId, inviteCode: created.inviteCode, organizerToken: organizer?.token ?? null, participants: created.participants });
  });
}
