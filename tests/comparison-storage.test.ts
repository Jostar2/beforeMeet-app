import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { addComparison, addComparisons, updateComparison } from "../src/core/comparison";
import { prepareComparisonPack } from "../src/core/comparison-exchange";
import { prepareReviewPack } from "../src/core/exchange";
import { addFinding, approvalState, approveProject, updateFinding, updateProject } from "../src/core/review";
import {
  deleteProject, loadProject, loadReviewPack, RecoveryRequiredError, ReviewPackRecoveryRequiredError,
  saveProject, saveReviewPack, StorageConflictError,
} from "../src/core/storage";
import { comparisonFixture, comparisonOrigin } from "./comparison-fixtures";

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });

async function putRaw(key: string, value: unknown): Promise<void> {
  const open = indexedDB.open("beforemeet-projects", 1);
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onupgradeneeded = () => open.result.createObjectStore("projects");
    open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
  });
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("projects", "readwrite");
    transaction.objectStore("projects").put(value, key);
    transaction.oncomplete = () => resolve(); transaction.onabort = transaction.onerror = () => reject(transaction.error);
  }).finally(() => database.close());
}

test("v1 work and its current approval restore unchanged before a first comparison promotes the saved record to v2", async () => {
  const { project, evidence } = await comparisonFixture();
  let legacy = addFinding(project, { kind: "fact", text: "가이드를 먼저 준비한다.", evidence: [evidence[0]] });
  legacy = approveProject(updateFinding(legacy, legacy.findings[0].id, { review: "confirmed" }));
  await saveProject(legacy, null);
  assert.deepEqual(await loadProject(), legacy); assert.equal(approvalState((await loadProject())!), "current");
  assert.equal(legacy.schemaVersion, 1); assert.ok(!Object.hasOwn(legacy, "comparisons"));
  assert.ok(!Object.hasOwn(legacy.approval!, "comparisons"));
  const next = addComparison(legacy, { kind: "difference", text: "매체의 요구가 다르다.", evidence });
  await saveProject(next, legacy.revision);
  const restored = (await loadProject())!;
  assert.equal(restored.schemaVersion, 2); assert.deepEqual(restored.comparisons, next.comparisons);
  assert.deepEqual(restored.approval, legacy.approval); assert.equal(approvalState(restored), "stale");
});

test("v2 comparison-only approvals persist full basis, citations and origin without sharing objects", async () => {
  const { project, basis, evidence } = await comparisonFixture();
  let next = addComparisons(project, [{ kind: "difference", text: "자료에서 요구하는 매체가 다르다.", question: project.question, basis, evidence, provenance: comparisonOrigin() }]);
  next = approveProject(updateComparison(next, next.comparisons![0].id, { review: "confirmed" }));
  await saveProject(next, null);
  const stored = (await loadProject())!;
  assert.deepEqual(stored, next); assert.equal(approvalState(stored), "current");
  next.comparisons![0].basis[0].quote = "저장 뒤 변경";
  assert.notEqual((await loadProject())!.comparisons![0].basis[0].quote, "저장 뒤 변경");
  assert.notStrictEqual(stored.comparisons![0].basis[0], stored.approval!.comparisons![0].basis[0]);
});

test("v1 comparison fields, missing v2 arrays, malformed comparison metadata and altered quote shapes are never silently accepted", async () => {
  const { project, evidence } = await comparisonFixture();
  const next = addComparison(project, { kind: "common", text: "검토한 공통점", evidence });
  const badQuestion = structuredClone(next); badQuestion.comparisons![0].question = "";
  const badBasis = structuredClone(next); badBasis.comparisons![0].basis[0].quote = "줄 수\n변조";
  const badOrigin = structuredClone(next); Object.assign(badOrigin.comparisons![0], { provenance: { type: "imported-comparison", model: "made-up" } });
  const approved = approveProject(updateComparison(next, next.comparisons![0].id, { review: "confirmed" }));
  const badSnapshot = structuredClone(approved); badSnapshot.approval!.comparisons![0].evidence = [];
  const wrongVersion = { ...next, schemaVersion: 1 };
  for (const invalid of [{ ...project, schemaVersion: 2 }, wrongVersion, badQuestion, badBasis, badOrigin, badSnapshot]) {
    await putRaw("active", invalid);
    await assert.rejects(loadProject(), (error: unknown) => error instanceof RecoveryRequiredError && error.recovery.download.includes('"schemaVersion"'));
  }
});

