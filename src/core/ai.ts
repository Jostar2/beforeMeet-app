import type { AiProvenance, Finding, FindingKind, Project } from "./model";
import { createEvidence } from "./review";
import { exactKeys, isDate, isRecord, SHA256, UUID } from "./provenance";

export const LOCAL_AI_MODEL = "qwen3.5:9b";
export const LOCAL_AI_MODEL_DIGEST = "6488c96fa5faab64bb65cbd30d4289e20e6130ef535a93ef9a49f42eda893ea7";
export const AI_PROMPT_VERSION = "local-source-lines-v1";
export const AI_LIMITS = Object.freeze({ maxSelectionBytes: 4000, maxSelectionLines: 80, maxQuestionChars: 240, maxDrafts: 3, maxDraftChars: 500 });
export interface AiDraftRequest {
  contractVersion: 1;
  requestId: string;
  projectId: string;
  sourceId: string;
  versionId: string;
  startLine: number;
  endLine: number;
  text: string;
  question: string;
}
export interface AiDraft { kind: FindingKind; text: string; sourceLine: number }
export interface AiDraftResult {
  contractVersion: 1;
  requestId: string;
  generationId: string;
  requestHash: string;
  selectionHash: string;
  provider: "ollama-local";
  model: string;
  modelDigest: string;
  promptVersion: string;
  generatedAt: string;
  elapsedMs: number;
  findings: AiDraft[];
}

export function validateAiRequest(value: unknown): AiDraftRequest {
  if (!isRecord(value) || !exactKeys(value, ["contractVersion", "requestId", "projectId", "sourceId", "versionId", "startLine", "endLine", "text", "question"]) ||
    value.contractVersion !== 1 || ![value.requestId, value.projectId, value.sourceId, value.versionId].every((v) => typeof v === "string" && UUID.test(v)) ||
    !Number.isSafeInteger(value.startLine) || !Number.isSafeInteger(value.endLine) ||
    Number(value.startLine) < 1 || Number(value.endLine) < Number(value.startLine) ||
    typeof value.text !== "string" || !value.text.trim() || /\r|\u0000/.test(value.text) || typeof value.question !== "string") {
    throw new Error("AI에 전달할 원문과 요청 형식을 확인해 주세요.");
  }
  if (value.text.split("\n").length !== Number(value.endLine) - Number(value.startLine) + 1) throw new Error("전달 구간의 줄 수가 원문 범위와 다릅니다.");
  if (new TextEncoder().encode(value.text).length > AI_LIMITS.maxSelectionBytes || value.text.split("\n").length > AI_LIMITS.maxSelectionLines) {
    throw new Error(`로컬 AI는 한 번에 ${AI_LIMITS.maxSelectionLines}줄·${AI_LIMITS.maxSelectionBytes.toLocaleString()}바이트까지 읽습니다. 선택 구간을 줄여 주세요.`);
  }
  if (value.question.length > AI_LIMITS.maxQuestionChars) throw new Error(`결정할 질문을 ${AI_LIMITS.maxQuestionChars}자 이내로 줄여 주세요.`);
  // Rebuild to obtain a stable property order and detach caller-owned values.
  return { contractVersion: 1, requestId: value.requestId as string, projectId: value.projectId as string,
    sourceId: value.sourceId as string, versionId: value.versionId as string,
    startLine: value.startLine as number, endLine: value.endLine as number, text: value.text, question: value.question };
}

