// POST /api/meetings/import : 내보낸 회의 JSON 번들을 검증해 새 회의와 링크 토큰으로 복원한다(관리자 전용).
// 체험 회의의 링크(Bearer·세션 쿠키)로 보낸 요청은 관리자 검사 전에 invalid(체험 행위자는 가져오지 못한다).
import { importMeetingBundle } from "@/server/backup";
import { rejectDemoActor } from "@/server/demo/marker";
import { assertSameOrigin, createRateLimiter, handle, ok, optionalActor, readJson, requireAdmin } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = createRateLimiter({
  limit: 30,
  windowMs: 60 * 60 * 1000,
  message: "이 서버에서 한 시간에 복원할 수 있는 회의 수(30개)를 넘었습니다. 잠시 뒤 다시 시도하세요.",
});

export async function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    const ctx = getRuntime();
    rejectDemoActor(ctx.db, optionalActor(ctx, request));
    requireAdmin(request);
    limiter.check();
    const body = await readJson(request);
    const raw = typeof body === "object" && body !== null && "bundle" in body ? (body as { bundle: unknown }).bundle : body;
    limiter.check();
    const imported = importMeetingBundle(ctx, raw);
    limiter.record();
    return ok({ ...imported });
  });
}
