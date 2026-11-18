// 안전한 스트리밍 ZIP 해제 유틸(브라우저·노드 겸용, node:* 미사용).
// 헤더의 originalSize 조작이나 고압축 반복 파일(ZIP bomb)이 메모리를 고갈시키지 않도록
// 해제 스트림 청크마다 파일별 상한과 누적 해제 바이트 상한(요금제 파일 한도의 2배 이하, 최대 50MB)을 강제한다.
import { Unzip, UnzipInflate } from "fflate";
import { UPLOAD_LIMITS } from "@/domain/plan";
import type { PlanView } from "@/domain/view-types";
import { pathExcludeReason, type IntakeEntry } from "./intake";

export const HARD_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MiB 절대 상한

export function maxZipUncompressedBytes(plan: Pick<PlanView, "fileMaxBytes">): number {
  return Math.min(HARD_MAX_UNCOMPRESSED_BYTES, plan.fileMaxBytes * 2);
}

export interface ZipExcluded {
  path: string;
  reason: string;
}

export function extractZipBytes(
  data: Uint8Array,
  plan: Pick<PlanView, "formats" | "label" | "fileMaxBytes">,
  excluded: ZipExcluded[],
  options: { maxTotalBytes?: number; maxEntries?: number } = {},
): IntakeEntry[] {
  const maxTotalBytes = options.maxTotalBytes ?? maxZipUncompressedBytes(plan);
  const maxEntries = options.maxEntries ?? UPLOAD_LIMITS.filesPerUpload;

  const entries: IntakeEntry[] = [];
  let totalUncompressed = 0;
  let seenFiles = 0;
  let fatalError: Error | null = null;

  const uz = new Unzip((file) => {
    if (fatalError) return;
    if (file.name.endsWith("/")) return;

    seenFiles++;
    if (seenFiles > maxEntries) {
      fatalError = new Error(`ZIP 안의 파일 수가 한도(${maxEntries.toLocaleString("ko-KR")}개)를 넘어 중단했습니다.`);
      return;
    }

    const byPath = pathExcludeReason(file.name, plan);
    if (byPath) {
      excluded.push({ path: file.name, reason: byPath });
      return;
    }

    const declared = file.originalSize ?? 0;
    if (declared > plan.fileMaxBytes) {
      excluded.push({ path: file.name, reason: `파일 크기 ${Math.round(plan.fileMaxBytes / 1024 / 1024)}MB 초과` });
      return;
    }
    if (totalUncompressed + declared > maxTotalBytes) {
      fatalError = new Error(`ZIP 누적 해제 용량이 상한(${Math.round(maxTotalBytes / 1024 / 1024)}MB)을 넘어 차단했습니다.`);
      return;
    }

    const chunks: Uint8Array[] = [];
    let fileBytes = 0;
    let abortedFile = false;

    file.ondata = (err, chunk, final) => {
      if (fatalError || abortedFile) return;
      if (err) {
        fatalError = new Error("ZIP을 풀지 못했습니다. 손상됐거나 암호가 걸린 파일일 수 있습니다.");
        return;
      }
      fileBytes += chunk.byteLength;
      totalUncompressed += chunk.byteLength;

      if (totalUncompressed > maxTotalBytes) {
        abortedFile = true;
        chunks.length = 0;
        try { file.terminate(); } catch { /* ignore */ }
        fatalError = new Error(`ZIP 누적 해제 용량이 상한(${Math.round(maxTotalBytes / 1024 / 1024)}MB)을 넘어 차단했습니다.`);
        return;
      }
      if (fileBytes > plan.fileMaxBytes) {
        abortedFile = true;
        chunks.length = 0;
        try { file.terminate(); } catch { /* ignore */ }
        excluded.push({ path: file.name, reason: `실제 해제 크기가 ${Math.round(plan.fileMaxBytes / 1024 / 1024)}MB를 초과해 제외했습니다.` });
        return;
      }

      if (chunk.byteLength > 0) chunks.push(chunk);
      if (final) {
        const merged = new Uint8Array(fileBytes);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        chunks.length = 0;
        entries.push({ path: file.name, size: merged.byteLength, read: async () => merged });
      }
    };

    file.start();
  });

  uz.register(UnzipInflate);
  try {
    // 64KiB 단위로 밀어 넣어 폭탄 감지 시 즉시 루프를 멈춘다.
    const STEP = 64 * 1024;
    for (let pos = 0; pos < data.byteLength; pos += STEP) {
      const end = Math.min(pos + STEP, data.byteLength);
      uz.push(data.subarray(pos, end), end === data.byteLength);
      if (fatalError) throw fatalError;
    }
  } catch (e) {
    if (fatalError) throw fatalError;
    throw e instanceof Error && e.message.includes("상한")
      ? e
      : new Error("ZIP을 풀지 못했습니다. 손상됐거나 암호가 걸린 파일일 수 있습니다.");
  }

  if (fatalError) throw fatalError;
  return entries;
}
