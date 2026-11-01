// 담당 에이전트가 채운다. 명세: docs/spec/domain.md
import type { HandlerMap } from "../context";

export const meetingHandlers: HandlerMap = {};

import type { Ctx } from "../context";
import type { CreateMeetingInput } from "@/domain/commands";

export interface CreatedMeeting {
  meetingId: string;
  participants: { participantId: string; name: string; roleLabel: string; isOrganizer: boolean; token: string }[];
}

/** 명령이 아닌 진입점(행위자 없음). 회의·참석자·안건·제출 행·이벤트를 한 트랜잭션에 만든다. */
export function createMeeting(ctx: Ctx, input: CreateMeetingInput): CreatedMeeting {
  void ctx; void input;
  throw new Error("createMeeting: 아직 구현되지 않음");
}
