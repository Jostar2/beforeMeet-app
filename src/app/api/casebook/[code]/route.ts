// GET /api/casebook/[code]: 판례 상세. ?format=md면 Markdown, ?format=json(기본)이면 JSON.
// 범위는 목록과 같다(casebookScope). 범위 밖이면 not_found.
import { invalid, notFound } from "@/domain/errors";
import { precedentToMarkdown } from "@/domain/precedent";
import { casebookScope, getPrecedent } from "@/server/casebook";
import { handle, ok, requireActor, textResponse } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CODE = /^BM-\d{4,}$/;

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await params;
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);
    if (!CODE.test(code)) throw notFound("판례");
    const format = new URL(request.url).searchParams.get("format") ?? "json";
    const detail = getPrecedent(ctx.db, code, casebookScope(ctx.db, actor));
    if (format === "md") return textResponse(precedentToMarkdown(detail), "text/markdown; charset=utf-8");
    if (format !== "json") throw invalid("format은 md 또는 json이어야 합니다.");
    return ok({ detail });
  });
}
