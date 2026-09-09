import { currentReadableVersion, requireEvidence } from "./evidence";
export { createEvidence } from "./evidence";
import { comparisonState, snapshotComparison } from "./comparison";
import { isFindingProvenance } from "./provenance";
import type {
  AddFindingInput, ApprovalState, EvidenceRef, Finding, FindingKind,
  FindingPatch, FindingState, Project, ProjectPatch,
} from "./model";

const kinds: FindingKind[] = ["fact", "interpretation", "question"];
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();

function changed(project: Project, patch: Partial<Project>): Project {
  return { ...project, ...patch, revision: project.revision + 1, updatedAt: now() };
}

function requireText(text: string): string {
  if (typeof text !== "string" || !text.trim()) throw new Error("검토 문장을 입력해 주세요.");
  return text.trim();
}

function requireKind(kind: FindingKind) {
  if (!kinds.includes(kind)) throw new Error("올바른 맥락 종류를 선택해 주세요.");
}

export function createProject(title = "새 작업"): Project {
  const createdAt = now();
  return {
    schemaVersion: 1, id: id(), title: title.trim() || "새 작업", question: "",
    revision: 0, createdAt, updatedAt: createdAt, sources: [], findings: [], approval: null,
  };
}

export function addFinding(project: Project, input: AddFindingInput): Project {
  const text = requireText(input.text);
  requireKind(input.kind);
  requireEvidence(project, input.evidence);
  const finding: Finding = {
    id: id(), kind: input.kind, text, evidence: input.evidence.map((reference) => ({ ...reference })),
    review: "pending", updatedAt: now(),
  };
  return changed(project, { findings: [...project.findings, finding] });
}

export function findingState(project: Project, finding: Finding): FindingState {
  if (finding.review === "dismissed") return "dismissed";
  try { requireEvidence(project, finding.evidence); } catch { return "stale"; }
  return finding.review === "confirmed" ? "confirmed" : "pending";
}

export function updateFinding(project: Project, findingId: string, patch: FindingPatch): Project {
  const finding = project.findings.find((entry) => entry.id === findingId);
  if (!finding) throw new Error("검토 문장을 찾을 수 없습니다.");
  const text = patch.text === undefined ? finding.text : requireText(patch.text);
  const kind = patch.kind ?? finding.kind;
  requireKind(kind);
  const materialEdit = text !== finding.text || kind !== finding.kind;
  if (materialEdit && patch.review === "confirmed") {
    throw new Error("수정한 문장을 먼저 저장한 뒤 별도로 확인해 주세요.");
  }
  const review = patch.review ?? (materialEdit ? "pending" : finding.review);
  if (!["pending", "confirmed", "dismissed"].includes(review)) throw new Error("올바른 확인 상태를 선택해 주세요.");
  if (review === "confirmed") {
    requireText(text);
    requireEvidence(project, finding.evidence);
  }
  if (!materialEdit && review === finding.review) return project;
  return changed(project, {
    findings: project.findings.map((entry) => entry.id === findingId
      ? { ...entry, text, kind, review, updatedAt: now(), ...(entry.provenance && materialEdit ? { provenance: { ...entry.provenance, editedByUser: true } } : {}) } : entry),
  });
}

export function setSourceIncluded(project: Project, sourceId: string, included: boolean): Project {
  const source = project.sources.find((entry) => entry.id === sourceId);
  if (!source) throw new Error("자료를 찾을 수 없습니다.");
  if (typeof included !== "boolean") throw new Error("자료 포함 여부를 확인해 주세요.");
  const version = source.versions.find((entry) => entry.id === source.currentVersionId);
  if (included && (!version || version.status !== "ready")) throw new Error("읽지 못한 자료는 검토에 포함할 수 없습니다.");
  if (included === source.included) return project;
  return changed(project, {
    sources: project.sources.map((entry) => entry.id === sourceId ? { ...entry, included } : entry),
    findings: project.findings.map((finding) => finding.review === "confirmed" && finding.evidence.some((reference) => reference.sourceId === sourceId)
      ? { ...finding, review: "pending", updatedAt: now() } : finding),
    ...(project.comparisons ? { comparisons: project.comparisons.map((comparison) => comparison.review === "confirmed" && comparison.basis.some((reference) => reference.sourceId === sourceId)
      ? { ...comparison, review: "pending" as const, updatedAt: now() } : comparison) } : {}),
  });
}

export function updateProject(project: Project, patch: ProjectPatch): Project {
  const title = patch.title === undefined ? project.title : patch.title.trim();
  const question = patch.question === undefined ? project.question : patch.question.trim();
  if (!title) throw new Error("작업 이름을 입력해 주세요.");
  if (title === project.title && question === project.question) return project;
  return changed(project, { title, question,
    ...(question !== project.question && project.comparisons ? {
      comparisons: project.comparisons.map((comparison) => comparison.review === "confirmed"
        ? { ...comparison, review: "pending" as const, updatedAt: now() } : comparison),
    } : {}),
  });
}

