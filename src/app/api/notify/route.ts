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

const MAX_NOTIFY_BODY_BYTES = 4 * 1024;

/** 본문이 완전히 비어 있을 때만 빈 객체로 보고, 본문이 있는데 깨진 JSON이거나 상한을 넘으면 readJson 오류를 그대로 던진다. */
async function readOptionalNotifyBody(request: Request): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (!request.body || declared === "0") return {};
  const declaredNum = Number(declared);
  if (Number.isFinite(declaredNum) && declaredNum > MAX_NOTIFY_BODY_BYTES) {
    return readJson(request, MAX_NOTIFY_BODY_BYTES);
  }
  if (declared !== null && Number.isFinite(declaredNum) && declaredNum <= MAX_NOTIFY_BODY_BYTES) {
    if ((await request.clone().text()).trim() === "") return {};
    return readJson(request, MAX_NOTIFY_BODY_BYTES);
  }
  try {
    return await readJson(request, MAX_NOTIFY_BODY_BYTES);
  } catch (error) {
    if (error instanceof Error && error.message === "요청 본문이 비어 있습니다.") return {};
    throw error;
  }
}

export async function POST(request: Request) {
  return handle(async () => {
    requireAdmin(request);
    const ctx = getRuntime();
    const raw = await readOptionalNotifyBody(request);
    const body = parseWith(BodySchema, raw);

    if (body?.meetingId) {
      const result = await sendNow(ctx, body.meetingId);
      return ok({ sent: result.ok ? 1 : 0, error: result.error, details: [] });
    }

    const result = await sendDueNotifications(ctx);
    return ok({ ...result });
  });
}
