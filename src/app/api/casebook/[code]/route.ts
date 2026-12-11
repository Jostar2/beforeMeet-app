// GET /api/casebook/[code]: 판례 상세. ?format=md면 Markdown, ?format=json(기본)이면 JSON.
// 범위는 목록과 같다(casebookScope). 범위 밖이면 not_found.
import { invalid, notFound } from "@/domain/errors";
import { precedentToMarkdown } from "@/domain/precedent";
import { bearerToken } from "@/server/auth";
import { casebookScope, getPrecedent, type CasebookScope } from "@/server/casebook";
import { isDemoMeeting } from "@/server/demo/marker";
import { adminAccess, handle, ok, optionalActor, requireActor, textResponse } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CODE = /^BM-\d{4,}$/;

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await params;
    const ctx = getRuntime();
    const via = adminAccess(request);
    const hasAuthHeader = Boolean(request.headers.get("authorization")?.trim());
    const wantsAdminScope = via === "token" || (via !== null && request.headers.get("x-bm-admin-scope") === "1");
    const cookieActor = !hasAuthHeader && bearerToken(request) ? optionalActor(ctx, request) : null;
    let scope: CasebookScope;
    if (!hasAuthHeader && wantsAdminScope && (!cookieActor || isDemoMeeting(ctx.db, cookieActor.meetingId))) {
      scope = { allMeetings: true, hiddenMeetingId: null };
    } else {
      const actor = cookieActor ?? requireActor(ctx, request);
      scope = casebookScope(ctx.db, actor, { isAdmin: via !== null });
    }
    if (!CODE.test(code)) throw notFound("결정 노트");
    const format = new URL(request.url).searchParams.get("format") ?? "json";
    const detail = getPrecedent(ctx.db, code, scope);
    if (format === "md") return textResponse(precedentToMarkdown(detail), "text/markdown; charset=utf-8");
    if (format !== "json") throw invalid("format은 md 또는 json이어야 합니다.");
    return ok({ detail });
  });
}
