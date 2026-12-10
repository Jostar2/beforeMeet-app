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
import { guardDemoCommand } from "../demo/marker";
import { plannedSyntheticAnswers } from "../demo/answers";
import { cancelRun } from "@/ai/jobs";

/**
 * AI 실행 취소. 행은 이 트랜잭션에서 실패(취소 문장)로 닫고 ai.failed를 남긴다(src/ai/jobs.ts cancelRun).
 * 진행 중인 호출(Claude CLI 자식 프로세스 등)은 커밋 뒤에 끊는다. 커밋이 실패하면 호출은 그대로 둔다.
 */
const runHandlers: HandlerMap = {
  "cancel-run": (ctx, actor, command) => {
    cancelRun(ctx, actor, command.runId);
    return { result: { runId: command.runId }, afterCommit: [() => { ctx.ai.cancel?.(command.runId); }] };
  },
};

export const HANDLERS: HandlerMap = {
  ...meetingHandlers,
  ...stanceHandlers,
  ...caseHandlers,
  ...decisionHandlers,
  ...responseHandlers,
  ...runHandlers,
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

function handlerOf(command: Command): Handler<typeof command.type> {
  const handler = HANDLERS[command.type] as Handler<typeof command.type> | undefined;
  if (!handler) throw new DomainError("internal", `처리기가 없는 명령: ${command.type}`);
  return handler;
}

/**
 * 행위자의 유효성(미삭제·소속 회의)과 명령 권한(여는 사람 전용·제출 후 전용)을 검사하고 최신 Actor를 돌려준다.
 * /api/estimate 등 실행 전 권한 확인이 필요한 경로에서도 공유한다.
 */
export function authorizeCommand(ctx: Ctx, actor: Actor, command: Command): Actor {
  const me = get(ctx.db, "participants", { id: actor.participantId });
  if (!me || me.removedAt || me.meetingId !== actor.meetingId) throw forbidden("이 링크는 더 이상 유효하지 않습니다.");
  const fresh: Actor = { participantId: me.id, meetingId: me.meetingId, isOrganizer: me.isOrganizer };
  if (organizerOnly.has(command.type) && !fresh.isOrganizer) throw forbidden("회의를 연 사람만 할 수 있습니다.");
  if (SUBMITTED_ONLY.has(command.type) && !get(ctx.db, "submissions", { participantId: fresh.participantId })?.submittedAt) {
    throw forbidden("먼저 내 입장을 제출해야 합니다.");
  }
  return fresh;
}

/**
 * 트랜잭션 안에서 부른다: 참석자가 여전히 유효한지, 권한, 제출 여부, 체험 회의 규칙을 확인하고 처리기를 돌린다.
 * dispatch와 체험 회의 만들기(합성 참석자의 카드·제출)가 같은 검사를 거치게 하려고 따로 둔다.
 */
export function applyCommand(ctx: Ctx, actor: Actor, command: Command): { result: unknown; afterCommit: (() => void)[] } {
  const handler = handlerOf(command);
  const fresh = authorizeCommand(ctx, actor, command);
  guardDemoCommand(ctx.db, fresh, command);
  const out = handler(ctx, fresh, command as never) ?? {};
  return { result: out.result ?? null, afterCommit: out.afterCommit ?? [] };
}

/**
 * actor는 auth.ts가 토큰으로 해석한 값. 트랜잭션 안에서 참석자가 여전히 유효한지 다시 확인한다.
 * 처리기는 동기 함수이고, AI 시작 같은 일은 afterCommit으로 돌려준다.
 */
export function dispatch(ctx: Ctx, actor: Actor, command: Command): DispatchResult {
  handlerOf(command);
  const { result, afterCommit } = transaction(ctx.db, () => applyCommand(ctx, actor, command));

  for (const fn of afterCommit) fn();
  if (command.type === "open-case") answerAsSyntheticParticipants(ctx, actor.meetingId, command.caseId);
  return { result };
}

/**
 * 체험 회의에서 사례가 열린 뒤(커밋 뒤) 합성 참석자의 답을 대본대로 넣는다. 체험이 아니면 아무것도 하지 않는다.
 * 각 답은 그 합성 참석자를 행위자로 한 answer-case 명령이다(같은 검사·이벤트·자동 공개 규칙). 방문자의 답은 넣지 않는다.
 * 실패해도 방문자의 open-case는 이미 커밋됐으므로 되돌리지 않고 서버 콘솔에만 남긴다(방문자는 강제 공개할 수 있다).
 */
function answerAsSyntheticParticipants(ctx: Ctx, meetingId: string, caseId: string): void {
  const planned = plannedSyntheticAnswers(ctx.db, meetingId, caseId);
  if (planned.length === 0) return;
  try {
    const after = transaction(ctx.db, () => planned.flatMap(({ actor, command }) => applyCommand(ctx, actor, command).afterCommit));
    for (const fn of after) fn();
  } catch (error) {
    console.error(`[demo] ${caseId} 합성 참석자 답을 넣지 못함: ${error instanceof Error ? error.message : "알 수 없는 오류"}`);
  }
}
