import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { IDBDatabase, IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { addImportedAnswer, prepareReviewPack, type ReviewPack } from "../src/core/exchange";
import { addFinding, approveProject, approvalState, createEvidence, createProject, updateFinding, updateProject } from "../src/core/review";
import {
  deleteProject, deleteReviewPack, loadProject, loadReviewPack, resetRecoveredReviewPack,
  ReviewPackRecoveryRequiredError, ReviewPackUnavailableError, saveProject, saveReviewPack, StorageConflictError,
} from "../src/core/storage";
import { fixture } from "./ai-fixtures";

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });

async function setup() {
  const { project } = await fixture();
  await saveProject(project, null);
  const pack = await prepareReviewPack(project, project.sources[0].id, 2, 4);
  return { project, pack };
}

async function putRawPack(projectId: string, value: unknown): Promise<void> {
  const request = indexedDB.open("beforemeet-projects", 1);
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("projects", "readwrite");
    transaction.objectStore("projects").put(value, `review-pack:${projectId}`);
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  }).finally(() => database.close());
}

async function rawPack(projectId: string): Promise<{ exists: boolean; value: unknown }> {
  const request = indexedDB.open("beforemeet-projects", 1);
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return new Promise<{ exists: boolean; value: unknown }>((resolve, reject) => {
    const transaction = database.transaction("projects", "readonly");
    const read = transaction.objectStore("projects").openCursor(`review-pack:${projectId}`);
    let result: { exists: boolean; value: unknown } = { exists: false, value: undefined };
    read.onsuccess = () => { if (read.result) result = { exists: true, value: read.result.value }; };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  }).finally(() => database.close());
}

async function recoveryFor(projectId: string): Promise<ReviewPackRecoveryRequiredError> {
  try { await loadReviewPack(projectId); }
  catch (error) { assert.ok(error instanceof ReviewPackRecoveryRequiredError); return error; }
  assert.fail("damaged packs require a separate backup action");
}

function replyFor(pack: ReviewPack): string {
  return JSON.stringify({ contractVersion: 1, requestId: pack.request.requestId,
    findings: [{ kind: "fact", text: "원문은 브라우저에 저장합니다.", sourceLine: 2 }] });
}

test("review pack preparation and deletion preserve a current approval and project revision", async () => {
  const { project } = await fixture();
  let approved = addFinding(project, { kind: "fact", text: "원문은 브라우저에 저장한다.",
    evidence: [createEvidence(project, project.sources[0].id, 2, 2)] });
  approved = approveProject(updateFinding(approved, approved.findings[0].id, { review: "confirmed" }));
  await saveProject(approved, null);
  const pack = await prepareReviewPack(approved, approved.sources[0].id, 2, 4);
  assert.equal(await loadReviewPack(approved.id), null);
  await saveReviewPack(pack, null, approved.revision);
  assert.deepEqual(await loadReviewPack(approved.id), pack);
  assert.deepEqual(await loadProject(), approved);
  assert.equal(approvalState((await loadProject())!), "current");
  await deleteReviewPack(approved.id, pack.request.requestId, approved.revision);
  assert.equal(await loadReviewPack(approved.id), null);
  assert.deepEqual(await loadProject(), approved);
});

test("saved review packs are detached from caller mutations and request identities are immutable", async () => {
  const { project, pack } = await setup();
  const expected = structuredClone(pack);
  const pending = saveReviewPack(pack, null, project.revision);
  pack.createdAt = "2026-09-10T00:00:00.000Z";
  await pending;
  assert.deepEqual(await loadReviewPack(project.id), expected);
  await assert.rejects(saveReviewPack(pack, expected.request.requestId, project.revision), StorageConflictError);
  assert.deepEqual(await loadReviewPack(project.id), expected);
});

test("two tabs cannot prepare or replace the same active review pack silently", async () => {
  const { project, pack } = await setup();
  const other = await prepareReviewPack(project, project.sources[0].id, 2, 4);
  const writes = await Promise.allSettled([saveReviewPack(pack, null, project.revision), saveReviewPack(other, null, project.revision)]);
  assert.equal(writes.filter((write) => write.status === "fulfilled").length, 1);
  const rejected = writes.find((write) => write.status === "rejected");
  assert.ok(rejected?.status === "rejected" && rejected.reason instanceof StorageConflictError);
  const saved = (await loadReviewPack(project.id))!;
  const replacement = await prepareReviewPack(project, project.sources[0].id, 2, 3);
  await saveReviewPack(replacement, saved.request.requestId, project.revision);
  await assert.rejects(deleteReviewPack(project.id, saved.request.requestId, project.revision), StorageConflictError);
  await assert.rejects(saveReviewPack(other, saved.request.requestId, project.revision), StorageConflictError);
  assert.deepEqual(await loadReviewPack(project.id), replacement);
});

