// 단계 공용: 검증 호출(1회 재시도), 사용량 합산, 공유 데이터 형태.
import type { z } from "zod";
import { DomainError } from "@/domain/errors";
import type { Effort, Id } from "@/domain/types";
import type { StageSetting } from "@/domain/view-types";
import { AiOutputError, type AiTransport, type AiUsage } from "../transport";
import type { StageSchema } from "../schemas";

/** 호출 제한 시간 9분(docs/spec/ai.md). */
export const CALL_TIMEOUT_MS = 9 * 60 * 1000;

export interface StageResult<T> {
  output: T; // 검증·근거 해석까지 끝난 저장할 형태
  dropped: number; // 근거 검증에서 버린 수
  usage: AiUsage | null; // 두 번 불렀으면 합계
  model: string;
}

export interface StageOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** 최종 실패. 실패한 호출의 사용량도 AiRun에 남기려고 들고 다닌다. */
export class AiStageError extends DomainError {
  constructor(message: string, public readonly usage: AiUsage | null) {
    super("ai_failed", message);
    this.name = "AiStageError";
  }
}

export function addUsage(a: AiUsage | null, b: AiUsage | null): AiUsage | null {
  if (!a) return b;
  if (!b) return a;
  const sum = (x: number | null, y: number | null) => (x === null && y === null ? null : (x ?? 0) + (y ?? 0));
  return { inputTokens: sum(a.inputTokens, b.inputTokens), outputTokens: sum(a.outputTokens, b.outputTokens), costUsd: sum(a.costUsd, b.costUsd) };
}

function zodIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, 8).map((i) => `${i.path.length ? i.path.join(".") : "(전체)"}: ${i.message}`);
}

/**
 * 구조화 호출 → zod 검증. 실패하면 같은 모델로 1회 재시도(오류 문장을 user 끝에 붙임).
 * 그래도 실패하면 AiStageError("ai_failed"). 전송 오류(HTTP·네트워크)는 재시도하지 않는다.
 */
export async function callValidated<T>(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  prompt: { system: string; user: string },
  schema: StageSchema<T>,
  input: unknown,
  options: StageOptions = {},
): Promise<{ value: T; usage: AiUsage | null; model: string }> {
  let usage: AiUsage | null = null;
  let lastIssues: string[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const user = attempt === 1 ? prompt.user : `${prompt.user}\n\n${retryNote(lastIssues)}`;
    let output: unknown;
    let model = setting.model;
    try {
      const res = await transport.callStructured({
        model: setting.model, effort: setting.effort as Effort, system: prompt.system, user,
        schemaName: schema.name, jsonSchema: schema.jsonSchema, input,
        timeoutMs: options.timeoutMs ?? CALL_TIMEOUT_MS, signal: options.signal,
      });
      usage = addUsage(usage, res.usage);
      output = res.output;
      model = res.model;
    } catch (error) {
      if (error instanceof AiOutputError) {
        usage = addUsage(usage, error.usage);
        lastIssues = [error.message];
        continue;
      }
      if (error instanceof DomainError) throw new AiStageError(error.message, usage);
      throw error;
    }
    const parsed = schema.zod.safeParse(output);
    if (parsed.success) return { value: parsed.data, usage, model };
    lastIssues = zodIssues(parsed.error);
  }
  throw new AiStageError(
    `AI 응답이 두 번 모두 형식 검증을 통과하지 못했습니다(${setting.model}). 첫 오류: ${lastIssues[0] ?? "알 수 없음"}`,
    usage,
  );
}

function retryNote(issues: string[]): string {
  return [
    "[이전 응답 오류]",
    "이전 응답이 출력 스키마 검증을 통과하지 못했습니다. 아래 오류를 고쳐 스키마와 규칙에 맞게 다시 답하세요.",
    ...issues.map((i) => `- ${i}`),
  ].join("\n");
}

// ── 공유 데이터(권한 경계) ─────────────────────────────────
// cases·compare·decision-draft의 입력은 아래 형태로만 만든다. Artifact·StanceCandidate·Evidence의
// 필드(content, evidence, quote, lineCount, sha256, candidateId)가 들어갈 자리가 없다.

export interface MeetingPurpose {
  goal: string | null;
  nonGoals: string | null;
  successCriteria: string | null;
}

export interface SharedAgenda {
  id: Id;
  question: string;
  context: string | null;
}

export interface SharedCard {
  id: Id;
  kind: string; // CardKind
  text: string;
  revision: number;
}

export interface SharedParticipant {
  id: Id;
  name: string;
  roleLabel: string;
}

/**
 * 공유 단계가 DB에서 받을 수 있는 전부. jobs.ts의 loadSharedSnapshot이 shared 카드, 공개 사례·답,
 * 거절된 바꿔 말하기, accepted 갈린 지점만 담는다. 작업물·입장 후보 자리는 없다.
 */
export interface SharedSnapshot {
  purpose: MeetingPurpose;
  agenda: (SharedAgenda & { ownerId: Id | null })[];
  participants: SharedParticipant[]; // 삭제되지 않은 참석자, createdAt·id 순
  cards: (SharedCard & { participantId: Id; agendaId: Id | null })[]; // status "shared"만
  cases: { id: Id; agendaId: Id; scenario: string; question: string }[]; // status "revealed"만
  answers: { id: Id; caseId: Id; participantId: Id; stance: "answer" | "not-mine"; answer: string; reason: string; cardIds: Id[]; revision: number }[]; // 공개 사례의 답
  rejectedParaphrases: { id: Id; cardId: Id; authorId: Id; text: string; reason: string | null }[];
  divergences: { id: Id; agendaId: Id | null; category: string; route: string; summary: string; participantIds: Id[]; citations: { type: string; id: Id; revision: number }[]; inform: { fromId: Id; toIds: Id[]; what: string } | null }[]; // accepted만
}

/** 공유 단계 입력에 사적 필드가 끼면 컴파일 오류가 나게 하는 검사 타입. */
type PrivateKeys = "content" | "evidence" | "quote" | "lineCount" | "sha256" | "candidateId" | "artifactId" | "lines";
type Deep<T> = T extends (infer U)[] ? Deep<U>[] : T extends object ? { [K in keyof T]: K extends PrivateKeys ? never : Deep<T[K]> } : T;
export type AssertShared<T> = T extends Deep<T> ? true : false;
const sharedSnapshotIsShared: AssertShared<SharedSnapshot> = true;
void sharedSnapshotIsShared;

/** 참석자 id → 이름·역할. */
export function participantIndex(snapshot: Pick<SharedSnapshot, "participants">): Map<Id, SharedParticipant> {
  return new Map(snapshot.participants.map((p) => [p.id, p]));
}

/** 같은 문장 비교용 정규화(제외한 후보와 같은 문장은 다시 만들지 않는다). */
export function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}
