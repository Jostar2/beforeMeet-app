// POST /api/parse: DOCX·PDF → 텍스트 변환. 실제 DOCX(zip)·PDF를 만들어 추출까지 확인한다.
// 원문 바이너리가 응답에 남지 않고 추출 텍스트만 오는지, 한도·형식 거부가 서버 문장으로 오는지 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POST } from "@/app/api/parse/route";
import { getAdminToken, getRuntime } from "@/server/runtime";
import { setPlan } from "@/server/settings";
import { ARTIFACT_LIMITS } from "@/server/limits";
import { createMeeting } from "@/server/commands/meeting";
import { update } from "@/server/repo";

// 요금제를 읽으려 런타임을 연다. 임시 데이터 폴더(이 파일은 따로 된 프로세스에서 돈다).
process.env.BM_DATA_DIR = mkdtempSync(join(tmpdir(), "bm-parse-"));
process.env.BM_ADMIN = "0";

// ── fixture 만들기 ────────────────────────────────────────

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 텍스트 한 덩이를 담은 최소 DOCX. 줄바꿈은 문단으로 나눈다. */
async function buildDocx(text: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  const paragraphs = text
    .split("\n")
    .map((line) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`)
    .join("");
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

/**
 * 텍스트 한 줄을 담은 최소 PDF. xref 표의 바이트 위치를 계산해 넣는다.
 * pdf-parse는 xref가 어긋나면 "bad XRef entry"로 실패하므로 오프셋을 직접 만든다.
 */
function buildPdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, (c) => `\\${c}`)}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream, "latin1") + 1} >>\nstream\n${stream}\nendstream`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

/** Buffer도 받는다. File 생성자는 ArrayBuffer 기반 뷰만 받으므로 복사해 넘긴다. */
function fileRequest(name: string, bytes: Uint8Array<ArrayBufferLike>): Request {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const form = new FormData();
  form.append("file", new File([copy], name));
  return new Request("http://x/api/parse", { method: "POST", body: form });
}

interface OkBody { ok: true; text: string; bytes: number }
interface ErrBody { ok: false; error: { code: string; message: string } }

async function post(request: Request, admin = true): Promise<{ status: number; body: Record<string, unknown> }> {
  if (admin) request.headers.set("x-admin-token", getAdminToken());
  const res = await POST(request);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

function assertInvalid(body: Record<string, unknown>, message: RegExp) {
  const err = body as unknown as ErrBody;
  assert.equal(err.ok, false, "ok:false 봉투가 온다");
  assert.equal(err.error.code, "invalid", err.error.message);
  assert.match(err.error.message, message);
}

// ── 거부 경로 ─────────────────────────────────────────────

test("POST /api/parse: 인증 없는 요청은 본문을 읽기 전에 거부한다", async () => {
  const req = fileRequest("memo.docx", Buffer.from("unread"));
  const { status, body } = await post(req, false);
  assert.equal(status, 401);
  assert.equal((body as unknown as ErrBody).error.code, "unauthorized");
  assert.equal(req.bodyUsed, false);
});

test("POST /api/parse: 유효한 개인 링크는 허용하고 회의에서 빠진 참석자는 거부한다", async () => {
  const ctx = getRuntime();
  const meeting = createMeeting(ctx, {
    title: "파일 변환 권한", scheduledAt: null, goal: null, nonGoals: null, successCriteria: null,
    organizer: { name: "가람", roleLabel: "PM" }, participants: [{ name: "나래", roleLabel: "개발" }],
    agenda: [{ question: "무엇을 정할까요?", context: null, ownerIndex: null, reversibility: "unknown" }],
  });
  const participant = meeting.participants[1];
  const bytes = await buildDocx("개인 링크로 올린 문서");
  const allowed = fileRequest("memo.docx", bytes);
  allowed.headers.set("authorization", `Bearer ${participant.token}`);
  const result = await post(allowed, false);
  assert.equal(result.status, 200);
  assert.match((result.body as unknown as OkBody).text, /개인 링크로 올린 문서/);

  update(ctx.db, "participants", { id: participant.participantId }, { removedAt: ctx.now() });
  const removed = fileRequest("memo.docx", bytes);
  removed.headers.set("authorization", `Bearer ${participant.token}`);
  const denied = await post(removed, false);
  assert.equal(denied.status, 401);
  assert.equal(removed.bodyUsed, false);
});

test("POST /api/parse: 관리자라도 다른 출처의 요청은 본문을 읽지 않는다", async () => {
  const req = fileRequest("memo.docx", Buffer.from("unread"));
  req.headers.set("host", "x");
  req.headers.set("origin", "https://another.example");
  const { status, body } = await post(req);
  assert.equal(status, 403);
  assert.equal((body as unknown as ErrBody).error.code, "forbidden");
  assert.equal(req.bodyUsed, false);
});

test("POST /api/parse: Content-Length가 상한을 넘으면 본문을 읽지 않는다", async () => {
  const req = fileRequest("memo.docx", Buffer.from("unread"));
  req.headers.set("content-length", String(21 * 1024 * 1024));
  const { status, body } = await post(req);
  assert.equal(status, 422);
  assertInvalid(body, /요청이 너무 큽니다/);
  assert.equal(req.bodyUsed, false);
});

test("POST /api/parse: Content-Length를 작게 보내도 스트림 상한에서 취소한다", async () => {
  let chunks = 0;
  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunks++;
      controller.enqueue(new Uint8Array(1024 * 1024));
    },
    cancel() { canceled = true; },
  }, { highWaterMark: 0 });
  const req = new Request("http://x/api/parse", {
    method: "POST", body: stream, duplex: "half",
    headers: { "content-type": "multipart/form-data; boundary=review", "content-length": "1" },
  } as RequestInit);
  const { status, body } = await post(req);
  assert.equal(status, 422);
  assertInvalid(body, /요청이 너무 큽니다/);
  assert.equal(canceled, true);
  assert.equal(chunks, 21, "20MB와 multipart 여유분을 넘긴 첫 청크에서 멈춘다");
});

