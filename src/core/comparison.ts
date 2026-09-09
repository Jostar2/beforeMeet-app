import { createEvidence, requireEvidence } from "./evidence";
import type {
  ApprovalComparison, Comparison, ComparisonKind, ComparisonProvenance, ComparisonSelection,
  EvidenceRef, FindingState, Project, ReviewStatus,
} from "./model";
import { exactKeys, isDate, isRecord, SHA256, UUID } from "./provenance";

export const COMPARISON_LIMITS = Object.freeze({ minSources: 2, maxSources: 4, maxSourceLines: 80,
  maxTotalLines: 160, maxTotalBytes: 8000, maxQuestionChars: 240, maxTextChars: 500 });
const kinds: ComparisonKind[] = ["common", "difference", "open"];
const states: ReviewStatus[] = ["pending", "confirmed", "dismissed"];
const copyRefs = (refs: readonly EvidenceRef[]) => refs.map((ref) => ({ ...ref }));

export interface AddComparisonInput { kind: ComparisonKind; text: string; evidence: EvidenceRef[] }
export interface ComparisonDraft extends AddComparisonInput {
  question: string;
  basis: EvidenceRef[];
  provenance?: ComparisonProvenance;
}
export interface ComparisonPatch { text?: string; kind?: ComparisonKind; review?: ReviewStatus }

export function isComparisonProvenance(value: unknown): value is ComparisonProvenance {
  return isRecord(value) && exactKeys(value, ["type", "provider", "requestId", "requestHash", "selectionHash", "responseHash",
    "templateVersion", "importedAt", "sourceLabel", "editedByUser"]) &&
    value.type === "imported-comparison" && value.provider === "user-exchange" &&
    typeof value.requestId === "string" && UUID.test(value.requestId) &&
    [value.requestHash, value.selectionHash, value.responseHash].every((hash) => typeof hash === "string" && SHA256.test(hash)) &&
    value.templateVersion === "comparison-pack-v1" && isDate(value.importedAt) && typeof value.editedByUser === "boolean" &&
    typeof value.sourceLabel === "string" && value.sourceLabel.length <= 100 && !/[\u0000-\u001f\u007f]/.test(value.sourceLabel);
}

/** Structural checks also keep the source count, copied quote and coverage budget coherent. */
function referenceSet(value: unknown): value is EvidenceRef[] {
  if (!Array.isArray(value) || value.length < COMPARISON_LIMITS.minSources || value.length > COMPARISON_LIMITS.maxSources) return false;
  const sources = new Set<string>();
  let totalLines = 0; let totalBytes = 0;
  for (const ref of value) {
    if (!isRecord(ref) || !exactKeys(ref, ["sourceId", "versionId", "startLine", "endLine", "quote"]) ||
      typeof ref.sourceId !== "string" || !UUID.test(ref.sourceId) || sources.has(ref.sourceId) ||
      typeof ref.versionId !== "string" || !UUID.test(ref.versionId) ||
      !Number.isSafeInteger(ref.startLine) || Number(ref.startLine) < 1 || !Number.isSafeInteger(ref.endLine) ||
      Number(ref.endLine) < Number(ref.startLine) || Number(ref.endLine) - Number(ref.startLine) >= COMPARISON_LIMITS.maxSourceLines ||
      typeof ref.quote !== "string" || !ref.quote.trim() || /\r|\u0000/.test(ref.quote) ||
      ref.quote.split("\n").length !== Number(ref.endLine) - Number(ref.startLine) + 1) return false;
    sources.add(ref.sourceId);
    totalLines += Number(ref.endLine) - Number(ref.startLine) + 1;
    totalBytes += new TextEncoder().encode(ref.quote).length;
  }
  return totalLines <= COMPARISON_LIMITS.maxTotalLines && totalBytes <= COMPARISON_LIMITS.maxTotalBytes;
}

