// 혼자 체험 모드. 명세: docs/spec/architecture.md "체험".
// GET  /api/demo: 인증 없음. { ok: true, enabled } (BM_DEMO=0이면 false, 그 밖에는 true. BM_ADMIN과 무관)
// POST /api/demo: 인증 없음, 본문 없음({} 허용, 읽지 않는다). 같은 출처만. 201 { ok, meetingId, token, path }
//   꺼짐 → 404 not_found, 생성 한도 초과 → 429 rate_limited. 합성 참석자의 토큰은 응답에 없다.
import { DomainError } from "@/domain/errors";
import { createDemoMeeting, DEMO_DISABLED_MESSAGE, isDemoEnabled } from "@/server/demo/lifecycle";
import { assertSameOrigin, handle, jsonResponse, ok } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return handle(() => ok({ enabled: isDemoEnabled() }));
}

export async function POST(request: Request) {
  return handle(() => {
    if (!isDemoEnabled()) throw new DomainError("not_found", DEMO_DISABLED_MESSAGE);
    assertSameOrigin(request);
    // 본문은 쓰지 않는다. 확인·생성은 await 없이 한 트랜잭션에서 해 동시 요청이 한도를 넘지 않게 한다.
    const created = createDemoMeeting(getRuntime());
    return jsonResponse({ ok: true, meetingId: created.meetingId, token: created.token, path: created.path }, 201);
  });
}
