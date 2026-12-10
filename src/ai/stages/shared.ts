// 단계 공용: 검증 호출(1회 재시도), 사용량 합산, 공유 데이터 형태.
import type { z } from "zod";
import { DomainError } from "@/domain/errors";
import type { Effort, Id } from "@/domain/types";
import type { StageSetting } from "@/domain/view-types";
import { AiCallError, AiOutputError, type AiFailureKind, type AiTransport, type AiUsage } from "../transport";
import type { StageSchema } from "../schemas";

/** 호출 제한 시간 9분(docs/spec/ai.md). */
export const CALL_TIMEOUT_MS = 9 * 60 * 1000;

export interface StageResult<T> {
  output: T; // 검증·근거 해석까지 끝난 저장할 형태
  dropped: number; // 근거 검증에서 버린 수
  usage: AiUsage | null; // 두 번 불렀으면 합계
  model: string;
  calls: number; // 단계가 전송을 부른 횟수(형식 재시도 포함, 전송 안의 429·5xx 재시도는 넣지 않음)
  /** 결과 전체에 한 번 붙는 문장(예: 정렬이 부분적인 이유). 항목마다 붙이면 중복되므로 여기 둔다. */
  note?: string | null;
}

export interface StageOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * 최종 실패. 실패한 호출의 사용량도 AiRun에 남기려고 들고 다닌다.
 * message는 자세한 문장(원응답 조각이 들어갈 수 있다). 화면에는 kind·status·providerCode로 만든 분류 문장만 보인다
 * (src/ai/failure.ts describeAiFailure). kind "app"은 앱이 만든 문장이라 message를 그대로 보인다.
 */
export class AiStageError extends DomainError {
  constructor(
    message: string,
    public readonly usage: AiUsage | null,
    public readonly kind: AiFailureKind = "format",
    public readonly status: number | null = null,
    public readonly calls: number = 0, // 실제로 전송을 부른 횟수(형식 재시도 포함)
    public readonly providerCode: string | null = null,
  ) {
    super("ai_failed", message);
    this.name = "AiStageError";
  }
}

/** 사람이 읽는 문장에서 한글 글자 / 글자(문자 범주 L)의 하한. 낮으면 검증 실패로 재시도한다. */
export const MIN_HANGUL_RATIO = 0.3;

/**
 * 한국어 문장 안에 원문 그대로 두는 짧은 약어·단위. 비IT 분야(의료·재무·행사 운영)의 정상 응답이 이것들 때문에
 * 한글 비율 기준에 걸려 재시도·실패하지 않게 비율 계산에서 뺀다. 영어 문장(소문자 낱말)은 그대로 센다.
 * - 단위 분수: mg/dL, mmol/L, km/h 같은 "라틴 글자 1~5 / 라틴 글자 1~5"
 * - 대문자 약어: KPI, EBITDA, ROI, ICU, KPIs처럼 대문자로 시작해 대문자·숫자 1~5자가 붙은 낱말(끝 소문자 s 하나 허용)
 * - 숫자에 붙은 라틴 단위: 10mg, 5kg, 30 ms, 2.5mL(한글 단위는 그대로 센다)
 * 경계는 라틴 글자·숫자로만 본다. "KPI를", "mg/dL로"처럼 한글 조사가 바로 붙어도 빠진다.
 */
const UNIT_FRACTION_RE = /(?<![A-Za-z])[A-Za-zµμ]{1,5}\/[A-Za-z]{1,5}(?![A-Za-z0-9])/g; // 숫자 바로 뒤(120mg/dL)도 뺀다
const UPPER_ABBREVIATION_RE = /(?<![A-Za-z0-9])[A-Z][A-Z0-9&]{1,5}s?(?![A-Za-z0-9])/g;
const NUMBER_UNIT_RE = /\d+(?:[.,]\d+)?\s?[A-Za-zµμ]{1,4}(?![A-Za-z0-9])/g;

/** 비율 계산에서 뺄 약어·단위를 지운다(hangulRatio 전용). */
export function stripAbbreviations(text: string): string {
  return text.replace(UNIT_FRACTION_RE, " ").replace(NUMBER_UNIT_RE, " ").replace(UPPER_ABBREVIATION_RE, " ");
}