function evidenceWithinBasis(basis: EvidenceRef[], evidence: EvidenceRef[]): boolean {
  return evidence.every((ref) => {
    const input = basis.find((candidate) => candidate.sourceId === ref.sourceId && candidate.versionId === ref.versionId);
    return !!input && ref.startLine >= input.startLine && ref.endLine <= input.endLine &&
      input.quote.split("\n").slice(ref.startLine - input.startLine, ref.endLine - input.startLine + 1).join("\n") === ref.quote;
  });
}

function comparisonContent(value: Record<string, unknown>): boolean {
  return typeof value.id === "string" && UUID.test(value.id) && typeof value.kind === "string" && kinds.includes(value.kind as ComparisonKind) &&
    typeof value.text === "string" && !!value.text.trim() && value.text.length <= COMPARISON_LIMITS.maxTextChars &&
    typeof value.question === "string" && !!value.question.trim() && value.question.length <= COMPARISON_LIMITS.maxQuestionChars &&
    referenceSet(value.basis) && referenceSet(value.evidence) && evidenceWithinBasis(value.basis, value.evidence) &&
    (value.provenance === undefined || isComparisonProvenance(value.provenance));
}

export function isComparison(value: unknown): value is Comparison {
  return isRecord(value) && exactKeys(value, ["id", "kind", "text", "question", "basis", "evidence", "review", "updatedAt",
    ...(value.provenance === undefined ? [] : ["provenance"])]) && comparisonContent(value) &&
    typeof value.review === "string" && states.includes(value.review as ReviewStatus) && isDate(value.updatedAt);
}

export function isApprovalComparison(value: unknown): value is ApprovalComparison {
  return isRecord(value) && exactKeys(value, ["id", "kind", "text", "question", "basis", "evidence",
    ...(value.provenance === undefined ? [] : ["provenance"])]) && comparisonContent(value);
}

export function validateComparisonBasis(project: Project, basis: EvidenceRef[]): void {
  if (!referenceSet(basis)) throw new Error("서로 다른 자료 2–4개의 실제 구간을 선택해 주세요. 자료당 80행, 전체 160행·8,000바이트까지 비교할 수 있습니다.");
  requireEvidence(project, basis);
}

export function buildComparisonBasis(project: Project, selections: ComparisonSelection[]): EvidenceRef[] {
  if (!Array.isArray(selections) || selections.length < COMPARISON_LIMITS.minSources || selections.length > COMPARISON_LIMITS.maxSources) {
    throw new Error("서로 다른 자료 2–4개를 비교 기준으로 선택해 주세요.");
  }
  const basis = selections.map((selection) => {
    const ref = createEvidence(project, selection.sourceId, selection.startLine, selection.endLine);
    if (selection.versionId !== ref.versionId) throw new Error("선택한 자료 버전이 바뀌었습니다. 현재 원문의 구간을 다시 선택해 주세요.");
    return ref;
  });
  validateComparisonBasis(project, basis);
  return basis;
}

export function validateComparisonEvidence(project: Project, basis: EvidenceRef[], evidence: EvidenceRef[]): void {
  validateComparisonBasis(project, basis);
  if (!referenceSet(evidence) || !evidenceWithinBasis(basis, evidence)) throw new Error("비교의 실제 인용은 선택한 기준 안에서 서로 다른 자료 2–4개에 연결해 주세요.");
  requireEvidence(project, evidence);
}

function requireQuestion(project: Project, question: string): void {
  if (typeof question !== "string" || !question.trim() || question.length > COMPARISON_LIMITS.maxQuestionChars) {
    throw new Error("함께 결정할 질문을 240자 이내로 입력하고 저장해 주세요.");
  }
  if (question !== project.question) throw new Error("비교를 작성한 뒤 결정 질문이 바뀌었습니다. 현재 질문으로 새 비교를 작성해 주세요.");
}

function requireText(text: string): string {
  if (typeof text !== "string" || !text.trim() || text.length > COMPARISON_LIMITS.maxTextChars) throw new Error("비교 문장을 500자 이내로 입력해 주세요.");
  return text.trim();
}
function requireKind(kind: ComparisonKind): void {
  if (!kinds.includes(kind)) throw new Error("공통점·이견·미결정 중 비교 종류를 선택해 주세요.");
}