test("POST /api/parse: multipart/form-data가 아니면 invalid", async () => {
  const req = new Request("http://x/api/parse", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const { status, body } = await post(req);
  assert.equal(status, 422);
  assertInvalid(body, /multipart\/form-data/);
});

test("POST /api/parse: file 필드가 없으면 invalid", async () => {
  const form = new FormData();
  form.append("other", "값");
  const req = new Request("http://x/api/parse", { method: "POST", body: form });
  const { status, body } = await post(req);
  assert.equal(status, 422);
  assertInvalid(body, /file 필드/);
});

test("POST /api/parse: 팀 요금제 원본 20MB를 넘는 파일은 invalid", async () => {
  const big = new Uint8Array(20 * 1024 * 1024 + 1);
  const { status, body } = await post(fileRequest("big.docx", big));
  assert.equal(status, 422);
  assertInvalid(body, /20MB를 넘습니다/);
});

test("POST /api/parse: 변환 대상이 아닌 확장자는 invalid", async () => {
  const { status, body } = await post(fileRequest("memo.txt", Buffer.from("안녕")));
  assert.equal(status, 422);
  assertInvalid(body, /DOCX, PDF, AI 대화 내보내기 JSON만/);
});

test("POST /api/parse: 무료 요금제는 DOCX·PDF 변환을 거부한다", async () => {
  setPlan(getRuntime().db, "free");
  try {
    const { status, body } = await post(fileRequest("memo.docx", await buildDocx("문장")));
    assert.equal(status, 422);
    assertInvalid(body, /텍스트 파일.*만 올릴 수 있습니다/);
  } finally {
    setPlan(getRuntime().db, "team");
  }
});

test("POST /api/parse: AI 대화 내보내기 JSON을 대화 텍스트로 바꾸고, 알아보지 못하면 invalid", async () => {
  const claude = [{ name: "결제 논의", chat_messages: [{ sender: "human", text: "재시도는 몇 번?" }, { sender: "assistant", text: "세 번을 권합니다." }] }];
  const { status, body } = await post(fileRequest("conversations.json", Buffer.from(JSON.stringify(claude))));
  assert.equal(status, 200);
  const ok = body as unknown as OkBody;
  assert.match(ok.text, /# 결제 논의/);
  assert.match(ok.text, /human: 재시도는 몇 번\?\n\nassistant: 세 번을 권합니다\./);
  const gpt = [{ title: "t", mapping: { a: { message: { author: { role: "user" }, content: { parts: ["첫 질문"] }, create_time: 1 } }, b: { message: { author: { role: "assistant" }, content: { parts: ["답"] }, create_time: 2 } } } }];
  const r2 = await post(fileRequest("c.json", Buffer.from(JSON.stringify(gpt))));
  assert.match((r2.body as unknown as OkBody).text, /user: 첫 질문\n\nassistant: 답/);
  const plain = await post(fileRequest("pkg.json", Buffer.from(JSON.stringify({ name: "x", version: "1" }))));
  assertInvalid(plain.body, /AI 대화 내보내기 형식/);
});

test("POST /api/parse: 내용이 빈 DOCX는 invalid", async () => {
  const docx = await buildDocx("");
  const { status, body } = await post(fileRequest("empty.docx", docx));
  assert.equal(status, 422);
  assertInvalid(body, /텍스트를 추출하지 못했습니다/);
});

// ── 추출 성공 ─────────────────────────────────────────────

test("POST /api/parse: DOCX에서 텍스트를 뽑고 줄바꿈을 유지한다", async () => {
  const docx = await buildDocx("첫 줄: 결제 실패 처리\n둘째 줄: 재시도 정책");
  const { status, body } = await post(fileRequest("memo.docx", docx));
  assert.equal(status, 200);
  const ok = body as unknown as OkBody;
  assert.equal(ok.ok, true);
  assert.ok(ok.text.includes("첫 줄: 결제 실패 처리"));
  assert.ok(ok.text.includes("둘째 줄: 재시도 정책"));
  assert.ok(ok.text.indexOf("첫 줄") < ok.text.indexOf("둘째 줄"), "문단 순서를 지킨다");
  assert.ok(!ok.text.includes("\r"), "CR은 남기지 않는다 (LF로 정규화)");
  assert.equal(ok.bytes, Buffer.byteLength(ok.text, "utf8"));
});

test("POST /api/parse: PDF에서 텍스트를 뽑는다", async () => {
  const pdf = buildPdf("Hello PDF");
  const { status, body } = await post(fileRequest("doc.pdf", pdf));
  assert.equal(status, 200);
  const ok = body as unknown as OkBody;
  assert.equal(ok.ok, true);
  assert.ok(ok.text.includes("Hello PDF"), `추출된 텍스트: ${JSON.stringify(ok.text)}`);
});

test("POST /api/parse: 원문 바이너리는 응답에 담기지 않는다 (추출 텍스트만)", async () => {
  const docx = await buildDocx("공유되어야 할 문장");
  const { body } = await post(fileRequest("memo.docx", docx));
  const ok = body as unknown as OkBody;
  assert.equal(ok.ok, true);
  // 응답 키는 text·bytes·ok뿐이다. zip 원본(PK 시그니처)이나 base64가 섞이지 않는다.
  assert.deepEqual(Object.keys(body).sort(), ["bytes", "ok", "text"]);
  assert.ok(!ok.text.includes("PK\u0003\u0004"), "zip 헤더가 텍스트에 없다");
  assert.ok(!/[A-Za-z0-9+/]{200,}={0,2}/.test(ok.text), "base64 덩이가 없다");
});

test("POST /api/parse: 긴 텍스트는 작업물 텍스트 한도 직전에서 잘리고 경고가 붙는다", async () => {
  // 줄바꿈이 있는 큰 본문. 잘림은 마지막 완전한 줄에서 끊는다.
  const line = "가".repeat(99); // 297 bytes/줄
  const lines = Array.from({ length: 8000 }, (_, i) => `${i} ${line}`); // ≈2.4MB
  const docx = await buildDocx(lines.join("\n"));
  const { status, body } = await post(fileRequest("long.docx", docx));
  assert.equal(status, 200);
  const ok = body as unknown as OkBody;
  assert.equal(ok.ok, true);
  assert.match(ok.text, /\[자동 잘림: 원본 \d+KB → \d+KB만 가져왔습니다\. 나눠서 올리세요\.\]$/);
  assert.ok(ok.bytes <= ARTIFACT_LIMITS.fileBytes, `잘린 크기: ${ok.bytes}`);
  assert.ok(ok.text.startsWith("0 "), "앞부분은 보존한다");
});

test("POST /api/parse: 손상된 DOCX·PDF(시그니처 불일치·잘린 아카이브)는 500이 아닌 422로 거부한다", async () => {
  const badDocxSig = await post(fileRequest("fake.docx", Buffer.from("not a zip archive")));
  assert.equal(badDocxSig.status, 422);
  assertInvalid(badDocxSig.body, /손상되었거나 지원하지 않는 파일/);

  const validDocx = await buildDocx("정상 문단");
  const truncatedDocx = await post(fileRequest("cut.docx", validDocx.subarray(0, 24)));
  assert.equal(truncatedDocx.status, 422);
  assertInvalid(truncatedDocx.body, /손상되었거나 지원하지 않는 파일/);

  const badPdfSig = await post(fileRequest("fake.pdf", Buffer.from("not a pdf")));
  assert.equal(badPdfSig.status, 422);
  assertInvalid(badPdfSig.body, /손상되었거나 지원하지 않는 파일/);

  const brokenPdf = await post(fileRequest("broken.pdf", Buffer.from("%PDF-1.4\ngarbage-without-xref")));
  assert.equal(brokenPdf.status, 422);
  assertInvalid(brokenPdf.body, /손상되었거나 지원하지 않는 파일/);
});

test("POST /api/parse: DOCX 내부 항목 수(1,000개) 또는 비압축 합계(100MB) 상한을 넘는 ZIP 폭탄은 422로 차단한다", async () => {
  const manyEntriesZip = new JSZip();
  for (let i = 0; i < 1005; i++) {
    manyEntriesZip.file(`part-${i}.xml`, "<x/>");
  }
  const manyBuf = await manyEntriesZip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  const manyRes = await post(fileRequest("many.docx", manyBuf));
  assert.equal(manyRes.status, 422);
  assertInvalid(manyRes.body, /손상되었거나 지원하지 않는 파일/);

  const bombZip = new JSZip();
  const oneMbZeros = Buffer.alloc(1024 * 1024, 0x41);
  for (let i = 0; i < 102; i++) {
    bombZip.file(`chunk-${i}.xml`, oneMbZeros);
  }
  const bombBuf = await bombZip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 } });
  assert.ok(bombBuf.byteLength < 2 * 1024 * 1024, `압축본은 작다: ${bombBuf.byteLength}`);
  const bombRes = await post(fileRequest("bomb.docx", bombBuf));
  assert.equal(bombRes.status, 422);
  assertInvalid(bombRes.body, /손상되었거나 지원하지 않는 파일/);
});

test("POST /api/parse: 깊게 중첩된 JSON에서도 스택 오버플로(500) 없이 422로 안전하게 거부한다", async () => {
  let nested: unknown = "깊은 내용";
  for (let i = 0; i < 400; i++) {
    nested = { content: [nested] };
  }
  const payload = JSON.stringify({ messages: [{ role: "user", content: nested }] });
  const res = await post(fileRequest("deep.json", Buffer.from(payload, "utf8")));
  assert.equal(res.status, 422);
  assertInvalid(res.body, /AI 대화 내보내기 형식/);
});
