import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { IDBFactory } from "fake-indexeddb";
import { createProject, updateProject } from "../src/core/review";
import { deleteProject, loadProject, saveProject, StorageConflictError } from "../src/core/storage";

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });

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
