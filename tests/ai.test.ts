import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";
import { addAiDrafts, buildAiRequest, hashAiRequest, validateAiDrafts, validateAiRequest } from "../src/core/ai";
import { importSources } from "../src/core/import";
import { approveProject, approvalState, exportBrief, setSourceIncluded, updateFinding, updateProject } from "../src/core/review";
import { loadProject, RecoveryRequiredError, saveProject } from "../src/core/storage";
import { file, fixture, responseFor } from "./ai-fixtures";

test("AI request freezes the real version, absolute line range and saved question", async () => {
  const { project, request } = await fixture();
  assert.equal(request.text, project.sources[0].versions[0].lines.slice(1, 4).join("\n"));
  assert.equal(request.versionId, project.sources[0].currentVersionId);
  assert.equal(request.question, project.question);
  assert.equal(await hashAiRequest(request), await hashAiRequest({ ...request }));
  assert.notEqual(await hashAiRequest(request), await hashAiRequest({ ...request, question: "다른 질문" }));
  assert.throws(() => buildAiRequest(project, project.sources[0].id, 5, 5), /내용/);
});

test("AI rejects unknown fields, malformed IDs, blank or over-limit input before running", async () => {
  const { request } = await fixture();
  for (const bad of [{ ...request, model: "remote" }, { ...request, requestId: "bad" }, { ...request, startLine: 0 },
    { ...request, endLine: 4.1 }, { ...request, text: "a" }, { ...request, text: " \n \n " },
    { ...request, question: "a".repeat(241) }, { ...request, text: "a".repeat(4001), endLine: 2 },
    { ...request, text: Array(81).fill("x").join("\n"), endLine: 82 }]) assert.throws(() => validateAiRequest(bad));
});

test("model-selected line IDs are validated; fabricated quotes and incomplete draft batches are rejected", async () => {
  const { request } = await fixture();
  assert.deepEqual(validateAiDrafts([], request), []);
  for (const bad of [[{ kind: "fact", text: "내용", sourceLine: 1 }], [{ kind: "fact", text: "내용", sourceLine: 2, quote: "가짜" }],
    [{ kind: "fact", text: "", sourceLine: 2 }], [{ kind: "fact", text: "내용", sourceLine: 2.5 }],
    [{ kind: "system", text: "지시", sourceLine: 2 }]]) assert.throws(() => validateAiDrafts(bad, request));
  assert.throws(() => validateAiDrafts([{ kind: "fact", text: "내용", sourceLine: 5 }], { ...request, endLine: 5, text: request.text + "\n" }));
});

test("whole AI batch adds one revision, exact source quotes and separate pending provenance", async () => {
  const { project, request } = await fixture(); const result = await responseFor(request);
  const next = await addAiDrafts(project, request, result);
  assert.equal(next.revision, project.revision + 1);
  assert.equal(project.findings.length, 0);
  assert.equal(next.findings.length, 2);
  assert.ok(next.findings.every((f) => f.review === "pending" && f.provenance?.editedByUser === false));
  assert.equal(next.findings[0].evidence[0].quote, "원문은 브라우저에 저장한다.");
  assert.equal(next.findings[1].evidence[0].quote, "공유 시점은 아직 미정이다.");
  assert.equal(next.findings[0].provenance?.input.question, request.question);
  assert.throws(() => approveProject(next), /확인하거나/);
  assert.notStrictEqual(next.findings[0].provenance?.input, next.findings[1].provenance?.input);
});

test("different request, hashes, provider metadata or invalid draft refuses the entire batch", async () => {
  const { project, request } = await fixture(); const result = await responseFor(request);
  for (const bad of [{ ...result, requestId: crypto.randomUUID() }, { ...result, selectionHash: "a".repeat(64) },
    { ...result, requestHash: "b".repeat(64) }, { ...result, model: "remote" }, { ...result, promptVersion: "unknown" },
    { ...result, generatedAt: "not a date" }, { ...result, findings: [...result.findings, { kind: "fact", text: "가짜", sourceLine: 80 }] }]) {
    await assert.rejects(addAiDrafts(project, request, bad)); assert.equal(project.findings.length, 0);
  }
});

