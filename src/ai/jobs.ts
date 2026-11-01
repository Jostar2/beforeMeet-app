// AI 실행 큐. 담당: AI 에이전트. 명세: docs/spec/ai.md, docs/spec/architecture.md
import type { Actor, AiRunner, Ctx } from "@/server/context";
import type { Id } from "@/domain/types";

export type RunRequest =
  | { stage: "extract"; artifactIds: Id[] }
  | { stage: "cases"; agendaId: Id }
  | { stage: "compare"; agendaId: Id | null } // null = 회의 목적 비교
  | { stage: "decision-draft"; agendaId: Id };

/**
 * 트랜잭션 안에서 부른다. 권한·입력 크기·호출 한도를 검사하고, 설정에서 모델·강도를 골라
 * aiRuns 행(status "queued", inputHash)을 만든 뒤 runId를 돌려준다. 실패하면 DomainError를 던진다.
 * 처리기는 { result: { runId }, afterCommit: [() => ctx.ai.start(runId)] }를 돌려준다.
 */
export function createRun(ctx: Ctx, actor: Actor, request: RunRequest): Id {
  void ctx; void actor; void request;
  throw new Error("createRun: 아직 구현되지 않음");
}

/** 실제 실행기를 만든다. getCtx는 실행 시점의 Ctx(같은 DB)를 준다. */
export function createAiRunner(deps: { getCtx: () => Ctx }): AiRunner {
  void deps;
  throw new Error("createAiRunner: 아직 구현되지 않음");
}
