// POST /api/parse: DOCX·PDF·AI 대화 내보내기 JSON을 받아 텍스트로 변환한다(team 요금제만).
// 원문은 추출 즉시 반환하고 서버에 저장하지 않는다. 담당: 작업물 올리기(계획서 ③).
// 체험 회의의 링크(Bearer·세션 쿠키)로 보낸 요청은 본문을 읽기 전에 invalid(체험 회의는 자료를 올리지 않는다).
import { adminAccess, assertSameOrigin, handle, ok, optionalActor, requireActor } from "@/server/http";
import { rejectDemoActor } from "@/server/demo/marker";
import { invalid } from "@/domain/errors";
import { getRuntime } from "@/server/runtime";
import { getPlan } from "@/server/settings";
import { ARTIFACT_LIMITS } from "@/server/limits";
import { chatExportToText } from "@/server/chat-export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 추출 텍스트 상한: add-artifact 텍스트 한도보다 잘림 안내 문장 몫만큼 작게. 원본 크기 상한은 요금제 fileMaxBytes. */
const MAX_TEXT_BYTES = ARTIFACT_LIMITS.fileBytes - 4 * 1024;
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

/** Content-Length가 없거나 거짓이어도 multipart 전체를 상한까지만 읽는다. */
async function readForm(request: Request, contentType: string, maxBytes: number): Promise<FormData> {
  const tooLarge = () => invalid("파일 변환 요청이 너무 큽니다. 요금제 파일 크기 한도 안에서 한 파일씩 올려 주세요.");
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge();
  if (!request.body) throw invalid("파일 변환 요청 본문이 비어 있습니다.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return await new Response(bytes, { headers: { "content-type": contentType } }).formData();
  } catch {
    throw invalid("파일 변환 요청 형식이 올바르지 않습니다. 파일을 다시 골라 주세요.");
  }
}

export async function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    const ctx = getRuntime();
    rejectDemoActor(ctx.db, adminAccess(request) ? optionalActor(ctx, request) : requireActor(ctx, request));
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("multipart/form-data")) throw invalid("multipart/form-data 요청이 필요합니다.");

    const plan = getPlan(ctx.db);
    if (!plan.formats.includes("docx")) throw invalid(`${plan.label} 요금제는 텍스트 파일(txt, md 등 UTF-8)만 올릴 수 있습니다. DOCX·PDF·AI 대화 JSON 변환은 팀 요금제에서 됩니다.`);
    const form = await readForm(request, contentType, plan.fileMaxBytes + MULTIPART_OVERHEAD_BYTES);
    const file = form.get("file");
    if (!(file instanceof File)) throw invalid("file 필드가 없습니다.");
    if (file.size > plan.fileMaxBytes) {
      throw invalid(`파일 크기가 ${plan.fileMaxBytes / 1024 / 1024}MB를 넘습니다(${(file.size / 1024 / 1024).toFixed(1)}MB).`);
    }

    const name = file.name.toLowerCase();
    const buf = Buffer.from(await file.arrayBuffer());
    let text: string;

    if (name.endsWith(".docx")) {
      const mammoth = (await import("mammoth")).default;
      const result = await mammoth.extractRawText({ buffer: buf });
      text = result.value;
    } else if (name.endsWith(".pdf")) {
      // unpdf는 서버리스 환경에 맞춰 만든 순수 ESM PDF 추출기다.
      // pdf-parse(index.js가 번들에서 테스트 파일을 읽으려 함)·pdfjs-dist(worker 경로)는
      // Next.js 번들에서 동작하지 않아 교체했다.
      const { extractText } = await import("unpdf");
      const result = await extractText(new Uint8Array(buf), { mergePages: false });
      text = Array.isArray(result.text) ? result.text.join("\n\n") : String(result.text);
    } else if (name.endsWith(".json")) {
      const converted = chatExportToText(buf.toString("utf8"));
      if (converted === null) throw invalid("AI 대화 내보내기 형식(ChatGPT·Claude 내보내기, role·content 목록)이 아닙니다. 일반 JSON은 텍스트 파일로 올리세요.");
      text = converted;
    } else {
      throw invalid("DOCX, PDF, AI 대화 내보내기 JSON만 변환합니다.");
    }

    text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    // PDF 텍스트 추출에서 단어 구분자가 제어 문자(\u0001 등)로 들어오는 경우가 있다.
    // C0 제어 문자(탭·줄바꿈 제외)를 공백으로 바꾼다.
    text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ").replace(/ +/g, " ").trim();
    if (!text) throw invalid("텍스트를 추출하지 못했습니다. 스캔 이미지 PDF이거나 내용이 없는 파일일 수 있습니다.");

    const textBytes = Buffer.byteLength(text, "utf8");
    if (textBytes > MAX_TEXT_BYTES) {
      // 상한 초과 시 바이트 단위로 앞부분만 반환하고 경고 메시지를 붙인다.
      // Buffer.slice은 바이트 단위이지만 UTF-8 경계에서 잘릴 수 있으므로
      // toString으로 올바른 문자열로 복원한다.
      let truncated = Buffer.from(text, "utf8").subarray(0, MAX_TEXT_BYTES).toString("utf8");
      // 불완전한 멀티바이트 문자가 끝에 붙는 경우를 대비해 마지막 완전한 줄까지만 사용한다.
      const lastNewline = truncated.lastIndexOf("\n");
      if (lastNewline > MAX_TEXT_BYTES * 0.8) truncated = truncated.slice(0, lastNewline);
      text = truncated + `\n\n[자동 잘림: 원본 ${(textBytes / 1024).toFixed(0)}KB → ${(Buffer.byteLength(truncated, "utf8") / 1024).toFixed(0)}KB만 가져왔습니다. 나눠서 올리세요.]`;
    }

    return ok({ text, bytes: Buffer.byteLength(text, "utf8") });
  });
}
