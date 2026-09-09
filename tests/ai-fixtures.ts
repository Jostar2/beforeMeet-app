import { importSources } from "../src/core/import";
import { createProject, updateProject } from "../src/core/review";
import { AI_PROMPT_VERSION, LOCAL_AI_MODEL, LOCAL_AI_MODEL_DIGEST, buildAiRequest, hashAiRequest, hashAiSelection, type AiDraftRequest, type AiDraftResult } from "../src/core/ai";
export const originalText = "# 검토 메모\n원문은 브라우저에 저장한다.\n초안은 사람이 확인한다.\n공유 시점은 아직 미정이다.\n\n";
export const file = (text = originalText) => { const bytes = new TextEncoder().encode(text); return { path: "기획/메모.md", size: bytes.length, read: async () => Uint8Array.from(bytes).buffer }; };
export async function fixture() {
  const project = updateProject((await importSources(createProject("로컬 검토"), [file()])).project, { question: "공유를 언제 준비할까요?" });
  return { project, request: buildAiRequest(project, project.sources[0].id, 2, 4) };
}
export async function responseFor(request: AiDraftRequest): Promise<AiDraftResult> {
  return { contractVersion: 1, requestId: request.requestId, generationId: crypto.randomUUID(), requestHash: await hashAiRequest(request),
    selectionHash: await hashAiSelection(request.text), provider: "ollama-local", model: LOCAL_AI_MODEL, modelDigest: LOCAL_AI_MODEL_DIGEST,
    promptVersion: AI_PROMPT_VERSION, generatedAt: new Date().toISOString(), elapsedMs: 10,
    findings: [{ kind: "fact", text: "원문은 브라우저에 저장합니다.", sourceLine: 2 }, { kind: "question", text: "공유를 언제 시작할까요?", sourceLine: 4 }] };
}
