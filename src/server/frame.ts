// 첫 그림의 틀(FrameHint). 작업공간 페이지(/p/[token], 서버 컴포넌트)가 화면을 그리기 전에 부른다: 테스트 모드인지, 경로의 링크가 체험 회의인지.
// 읽기만 한다(기록·정리 없음). 주소의 링크로만 정한다(쿠키를 쓰지 않는다). 링크가 유효하지 않으면 체험 띠는 없음(화면이 데이터를 받은 뒤 정한다).
// 판례집·판례(/casebook)는 이 판정을 쓰지 않는다: 그 화면의 링크는 이 브라우저에 저장된 링크라 서버가 알 수 없다(체험 띠는 화면이 붙인다).
import type { FrameHint } from "@/domain/view-types";
import { resolveActor } from "./auth";
import type { Ctx } from "./context";
import { demoView } from "./demo/marker";
import { getRuntime } from "./runtime";

/** 링크가 체험 회의면 띠 값(보관 기한, 합성 참석자 수), 아니거나 유효하지 않으면 null. */
export function demoFrameOf(ctx: Ctx, token: string): FrameHint["demo"] {
  try {
    const actor = resolveActor(ctx, token);
    const demo = demoView(ctx.db, actor.meetingId);
    if (!demo) return null;
    return { expiresAt: demo.expiresAt, syntheticCount: demo.syntheticParticipantIds.length };
  } catch {
    return null;
  }
}

/** 회의 작업공간(/p/[token]): 경로의 링크로 정한다. 실행 맥락을 열지 못하면 undefined(화면이 데이터를 받은 뒤 정한다). */
export function meetingFrame(token: string): FrameHint | undefined {
  try {
    const ctx = getRuntime();
    return { testMode: ctx.testMode, demo: demoFrameOf(ctx, token) };
  } catch {
    return undefined;
  }
}
