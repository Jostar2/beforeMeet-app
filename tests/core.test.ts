import assert from "node:assert/strict";
import test from "node:test";
import type { EvidenceRef, Project, SourceInput } from "../src/core/model";
import { IMPORT_LIMITS, importSources } from "../src/core/import";
import {
  addFinding, approvalState, approveProject, createEvidence, createProject,
  exportBrief, findingState, setSourceIncluded, updateFinding, updateProject,
} from "../src/core/review";

function input(path: string, text: string): SourceInput {
  const bytes = new TextEncoder().encode(text);
  return { path, size: bytes.byteLength, read: async () => Uint8Array.from(bytes).buffer };
}

const plan = "# 공개 준비\n가이드를 먼저 공개합니다.\n남은 준비 기간은 이틀입니다.\n";

async function reviewed(): Promise<Project> {
  let project = (await importSources(createProject("첫 공개 준비"), [input("기획/방향.md", plan)])).project;
  const evidence = createEvidence(project, project.sources[0].id, 2, 3);
  project = addFinding(project, { kind: "fact", text: "가이드 공개를 준비하며 이틀이 남았습니다.", evidence: [evidence] });
  project = updateFinding(project, project.findings[0].id, { review: "confirmed" });
  return updateProject(project, { question: "남은 이틀에 어떤 소개 방식을 준비할까요?" });
}

test("actual UTF-8 files retain nested paths, exact normalized text and complete line coverage", async () => {
  const original = createProject();
  const result = await importSources(original, [
    input("소개/메모.md", "\uFEFF# 목표\r\n첫 소개를 준비합니다.\r\n"),
    input("인터뷰/메모.txt", "사용자: 설명을 다시 보고 싶어요.\nAI: 가이드를 제안합니다."),
  ]);
  assert.deepEqual(result.summary, { added: 2, updated: 0, unchanged: 0, excluded: 0 });
  assert.equal(original.sources.length, 0);
  assert.equal(result.project.revision, original.revision + 1);
  const [first, second] = result.project.sources;
  assert.notEqual(first.id, second.id);
  assert.equal(first.path, "소개/메모.md");
  const version = first.versions[0];
  assert.equal(version.text, "# 목표\n첫 소개를 준비합니다.\n");
  assert.deepEqual(version.lines, ["# 목표", "첫 소개를 준비합니다.", ""]);
  assert.equal(version.readLines, 3);
  assert.equal(version.totalLines, 3);
  assert.match(version.hash!, /^[a-f\d]{64}$/);
  assert.equal(version.bytes, input("메모.md", "\uFEFF# 목표\r\n첫 소개를 준비합니다.\r\n").size);
  assert.equal(createEvidence(result.project, first.id, 1, 2).quote, "# 목표\n첫 소개를 준비합니다.");
});

test("sensitive, traversing and unsupported paths are listed with reasons without reading bytes", async () => {
  let reads = 0;
  const paths = [".git/notes.md", "node_modules/pkg/readme.md", ".env.local", "secrets/notes.txt", "설정/credentials.md",
    "../outside.md", "folder/../outside.md", "folder\\..\\outside.txt", "/absolute.md", "C:\\private.txt",
    "folder/%2e%2e/outside.md", "notes/%2fprivate.md", ".ssh/id_rsa", "slides.pdf"];
  const result = await importSources(createProject(), paths.map((path) => ({
    path, size: 10, read: async () => { reads += 1; throw new Error("must not read"); },
  })));
  assert.equal(reads, 0);
  assert.equal(result.summary.excluded, paths.length);
  assert.equal(result.project.sources.length, paths.length);
  for (const source of result.project.sources) {
    assert.equal(source.included, false);
    assert.equal(source.versions[0].status, "excluded");
    assert.ok(source.versions[0].reason);
    assert.equal(source.versions[0].readLines, 0);
    assert.throws(() => createEvidence(result.project, source.id, 1, 1));
    assert.throws(() => setSourceIncluded(result.project, source.id, true));
  }
});

test("more than 200 inputs abort atomically before the first read", async () => {
  const project = await reviewed();
  const before = structuredClone(project);
  let reads = 0;
  await assert.rejects(importSources(project, Array.from({ length: 201 }, (_, index) => ({
    path: `${index}.txt`, size: 1, read: async () => { reads += 1; return new ArrayBuffer(1); },
  }))), /200/);
  assert.equal(reads, 0);
  assert.deepEqual(project, before);
});

test("per-file and total-byte budgets exclude complete files instead of truncating", async () => {
  let excessReads = 0;
  const oneMiB = "a".repeat(IMPORT_LIMITS.maxFileBytes);
  const result = await importSources(createProject(), [
    { path: "large.md", size: IMPORT_LIMITS.maxFileBytes + 1, read: async () => { excessReads += 1; return new ArrayBuffer(0); } },
    ...Array.from({ length: 5 }, (_, index) => input(`${index}.txt`, oneMiB)),
    { path: "over-budget.md", size: 1, read: async () => { excessReads += 1; return new ArrayBuffer(1); } },
  ]);
  assert.equal(excessReads, 0);
  assert.deepEqual(result.summary, { added: 5, updated: 0, unchanged: 0, excluded: 2 });
  const versions = result.project.sources.map((source) => source.versions[0]);
  assert.equal(versions[1].text.length, IMPORT_LIMITS.maxFileBytes);
  assert.equal(versions[1].readLines, versions[1].totalLines);
  assert.match(versions[0].reason!, /1 MiB/);
  assert.match(versions.at(-1)!.reason!, /5 MiB/);
});