test("pack mutations require the current project identity and revision", async () => {
  const { project, pack } = await setup();
  await saveReviewPack(pack, null, project.revision);
  const changed = updateProject(project, { title: "다른 탭의 작업 이름" });
  await saveProject(changed, project.revision);
  const replacement = await prepareReviewPack(changed, changed.sources[0].id, 2, 4);
  await assert.rejects(saveReviewPack(replacement, pack.request.requestId, project.revision), StorageConflictError);
  await assert.rejects(deleteReviewPack(project.id, pack.request.requestId, project.revision), StorageConflictError);
  await deleteProject(changed.id, changed.revision);
  const newProject = { ...createProject(), revision: project.revision };
  await saveProject(newProject, null);
  await assert.rejects(saveReviewPack(pack, null, newProject.revision), StorageConflictError);
  assert.deepEqual(await loadProject(), newProject);
});

test("applying a reply commits through project and pack CAS without consuming the saved pack", async () => {
  const { project, pack } = await setup();
  await saveReviewPack(pack, null, project.revision);
  const next = await addImportedAnswer(project, pack, replyFor(pack), "사용자가 입력한 서비스");
  await saveProject(next, project.revision, pack.request.requestId);
  assert.deepEqual(await loadProject(), next);
  assert.deepEqual(await loadReviewPack(project.id), pack);
  await assert.rejects(saveProject(next, project.revision, pack.request.requestId), StorageConflictError);
  await deleteReviewPack(project.id, pack.request.requestId, next.revision);
  const modified = updateProject(next, { title: "저장하면 안 되는 오래된 응답" });
  await assert.rejects(saveProject(modified, next.revision, pack.request.requestId), StorageConflictError);
  assert.deepEqual(await loadProject(), next);
});

test("a pack replaced after hash preflight cannot authorize a project write", async (context) => {
  const { project, pack } = await setup();
  await saveReviewPack(pack, null, project.revision);
  const next = await addImportedAnswer(project, pack, replyFor(pack), "");
  const replaced = { ...pack, createdAt: "2026-09-10T00:00:00.000Z" };
  const original = IDBDatabase.prototype.transaction;
  let inject = true;
  context.mock.method(IDBDatabase.prototype, "transaction", function (this: IDBDatabase, ...args: Parameters<typeof original>) {
    if (inject && args[1] === "readwrite") {
      inject = false;
      const competing = original.call(this, "projects", "readwrite");
      competing.objectStore("projects").put(replaced, `review-pack:${project.id}`);
    }
    return original.apply(this, args);
  });
  await assert.rejects(saveProject(next, project.revision, pack.request.requestId), StorageConflictError);
  assert.deepEqual(await loadProject(), project);
  assert.deepEqual(await loadReviewPack(project.id), replaced);
});

test("deleting a project removes its pack atomically and rolls back both on failure", async (context) => {
  const { project, pack } = await setup();
  await saveReviewPack(pack, null, project.revision);
  const original = IDBObjectStore.prototype.delete;
  const remove = context.mock.method(IDBObjectStore.prototype, "delete", function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
    if (key === `review-pack:${project.id}`) throw new DOMException("full", "QuotaExceededError");
    return original.call(this, key);
  });
  await assert.rejects(deleteProject(project.id, project.revision), /저장 공간이 부족/);
  remove.mock.restore();
  assert.deepEqual(await loadProject(), project);
  assert.deepEqual(await loadReviewPack(project.id), pack);
  await deleteProject(project.id, project.revision);
  assert.equal(await loadProject(), null);
  assert.equal(await loadReviewPack(project.id), null);
});

test("invalid incoming packs and failed saves leave the existing pack and project untouched", async (context) => {
  const { project, pack } = await setup();
  await assert.rejects(saveReviewPack({ ...pack, requestHash: "0".repeat(64) }, null, project.revision), /일치하지/);
  assert.equal(await loadReviewPack(project.id), null);
  await saveReviewPack(pack, null, project.revision);
  const replacement = await prepareReviewPack(project, project.sources[0].id, 2, 3);
  const put = context.mock.method(IDBObjectStore.prototype, "put", () => { throw new DOMException("full", "QuotaExceededError"); });
  await assert.rejects(saveReviewPack(replacement, pack.request.requestId, project.revision), /저장 공간이 부족/);
  put.mock.restore();
  assert.deepEqual(await loadReviewPack(project.id), pack);
  assert.deepEqual(await loadProject(), project);
});

