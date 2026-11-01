// GET /api/casebook?status=&category=&q= : 판례 목록. 아무 회의든 유효한 링크면 된다.
// 범위: 내 회의의 판례는 내가 입장을 제출한 뒤에만, 다른 회의의 판례는 팀 공용으로 보인다(casebookScope).
import { z } from "zod";
import { casebookScope, listPrecedents } from "@/server/casebook";
import { handle, ok, parseWith, requireActor } from "@/server/http";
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
    const actor = requireActor(ctx, request);
    const params = new URL(request.url).searchParams;
    const raw: Record<string, string> = {};
    for (const [key, value] of params) if (value !== "") raw[key] = value;
    const filter = parseWith(QuerySchema, raw);
    return ok({ items: listPrecedents(ctx.db, filter, casebookScope(ctx.db, actor)) });
  });
}