function requireApprovable(project: Project): Finding[] {
  if (!project.question.trim()) throw new Error("함께 결정할 질문을 입력해 주세요.");
  const findings = project.findings.filter((finding) => finding.review !== "dismissed");
  const comparisons = (project.comparisons ?? []).filter((comparison) => comparison.review !== "dismissed");
  if (findings.length === 0 && comparisons.length === 0) throw new Error("현재 원문에 연결된 맥락이나 비교를 하나 이상 확인해 주세요.");
  for (const finding of findings) {
    requireText(finding.text);
    requireKind(finding.kind);
    requireEvidence(project, finding.evidence);
    if (finding.provenance !== undefined && !isFindingProvenance(finding.provenance)) throw new Error("AI 생성 출처를 확인할 수 없습니다.");
    if (finding.review !== "confirmed") throw new Error("남은 맥락을 확인하거나 이번 검토에서 제외해 주세요.");
  }
  for (const comparison of comparisons) {
    if (comparisonState(project, comparison) !== "confirmed") throw new Error("남은 비교의 기준과 근거를 확인하거나 이번 검토에서 제외해 주세요.");
  }
  return findings;
}

export function approveProject(project: Project): Project {
  const findings = requireApprovable(project);
  if (approvalState(project) === "current") return project;
  const next = changed(project, {});
  return {
    ...next,
    approval: {
      id: id(), revision: next.revision, createdAt: next.updatedAt, title: project.title, question: project.question,
      sources: project.sources.filter((source) => source.included).map((source) => {
        const version = currentReadableVersion(project, source.id);
        return { sourceId: source.id, path: source.path, versionId: version.id, hash: version.hash! };
      }),
      findings: findings.map((finding) => ({
        id: finding.id, kind: finding.kind, text: finding.text,
        evidence: finding.evidence.map((reference) => ({ ...reference })),
        ...(finding.provenance ? { provenance: { ...finding.provenance, input: { ...finding.provenance.input } } } : {}),
      })),
      ...(project.schemaVersion === 2 ? { comparisons: (project.comparisons ?? []).filter((comparison) => comparison.review !== "dismissed").map(snapshotComparison) } : {}),
    },
  };
}

export function approvalState(project: Project): ApprovalState {
  const approval = project.approval;
  if (!approval) return "none";
  if (approval.revision !== project.revision || approval.title !== project.title || approval.question !== project.question) return "stale";
  try {
    const findings = requireApprovable(project);
    const expected = findings.map((finding) => ({ id: finding.id, kind: finding.kind, text: finding.text, evidence: finding.evidence, ...(finding.provenance ? { provenance: finding.provenance } : {}) }));
    if (JSON.stringify(expected) !== JSON.stringify(approval.findings)) return "stale";
    const comparisons = (project.comparisons ?? []).filter((comparison) => comparison.review !== "dismissed").map(snapshotComparison);
    if (JSON.stringify(comparisons) !== JSON.stringify(approval.comparisons ?? [])) return "stale";
    const sources = project.sources.filter((source) => source.included).map((source) => {
      const version = currentReadableVersion(project, source.id);
      return { sourceId: source.id, path: source.path, versionId: version.id, hash: version.hash };
    });
    return JSON.stringify(sources) === JSON.stringify(approval.sources) ? "current" : "stale";
  } catch { return "stale"; }
}