test("invalid UTF-8, binary data, changed sizes, empty files and read failures are explicit", async () => {
  const result = await importSources(createProject(), [
    { path: "encoding.txt", size: 2, read: async () => Uint8Array.from([0xc3, 0x28]).buffer },
    input("binary.md", "valid\u0000binary"),
    { path: "changed.txt", size: 1, read: async () => Uint8Array.from([65, 66]).buffer },
    input("empty.txt", ""),
    { path: "failed.md", size: 1, read: async () => { throw new Error("private content must not be copied into an error"); } },
  ]);
  assert.equal(result.summary.excluded, 5);
  assert.deepEqual(result.project.sources.map((source) => source.versions[0].status), ["error", "error", "error", "excluded", "error"]);
  for (const source of result.project.sources) {
    assert.equal(source.included, false);
    assert.equal(source.versions[0].text, "");
    assert.equal(source.versions[0].readLines, 0);
    assert.doesNotMatch(source.versions[0].reason!, /private content/);
  }
});

test("a successful retry makes an immutable new version and keeps the previous failure record", async () => {
  let project = (await importSources(createProject(), [
    { path: "notes.txt", size: 4, read: async () => { throw new Error("unavailable"); } },
  ])).project;
  const failed = structuredClone(project.sources[0].versions[0]);
  project = (await importSources(project, [input("notes.txt", "실제 내용")])).project;
  assert.equal(project.sources.length, 1);
  assert.equal(project.sources[0].versions.length, 2);
  assert.deepEqual(project.sources[0].versions[0], failed);
  assert.equal(project.sources[0].versions[1].status, "ready");
  project = setSourceIncluded(project, project.sources[0].id, true);
  assert.equal(createEvidence(project, project.sources[0].id, 1, 1).quote, "실제 내용");
});

test("same-path same-byte imports are true no-ops, including after approval", async () => {
  const project = approveProject(await reviewed());
  const result = await importSources(project, [input("기획/방향.md", plan)]);
  assert.strictEqual(result.project, project);
  assert.deepEqual(result.summary, { added: 0, updated: 0, unchanged: 1, excluded: 0 });
  assert.equal(result.project.sources[0].versions.length, 1);
  assert.equal(approvalState(result.project), "current");
});

test("new bytes at the same path preserve the old version and invalidate pinned evidence", async () => {
  const approved = approveProject(await reviewed());
  const oldVersion = structuredClone(approved.sources[0].versions[0]);
  const snapshot = structuredClone(approved.approval);
  const { project, summary } = await importSources(approved, [input("기획/방향.md", plan.replace("가이드를", "라이브를"))]);
  assert.deepEqual(summary, { added: 0, updated: 1, unchanged: 0, excluded: 0 });
  assert.equal(project.sources[0].id, approved.sources[0].id);
  assert.equal(project.sources[0].versions.length, 2);
  assert.deepEqual(project.sources[0].versions[0], oldVersion);
  assert.equal(findingState(project, project.findings[0]), "stale");
  assert.equal(approvalState(project), "stale");
  assert.deepEqual(project.approval, snapshot);
  assert.throws(() => updateFinding(project, project.findings[0].id, { review: "confirmed" }), /버전/);
  assert.throws(() => approveProject(project), /버전/);
  assert.throws(() => exportBrief(project), /확정/);
});

test("source exclusion prevents citations and does not automatically restore confirmation on inclusion", async () => {
  const original = approveProject(await reviewed());
  const sourceId = original.sources[0].id;
  const excluded = setSourceIncluded(original, sourceId, false);
  assert.equal(findingState(excluded, excluded.findings[0]), "stale");
  assert.equal(approvalState(excluded), "stale");
  assert.throws(() => createEvidence(excluded, sourceId, 2, 3), /제외/);
  assert.throws(() => approveProject(excluded), /제외/);
  const included = setSourceIncluded(excluded, sourceId, true);
  assert.equal(findingState(included, included.findings[0]), "pending");
  assert.equal(approvalState(included), "stale");
  assert.equal(original.sources[0].included, true);
  assert.equal(original.findings[0].review, "confirmed");
});

test("fabricated, out-of-range and changed-version references cannot be added or confirmed", async () => {
  const project = await reviewed();
  const ref = createEvidence(project, project.sources[0].id, 2, 3);
  const invalid: EvidenceRef[] = [
    { ...ref, quote: "없는 문장" }, { ...ref, startLine: 0 }, { ...ref, endLine: 100 },
    { ...ref, startLine: 1.5 }, { ...ref, versionId: "missing-version" }, { ...ref, sourceId: "missing-source" },
  ];
  for (const evidence of invalid) {
    assert.throws(() => addFinding(project, { kind: "fact", text: "확인할 내용", evidence: [evidence] }));
    const tampered = structuredClone(project);
    tampered.findings[0].evidence = [evidence];
    assert.equal(findingState(tampered, tampered.findings[0]), "stale");
    assert.throws(() => updateFinding(tampered, tampered.findings[0].id, { review: "confirmed" }));
    assert.throws(() => approveProject(tampered));
  }
  assert.throws(() => addFinding(project, { kind: "question", text: "왜?", evidence: [] }), /근거/);
  assert.throws(() => createEvidence(project, project.sources[0].id, 4, 4), /내용/);
});

