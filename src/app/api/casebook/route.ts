// GET /api/casebook?status=&category=&q= : 판례 목록.
// 참석자 토큰은 소속 회의(제출 후) 및 연결된(precedentLinks) 판례만 조회하며, 관리자는 전체 열람한다.
import { z } from "zod";
import { bearerToken } from "@/server/auth";
import { casebookScope, listPrecedents, type CasebookScope } from "@/server/casebook";
import { adminAccess, handle, ok, parseWith, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const QuerySchema = z.strictObject({
  status: z.enum(["active", "superseded", "all"]).default("active"),
  category: z.enum(["term", "constraint", "priority", "goal", "owner"]).nullable().default(null),
  q: z.string().trim().max(200).nullable().default(null),
});

export async function GET(request: Request) {
  return handle(() => {
    const ctx = getRuntime();
    const via = adminAccess(request);
    const hasExplicitAdminHeader = via === "token";
    let scope: CasebookScope;
    if (!bearerToken(request) && hasExplicitAdminHeader) {
      scope = { allMeetings: true, hiddenMeetingId: null };
    } else {
      const actor = requireActor(ctx, request);
      scope = casebookScope(ctx.db, actor, { isAdmin: via !== null });
    }
    const params = new URL(request.url).searchParams;
    const raw: Record<string, string> = {};
    for (const [key, value] of params) if (value !== "") raw[key] = value;
    const filter = parseWith(QuerySchema, raw);
    return ok({ items: listPrecedents(ctx.db, filter, scope) });
  });
}
