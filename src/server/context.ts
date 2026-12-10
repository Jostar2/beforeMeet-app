// 명령 처리기들이 공유하는 실행 맥락. 테스트는 makeTestCtx로 시계·id·AI를 주입한다.
import { randomUUID } from "node:crypto";
import type { Db } from "./db";
import { ID_PREFIX, type IdKind } from "@/domain/ids";
import type { Command, CommandType, CommandOf } from "@/domain/commands";
import type { Id } from "@/domain/types";
import { insert, nextSeq } from "./repo";

/**
 * 진행 중인 AI 호출을 끊는 까닭. AbortSignal.reason으로 실행기에 전해진다.
 * cancel: 사람이 cancel-run으로 취소(행은 처리기가 이미 닫았다). shutdown: 서버 종료(실행기가 재시작 문장으로 닫는다).
 */
export type AiAbortReason = "cancel" | "shutdown";

/** AI 작업 실행기. 구현은 src/ai/jobs.ts. 처리기는 createRun을 트랜잭션 안에서, start를 커밋 뒤에 부른다. */
export interface AiRunner {
  /** 커밋 뒤 비동기로 실행을 시작한다. 실패는 aiRuns 행에 기록하고 throw하지 않는다. */
  start(runId: Id): void;
  /** 테스트용: 시작된 모든 실행이 끝날 때까지 기다린다. */
  drain(): Promise<void>;
  /**
   * 이 프로세스에서 진행 중인 그 실행의 AI 호출을 끊는다(AbortController). 끊을 호출이 있었으면 true.
   * 행 기록(실패·취소 문장, ai.failed)은 cancel-run 처리기가 트랜잭션 안에서 하고, 이것은 커밋 뒤에 부른다.
   * 선택: 테스트 대역(NO_AI 등)은 없어도 된다.
   */
  cancel?(runId: Id): boolean;
  /** 진행 중인 모든 AI 호출을 끊는다(서버 종료 때 자식 프로세스를 남기지 않으려고). 끊은 수를 돌려준다. */
  abortAll?(reason: AiAbortReason): number;
}

export interface Ctx {
  db: Db;
  now(): string;
  newId(kind: IdKind): string;
  secret: Buffer; // 링크 서명 키
  ai: AiRunner;
  testMode: boolean;
}

export interface Actor {
  participantId: Id;
  meetingId: Id;
  isOrganizer: boolean;
}

export interface HandlerResult {
  result?: unknown;
  /** 커밋 뒤에 실행할 일(AI 실행 시작 등). */
  afterCommit?: (() => void)[];
}

export type Handler<T extends CommandType> = (ctx: Ctx, actor: Actor, command: CommandOf<T>) => HandlerResult | void;
export type HandlerMap = { [K in CommandType]?: Handler<K> };

export function makeIdFactory(): (kind: IdKind) => string {
  return (kind) => `${ID_PREFIX[kind]}_${randomUUID().replace(/-/g, "")}`;
}

export interface EmitInput {
  meetingId: Id;
  actorId: Id | null;
  type: string; // 예: "card.shared", "case.revealed"
  targetType: string;
  targetId: Id;
  revision?: number | null;
  payload?: Record<string, unknown>;
  privateTo?: Id | null; // 값이 있으면 그 참석자만 본다
}

/** 이벤트 한 줄 추가. 사람 확정 이벤트는 모두 이걸로 남긴다. */
export function emit(ctx: Ctx, e: EmitInput): void {
  insert(ctx.db, "events", {
    id: ctx.newId("event"),
    seq: nextSeq(ctx.db, "events"),
    meetingId: e.meetingId,
    actorId: e.actorId,
    type: e.type,
    targetType: e.targetType,
    targetId: e.targetId,
    revision: e.revision ?? null,
    payload: e.payload ?? {},
    privateTo: e.privateTo ?? null,
    at: ctx.now(),
  });
}

export type { Command };
