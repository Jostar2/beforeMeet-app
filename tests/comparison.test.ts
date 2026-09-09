import assert from "node:assert/strict";
import test from "node:test";
import {
  addComparison, addComparisons, buildComparisonBasis, comparisonState, isComparison,
  isComparisonProvenance, updateComparison, validateComparisonBasis,
} from "../src/core/comparison";
import { importSources } from "../src/core/import";
import { addFinding, approvalState, approveProject, createEvidence, createProject, exportBrief, setSourceIncluded, updateFinding, updateProject } from "../src/core/review";
import type { ComparisonKind } from "../src/core/model";
import { comparisonFile, comparisonFixture, comparisonOrigin } from "./comparison-fixtures";

test("direct comparisons pin two real sources and the saved question, start pending, and promote only the next project to v2", async () => {
  const { project, evidence } = await comparisonFixture();
  const next = addComparison(project, { kind: "difference", text: "공개 매체에 대한 요구가 다르다.", evidence });
  assert.equal(project.schemaVersion, 1); assert.ok(!Object.hasOwn(project, "comparisons"));
  assert.equal(next.schemaVersion, 2); assert.equal(next.revision, project.revision + 1);
  const comparison = next.comparisons![0];
  assert.equal(comparison.question, project.question); assert.equal(comparison.review, "pending");
  assert.deepEqual(comparison.basis, evidence); assert.deepEqual(comparison.evidence, evidence);
  assert.notStrictEqual(comparison.basis, comparison.evidence);
  assert.notStrictEqual(comparison.basis[0], comparison.evidence[0]);
  assert.notStrictEqual(comparison.evidence[0], evidence[0]);
  assert.equal(comparisonState(next, comparison), "pending"); assert.ok(isComparison(comparison));
  assert.throws(() => approveProject(next), /남은 비교/);
});

test("every comparison kind requires two to four distinct sources and citations inside its complete basis", async () => {
  const { project, basis, evidence } = await comparisonFixture();
  for (const kind of ["common", "difference", "open"] as ComparisonKind[]) {
    assert.equal(addComparison(project, { kind, text: "검토할 비교", evidence }).comparisons!.length, 1);
    assert.throws(() => addComparison(project, { kind, text: "한 자료만 선택", evidence: [evidence[0]] }));
    assert.throws(() => addComparison(project, { kind, text: "같은 자료 반복", evidence: [evidence[0], evidence[0]] }));
  }
  const outside = createEvidence(project, project.sources[0].id, 1, 1);
  assert.throws(() => addComparisons(project, [{ kind: "common", text: "범위 밖", question: project.question, basis,
    evidence: [outside, evidence[1]] }]), /기준 안에서/);
  assert.throws(() => addComparisons(project, [{ kind: "common", text: "인용 위조", question: project.question, basis,
    evidence: [{ ...evidence[0], quote: "쓰이지 않은 문장" }, evidence[1]] }]));
});

test("comparison scope enforces per-source lines, total lines, UTF-8 bytes and a saved bounded question", async () => {
  async function withTexts(texts: string[]) {
    const project = updateProject((await importSources(createProject(), texts.map((text, index) => comparisonFile(`${index}.md`, text)))).project, { question: "질문?" });
    return { project, selections: project.sources.map((source, index) => ({ sourceId: source.id, versionId: source.currentVersionId,
      startLine: 1, endLine: texts[index].split("\n").length })) };
  }
  const exact = await withTexts([Array(80).fill("줄").join("\n"), Array(80).fill("줄").join("\n")]);
  assert.equal(buildComparisonBasis(exact.project, exact.selections).length, 2);
  for (const texts of [[Array(81).fill("줄").join("\n"), "줄"], [Array(54).fill("줄").join("\n"), Array(54).fill("줄").join("\n"), Array(53).fill("줄").join("\n")], ["a", "b", "c", "d", "e"]]) {
    const value = await withTexts(texts); assert.throws(() => buildComparisonBasis(value.project, value.selections));
  }
  const bytes = await withTexts(["가".repeat(1333) + "a", "가".repeat(1333) + "a"]);
  const basis = buildComparisonBasis(bytes.project, bytes.selections); assert.equal(basis.length, 2);
  const over = await withTexts(["가".repeat(1333) + "aa", "가".repeat(1333) + "a"]);
  assert.throws(() => buildComparisonBasis(over.project, over.selections), /8,000/);
  for (const question of ["", "q".repeat(241)]) assert.throws(() => addComparison(updateProject(bytes.project, { question }), { kind: "common", text: "비교", evidence: basis }), /240자/);
  assert.throws(() => addComparison(bytes.project, { kind: "common", text: "x".repeat(501), evidence: basis }), /500자/);
});

