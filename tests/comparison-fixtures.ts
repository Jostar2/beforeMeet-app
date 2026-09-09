import { buildComparisonBasis } from "../src/core/comparison";
import { importSources } from "../src/core/import";
import type { ComparisonProvenance, SourceInput } from "../src/core/model";
import { createEvidence, createProject, updateProject } from "../src/core/review";

export function comparisonFile(path: string, text: string): SourceInput {
  const bytes = new TextEncoder().encode(text);
  return { path, size: bytes.length, read: async () => Uint8Array.from(bytes).buffer };
}
export async function comparisonFixture() {
  const project = updateProject((await importSources(createProject("공개 방식 검토"), [
    comparisonFile("기획.md", "# 기획\n가이드를 먼저 공개한다.\n영상은 이후에 준비한다.\n"),
    comparisonFile("인터뷰.md", "# 인터뷰\n가이드만으로 이해하기 어렵다.\n짧은 영상을 함께 보고 싶다.\n"),
    comparisonFile("일정.md", "# 일정\n영상 제작 일정은 아직 정하지 않았다.\n이번 주에는 가이드를 준비한다.\n"),
  ])).project, { question: "가이드를 어떤 방식으로 공개할까요?" });
  const selections = project.sources.map((source) => ({ sourceId: source.id, versionId: source.currentVersionId, startLine: 2, endLine: 3 }));
  const basis = buildComparisonBasis(project, selections);
  const evidence = project.sources.slice(0, 2).map((source) => createEvidence(project, source.id, 2, 2));
  return { project, selections, basis, evidence };
}
export function comparisonOrigin(): ComparisonProvenance {
  return { type: "imported-comparison", provider: "user-exchange", requestId: crypto.randomUUID(),
    requestHash: "1".repeat(64), selectionHash: "2".repeat(64), responseHash: "3".repeat(64),
    templateVersion: "comparison-pack-v1", importedAt: new Date().toISOString(), sourceLabel: "사용자 입력 서비스", editedByUser: false };
}
