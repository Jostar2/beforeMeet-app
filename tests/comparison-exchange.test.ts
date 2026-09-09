import assert from "node:assert/strict";
import test from "node:test";
import { addImportedComparisons, comparisonPackCurrent, formatComparisonPack, parseComparisonReply, prepareComparisonPack, validateComparisonPack, type ComparisonPack } from "../src/core/comparison-exchange";
import { comparisonState, updateComparison } from "../src/core/comparison";
import { importSources } from "../src/core/import";
import { approvalState, approveProject, exportBrief, setSourceIncluded, updateProject } from "../src/core/review";
import { comparisonFile, comparisonFixture } from "./comparison-fixtures";

async function setup() { const fixture = await comparisonFixture(); return { ...fixture, pack: await prepareComparisonPack(fixture.project, fixture.selections) }; }
const replyFor = (pack: ComparisonPack) => ({ contractVersion: 2, requestId: pack.request.requestId, comparisons: [
  { kind: "difference", text: "기획의 가이드 우선 공개와 인터뷰의 영상 동시 제공 요청 사이에 차이가 있다.", evidence: [{ sourceKey: "S1", sourceLine: 2 }, { sourceKey: "S2", sourceLine: 3 }] },
  { kind: "open", text: "영상 제공 요청을 반영할 제작 일정은 언제 정할까요?", evidence: [{ sourceKey: "S2", sourceLine: 3 }, { sourceKey: "S3", sourceLine: 2 }] },
] });

test("comparison pack freezes saved question and all selected ranges, with anonymous source keys in copied content", async () => {
  const { project, pack } = await setup();
  assert.deepEqual(await validateComparisonPack(pack), pack);
  assert.equal(project.schemaVersion, 1); assert.equal(project.approval, null);
  assert.equal(comparisonPackCurrent(project, pack), true);
  const text = formatComparisonPack(pack);
  assert.ok(text.includes(project.question)); assert.ok(text.includes(pack.request.requestId));
  assert.match(text, /S1에 허용하는 줄 번호: 2, 3/);
  assert.ok(!text.includes(project.id));
  for (const source of project.sources) { assert.ok(!text.includes(source.id)); assert.ok(!text.includes(source.path)); }
  assert.equal(pack.request.sources[2].text, project.sources[2].versions[0].lines.slice(1, 3).join("\n"));
  for (const invalid of [{ ...pack, selectionHash: "0".repeat(64) }, { ...pack, request: { ...pack.request, question: "바꾼 질문" } }]) await assert.rejects(validateComparisonPack(invalid));
});

test("async comparison pack validation detaches all input and metadata before yielding", async () => {
  const { pack } = await setup(); const expected = structuredClone(pack);
  const checking = validateComparisonPack(pack);
  pack.createdAt = "invalid"; pack.requestHash = "0".repeat(64); pack.request.sources[0].text = "mutated"; pack.request.question = "mutated";
  const valid = await checking; assert.deepEqual(valid, expected); assert.deepEqual(await validateComparisonPack(valid), expected);
});

test("strict whole-response parser rejects fabricated, repeated, missing and out-of-range source references atomically", async () => {
  const { project, pack } = await setup(); const reply = replyFor(pack); const raw = JSON.stringify(reply);
  assert.deepEqual(await parseComparisonReply(pack, raw), reply);
  assert.deepEqual(await parseComparisonReply(pack, "```json\r\n" + raw + "\r\n```"), reply);
  const badDrafts = [
    { ...reply.comparisons[0], evidence: [{ sourceKey: "S1", sourceLine: 2 }] },
    { ...reply.comparisons[0], evidence: [{ sourceKey: "S1", sourceLine: 2 }, { sourceKey: "S1", sourceLine: 3 }] },
    { ...reply.comparisons[0], evidence: [{ sourceKey: "S1", sourceLine: 2 }, { sourceKey: "S4", sourceLine: 2 }] },
    { ...reply.comparisons[0], evidence: [{ sourceKey: "S1", sourceLine: 1 }, { sourceKey: "S2", sourceLine: 3 }] },
    { ...reply.comparisons[0], evidence: [{ sourceKey: "S1", sourceLine: 2, quote: "fake" }, { sourceKey: "S2", sourceLine: 3 }] },
    { ...reply.comparisons[0], kind: "agreement" }, { ...reply.comparisons[0], kind: ["common"] }, { ...reply.comparisons[0], text: "x".repeat(501) },
  ];
  const invalids = ["설명\n" + raw, raw + "\n설명", JSON.stringify([reply]), JSON.stringify({ ...reply, requestId: crypto.randomUUID() }),
    JSON.stringify({ ...reply, contractVersion: 1 }), JSON.stringify({ ...reply, model: "unverified" }),
    JSON.stringify({ ...reply, comparisons: Array(7).fill(reply.comparisons[0]) }), " ".repeat(32769) + raw,
    ...badDrafts.map((draft) => JSON.stringify({ ...reply, comparisons: [reply.comparisons[0], draft] }))];
  for (const invalid of invalids) {
    await assert.rejects(parseComparisonReply(pack, invalid));
    await assert.rejects(addImportedComparisons(project, pack, invalid, ""));
    assert.equal(project.comparisons, undefined); assert.equal(project.schemaVersion, 1);
  }
});