test("material edits invalidate approval, reset finding confirmation, and leave previous snapshots intact", async () => {
  const approved = approveProject(await reviewed());
  const snapshot = structuredClone(approved.approval);
  const edited = updateFinding(approved, approved.findings[0].id, { text: "다른 해석", kind: "interpretation" });
  assert.equal(findingState(edited, edited.findings[0]), "pending");
  assert.equal(approvalState(edited), "stale");
  assert.deepEqual(edited.approval, snapshot);
  assert.equal(approved.findings[0].kind, "fact");
  assert.equal(approvalState(updateProject(approved, { title: "다른 작업 제목" })), "stale");
  assert.equal(approvalState(updateProject(approved, { question: "다른 질문은?" })), "stale");
  assert.throws(() => updateFinding(approved, approved.findings[0].id, { text: "새 문장", review: "confirmed" }), /별도로 확인/);
  assert.strictEqual(updateProject(approved, { title: approved.title, question: approved.question }), approved);
  assert.strictEqual(updateFinding(approved, approved.findings[0].id, { text: approved.findings[0].text }), approved);
});

test("approval requires a question and at least one current confirmed finding; pending/stale can be explicitly dismissed", async () => {
  let project = await reviewed();
  assert.throws(() => approveProject(updateProject(project, { question: "" })), /질문/);
  assert.throws(() => approveProject(createProject()), /질문/);
  const ref = createEvidence(project, project.sources[0].id, 2, 2);
  project = addFinding(project, { kind: "interpretation", text: "일정이 중요해 보입니다.", evidence: [ref] });
  assert.throws(() => approveProject(project), /확인하거나/);
  project = updateFinding(project, project.findings[1].id, { review: "dismissed" });
  const approved = approveProject(project);
  assert.equal(approved.revision, project.revision + 1);
  assert.equal(approved.approval!.revision, approved.revision);
  assert.equal(approved.approval!.findings.length, 1);
  assert.equal(approvalState(approved), "current");
  assert.strictEqual(approveProject(approved), approved);
  const none = updateFinding(approved, approved.findings[0].id, { review: "dismissed" });
  assert.throws(() => approveProject(none), /하나 이상/);
});

test("a stale finding can be replaced without losing its evidence history", async () => {
  let project = approveProject(await reviewed());
  project = (await importSources(project, [input("기획/방향.md", "새 목표\n라이브를 먼저 준비합니다.")])).project;
  const previous = structuredClone(project.findings[0].evidence);
  project = updateFinding(project, project.findings[0].id, { review: "dismissed" });
  project = addFinding(project, { kind: "fact", text: "라이브 준비로 변경했습니다.", evidence: [createEvidence(project, project.sources[0].id, 2, 2)] });
  project = updateFinding(project, project.findings[1].id, { review: "confirmed" });
  project = approveProject(project);
  assert.deepEqual(project.findings[0].evidence, previous);
  assert.equal(project.approval!.findings[0].text, "라이브 준비로 변경했습니다.");
  assert.equal(approvalState(project), "current");
});

test("Markdown exports the actual approved question, text, path, version hash and quoted lines after JSON restoration", async () => {
  const approved = approveProject(await reviewed());
  const restored = JSON.parse(JSON.stringify(approved)) as Project;
  const output = exportBrief(restored);
  assert.ok(output.includes(restored.question));
  assert.ok(output.includes(restored.findings[0].text));
  assert.ok(output.includes("기획/방향.md · 2–3줄"));
  assert.ok(output.includes(restored.sources[0].versions[0].hash!));
  assert.ok(output.includes(restored.findings[0].evidence[0].quote));
  assert.equal(approvalState(restored), "current");
  assert.throws(() => exportBrief(updateFinding(restored, restored.findings[0].id, { review: "pending" })), /확정/);
});

test("a near-limit real quote containing many backtick runs exports without argument-limit errors", async () => {
  const text = "`x".repeat(IMPORT_LIMITS.maxFileBytes / 2);
  let project = (await importSources(createProject(), [input("large-quote.md", text)])).project;
  project = addFinding(project, { kind: "interpretation", text: "반복 기호를 확인했습니다.", evidence: [createEvidence(project, project.sources[0].id, 1, 1)] });
  project = updateFinding(project, project.findings[0].id, { review: "confirmed" });
  project = approveProject(updateProject(project, { question: "기호를 어떤 형식으로 보관할까요?" }));
  const output = exportBrief(project);
  assert.ok(output.includes(text));
  assert.ok(output.length > IMPORT_LIMITS.maxFileBytes);
});
