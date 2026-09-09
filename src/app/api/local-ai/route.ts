import { AI_LIMITS, LOCAL_AI_MODEL } from "@/core/ai";
import { assertLocalRequest, inspectLocalModel, localAi, LocalAiError, readLocalBody } from "@/server/local-ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store", "Vary": "Origin, Host" };
function failure(error: unknown) {
  if (error instanceof LocalAiError) return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status, headers });
  return Response.json({ error: { code: "INPUT", message: error instanceof Error ? error.message : "요청을 확인해 주세요." } }, { status: 400, headers });
}
export async function GET(request: Request) {
  try {
    assertLocalRequest(request);
    await inspectLocalModel();
    return Response.json({ available: true, model: LOCAL_AI_MODEL, limits: AI_LIMITS }, { headers });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    assertLocalRequest(request);
    const input = await readLocalBody(request);
    return Response.json(await localAi.run(input), { headers });
  } catch (error) { return failure(error); }
}
