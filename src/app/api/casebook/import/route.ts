// POST /api/casebook/import : 내보낸 판례 JSON(PrecedentDetail 단건 또는 목록)을 검증해 복원한다.
// 여는 사람 토큰이 있으면 해당 회의에 자동 연결하고, 관리자 권한만 있으면 서버 판례집에 보관한다.
// 체험 회의의 링크로 보낸 요청은 본문을 읽기 전에 invalid(체험에서 만든 것이 체험 표식 없는 판례로 넘어가지 않게).
import { bearerToken, resolveActor } from "@/server/auth";
import { importPrecedents } from "@/server/backup";
import { rejectDemoActor } from "@/server/demo/marker";
import { DomainError } from "@/domain/errors";
import { adminAccess, assertSameOrigin, createRateLimiter, handle, ok, readJson } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = createRateLimiter({
  limit: 60,
  windowMs: 60 * 60 * 1000,
  message: "이 서버에서 한 시간에 가져올 수 있는 결정 노트 요청 수(60회)를 넘었습니다. 잠시 뒤 다시 시도하세요.",
});

export async function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    limiter.check();
    const ctx = getRuntime();
    const token = bearerToken(request);
    const actor = token ? resolveActor(ctx, token) : null;
    rejectDemoActor(ctx.db, actor);
    const isAdmin = adminAccess(request) !== null;
    if (!actor && !isAdmin) {
      throw new DomainError("unauthorized", "회의를 연 사람의 링크나 관리자 권한이 필요합니다.");
    }
    const body = await readJson(request);
    limiter.check();
    const imported = importPrecedents(ctx, body, actor);
    limiter.record();
    return ok({ imported });
  });
}
