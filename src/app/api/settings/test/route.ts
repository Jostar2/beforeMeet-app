// POST /api/settings/test: 관리자 모드에서 게이트웨이 연결 시험과 모델 목록. 키 값은 응답에 넣지 않는다.
import { pingGateway } from "@/ai/transport";
import { handle, ok, requireAdmin } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    requireAdmin(request);
    return ok({ ping: await pingGateway() });
  });
}
