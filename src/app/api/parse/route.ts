// POST /api/parse: DOCX·PDF 파일을 받아 텍스트로 변환한다.
// 원문은 추출 즉시 반환하고 서버에 저장하지 않는다. 담당: 작업물 올리기(계획서 ③).
import { handle, ok } from "@/server/http";
import { invalid } from "@/domain/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 파일당 최대 크기: 10 MiB (바이너리 원본 기준). */
const MAX_BYTES = 10 * 1024 * 1024;
/** 추출 텍스트 상한: add-artifact content 한도(1 MiB 텍스트)보다 여유 있게. */
const MAX_TEXT_BYTES = 900 * 1024;

export async function POST(request: Request) {
  return handle(async () => {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("multipart/form-data")) throw invalid("multipart/form-data 요청이 필요합니다.");

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw invalid("file 필드가 없습니다.");
    if (file.size > MAX_BYTES) throw invalid(`파일 크기가 10MB를 넘습니다(${(file.size / 1024 / 1024).toFixed(1)}MB).`);

    const name = file.name.toLowerCase();
    const buf = Buffer.from(await file.arrayBuffer());
    let text: string;

    if (name.endsWith(".docx")) {
      const mammoth = (await import("mammoth")).default;
      const result = await mammoth.extractRawText({ buffer: buf });
      text = result.value;
    } else if (name.endsWith(".pdf")) {
      // pdf-parse는 require 방식만 지원한다.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const pdfParse = require("pdf-parse") as (buf: Buffer) => Promise<{ text: string }>;
      const result = await pdfParse(buf);
      text = result.text;
    } else {
      throw invalid("DOCX 또는 PDF 파일만 지원합니다.");
    }

    text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    if (!text) throw invalid("텍스트를 추출하지 못했습니다. 스캔 이미지 PDF이거나 내용이 없는 파일일 수 있습니다.");

    const textBytes = Buffer.byteLength(text, "utf8");
    if (textBytes > MAX_TEXT_BYTES) {
      // 상한 초과 시 앞부분만 반환하고 경고 메시지를 붙인다.
      let truncated = text.slice(0, MAX_TEXT_BYTES);
      // UTF-8 경계에서 자를 수 있으므로 마지막 완전한 줄까지만 사용한다.
      const lastNewline = truncated.lastIndexOf("\n");
      if (lastNewline > MAX_TEXT_BYTES * 0.8) truncated = truncated.slice(0, lastNewline);
      text = truncated + `\n\n[자동 잘림: 원본 ${(textBytes / 1024).toFixed(0)}KB → ${(Buffer.byteLength(truncated, "utf8") / 1024).toFixed(0)}KB만 가져왔습니다. 나눠서 올리세요.]`;
    }

    return ok({ text, bytes: Buffer.byteLength(text, "utf8") });
  });
}
