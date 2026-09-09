export type FindingKind = "fact" | "interpretation" | "question";
export type ReviewStatus = "pending" | "confirmed" | "dismissed";
export type FindingState = ReviewStatus | "stale";
export type ApprovalState = "none" | "current" | "stale";

export interface SourceVersion {
  id: string;
  hash: string | null;
  createdAt: string;
  bytes: number;
  format: "md" | "txt" | null;
  status: "ready" | "excluded" | "error";
  reason: string | null;
  text: string;
  lines: string[];
  totalLines: number;
  readLines: number;
}

export interface Source {
  id: string;
  path: string;
  included: boolean;
  currentVersionId: string;
  versions: SourceVersion[];
}

export interface EvidenceRef {
  sourceId: string;
  versionId: string;
  startLine: number;
  endLine: number;
  quote: string;
}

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

export interface AiProvenance {
  type: "ai";
  provider: "ollama-local";
  generationId: string;
  requestId: string;
  requestHash: string;
  selectionHash: string;
  resultHash: string;
  model: string;
  modelDigest: string;
  promptVersion: string;
  generatedAt: string;
  editedByUser: boolean;
  input: { sourceId: string; versionId: string; startLine: number; endLine: number; question: string };
}

/** User-mediated answer; sourceLabel is self-reported, never an observed model run. */
export interface ImportedAnswerProvenance {
  type: "imported-answer";
  provider: "user-exchange";
  requestId: string;
  requestHash: string;
  selectionHash: string;
  responseHash: string;
  templateVersion: "review-pack-v1";
  importedAt: string;
  sourceLabel: string;
  editedByUser: boolean;
  input: { sourceId: string; versionId: string; startLine: number; endLine: number; question: string };
}
export type FindingProvenance = AiProvenance | ImportedAnswerProvenance;

export interface Finding {
  id: string;
  kind: FindingKind;
  text: string;
  evidence: EvidenceRef[];
  provenance?: FindingProvenance;
  review: ReviewStatus;
  updatedAt: string;
}

export interface ApprovalSource {
  sourceId: string;
  path: string;
  versionId: string;
  hash: string;
}

export interface ApprovalFinding {
  id: string;
  kind: FindingKind;
  text: string;
  evidence: EvidenceRef[];
  provenance?: FindingProvenance;
}

/** An immutable-by-value record of precisely what the user approved. */
export interface ApprovalSnapshot {
  id: string;
  revision: number;
  createdAt: string;
  title: string;
  question: string;
  sources: ApprovalSource[];
  findings: ApprovalFinding[];
}

export interface Project {
  schemaVersion: 1;
  id: string;
  title: string;
  question: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  sources: Source[];
  findings: Finding[];
  approval: ApprovalSnapshot | null;
}

export interface SourceInput {
  path: string;
  size: number;
  read: () => Promise<ArrayBuffer>;
}

/** Counts incoming files; the four fields partition the batch.
 * added/updated/unchanged count ready inputs; excluded includes read errors.
 */
export interface ImportSummary {
  added: number;
  updated: number;
  unchanged: number;
  excluded: number;
}

export interface ImportResult {
  project: Project;
  summary: ImportSummary;
}

export interface AddFindingInput {
  kind: FindingKind;
  text: string;
  evidence: EvidenceRef[];
}

export interface FindingPatch {
  text?: string;
  kind?: FindingKind;
  review?: ReviewStatus;
}

export interface ProjectPatch {
  title?: string;
  question?: string;
}