function literalBlock(text: string): string {
  const longest = (text.match(/`+/g) ?? []).reduce((length, run) => Math.max(length, run.length), 0);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}

export function exportBrief(project: Project): string {
  if (approvalState(project) !== "current" || !project.approval) {
    throw new Error("현재 내용으로 검토본을 확정한 뒤 내보내 주세요.");
  }
  const snapshot = project.approval;
  const labels: Record<FindingKind, string> = { fact: "자료에 적힌 내용", interpretation: "해석", question: "확인할 질문" };
  const lines = [
    "# beforeMeet 검토본", "", snapshot.title, "", `확정 시각: ${snapshot.createdAt}`,
    `검토 버전: ${snapshot.revision}`, "", "## 결정할 질문", "", snapshot.question,
    ...(snapshot.findings.length ? ["", "## 확인한 맥락", ""] : []),
  ];
  snapshot.findings.forEach((finding, index) => {
    lines.push(`### ${index + 1}. ${labels[finding.kind]}`, "", finding.text, "");
    if (finding.provenance?.provider === "ollama-local") {
      const p = finding.provenance;
      lines.push(`초안 출처: 로컬 AI · ${p.model} · ${p.editedByUser ? "사람이 편집함" : "생성 후 내용 확인"}`,
        `AI가 읽은 범위: ${p.input.startLine}–${p.input.endLine}줄 · 원문 버전 ${p.input.versionId}`, `생성 시 결정 질문: ${p.input.question || "없음"}`,
        `생성 시각: ${p.generatedAt}`, `생성 ID: ${p.generationId}`, `모델 버전: ${p.modelDigest}`,
        `프롬프트 버전: ${p.promptVersion}`, `전달 구간 SHA-256: ${p.selectionHash}`, "");
    } else if (finding.provenance?.provider === "user-exchange") {
      const p = finding.provenance;
      lines.push(`초안 출처: AI 답변 가져오기 · 외부 실행 출처 미확인 · ${p.editedByUser ? "사람이 편집 후 확인" : "가져온 뒤 내용 확인"}`,
        `사용자가 입력한 서비스·모델: ${p.sourceLabel || "기록하지 않음"} (앱에서 확인하지 않음)`,
        `검토팩에 담은 범위: ${p.input.startLine}–${p.input.endLine}줄 · 원문 버전 ${p.input.versionId}`,
        `검토팩의 결정 질문: ${p.input.question || "없음"}`, `답변을 가져온 시각: ${p.importedAt}`,
        `검토팩 요청 ID: ${p.requestId}`, `검토팩 형식: ${p.templateVersion}`,
        `전달 구간 SHA-256: ${p.selectionHash}`, `가져온 답변 SHA-256: ${p.responseHash}`, "");
    } else lines.push("초안 출처: 직접 작성", "");
    finding.evidence.forEach((reference) => {
      const source = snapshot.sources.find((entry) => entry.sourceId === reference.sourceId && entry.versionId === reference.versionId);
      if (!source) throw new Error("검토본의 원문 버전을 찾을 수 없습니다. 근거를 다시 확인해 주세요.");
      lines.push(`근거: ${source.path} · ${reference.startLine}–${reference.endLine}줄`,
        `원문 버전: ${source.versionId}`, `원본 파일 바이트 SHA-256: ${source.hash}`, "", literalBlock(reference.quote), "");
    });
  });
  if (snapshot.comparisons?.length) {
    const comparisonLabels = { common: "공통점", difference: "이견", open: "미결정 사항" };
    lines.push("", "## 결정 질문에 연결한 자료 비교", "", "아래 분류는 사용자가 자료를 읽고 확인한 비교입니다. 자료 작성자들이 합의하거나 동의했다는 뜻은 아닙니다.", "");
    snapshot.comparisons.forEach((comparison, index) => {
      lines.push(`### ${index + 1}. 사용자 분류: ${comparisonLabels[comparison.kind]}`, "", comparison.text, "", `비교한 결정 질문: ${comparison.question}`, "");
      if (comparison.provenance) {
        const p = comparison.provenance;
        lines.push(`초안 출처: 비교 답변 가져오기 · 외부 실행 출처 미확인 · ${p.editedByUser ? "사람이 편집 후 확인" : "가져온 뒤 내용 확인"}`,
          `사용자가 입력한 서비스·모델: ${p.sourceLabel || "기록하지 않음"} (앱에서 확인하지 않음)`,
          `답변을 가져온 시각: ${p.importedAt}`, `비교 검토팩 요청 ID: ${p.requestId}`, `검토팩 형식: ${p.templateVersion}`,
          `전달 구간 SHA-256: ${p.selectionHash}`, `가져온 답변 SHA-256: ${p.responseHash}`, "");
      } else lines.push("초안 출처: 직접 비교 작성·확인", "");
      const appendReferences = (label: string, references: EvidenceRef[]) => {
        lines.push(`#### ${label}`, "");
        for (const reference of references) {
          const source = snapshot.sources.find((entry) => entry.sourceId === reference.sourceId && entry.versionId === reference.versionId);
          if (!source) throw new Error("검토본의 비교 기준 원문 버전을 찾을 수 없습니다. 기준과 근거를 다시 확인해 주세요.");
          lines.push(`${label}: ${source.path} · ${reference.startLine}–${reference.endLine}줄`,
            `원문 버전: ${source.versionId}`, `원본 파일 바이트 SHA-256: ${source.hash}`, "", literalBlock(reference.quote), "");
        }
      };
      appendReferences("비교한 전체 기준", comparison.basis);
      appendReferences("실제로 연결한 인용", comparison.evidence);
    });
  }
  lines.push("---", snapshot.findings.some((finding) => finding.provenance) || snapshot.comparisons?.some((comparison) => comparison.provenance)
    ? "이 검토본에는 AI 초안 또는 외부에서 가져온 답변이 포함돼 있습니다. 사용자가 원문과 함께 내용을 확인하고 확정했습니다. 근거의 문자열 일치가 해석의 정확성을 보증하지 않습니다. 이 파일은 자동 공유되지 않았습니다."
    : "이 기록은 사용자가 원문을 검토하고 확정한 내용입니다. AI가 자동 생성하거나 타인에게 공유한 기록이 아닙니다.", "");
  return lines.join("\n");
}
