import assert from "node:assert/strict";
import test from "node:test";
import { addImportedAnswer, formatReviewPack, parseReviewReply, prepareReviewPack, reviewPackCurrent, validateReviewPack, type ReviewPack } from "../src/core/exchange";
import { importSources } from "../src/core/import";
import { addFinding, approvalState, approveProject, createEvidence, exportBrief, setSourceIncluded, updateFinding, updateProject } from "../src/core/review";
import { addAiDrafts } from "../src/core/ai";
import { isFindingProvenance, isImportedAnswerProvenance } from "../src/core/provenance";
import { fixture, file, responseFor } from "./ai-fixtures";

async function setup() { const { project } = await fixture(); return { project, pack: await prepareReviewPack(project, project.sources[0].id, 2, 4) }; }
const replyFor = (pack: ReviewPack) => ({ contractVersion: 1, requestId: pack.request.requestId, findings: [
  { kind: "fact", text: "원문은 브라우저에 저장한다.", sourceLine: 2 },
  { kind: "question", text: "공유를 언제 시작할까요?", sourceLine: 4 },
] });

test("review pack freezes exactly the selected source and saved question without changing approval", async () => {
  const { project, pack } = await setup();
  assert.deepEqual(await validateReviewPack(pack), pack); assert.equal(project.revision, 2);
  assert.equal(pack.request.text, project.sources[0].versions[0].lines.slice(1, 4).join("\n"));
  const text = formatReviewPack(pack);
  assert.ok(text.includes(pack.request.requestId)); assert.ok(text.includes(project.question));
  assert.ok(text.includes('"line": 4')); assert.ok(!text.includes('"line": 1'));
  assert.ok(!text.includes(project.id)); assert.ok(!text.includes(project.sources[0].path));
  assert.equal(reviewPackCurrent(project, pack), true);
  await assert.rejects(validateReviewPack({ ...pack, selectionHash: "0".repeat(64) }));
  await assert.rejects(validateReviewPack({ ...pack, request: { ...pack.request, text: pack.request.text + "x" } }));
});

test("only one complete JSON object or one whole JSON fence is accepted, with strict request and line references", async () => {
  const { pack } = await setup(); const reply = replyFor(pack); const raw = JSON.stringify(reply);
  assert.deepEqual(await parseReviewReply(pack, raw), reply);
  assert.deepEqual(await parseReviewReply(pack, "```json\r\n" + raw + "\r\n```"), reply);
  for (const bad of ["설명\n" + raw, raw + "\n설명", "```json\n" + raw + "\n```\n```json\n{}\n```", "[" + raw + "]",
    JSON.stringify({ ...reply, requestId: crypto.randomUUID() }), JSON.stringify({ ...reply, model: "claimed" }),
    JSON.stringify({ ...reply, findings: [...reply.findings, { kind: "fact", text: "범위 밖", sourceLine: 1 }] }),
    JSON.stringify({ ...reply, findings: [{ kind: "fact", text: "인용 위조", sourceLine: 2, quote: "fake" }] }),
    " ".repeat(32769) + raw]) await assert.rejects(parseReviewReply(pack, bad));
});

test("imported answers start pending with exact quotes and self-reported origin, never a local model receipt", async () => {
  const { project, pack } = await setup(); const next = await addImportedAnswer(project, pack, JSON.stringify(replyFor(pack)), "  사용 중인 AI  ");
  assert.equal(next.revision, project.revision + 1); assert.equal(project.findings.length, 0);
  assert.equal(next.approval, null); assert.ok(next.findings.every((f) => f.review === "pending"));
  const p = next.findings[0].provenance; assert.ok(isImportedAnswerProvenance(p));
  assert.equal(p.sourceLabel, "사용 중인 AI"); assert.equal(p.provider, "user-exchange"); assert.ok(!("generatedAt" in p)); assert.ok(!("modelDigest" in p));
  assert.equal(next.findings[1].evidence[0].quote, "공유 시점은 아직 미정이다.");
  assert.notStrictEqual(next.findings[0].provenance?.input, next.findings[1].provenance?.input);
});

