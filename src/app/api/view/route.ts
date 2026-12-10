// GET /api/view: 행위자 기준 MeetingView.
import { bearerToken, sessionCookieHeader } from "@/server/auth";
import { handle, ok, requireActor } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { getMeetingView } from "@/server/view";
import { recordBriefView } from "@/server/brief-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handle(() => {
    const ctx = getRuntime();
    const actor = requireActor(ctx, request);
    const summary = new URL(request.url).searchParams.get("summary") === "1"
      || request.headers.get("x-bm-view-summary") === "1";
    const view = getMeetingView(ctx, actor, { summary });
    // 게시본을 실제로 돌려줄 때만 남긴다. 제출 전(브리프가 null)이나 홈 목록 요약 조회(summary=1)는 열람이 아니다.
    if (!summary && view.brief.published) recordBriefView(ctx, actor, view.brief.published);
    const res = ok({ view });
    if (!summary) {
      const token = bearerToken(request);
      if (token) res.headers.append("Set-Cookie", sessionCookieHeader(token, request));
    }
    return res;
  });
}
