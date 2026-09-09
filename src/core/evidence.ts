import type { EvidenceRef, Project, SourceVersion } from "./model";

export function currentReadableVersion(project: Project, sourceId: string): SourceVersion {
  const source = project.sources.find((entry) => entry.id === sourceId);
  if (!source) throw new Error("자료를 찾을 수 없습니다.");
  if (!source.included) throw new Error("검토에서 제외한 자료는 근거로 사용할 수 없습니다.");
  const version = source.versions.find((entry) => entry.id === source.currentVersionId);
  if (!version || version.status !== "ready" || !version.hash || !/^[a-f\d]{64}$/.test(version.hash)) {
    throw new Error("읽지 못한 자료는 근거로 사용할 수 없습니다.");
  }
  return version;
}

function quoteAt(version: SourceVersion, start: number, end: number): string {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start ||
      end > version.readLines || version.readLines !== version.totalLines ||
      version.totalLines !== version.lines.length || version.lines.join("\n") !== version.text) {
    throw new Error("실제로 읽힌 원문의 줄 범위를 선택해 주세요.");
  }
  const quote = version.lines.slice(start - 1, end).join("\n");
  if (!quote.trim()) throw new Error("내용이 있는 원문 구간을 선택해 주세요.");
  return quote;
}

export function createEvidence(project: Project, sourceId: string, startLine: number, endLine: number): EvidenceRef {
  const version = currentReadableVersion(project, sourceId);
  return { sourceId, versionId: version.id, startLine, endLine, quote: quoteAt(version, startLine, endLine) };
}

export function requireEvidence(project: Project, evidence: readonly EvidenceRef[]): void {
  if (!Array.isArray(evidence) || evidence.length === 0) {
    throw new Error("검토 문장에 실제 원문 근거를 하나 이상 연결해 주세요.");
  }
  for (const reference of evidence) {
    const version = currentReadableVersion(project, reference.sourceId);
    if (version.id !== reference.versionId) throw new Error("자료 버전이 바뀌었습니다. 최신 원문을 다시 확인해 주세요.");
    if (quoteAt(version, reference.startLine, reference.endLine) !== reference.quote) {
      throw new Error("인용과 실제 원문이 일치하지 않습니다. 근거를 다시 선택해 주세요.");
    }
  }
}
