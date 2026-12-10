// POST /api/assistant: 우측 패널 AI 회의 도우미 챗봇.
// 참가자 토큰 인증 + CSRF 검사 후 호출자 권한으로 걸러진 MeetingView만 AI에 전달한다.
import { AssistantRequestSchema } from "@/domain/assistant";
import { askMeetingAssistant } from "@/server/assistant";
import { assertMutationCsrf, handle, ok, parseWith, readJson, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    assertMutationCsrf(request);
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);
    const input = parseWith(AssistantRequestSchema, await readJson(request, 64 * 1024));
    const reply = await askMeetingAssistant(ctx, actor, input, undefined, request.signal);
    return ok({ reply });
  });
}
