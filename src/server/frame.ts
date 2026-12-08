// 첫 그림의 틀(FrameHint). 페이지(서버 컴포넌트)가 화면을 그리기 전에 부른다: 테스트 모드인지, 링크가 체험 회의인지.
// 읽기만 한다(기록·정리 없음). 링크가 없거나 유효하지 않으면 체험 띠는 없음(화면이 데이터를 받은 뒤 지금처럼 정한다).
import type { FrameHint } from "@/domain/view-types";
import { resolveActor } from "./auth";
import { casebookScope, getPrecedent } from "./casebook";
import type { Actor, Ctx } from "./context";
import { demoView } from "./demo/marker";
import { getRuntime } from "./runtime";

function demoOf(ctx: Ctx, token: string | null, visible?: (ctx: Ctx, actor: Actor) => boolean): FrameHint["demo"] {
  if (!token) return null;
  try {
    const actor = resolveActor(ctx, token);
    const demo = demoView(ctx.db, actor.meetingId);
    if (!demo || (visible && !visible(ctx, actor))) return null;
    return { expiresAt: demo.expiresAt, syntheticCount: demo.syntheticParticipantIds.length };
  } catch {
    return null;
  }
}

/** 회의 작업공간(/p/[token]): 경로의 링크로 정한다. 실행 맥락을 열지 못하면 undefined(화면이 지금처럼 정한다). */
export function meetingFrame(token: string): FrameHint | undefined {
  try {
    const ctx = getRuntime();
    return { testMode: ctx.testMode, demo: demoOf(ctx, token) };
  } catch {
    return undefined;
  }
}

/**
 * 판례집·판례(/casebook, /casebook/[code]): 내용은 이 브라우저에 저장된 링크로 받는다. 서버는 마지막으로 연 회의 링크(세션 쿠키)로
 * 띠를 미리 정한다. 그 링크가 체험 회의이고, 판례 상세면 그 판례가 그 링크로 보일 때만 체험 띠.
 */
export function casebookFrame(sessionToken: string | null, code: string | null): FrameHint | undefined {
  try {
    const ctx = getRuntime();
    const visible = code === null ? undefined : (c: Ctx, actor: Actor) => {
      try {
        getPrecedent(c.db, code, casebookScope(c.db, actor));
        return true;
      } catch {
        return false;
      }
    };
    return { testMode: ctx.testMode, demo: demoOf(ctx, sessionToken, visible) };
  } catch {
    return undefined;
  }
}