/**
 * 한글 글자 / 글자. 백틱 인라인 코드(`...`)·URL(http/https)·짧은 대문자 약어와 단위(stripAbbreviations)는 제외하고 계산하며,
 * 글자가 하나도 없으면 null이다.
 */
export function hangulRatio(texts: (string | null)[]): number | null {
  let letters = 0;
  let hangul = 0;
  for (const t of texts) {
    if (!t) continue;
    const cleaned = stripAbbreviations(t
      .replace(/```[\s\S]*?```|`[^`\r\n]+`/g, " ")
      .replace(/https?:\/\/\S+/gi, " "));
    for (const ch of cleaned) {
      if (!/\p{L}/u.test(ch)) continue;
      letters++;
      if (/\p{Script=Hangul}/u.test(ch)) hangul++;
    }
  }
  return letters === 0 ? null : hangul / letters;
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
 * 구조화 호출 → zod 검증(+ 선택적 근거 유효성 검증). 실패하면 같은 모델로 1회 재시도(오류 문장을 user 끝에 붙임).
 * 그래도 실패하면 AiStageError("ai_failed"). 전송 오류(HTTP·네트워크)는 재시도하지 않는다.
 */
export async function callValidated<T>(
  transport: AiTransport,
  setting: Pick<StageSetting, "model" | "effort">,
  prompt: { system: string; user: string },
  schema: StageSchema<T>,
  input: unknown,
  options: StageOptions = {},
  validate?: (value: T) => string[],
): Promise<{ value: T; usage: AiUsage | null; model: string; calls: number }> {
  let usage: AiUsage | null = null;
  let lastIssues: string[] = [];
  let lastKind: "format" | "stream" = "format";
  let calls = 0;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const user = attempt === 1 ? prompt.user : `${prompt.user}\n\n${retryNote(lastIssues)}`;
    let output: unknown;
    let model = setting.model;
    calls++;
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
        lastKind = error.kind;
        continue;
      }
      if (error instanceof AiCallError) {
        usage = addUsage(usage, error.usage); // 거절처럼 과금됐지만 실패한 호출도 계량에 넣는다
        throw new AiStageError(error.message, usage, error.kind, error.status, calls, error.providerCode);
      }
      // 전송 밖에서 앱이 던진 문장(처리량 재검사 등). 원응답이 없으므로 화면에 그대로 보인다.
      if (error instanceof DomainError) throw new AiStageError(error.message, usage, "app", null, calls);
      throw error;
    }
    lastKind = "format";
    const parsed = schema.zod.safeParse(output);
    if (!parsed.success) {
      lastIssues = zodIssues(parsed.error);
      continue;
    }
    const ratio = schema.texts ? hangulRatio(schema.texts(parsed.data)) : null;
    if (ratio !== null && ratio < MIN_HANGUL_RATIO) {
      lastIssues = [`사람이 읽는 문장이 한국어가 아닙니다(한글 글자 비율 ${Math.round(ratio * 100)}%, 기준 ${MIN_HANGUL_RATIO * 100}% 이상). 모든 문장을 한국어로 쓰세요. 고유 명사·코드 식별자·단위·약어만 원문 그대로 둡니다.`];
      continue;
    }
    if (validate) {
      const groundingIssues = validate(parsed.data);
      if (groundingIssues.length > 0) {
        lastIssues = groundingIssues;
        continue;
      }
    }
    return { value: parsed.data, usage, model, calls };
  }
  const what = lastKind === "stream" ? "응답 스트림이 두 번 모두 끊겼습니다" : "AI 응답이 두 번 모두 형식 검증을 통과하지 못했습니다";
  throw new AiStageError(`${what}(${setting.model}). 첫 오류: ${lastIssues[0] ?? "알 수 없음"}`, usage, lastKind, null, calls);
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
  alignments?: { id: Id; agendaId: Id; bucket: "agreed" | "share" | "decide"; category: string; route: string | null; summary: string; participantIds: Id[]; citations: { type: string; id: Id; revision: number }[]; inform: { fromId: Id; toIds: Id[]; what: string } | null }[]; // accepted & !evidenceChanged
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
