// POST /api/notify: 밀린 수집 창 알림을 지금 보낸다(관리자).
// 로컬 프로세스라 상시 스케줄러를 둘 수 없어, 부를 때 지연 실행하는 방식을 쓴다(notify.ts 주석 참고).
import { z } from "zod";
import { handle, ok, parseWith, readJson, requireAdmin } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { sendDueNotifications, sendNow } from "@/server/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.strictObject({
  /** 특정 회의에 지금 바로 보낸다. 없으면 밀린 알림 전체를 따라잡는다. */
  meetingId: z.string().min(1).max(64).optional(),
}).optional();

export async function POST(request: Request) {
  return handle(async () => {
    requireAdmin(request);
    const ctx = getRuntime();
    const raw = await readJson(request, 4 * 1024).catch(() => undefined);
    const body = raw === undefined ? undefined : parseWith(BodySchema, raw);

    if (body?.meetingId) {
      const result = await sendNow(ctx, body.meetingId);
      return ok({ sent: result.ok ? 1 : 0, error: result.error, details: [] });
    }

    const result = await sendDueNotifications(ctx);
    return ok({ ...result });
  });
}
