// POST /api/settings/test: 관리자만. 공식 Claude 구독 CLI(`claude auth status`) 연결 상태 점검.
import { checkClaudeAuthStatus } from "@/ai/transport";
import { handle, ok, requireAdmin } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    requireAdmin(request);
    return ok({ status: await checkClaudeAuthStatus() });
  });
}