test("two tabs adding a first comparison cannot overwrite each other or bypass the v2 upgrade", async () => {
  const { project, evidence } = await comparisonFixture(); await saveProject(project, null);
  const first = addComparison(project, { kind: "common", text: "첫 번째 비교", evidence });
  const second = addComparison(project, { kind: "difference", text: "두 번째 비교", evidence });
  const results = await Promise.allSettled([saveProject(first, project.revision), saveProject(second, project.revision)]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected");
  assert.ok(rejected?.status === "rejected" && rejected.reason instanceof StorageConflictError);
  assert.equal((await loadProject())!.schemaVersion, 2); assert.equal((await loadProject())!.comparisons!.length, 1);
});

test("single-source and comparison packs share one identity-checked slot without changing project approval", async () => {
  const { project, selections, evidence } = await comparisonFixture();
  let approved = addFinding(project, { kind: "fact", text: "가이드 공개 준비", evidence: [evidence[0]] });
  approved = approveProject(updateFinding(approved, approved.findings[0].id, { review: "confirmed" }));
  await saveProject(approved, null);
  const single = await prepareReviewPack(approved, selections[0].sourceId, 2, 3);
  await saveReviewPack(single, null, approved.revision);
  const multiple = await prepareComparisonPack(approved, selections);
  await assert.rejects(saveReviewPack(multiple, null, approved.revision), StorageConflictError);
  await saveReviewPack(multiple, single.request.requestId, approved.revision);
  assert.deepEqual(await loadReviewPack(approved.id), multiple);
  assert.deepEqual(await loadProject(), approved); assert.equal(approvalState((await loadProject())!), "current");
  await assert.rejects(saveProject(updateProject(approved, { title: "오래된 요청" }), approved.revision, single.request.requestId), StorageConflictError);
  const compared = addComparison(approved, { kind: "difference", text: "매체 요구 차이", evidence });
  await saveProject(compared, approved.revision, multiple.request.requestId);
  assert.equal((await loadProject())!.schemaVersion, 2);
  await deleteProject(compared.id, compared.revision);
  assert.equal(await loadProject(), null); assert.equal(await loadReviewPack(compared.id), null);
});

test("damaged comparison packs remain separate from valid v2 work and receive the existing lossless pack recovery", async () => {
  const { project, selections, evidence } = await comparisonFixture();
  const next = addComparison(project, { kind: "open", text: "먼저 만들 매체를 정해야 한다.", evidence });
  await saveProject(next, null);
  const pack = await prepareComparisonPack(next, selections);
  const broken = { ...pack, selectionHash: "0".repeat(64) };
  await putRaw(`review-pack:${next.id}`, broken);
  await assert.rejects(loadReviewPack(next.id), (error: unknown) => error instanceof ReviewPackRecoveryRequiredError &&
    JSON.stringify(JSON.parse(error.recovery.download)) === JSON.stringify(broken));
  assert.deepEqual(await loadProject(), next);
});

test("a failed first comparison save preserves the previous v1 work and current approval", async (context) => {
  const { project, evidence } = await comparisonFixture();
  let approved = addFinding(project, { kind: "fact", text: "먼저 가이드 준비", evidence: [evidence[0]] });
  approved = approveProject(updateFinding(approved, approved.findings[0].id, { review: "confirmed" }));
  await saveProject(approved, null);
  const next = addComparison(approved, { kind: "difference", text: "의견 차이", evidence });
  const put = context.mock.method(IDBObjectStore.prototype, "put", () => { throw new DOMException("full", "QuotaExceededError"); });
  await assert.rejects(saveProject(next, approved.revision), /저장 공간이 부족/);
  put.mock.restore(); assert.deepEqual(await loadProject(), approved); assert.equal(approvalState((await loadProject())!), "current");
});