test("selected source versions cannot be silently reinterpreted after an import", async () => {
  const { project, selections, basis } = await comparisonFixture();
  const changed = (await importSources(project, [comparisonFile("기획.md", "# 새로운 기획\n현재 영상 공개\n새 일정")])).project;
  assert.throws(() => buildComparisonBasis(changed, selections), /버전이 바뀌었습니다/);
  assert.throws(() => validateComparisonBasis(changed, basis), /버전이 바뀌었습니다/);
  assert.throws(() => buildComparisonBasis(setSourceIncluded(project, selections[0].sourceId, false), selections), /제외한 자료/);
});

test("a change in analyzed-but-uncited material stales the entire comparison and preserves the approved snapshot", async () => {
  const { project, basis, evidence } = await comparisonFixture();
  let next = addComparisons(project, [{ kind: "difference", text: "공개 매체가 다르다.", question: project.question, basis, evidence }]);
  next = approveProject(updateComparison(next, next.comparisons![0].id, { review: "confirmed" }));
  const approved = structuredClone(next.approval);
  const changed = (await importSources(next, [comparisonFile("일정.md", "# 일정\n영상 일정을 확정했다.\n내일 시작")])).project;
  assert.equal(changed.comparisons![0].review, "pending");
  assert.equal(comparisonState(changed, changed.comparisons![0]), "stale");
  assert.equal(approvalState(changed), "stale"); assert.deepEqual(changed.approval, approved);
  assert.throws(() => approveProject(changed), /남은 비교/);
  assert.throws(() => updateComparison(changed, changed.comparisons![0].id, { review: "confirmed" }), /버전이 바뀌었습니다/);
});

test("question changes and source exclusion never resurrect an earlier confirmation when reverted", async () => {
  const { project, evidence } = await comparisonFixture();
  let next = addComparison(project, { kind: "open", text: "무엇을 먼저 준비할지 정하지 않았다.", evidence });
  next = updateComparison(next, next.comparisons![0].id, { review: "confirmed" });
  const changedQuestion = updateProject(next, { question: "다른 질문?" });
  assert.equal(changedQuestion.comparisons![0].question, project.question);
  assert.equal(comparisonState(changedQuestion, changedQuestion.comparisons![0]), "stale");
  const restoredQuestion = updateProject(changedQuestion, { question: project.question });
  assert.equal(comparisonState(restoredQuestion, restoredQuestion.comparisons![0]), "pending");
  const excluded = setSourceIncluded(next, evidence[0].sourceId, false);
  assert.equal(comparisonState(excluded, excluded.comparisons![0]), "stale");
  const included = setSourceIncluded(excluded, evidence[0].sourceId, true);
  assert.equal(comparisonState(included, included.comparisons![0]), "pending");
});

test("material edits and confirmation are separate, imported origin remains fixed, and stale comparisons can be dismissed", async () => {
  const { project, basis, evidence } = await comparisonFixture(); const provenance = comparisonOrigin();
  let next = addComparisons(project, [{ kind: "difference", text: "비교 초안", question: project.question, basis, evidence, provenance }]);
  next = updateComparison(next, next.comparisons![0].id, { review: "confirmed" });
  assert.throws(() => updateComparison(next, next.comparisons![0].id, { text: "수정", review: "confirmed" }), /별도로 확인/);
  const edited = updateComparison(next, next.comparisons![0].id, { kind: "open", text: "언제 영상이 필요한가?" });
  assert.equal(edited.comparisons![0].review, "pending"); assert.equal(edited.comparisons![0].provenance?.editedByUser, true);
  assert.equal(next.comparisons![0].provenance?.editedByUser, false); assert.equal(provenance.editedByUser, false);
  assert.deepEqual(edited.comparisons![0].basis, basis); assert.equal(edited.comparisons![0].question, project.question);
  const stale = updateProject(edited, { question: "새 질문?" });
  const dismissed = updateComparison(stale, stale.comparisons![0].id, { review: "dismissed" });
  assert.equal(comparisonState(dismissed, dismissed.comparisons![0]), "dismissed");
});

