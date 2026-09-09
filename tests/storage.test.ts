import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { IDBCursor, IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { createProject, updateProject } from "../src/core/review";
import { deleteProject, loadProject, RecoveryRequiredError, resetRecoveredProject, saveProject, StorageConflictError } from "../src/core/storage";

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });

// Represent a prior app version, browser tooling, or damaged stored payload.
async function putRaw(value: unknown): Promise<void> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("beforemeet-projects", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("projects");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("projects", "readwrite");
    transaction.objectStore("projects").put(value, "active");
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  }).finally(() => database.close());
}

async function getRaw(): Promise<{ exists: boolean; value: unknown }> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("beforemeet-projects", 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return new Promise<{ exists: boolean; value: unknown }>((resolve, reject) => {
    const transaction = database.transaction("projects", "readonly");
    const request = transaction.objectStore("projects").openCursor("active");
    let result: { exists: boolean; value: unknown } = { exists: false, value: undefined };
    request.onsuccess = () => { if (request.result) result = { exists: true, value: request.result.value }; };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  }).finally(() => database.close());
}

async function readRecovery(): Promise<RecoveryRequiredError> {
  try { await loadProject(); }
  catch (error) { assert.ok(error instanceof RecoveryRequiredError); return error; }
  assert.fail("an unreadable record must require recovery");
}

test("persisted project restores without sharing references to the caller", async () => {
  assert.equal(await loadProject(), null);
  const project = createProject("실제 작업");
  await saveProject(project, null);
  project.title = "저장하지 않은 변경";
  assert.equal((await loadProject())?.title, "실제 작업");
});

test("concurrent tabs cannot silently overwrite each other's revision", async () => {
  const project = createProject();
  await saveProject(project, null);
  const left = updateProject(project, { question: "첫 번째 탭" });
  const right = updateProject(project, { question: "두 번째 탭" });
  const writes = await Promise.allSettled([saveProject(left, project.revision), saveProject(right, project.revision)]);
  assert.equal(writes.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = writes.find((result) => result.status === "rejected");
  assert.ok(rejected?.status === "rejected" && rejected.reason instanceof StorageConflictError);
  assert.equal((await loadProject())?.question, "첫 번째 탭");
});

test("same revision is never an unnoticed replacement", async () => {
  const project = createProject();
  await saveProject(project, null);
  await assert.rejects(saveProject({ ...project, question: "잘못된 덮어쓰기" }, project.revision), StorageConflictError);
  assert.equal((await loadProject())?.question, project.question);
});

test("new empty work cannot replace a persisted project", async () => {
  const project = createProject("보존할 작업");
  await saveProject(project, null);
  await assert.rejects(saveProject(createProject(), null), StorageConflictError);
  assert.equal((await loadProject())?.id, project.id);
});

test("delete checks the latest revision, then removes the complete local record", async () => {
  const project = createProject();
  await saveProject(project, null);
  const changed = updateProject(project, { title: "변경된 작업" });
  await saveProject(changed, project.revision);
  await assert.rejects(deleteProject(project.id, project.revision), StorageConflictError);
  assert.equal((await loadProject())?.title, "변경된 작업");
  await deleteProject(changed.id, changed.revision);
  assert.equal(await loadProject(), null);
});

test("storage unavailability is an explicit failure", async () => {
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, writable: true, value: undefined });
  await assert.rejects(loadProject(), /로컬 저장소를 사용할 수 없습니다/);
});

test("stale delete cannot remove a replacement project with the same revision", async () => {
  const old = createProject("이전 작업");
  await saveProject(old, null);
  await deleteProject(old.id, old.revision);
  const replacement = createProject("다른 탭의 새 작업");
  await saveProject(replacement, null);
  await assert.rejects(deleteProject(old.id, old.revision), StorageConflictError);
  assert.equal((await loadProject())?.id, replacement.id);
});

test("unreadable JSON records are exported completely without changing the original", async () => {
  const cases = [
    null, false, 17, "이전 형식의 작업", [],
    { ...createProject(), schemaVersion: 2, futureField: { text: "새 형식도 보존\n따옴표 \"" } },
    { ...createProject(), sources: [{ path: "notes.md", versions: null }] },
    JSON.parse('{"__proto__":{"preserved":true},"nested":[null,false,0,"실제 원문"]}'),
  ];
  for (const original of cases) {
    await putRaw(original);
    const error = await readRecovery();
    assert.deepEqual(JSON.parse(error.recovery.download), original);
    assert.match(error.recovery.fileName, /^beforeMeet-recovery-.+\.json$/);
    assert.ok(error.recovery.token.length > 20);
    assert.deepEqual(await getRaw(), { exists: true, value: original });
    await assert.rejects(saveProject(createProject("덮어쓰기 시도"), null), /기존 데이터를 덮어쓰지 않았습니다/);
    assert.deepEqual((await getRaw()).value, original);
  }
});

test("repeated recovery reads reuse their opaque capability and reset only explicitly", async () => {
  const original = { schemaVersion: 9, text: "잃으면 안 되는 자료" };
  await putRaw(original);
  const first = await readRecovery();
  const again = await readRecovery();
  assert.deepEqual(first.recovery, again.recovery);
  await assert.rejects(resetRecoveredProject("unknown-token"), StorageConflictError);
  assert.deepEqual((await getRaw()).value, original);
  await resetRecoveredProject(first.recovery.token);
  assert.deepEqual(await getRaw(), { exists: false, value: undefined });
  assert.equal(await loadProject(), null);
  await assert.rejects(resetRecoveredProject(first.recovery.token), StorageConflictError);
  const project = createProject("복구 후 새 작업");
  await saveProject(project, null);
  assert.equal((await loadProject())?.id, project.id);
});