test("shape and hash corruption have a separate lossless backup without blocking the project", async () => {
  const { project, pack } = await setup();
  for (const broken of [{ request: "future format", original: "보존할 요청" }, { ...pack, selectionHash: "0".repeat(64) }]) {
    await putRawPack(project.id, broken);
    const error = await recoveryFor(project.id);
    assert.equal(error.projectId, project.id);
    assert.deepEqual(JSON.parse(error.recovery.download), broken);
    assert.match(error.recovery.fileName, /^beforeMeet-review-pack-recovery-.+\.json$/);
    assert.deepEqual(await loadProject(), project);
    await assert.rejects(saveReviewPack(pack, null, project.revision), ReviewPackRecoveryRequiredError);
    await assert.rejects(deleteReviewPack(project.id, pack.request.requestId, project.revision), ReviewPackRecoveryRequiredError);
    assert.deepEqual((await rawPack(project.id)).value, broken);
    await resetRecoveredReviewPack(project.id, error.recovery.token, project.revision);
    assert.equal(await loadReviewPack(project.id), null);
    assert.deepEqual(await loadProject(), project);
  }
});

test("review pack recovery requires the same snapshot and current project revision", async () => {
  const { project, pack } = await setup();
  const broken = { text: "손상 요청의 원본" };
  await putRawPack(project.id, broken);
  const first = await recoveryFor(project.id);
  assert.deepEqual((await recoveryFor(project.id)).recovery, first.recovery);
  const changed = updateProject(project, { title: "다른 탭이 변경" });
  await saveProject(changed, project.revision);
  await assert.rejects(resetRecoveredReviewPack(project.id, first.recovery.token, project.revision), StorageConflictError);
  await putRawPack(project.id, pack);
  await assert.rejects(resetRecoveredReviewPack(project.id, first.recovery.token, changed.revision), StorageConflictError);
  assert.deepEqual(await loadReviewPack(project.id), pack);
  await putRawPack(project.id, broken);
  const second = await recoveryFor(project.id);
  await putRawPack(project.id, { text: "다른 손상 원본" });
  await assert.rejects(resetRecoveredReviewPack(project.id, second.recovery.token, changed.revision), StorageConflictError);
  const third = await recoveryFor(project.id);
  assert.notEqual(third.recovery.token, second.recovery.token);
  await resetRecoveredReviewPack(project.id, third.recovery.token, changed.revision);
  await assert.rejects(resetRecoveredReviewPack(project.id, third.recovery.token, changed.revision), StorageConflictError);
  assert.deepEqual(await loadProject(), changed);
});

test("non-JSON review pack corruption stays preserved without a destructive recovery capability", async () => {
  const { project, pack } = await setup();
  for (const broken of [undefined, { count: 4n }, new Map([["request", "원본"]])]) {
    await putRawPack(project.id, broken);
    await assert.rejects(loadReviewPack(project.id), ReviewPackUnavailableError);
    await assert.rejects(saveReviewPack(pack, null, project.revision), ReviewPackUnavailableError);
    assert.deepEqual(await rawPack(project.id), { exists: true, value: broken });
    assert.deepEqual(await loadProject(), project);
  }
});

test("foreign project packs are quarantined and cannot authorize a reply save", async () => {
  const { project, pack } = await setup();
  const foreign = { ...project, id: crypto.randomUUID() };
  const foreignPack = await prepareReviewPack(foreign, foreign.sources[0].id, 2, 4);
  await putRawPack(project.id, foreignPack);
  await assert.rejects(loadReviewPack(project.id), ReviewPackRecoveryRequiredError);
  const next = await addImportedAnswer(project, pack, replyFor(pack), "");
  await assert.rejects(saveProject(next, project.revision, pack.request.requestId), ReviewPackRecoveryRequiredError);
  assert.deepEqual(await loadProject(), project);
});

test("crypto availability failures preserve a valid pack and permit retry without offering recovery deletion", async (context) => {
  const { project, pack } = await setup();
  await saveReviewPack(pack, null, project.revision);
  for (const failure of [new DOMException("temporary crypto failure", "OperationError"), new TypeError("crypto temporarily unavailable")]) {
    const digest = context.mock.method(crypto.subtle, "digest", async () => { throw failure; });
    await assert.rejects(loadReviewPack(project.id), (error: unknown) => {
      assert.strictEqual(error, failure);
      assert.ok(!(error instanceof ReviewPackRecoveryRequiredError));
      assert.ok(!("recovery" in error));
      return true;
    });
    assert.deepEqual(await rawPack(project.id), { exists: true, value: pack });
    assert.deepEqual(await loadProject(), project);
    digest.mock.restore();
    assert.deepEqual(await loadReviewPack(project.id), pack);
  }
});
