// 단계별 모델 출력 스키마(zod)와 게이트웨이에 보낼 JSON Schema. 명세: docs/spec/ai.md
// 모델은 id와 줄 번호만 고른다. 인용 문장(quote), Ref의 revision은 앱이 붙인다.
// JSON Schema에는 길이·개수 제약을 넣지 않는다(OpenAI strict가 거부하거나 무시함). 제약은 zod 검증이 코드에서 맡는다.
import { z } from "zod";
import type { AiStage } from "@/domain/types";

// 줄 범위·id가 입력 밖이면 재시도하지 않고 근거 검증에서 버린다. 그래서 여기서는 형태만 본다.
const line = z.number().int();
const txt = (max: number) => z.string().trim().min(1).max(max);
const optTxt = (max: number) => z.string().trim().max(max).nullable();
const idStr = z.string().max(200);

export const ExtractOutputSchema = z.strictObject({
  candidates: z.array(z.strictObject({
    agendaId: idStr.nullable(),
    kind: z.enum(["requirement", "constraint", "priority", "assumption", "question"]),
    text: txt(1000),
    evidence: z.array(z.strictObject({ artifactId: idStr, startLine: line, endLine: line })).max(10),
    needsConfirmation: z.boolean(),
  })).max(50),
});

export const CasesOutputSchema = z.strictObject({
  cases: z.array(z.strictObject({
    scenario: txt(2000),
    question: txt(500),
    rationale: txt(1000),
    predicted: z.array(z.strictObject({ participantId: idStr, answer: txt(2000), cardIds: z.array(idStr).max(20) })).min(1).max(30),
    distinctGroups: z.number().int().min(0).max(30),
  })).min(2).max(4),
});

export const CompareOutputSchema = z.strictObject({
  divergences: z.array(z.strictObject({
    category: z.enum(["term", "constraint", "priority", "goal", "owner"]),
    summary: txt(1000),
    participantIds: z.array(idStr).min(1).max(30),
    citationIds: z.array(idStr).min(1).max(30),
    caseIds: z.array(idStr).max(10),
    route: z.enum(["inform", "decide", "clarify-goal"]),
    inform: z.strictObject({ fromId: idStr, toIds: z.array(idStr).min(1).max(30), what: txt(1000) }).nullable(),
  })).max(20),
});

export const DecisionDraftOutputSchema = z.strictObject({
  statement: txt(4000),
  rationale: txt(4000),
  dissent: optTxt(4000),
  consequences: optTxt(4000),
  confirmation: optTxt(4000),
});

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
}

function spec<T>(name: string, zod: z.ZodType<T>): StageSchema<T> {
  return { name, zod, jsonSchema: toStrictJsonSchema(zod) };
}

export const SCHEMAS = {
  extract: spec("extract", ExtractOutputSchema),
  cases: spec("cases", CasesOutputSchema),
  compare: spec("compare", CompareOutputSchema),
  "decision-draft": spec("decision-draft", DecisionDraftOutputSchema),
} as const satisfies Record<AiStage, StageSchema<unknown>>;