test("batch validation is all-or-nothing and creates one revision with independent references and origin records", async () => {
  const { project, basis, evidence } = await comparisonFixture(); const provenance = comparisonOrigin();
  const good = { kind: "common" as const, text: "비교 초안", question: project.question, basis, evidence, provenance };
  assert.throws(() => addComparisons(project, [good, { ...good, question: "다른 질문?" }]));
  assert.ok(!project.comparisons);
  assert.throws(() => addComparisons(project, [{ ...good, provenance: { ...provenance, responseHash: "bad" } }]));
  const next = addComparisons(project, [good, { ...good, kind: "open" }]);
  assert.equal(next.revision, project.revision + 1); assert.equal(next.comparisons!.length, 2);
  assert.notStrictEqual(next.comparisons![0].basis[0], next.comparisons![1].basis[0]);
  assert.notStrictEqual(next.comparisons![0].provenance, next.comparisons![1].provenance);
  assert.strictEqual(addComparisons(project, []), project);
});

test("comparison-only approvals snapshot full analysis, actual citations and unverified import origin by value", async () => {
  const { project, basis, evidence } = await comparisonFixture();
  let next = addComparisons(project, [{ kind: "difference", text: "매체에 대한 요구가 다르다.", question: project.question, basis, evidence, provenance: comparisonOrigin() }]);
  next = approveProject(updateComparison(next, next.comparisons![0].id, { review: "confirmed" }));
  assert.equal(next.findings.length, 0); assert.equal(approvalState(next), "current");
  assert.equal(next.approval!.comparisons!.length, 1); assert.equal(next.approval!.comparisons![0].basis.length, 3);
  assert.notStrictEqual(next.comparisons![0].basis[0], next.approval!.comparisons![0].basis[0]);
  assert.notStrictEqual(next.comparisons![0].provenance, next.approval!.comparisons![0].provenance);
  const markdown = exportBrief(next);
  for (const phrase of ["사용자 분류: 이견", "비교한 전체 기준", "실제로 연결한 인용", "일정.md", "외부 실행 출처 미확인", "답변을 가져온 시각", "합의하거나 동의했다는 뜻은 아닙니다"]) assert.ok(markdown.includes(phrase));
  assert.doesNotMatch(markdown, /모델 버전:|생성 시각:/);
  const altered = structuredClone(next); altered.approval!.comparisons![0].text = "변조된 확정본";
  assert.equal(approvalState(altered), "stale");
});

test("mixed findings and comparisons must all be confirmed or dismissed before approval", async () => {
  const { project, evidence } = await comparisonFixture();
  let next = addComparison(project, { kind: "common", text: "비교할 공통점", evidence });
  next = addFinding(next, { kind: "fact", text: "원문에 적힌 내용", evidence: [evidence[0]] });
  next = updateComparison(next, next.comparisons![0].id, { review: "confirmed" });
  assert.throws(() => approveProject(next), /남은 맥락/);
  next = updateFinding(next, next.findings[0].id, { review: "confirmed" });
  next = approveProject(next); assert.equal(approvalState(next), "current");
  const markdown = exportBrief(next); assert.ok(markdown.includes("## 확인한 맥락")); assert.ok(markdown.includes("## 결정 질문에 연결한 자료 비교"));
  assert.ok(isComparisonProvenance(comparisonOrigin()));
  assert.ok(!isComparisonProvenance({ ...comparisonOrigin(), model: "unobserved" }));
});