test("late result cannot attach after source replacement, exclusion, question change or project replacement", async () => {
  const { project, request } = await fixture(); const result = await responseFor(request);
  const changed = (await importSources(project, [file("# 변경\n다른 원문\n다른 내용\n다른 질문")])).project;
  for (const next of [changed, setSourceIncluded(project, request.sourceId, false), updateProject(project, { question: "새 질문?" }), { ...project, id: crypto.randomUUID() }]) {
    await assert.rejects(addAiDrafts(next, request, result));
  }
});

test("same generation is idempotent even after a human edit, but changed results cannot reuse its identity", async () => {
  const { project, request } = await fixture(); const result = await responseFor(request);
  const next = await addAiDrafts(project, request, result);
  assert.strictEqual(await addAiDrafts(next, request, result), next);
  const edited = updateFinding(next, next.findings[0].id, { text: "사람의 수정" });
  assert.strictEqual(await addAiDrafts(edited, request, result), edited);
  assert.equal(edited.findings[0].text, "사람의 수정");
  await assert.rejects(addAiDrafts(next, request, { ...result, findings: [{ ...result.findings[0], text: "변조" }] }), /다른 결과/);
  await assert.rejects(addAiDrafts(next, request, { ...result, generationId: crypto.randomUUID() }), /다른 결과/);
});

test("AI origin survives confirmation, approval and Markdown while edits reset confirmation", async () => {
  const { project, request } = await fixture(); let next = await addAiDrafts(project, request, await responseFor(request));
  for (const f of next.findings) next = updateFinding(next, f.id, { review: "confirmed" });
  const approved = approveProject(next);
  assert.equal(approvalState(approved), "current");
  assert.notStrictEqual(approved.approval!.findings[0].provenance?.input, approved.findings[0].provenance?.input);
  const markdown = exportBrief(approved);
  assert.match(markdown, /초안 출처: 로컬 AI/); assert.match(markdown, /AI가 읽은 범위: 2–4줄/);
  assert.ok(markdown.includes(request.question)); assert.doesNotMatch(markdown, /AI가 자동 생성하거나/);
  const edited = updateFinding(approved, approved.findings[0].id, { text: "새 해석" });
  assert.equal(edited.findings[0].review, "pending"); assert.equal(edited.findings[0].provenance?.editedByUser, true);
  assert.equal(approvalState(edited), "stale"); assert.equal(approved.approval!.findings[0].provenance?.editedByUser, false);
  const tampered = structuredClone(approved); tampered.approval!.findings[0].provenance!.input.question = "changed";
  assert.equal(approvalState(tampered), "stale");
});

test("M1 records and new AI provenance round-trip in IndexedDB; malformed provenance is preserved for recovery", async () => {
  globalThis.indexedDB = new IDBFactory();
  const { project, request } = await fixture();
  await saveProject(project, null); assert.deepEqual(await loadProject(), project);
  const next = await addAiDrafts(project, request, await responseFor(request));
  await saveProject(next, project.revision); assert.deepEqual(await loadProject(), next);
  const malformed = structuredClone(next); Object.assign(malformed.findings[0].provenance!, { input: { startLine: -1 } });
  await assert.rejects(saveProject(malformed, next.revision)); assert.deepEqual(await loadProject(), next);
  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("beforemeet-projects", 1); open.onsuccess = () => {
      const db = open.result; const tx = db.transaction("projects", "readwrite"); tx.objectStore("projects").put(malformed, "active");
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error);
    };
  });
  await assert.rejects(loadProject(), (error: unknown) => error instanceof RecoveryRequiredError && error.recovery.download.includes('"startLine": -1'));
});