test("all comparison kinds start pending, use exact pinned quotes and keep the entire analysis basis", async () => {
  const { project, pack } = await setup(); const reply = replyFor(pack);
  reply.comparisons.push({ ...reply.comparisons[0], kind: "common", text: "두 자료 모두 공개 자료의 구성을 다룬다." });
  const next = await addImportedComparisons(project, pack, JSON.stringify(reply), "  사용 중인 AI  ");
  assert.equal(next.schemaVersion, 2); assert.equal(next.revision, project.revision + 1);
  assert.equal(next.comparisons!.length, 3); assert.equal(next.findings.length, 0);
  for (const comparison of next.comparisons!) {
    assert.equal(comparisonState(next, comparison), "pending"); assert.equal(comparison.basis.length, 3); assert.equal(comparison.evidence.length, 2);
    assert.equal(comparison.question, project.question); assert.equal(comparison.provenance!.sourceLabel, "사용 중인 AI");
    assert.equal(comparison.provenance!.provider, "user-exchange");
    assert.ok(!("generatedAt" in comparison.provenance!)); assert.ok(!("modelDigest" in comparison.provenance!));
  }
  assert.equal(next.comparisons![0].evidence[1].quote, "짧은 영상을 함께 보고 싶다.");
  assert.notStrictEqual(next.comparisons![0].basis, next.comparisons![1].basis);
  assert.notStrictEqual(next.comparisons![0].provenance, next.comparisons![1].provenance);
  assert.throws(() => approveProject(next));
});

test("preview is not authority after a question, excluded source, uncited basis version or project changes", async () => {
  const { project, pack } = await setup(); const reply = replyFor(pack); reply.comparisons = [reply.comparisons[0]];
  const raw = JSON.stringify(reply); await parseComparisonReply(pack, raw);
  const changed = (await importSources(project, [comparisonFile(project.sources[2].path, "# 새 일정\n일정 변경\n다른 조건")])).project;
  for (const current of [changed, setSourceIncluded(project, project.sources[2].id, false), updateProject(project, { question: "새 질문" }), { ...project, id: crypto.randomUUID() }]) {
    assert.equal(comparisonPackCurrent(current, pack), false); await assert.rejects(addImportedComparisons(current, pack, raw, ""));
  }
});

test("canonical repeated replies preserve human edits, confirmation, exclusion and import time", async () => {
  const { project, pack } = await setup(); const reply = replyFor(pack);
  let next = await addImportedComparisons(project, pack, JSON.stringify(reply), "원래 출처");
  next = updateComparison(next, next.comparisons![0].id, { text: "사람이 비교 내용을 다듬었습니다." });
  next = updateComparison(next, next.comparisons![0].id, { review: "confirmed" });
  next = updateComparison(next, next.comparisons![1].id, { review: "dismissed" });
  const reordered = { comparisons: reply.comparisons.map((c) => ({ evidence: [...c.evidence].reverse(), text: " " + c.text + " ", kind: c.kind })), requestId: reply.requestId, contractVersion: 2 };
  assert.strictEqual(await addImportedComparisons(next, pack, "```json\n" + JSON.stringify(reordered, null, 2) + "\n```", "다른 입력"), next);
  assert.equal(next.comparisons![0].provenance!.editedByUser, true);
  await assert.rejects(addImportedComparisons(next, pack, JSON.stringify({ ...reply, comparisons: [reply.comparisons[0]] }), ""), /이미 반영/);
});

test("empty responses do not migrate v1 or consume a request, and invalid origin labels reject the whole batch", async () => {
  const { project, pack } = await setup(); const reply = replyFor(pack);
  for (const label of ["x".repeat(101), "AI\nclaim", "AI\u0000claim"]) await assert.rejects(addImportedComparisons(project, pack, JSON.stringify(reply), label));
  const empty = JSON.stringify({ ...reply, comparisons: [] });
  assert.strictEqual(await addImportedComparisons(project, pack, empty, ""), project);
  assert.strictEqual(await addImportedComparisons(project, pack, empty, ""), project);
  const imported = await addImportedComparisons(project, pack, JSON.stringify(reply), "");
  assert.equal(imported.comparisons!.length, 2);
});

test("approved comparison export records classification, cited evidence, full analysis scope and unverified origin", async () => {
  const { project, pack } = await setup(); let next = await addImportedComparisons(project, pack, JSON.stringify(replyFor(pack)), "사용자 입력 AI");
  for (const comparison of next.comparisons!) next = updateComparison(next, comparison.id, { review: "confirmed" });
  next = approveProject(next); assert.equal(approvalState(next), "current");
  const markdown = exportBrief(next);
  for (const text of ["이견", "미결정", "사용자 입력 AI", "앱에서 확인하지 않음", "가이드를 먼저 공개한다.", "짧은 영상을 함께 보고 싶다.", project.sources[2].path]) assert.ok(markdown.includes(text), text);
  const edited = updateComparison(next, next.comparisons![0].id, { kind: "open" });
  assert.equal(approvalState(edited), "stale"); assert.equal(edited.comparisons![0].review, "pending");
  assert.equal(next.approval!.comparisons![0].kind, "difference");
});
