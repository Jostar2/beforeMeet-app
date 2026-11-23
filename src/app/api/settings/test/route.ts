// POST /api/settings/test: 관리자만. 현재 AI 전송의 연결 점검.
// 기본은 공식 Claude 구독 CLI(`claude auth status`), BM_AI_PROVIDER=anthropic·openai면 키 설정 여부만 본다.
import { checkAiConnection } from "@/ai/transport";
import { handle, ok, requireAdmin } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    requireAdmin(request);
    return ok({ status: await checkAiConnection() });
  });
}
