// 단계별 모델 출력 스키마(zod)와 게이트웨이에 보낼 JSON Schema. 명세: docs/spec/ai.md
// 모델은 id와 줄 번호만 고른다. 인용 문장(quote), Ref의 revision은 앱이 붙인다.
// JSON Schema에는 길이·개수 제약을 넣지 않는다(OpenAI strict가 거부하거나 무시함). 제약은 코드가 맡는다.
import { z } from "zod";
import type { AiStage } from "@/domain/types";

// zod는 최상위 형태(키·타입, 최상위 배열 존재)만 본다. 실패하면 재시도한다.
// 항목 단위 제약(빈 문장, 길이, 개수 상한, 근거 최소 개수)은 단계의 근거 검증이 그 항목만 버리고 dropped로 센다.
// 한 항목이 어긋났다고 실행 전체를 다시 부르지 않기 위해서다. 개수 지시는 프롬프트에 OUTPUT_LIMITS 숫자로 넣는다.
const line = z.number().int();
const str = z.string();
const txt = (max: number) => z.string().trim().min(1).max(max);
const optTxt = (max: number) => z.string().trim().max(max).nullable();

/** 항목 단위 상한. 넘친 항목·근거는 앞에서부터 남기고 나머지를 버린다(dropped). */
export const OUTPUT_LIMITS = {
  textChars: 1000, // 후보 문장, 요지, 근거 설명, 전달 내용
  longChars: 2000, // 사례 상황, 예상 답
  questionChars: 500,
  candidates: 50,
  evidence: 10, // 프롬프트에는 1~3개를 권한다
  cases: 4, // 프롬프트에는 2~4개
  predicted: 30,
  ids: 30, // participantIds·citationIds·toIds
  cardIds: 20,
  caseIds: 10,
  divergences: 20,
} as const;

export const ExtractOutputSchema = z.strictObject({
  candidates: z.array(z.strictObject({
    agendaId: str.nullable(),
    kind: z.enum(["requirement", "constraint", "priority", "assumption", "question"]),
    text: str,
    evidence: z.array(z.strictObject({ artifactId: str, startLine: line, endLine: line })),
    needsConfirmation: z.boolean(),
  })),
});

export const CasesOutputSchema = z.strictObject({
  // 사례가 하나도 없으면 단계 결과가 없으므로 형태 오류로 보고 재시도한다.
  cases: z.array(z.strictObject({
    scenario: str,
    question: str,
    rationale: str,
    predicted: z.array(z.strictObject({ participantId: str, answer: str, cardIds: z.array(str) })),
    distinctGroups: z.number().int(),
  })).min(1),
});

export const CompareOutputSchema = z.strictObject({
  divergences: z.array(z.strictObject({
    category: z.enum(["term", "constraint", "priority", "goal", "owner"]),
    summary: str,
    participantIds: z.array(str),
    citationIds: z.array(str),
    caseIds: z.array(str),
    route: z.enum(["inform", "decide", "clarify-goal"]),
    inform: z.strictObject({ fromId: str, toIds: z.array(str), what: str }).nullable(),
  })),
});

// 결정 초안은 항목 배열이 아니라 한 덩어리라 문장 제약도 최상위 형태로 본다.
export const DecisionDraftOutputSchema = z.strictObject({
  statement: txt(4000),
  rationale: txt(4000),
  dissent: optTxt(4000),
  consequences: optTxt(4000),
  confirmation: optTxt(4000),
});

/** 앞뒤 공백을 걷은 문장. 비었거나 max를 넘으면 null(그 항목을 버린다). */
export function cleanText(value: string, max: number): string | null {
  const t = value.trim();
  return t.length === 0 || t.length > max ? null : t;
}

export type ExtractOutput = z.infer<typeof ExtractOutputSchema>;
export type CasesOutput = z.infer<typeof CasesOutputSchema>;
export type CompareOutput = z.infer<typeof CompareOutputSchema>;
export type DecisionDraftOutput = z.infer<typeof DecisionDraftOutputSchema>;

// 코드에서만 검사하는 제약 키워드. JSON Schema에서 지운다.
const CONSTRAINT_KEYS = new Set([
  "minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum",
  "pattern", "format", "multipleOf", "uniqueItems", "minProperties", "maxProperties",
]);

function strip(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strip);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$schema" || CONSTRAINT_KEYS.has(key)) continue;
    out[key] = strip(value);
  }
  return out;
}

/** zod strictObject → OpenAI strict용 JSON Schema("$schema"와 제약 키워드 제거). */
export function toStrictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return strip(z.toJSONSchema(schema)) as Record<string, unknown>;
}

export interface StageSchema<T> {
  name: string; // 게이트웨이 schema name, 고정 응답 파일 이름
  zod: z.ZodType<T>;
  jsonSchema: Record<string, unknown>;
  /** 사람이 읽는 문장 필드. 있으면 callValidated가 한글 비율을 검사한다. */
  texts?(value: T): (string | null)[];
}

function spec<T>(name: string, zod: z.ZodType<T>, texts?: (value: T) => (string | null)[]): StageSchema<T> {
  return { name, zod, jsonSchema: toStrictJsonSchema(zod), texts };
}

export const SCHEMAS = {
  extract: spec("extract", ExtractOutputSchema, (v) => v.candidates.map((c) => c.text)),
  cases: spec("cases", CasesOutputSchema, (v) => v.cases.flatMap((c) => [c.scenario, c.question, c.rationale, ...c.predicted.map((p) => p.answer)])),
  compare: spec("compare", CompareOutputSchema, (v) => v.divergences.flatMap((d) => [d.summary, d.inform?.what ?? null])),
  "decision-draft": spec("decision-draft", DecisionDraftOutputSchema, (v) => [v.statement, v.rationale, v.dissent, v.consequences, v.confirmation]),
} as const satisfies Record<AiStage, StageSchema<unknown>>;