test("a stale recovery capability never deletes a valid replacement", async () => {
  await putRaw({ schemaVersion: 99, text: "이전 손상 자료" });
  const error = await readRecovery();
  const replacement = createProject("다른 탭이 복구한 작업");
  await putRaw(replacement);
  await assert.rejects(resetRecoveredProject(error.recovery.token), StorageConflictError);
  assert.deepEqual(await loadProject(), replacement);
});

test("a changed corrupt record requires a new download and invalidates the old capability", async () => {
  await putRaw({ schemaVersion: 2, body: "첫 번째 원본" });
  const first = await readRecovery();
  const replacement = { schemaVersion: 2, body: "두 번째 원본" };
  await putRaw(replacement);
  await assert.rejects(resetRecoveredProject(first.recovery.token), StorageConflictError);
  assert.deepEqual((await getRaw()).value, replacement);
  const second = await readRecovery();
  assert.notEqual(second.recovery.token, first.recovery.token);
  await assert.rejects(resetRecoveredProject(first.recovery.token), StorageConflictError);
  await resetRecoveredProject(second.recovery.token);
  assert.equal(await loadProject(), null);
});

test("simultaneous recovery resets cannot both report a successful deletion", async () => {
  await putRaw({ broken: true });
  const { recovery } = await readRecovery();
  const attempts = await Promise.allSettled([
    resetRecoveredProject(recovery.token), resetRecoveredProject(recovery.token),
  ]);
  assert.equal(attempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
  const rejected = attempts.find((attempt) => attempt.status === "rejected");
  assert.ok(rejected?.status === "rejected" && rejected.reason instanceof StorageConflictError);
});

test("non-JSON stored data is preserved and never offered a lossy recovery download", async () => {
  const circular: Record<string, unknown> = { text: "순환 참조" };
  circular.self = circular;
  const shared = { text: "공유된 객체" };
  const extraArray = Object.assign(["자료"], { note: "추가 속성" });
  const originals: unknown[] = [
    undefined, { missing: undefined }, { integer: 7n }, { value: NaN }, { value: Infinity }, { value: -0 },
    new Date("2026-09-09T00:00:00Z"), new Map([["key", "원문"]]), new Set(["원문"]),
    new Array(3), circular, { first: shared, second: shared }, extraArray,
    new Uint8Array([0, 1, 255]), new Blob(["바이너리 원본"]),
  ];
  for (const original of originals) {
    await putRaw(original);
    await assert.rejects(loadProject(), (error: unknown) => {
      assert.ok(error instanceof Error && !(error instanceof RecoveryRequiredError));
      assert.match(error.message, /손실 없이 JSON으로 내보낼 수 없어/);
      return true;
    });
    const retained = await getRaw();
    assert.equal(retained.exists, true);
    assert.deepEqual(retained.value, original);
    await assert.rejects(saveProject(createProject(), null), /기존 데이터를 덮어쓰지 않았습니다/);
    assert.equal((await getRaw()).exists, true);
  }
});

test("a changed non-JSON record cannot be deleted with an earlier JSON recovery token", async () => {
  await putRaw({ broken: true });
  const { recovery } = await readRecovery();
  const replacement = { text: "보존", other: 10n };
  await putRaw(replacement);
  await assert.rejects(resetRecoveredProject(recovery.token), StorageConflictError);
  assert.deepEqual((await getRaw()).value, replacement);
});

test("serialization failure leaves the original record intact and issues no recovery action", async (context) => {
  const original = { schemaVersion: 8, text: "내보내기 실패에도 보존" };
  await putRaw(original);
  const stringify = context.mock.method(JSON, "stringify", () => { throw new RangeError("cannot serialize"); });
  await assert.rejects(loadProject(), (error: unknown) => {
    assert.ok(error instanceof Error && !(error instanceof RecoveryRequiredError));
    assert.match(error.message, /원본은 브라우저에 그대로 보존/);
    return true;
  });
  stringify.mock.restore();
  assert.deepEqual((await getRaw()).value, original);
  assert.deepEqual(JSON.parse((await readRecovery()).recovery.download), original);
});

test("a quota failure while saving cannot replace the last persisted revision", async (context) => {
  const project = createProject("저장된 작업");
  await saveProject(project, null);
  const put = context.mock.method(IDBObjectStore.prototype, "put", () => { throw new DOMException("full", "QuotaExceededError"); });
  await assert.rejects(saveProject(updateProject(project, { title: "실패할 변경" }), project.revision), /저장 공간이 부족/);
  put.mock.restore();
  assert.deepEqual(await loadProject(), project);
});

test("a failed recovery deletion retains both the original data and its retry capability", async (context) => {
  const original = { schemaVersion: 8, text: "삭제 실패에도 보존" };
  await putRaw(original);
  const { recovery } = await readRecovery();
  const remove = context.mock.method(IDBCursor.prototype, "delete", () => { throw new DOMException("full", "QuotaExceededError"); });
  await assert.rejects(resetRecoveredProject(recovery.token), /저장 공간이 부족/);
  remove.mock.restore();
  assert.deepEqual((await getRaw()).value, original);
  assert.deepEqual((await readRecovery()).recovery, recovery);
  await resetRecoveredProject(recovery.token);
  assert.equal(await loadProject(), null);
});
