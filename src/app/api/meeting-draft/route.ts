import { MeetingDraftRequestSchema } from "@/domain/meeting-draft";
import { estimateMeetingDraft, generateMeetingDraft } from "@/server/meeting-draft";
import { handle, ok, parseWith, readJson, requireAdmin } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    requireAdmin(request);
    const input = parseWith(MeetingDraftRequestSchema, await readJson(request));
    const ctx = getRuntime();
    if (input.action === "estimate") return ok({ estimate: estimateMeetingDraft(ctx, input) });
    return ok(await generateMeetingDraft(ctx, input, input, undefined, request.signal));
  });
}