/** A whole imported batch changes one project revision; partial successes never escape. */
export function addComparisons(project: Project, drafts: ComparisonDraft[]): Project {
  if (!Array.isArray(drafts)) throw new Error("검토할 비교 문장 묶음을 확인해 주세요.");
  if (!drafts.length) return project;
  const updatedAt = new Date().toISOString();
  const additions: Comparison[] = drafts.map((draft) => {
    requireQuestion(project, draft.question);
    const text = requireText(draft.text); requireKind(draft.kind);
    validateComparisonEvidence(project, draft.basis, draft.evidence);
    if (draft.provenance !== undefined && !isComparisonProvenance(draft.provenance)) throw new Error("가져온 비교의 출처 기록을 확인할 수 없습니다.");
    return { id: crypto.randomUUID(), kind: draft.kind, text, question: draft.question,
      basis: copyRefs(draft.basis), evidence: copyRefs(draft.evidence), review: "pending", updatedAt,
      ...(draft.provenance ? { provenance: { ...draft.provenance } } : {}) };
  });
  return { ...project, schemaVersion: 2, revision: project.revision + 1, updatedAt, comparisons: [...(project.comparisons ?? []), ...additions] };
}

export function addComparison(project: Project, input: AddComparisonInput): Project {
  return addComparisons(project, [{ kind: input.kind, text: input.text, evidence: input.evidence,
    question: project.question, basis: input.evidence }]);
}

export function comparisonState(project: Project, comparison: Comparison): FindingState {
  if (comparison.review === "dismissed") return "dismissed";
  try {
    if (!isComparison(comparison)) return "stale";
    requireQuestion(project, comparison.question);
    validateComparisonEvidence(project, comparison.basis, comparison.evidence);
  } catch { return "stale"; }
  return comparison.review === "confirmed" ? "confirmed" : "pending";
}

export function updateComparison(project: Project, comparisonId: string, patch: ComparisonPatch): Project {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch) || Object.keys(patch).some((key) => !["text", "kind", "review"].includes(key))) {
    throw new Error("비교 문장·종류·확인 상태만 수정할 수 있습니다. 기준이나 질문이 바뀌었다면 새 비교를 작성해 주세요.");
  }
  const comparison = project.comparisons?.find((item) => item.id === comparisonId);
  if (!comparison) throw new Error("비교 문장을 찾을 수 없습니다.");
  const text = patch.text === undefined ? comparison.text : requireText(patch.text);
  const kind = patch.kind ?? comparison.kind; requireKind(kind);
  const materialEdit = text !== comparison.text || kind !== comparison.kind;
  if (materialEdit && patch.review === "confirmed") throw new Error("수정한 비교 문장을 먼저 저장한 뒤 별도로 확인해 주세요.");
  const review = patch.review ?? (materialEdit ? "pending" : comparison.review);
  if (!states.includes(review)) throw new Error("올바른 비교 확인 상태를 선택해 주세요.");
  if (review === "confirmed") {
    requireQuestion(project, comparison.question);
    validateComparisonEvidence(project, comparison.basis, comparison.evidence);
  }
  if (!materialEdit && review === comparison.review) return project;
  const updatedAt = new Date().toISOString();
  return { ...project, revision: project.revision + 1, updatedAt,
    comparisons: project.comparisons!.map((item) => item.id === comparisonId ? { ...item, text, kind, review, updatedAt,
      ...(materialEdit && item.provenance ? { provenance: { ...item.provenance, editedByUser: true } } : {}) } : item) };
}

export function snapshotComparison(comparison: Comparison): ApprovalComparison {
  return { id: comparison.id, kind: comparison.kind, text: comparison.text, question: comparison.question,
    basis: copyRefs(comparison.basis), evidence: copyRefs(comparison.evidence),
    ...(comparison.provenance ? { provenance: { ...comparison.provenance } } : {}) };
}
