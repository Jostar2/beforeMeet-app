import type { AiProvenance } from "./model";

export const SHA256 = /^[a-f\d]{64}$/;
export const UUID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const exactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
export const isDate = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export function isAiProvenance(value: unknown): value is AiProvenance {
  return isRecord(value) && exactKeys(value, ["type", "provider", "generationId", "requestId", "requestHash",
    "selectionHash", "resultHash", "model", "modelDigest", "promptVersion", "generatedAt", "editedByUser", "input"]) &&
    value.type === "ai" && value.provider === "ollama-local" &&
    [value.generationId, value.requestId].every((v) => typeof v === "string" && UUID.test(v)) &&
    [value.requestHash, value.selectionHash, value.resultHash, value.modelDigest].every((v) => typeof v === "string" && SHA256.test(v)) &&
    [value.model, value.promptVersion].every((v) => typeof v === "string" && v.length > 0 && v.length <= 100 && !/[\r\n]/.test(v)) &&
    isDate(value.generatedAt) && typeof value.editedByUser === "boolean" && isRecord(value.input) &&
    exactKeys(value.input, ["sourceId", "versionId", "startLine", "endLine", "question"]) &&
    [value.input.sourceId, value.input.versionId].every((v) => typeof v === "string" && UUID.test(v)) &&
    Number.isSafeInteger(value.input.startLine) && Number(value.input.startLine) > 0 &&
    Number.isSafeInteger(value.input.endLine) && Number(value.input.endLine) >= Number(value.input.startLine) &&
    Number(value.input.endLine) - Number(value.input.startLine) < 80 &&
    typeof value.input.question === "string" && value.input.question.length <= 240;
}