export function buildAiRequest(project: Project, sourceId: string, startLine: number, endLine: number): AiDraftRequest {
  const ref = createEvidence(project, sourceId, startLine, endLine);
  return validateAiRequest({ contractVersion: 1, requestId: crypto.randomUUID(), projectId: project.id,
    sourceId, versionId: ref.versionId, startLine, endLine, text: ref.quote, question: project.question });
}
export async function hashAiSelection(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
export const hashAiRequest = (request: AiDraftRequest) => hashAiSelection(JSON.stringify(validateAiRequest(request)));

export function validateAiDrafts(value: unknown, request: AiDraftRequest): AiDraft[] {
  if (!Array.isArray(value) || value.length > AI_LIMITS.maxDrafts) throw new Error("AI 초안의 개수와 형식을 확인할 수 없습니다.");
  const lines = request.text.split("\n");
  return value.map((item) => {
    if (!isRecord(item) || !exactKeys(item, ["kind", "text", "sourceLine"]) ||
      !["fact", "interpretation", "question"].includes(String(item.kind)) || typeof item.kind !== "string" ||
      typeof item.text !== "string" || !item.text.trim() || item.text.length > AI_LIMITS.maxDraftChars ||
      !Number.isSafeInteger(item.sourceLine) || Number(item.sourceLine) < request.startLine || Number(item.sourceLine) > request.endLine ||
      !lines[Number(item.sourceLine) - request.startLine]?.trim()) {
      throw new Error("AI 초안에 읽지 않은 근거나 올바르지 않은 문장이 있습니다. 초안을 반영하지 않았습니다.");
    }
    return { kind: item.kind as FindingKind, text: item.text.trim(), sourceLine: item.sourceLine as number };
  });
}

export async function validateAiResult(request: AiDraftRequest, value: unknown): Promise<AiDraftResult> {
  const validRequest = validateAiRequest(request);
  if (!isRecord(value) || !exactKeys(value, ["contractVersion", "requestId", "generationId", "requestHash", "selectionHash", "provider",
    "model", "modelDigest", "promptVersion", "generatedAt", "elapsedMs", "findings"]) || value.contractVersion !== 1 ||
    value.requestId !== validRequest.requestId || typeof value.generationId !== "string" || !UUID.test(value.generationId) ||
    value.provider !== "ollama-local" || value.model !== LOCAL_AI_MODEL || value.modelDigest !== LOCAL_AI_MODEL_DIGEST ||
    value.promptVersion !== AI_PROMPT_VERSION || !isDate(value.generatedAt) || !Number.isSafeInteger(value.elapsedMs) || Number(value.elapsedMs) < 0 ||
    ![value.requestHash, value.selectionHash].every((v) => typeof v === "string" && SHA256.test(v))) throw new Error("AI 생성 결과의 출처와 요청을 확인할 수 없습니다.");
  const [requestHash, selectionHash] = await Promise.all([hashAiRequest(validRequest), hashAiSelection(validRequest.text)]);
  if (value.requestHash !== requestHash || value.selectionHash !== selectionHash) throw new Error("AI 결과가 요청한 원문 구간과 다릅니다.");
  return { contractVersion: 1, requestId: validRequest.requestId, generationId: value.generationId, requestHash, selectionHash,
    provider: "ollama-local", model: LOCAL_AI_MODEL, modelDigest: LOCAL_AI_MODEL_DIGEST, promptVersion: AI_PROMPT_VERSION,
    generatedAt: value.generatedAt, elapsedMs: value.elapsedMs as number, findings: validateAiDrafts(value.findings, validRequest) };
}

/** Whole batch added with one revision; caller persists it via existing IndexedDB CAS. */
export async function addAiDrafts(project: Project, request: AiDraftRequest, value: unknown): Promise<Project> {
  const result = await validateAiResult(request, value);
  if (project.id !== request.projectId || project.question !== request.question) throw new Error("생성 중 작업이나 결정 질문이 바뀌었습니다. 현재 자료로 새 요청을 준비해 주세요.");
  const ref = createEvidence(project, request.sourceId, request.startLine, request.endLine);
  if (ref.versionId !== request.versionId || ref.quote !== request.text) throw new Error("생성 중 원문 버전이 바뀌었습니다. 이전 초안을 현재 자료에 반영하지 않았습니다.");
  const resultHash = await hashAiSelection(JSON.stringify(result));
  const previous = project.findings.filter((f) => f.provenance?.generationId === result.generationId || f.provenance?.requestId === request.requestId);
  if (previous.length) {
    if (previous.some((f) => f.provenance?.generationId !== result.generationId || f.provenance.requestHash !== result.requestHash || f.provenance.resultHash !== resultHash)) {
      throw new Error("이미 반영한 생성 기록과 다른 결과입니다.");
    }
    return project;
  }
  if (!result.findings.length) return project;
  const provenance: AiProvenance = { type: "ai", provider: "ollama-local", generationId: result.generationId,
    requestId: result.requestId, requestHash: result.requestHash, selectionHash: result.selectionHash, resultHash,
    model: result.model, modelDigest: result.modelDigest, promptVersion: result.promptVersion, generatedAt: result.generatedAt, editedByUser: false,
    input: { sourceId: request.sourceId, versionId: request.versionId, startLine: request.startLine, endLine: request.endLine, question: request.question } };
  const updatedAt = new Date().toISOString();
  const additions: Finding[] = result.findings.map((draft) => ({ id: crypto.randomUUID(), kind: draft.kind, text: draft.text,
    evidence: [createEvidence(project, request.sourceId, draft.sourceLine, draft.sourceLine)], review: "pending", updatedAt,
    provenance: { ...provenance, input: { ...provenance.input } } }));
  return { ...project, revision: project.revision + 1, updatedAt, findings: [...project.findings, ...additions] };
}
