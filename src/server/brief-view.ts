// 브리프 열람 계측. "누가 언제 브리프를 열었는가"만 남긴다. 뷰·이벤트·타임라인은 건드리지 않는다.
//
// 어디서 부르나: 브리프를 실제로 내려주는 라우트(api/view, api/participant/brief)에서 getMeetingView 직후.
// getMeetingView 안에 두지 않는 이유 — 그 함수는 명령 응답에서도 매번 불리고 테스트가 수십 번 부른다.
// 안에 넣으면 열람과 무관한 호출까지 기록되고, 타임라인 개수를 단정하는 테스트도 흔들린다.
//
// 중복 제한: (회의, 참석자, 게시본) 하루 1회. 브리프 탭은 뷰를 새로고침할 때마다 다시 그려지고
// /api/command 응답에도 뷰가 실리므로, 제한이 없으면 한 사람이 하루에 수십 줄을 만든다.
// 게시본이 바뀌면(briefId가 다르면) 그날에도 새로 남긴다 — 새 판을 봤는지는 따로 셀 가치가 있다.
import type { Ctx } from "./context";
import type { Actor } from "./context";
import { insert, query } from "./repo";

/** viewedAt은 ISO 8601(UTC). 같은 날 판정은 앞 10자(YYYY-MM-DD)로 한다. */
export function recordBriefView(ctx: Ctx, actor: Actor, brief: { id: string; version: number }): void {
  const viewedAt = ctx.now();
  const day = viewedAt.slice(0, 10);
  const seen = query(
    ctx.db,
    "briefViews",
    "meetingId = ? AND participantId = ? AND briefId = ? AND viewedAt LIKE ?",
    [actor.meetingId, actor.participantId, brief.id, `${day}%`],
  );
  if (seen.length > 0) return;
  insert(ctx.db, "briefViews", {
    id: ctx.newId("briefView"),
    meetingId: actor.meetingId,
    participantId: actor.participantId,
    briefId: brief.id,
    briefVersion: brief.version,
    viewedAt,
  });
}
