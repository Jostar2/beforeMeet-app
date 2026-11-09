// 모든 쓰기의 진입점. 한 명령 = 한 트랜잭션.
import { CommandSchema, ORGANIZER_COMMANDS, type Command, type CommandType } from "@/domain/commands";
import { DomainError, forbidden, invalid } from "@/domain/errors";
import { transaction } from "../db";
import { get } from "../repo";
import type { Actor, Ctx, Handler, HandlerMap } from "../context";
import { meetingHandlers } from "./meeting";
import { stanceHandlers } from "./stance";
import { caseHandlers } from "./cases";
import { decisionHandlers } from "./decisions";
import { responseHandlers } from "./response";

export const HANDLERS: HandlerMap = {
  ...meetingHandlers,
  ...stanceHandlers,
  ...caseHandlers,
  ...decisionHandlers,
  ...responseHandlers,
};

const organizerOnly = new Set<CommandType>(ORGANIZER_COMMANDS);

/**
 * 남의 입장에서 나온 것을 다루는 명령. 제출 전에는 그것이 보이지 않으므로(domain.md "제출 전 열람 금지") 실행도 막는다.
 * 여는 사람도 같다.
 */
const SUBMITTED_ONLY = new Set<CommandType>([
  "generate-cases", "create-case", "update-case", "delete-case", "open-case", "reveal-case", "mark-case", "answer-case",
  "run-comparison", "triage-divergence", "create-divergence", "publish-brief", "link-precedent",
  "run-align",
  "raise-concern", "resolve-concern", "dismiss-concern",
  "draft-decision", "save-decision", "set-decision-status", "approve-decision",
  "add-action", "remove-action", "accept-action", "reflect-action",
  "paraphrase-card", "respond-paraphrase",
]);

/** 본문을 검증해 Command로 바꾼다. 실패하면 invalid. */
export function parseCommand(body: unknown): Command {
  const parsed = CommandSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw invalid(`요청 형식이 맞지 않습니다: ${issue ? `${issue.path.join(".") || "(본문)"} ${issue.message}` : "알 수 없는 오류"}`);
  }
  return parsed.data;
}

export interface DispatchResult {
  result: unknown;
}

/**
 * actor는 auth.ts가 토큰으로 해석한 값. 트랜잭션 안에서 참석자가 여전히 유효한지 다시 확인한다.
 * 처리기는 동기 함수이고, AI 시작 같은 일은 afterCommit으로 돌려준다.
 */
export function dispatch(ctx: Ctx, actor: Actor, command: Command): DispatchResult {
  const handler = HANDLERS[command.type] as Handler<typeof command.type> | undefined;
  if (!handler) throw new DomainError("internal", `처리기가 없는 명령: ${command.type}`);

  const { result, afterCommit } = transaction(ctx.db, () => {
    const me = get(ctx.db, "participants", { id: actor.participantId });
    if (!me || me.removedAt || me.meetingId !== actor.meetingId) throw forbidden("이 링크는 더 이상 유효하지 않습니다.");
    const fresh: Actor = { participantId: me.id, meetingId: me.meetingId, isOrganizer: me.isOrganizer };
    if (organizerOnly.has(command.type) && !fresh.isOrganizer) throw forbidden("회의를 연 사람만 할 수 있습니다.");
    if (SUBMITTED_ONLY.has(command.type) && !get(ctx.db, "submissions", { participantId: fresh.participantId })?.submittedAt) {
      throw forbidden("먼저 내 입장을 제출해야 합니다.");
    }
    const out = handler(ctx, fresh, command as never) ?? {};
    return { result: out.result ?? null, afterCommit: out.afterCommit ?? [] };
  });

  for (const fn of afterCommit) fn();
  return { result };
}