test("same canonical reply preserves user edits, confirmation, exclusion and the original import time", async () => {
  const { project, pack } = await setup(); const reply = replyFor(pack);
  let next = await addImportedAnswer(project, pack, JSON.stringify(reply), "원래 출처");
  next = updateFinding(next, next.findings[0].id, { text: "사람의 수정" });
  next = updateFinding(next, next.findings[0].id, { review: "confirmed" });
  next = updateFinding(next, next.findings[1].id, { review: "dismissed" });
  const repeated = await addImportedAnswer(next, pack, "```json\n" + JSON.stringify(reply, null, 2) + "\n```", "다른 자기 신고");
  assert.strictEqual(repeated, next);
  assert.equal(next.findings[0].text, "사람의 수정"); assert.equal(next.findings[0].review, "confirmed");
  assert.equal(next.findings[1].review, "dismissed");
  await assert.rejects(addImportedAnswer(next, pack, JSON.stringify({ ...reply, findings: [reply.findings[1]] }), "원래 출처"), /이미 반영/);
});

test("preview is not authority to save after source, inclusion, question or project changes", async () => {
  const { project, pack } = await setup(); const raw = JSON.stringify(replyFor(pack)); await parseReviewReply(pack, raw);
  const changed = (await importSources(project, [file("# 변경\n새 원문\n새 확인\n공유 결정")])).project;
  for (const current of [changed, setSourceIncluded(project, pack.request.sourceId, false), updateProject(project, { question: "다른 질문" }), { ...project, id: crypto.randomUUID() }]) {
    assert.equal(reviewPackCurrent(current, pack), false); await assert.rejects(addImportedAnswer(current, pack, raw, ""));
  }
});

test("invalid source label or any malformed finding rejects the entire batch; empty output is an unapplied no-op", async () => {
  const { project, pack } = await setup(); const reply = replyFor(pack);
  for (const label of ["x".repeat(101), "name\nmade-up receipt", "bad\u0000name"]) await assert.rejects(addImportedAnswer(project, pack, JSON.stringify(reply), label));
  const empty = JSON.stringify({ ...reply, findings: [] });
  assert.deepEqual((await parseReviewReply(pack, empty)).findings, []);
  assert.strictEqual(await addImportedAnswer(project, pack, empty, ""), project);
  assert.strictEqual(await addImportedAnswer(project, pack, empty, ""), project);
  assert.equal(project.findings.length, 0);
});

test("mixed human, local AI and imported origins survive approval/export without inventing observed external execution", async () => {
  const { project, request } = await fixture(); const pack = await prepareReviewPack(project, project.sources[0].id, 2, 4);
  let next = addFinding(project, { kind: "fact", text: "사람의 메모", evidence: [createEvidence(project, request.sourceId, 2, 2)] });
  next = await addAiDrafts(next, request, await responseFor(request));
  next = await addImportedAnswer(next, pack, JSON.stringify(replyFor(pack)), "사용자 입력 모델");
  for (const f of next.findings) next = updateFinding(next, f.id, { review: "confirmed" });
  next = approveProject(next); assert.equal(approvalState(next), "current");
  const markdown = exportBrief(next);
  assert.match(markdown, /초안 출처: 직접 작성/); assert.match(markdown, /초안 출처: 로컬 AI/);
  assert.match(markdown, /AI 답변 가져오기 · 외부 실행 출처 미확인/); assert.match(markdown, /답변을 가져온 시각/);
  assert.match(markdown, /검토팩에 담은 범위: 2–4줄/); assert.match(markdown, /사용자가 입력한 서비스·모델: 사용자 입력 모델 \(앱에서 확인하지 않음\)/);
  const index = next.findings.findIndex((f) => f.provenance?.provider === "user-exchange");
  assert.notStrictEqual(next.findings[index].provenance?.input, next.approval!.findings[index].provenance?.input);
  const edited = updateFinding(next, next.findings[index].id, { text: "사람의 재편집" });
  assert.equal(edited.findings[index].review, "pending"); assert.equal(edited.findings[index].provenance?.editedByUser, true);
  assert.equal(approvalState(edited), "stale"); assert.equal(next.approval!.findings[index].provenance?.editedByUser, false);
  const p = next.findings[index].provenance; assert.ok(isFindingProvenance(p)); assert.ok(!isFindingProvenance({ ...p, generatedAt: new Date().toISOString() }));
});


test("async pack validation detaches metadata and source input before yielding", async () => {
  const { pack } = await setup(); const expected = structuredClone(pack);
  const validating = validateReviewPack(pack);
  pack.createdAt = "invalid"; pack.requestHash = "0".repeat(64);
  pack.request.text = "mutated"; pack.request.question = "mutated";
  const validated = await validating;
  assert.deepEqual(validated, expected);
  assert.deepEqual(await validateReviewPack(validated), expected);
});
