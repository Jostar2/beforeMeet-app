// 작업물 크기·형식·민감 이름 검사와 AI 호출 한도 상수. 명세: docs/spec/architecture.md "제한"
import { createHash } from "node:crypto";
import { invalid } from "@/domain/errors";

const MiB = 1024 * 1024;

/**
 * 저장하는 작업물 텍스트 한도(요금제와 무관). 원본 파일 크기·형식은 요금제(src/domain/plan.ts)가 정하고,
 * 여기서는 변환 뒤 저장할 텍스트를 잰다. 파일 수는 폴더 올리기 한 번의 한도(2,000개)에 맞췄다.
 * 실제로 AI에 보낼 수 있는 양은 회의당 처리량 한도가 막는다.
 */
export const ARTIFACT_LIMITS = {
  fileBytes: 2 * MiB, // 파일당 텍스트
  totalBytes: 10 * MiB, // 참석자당 합계
  files: 2_000, // 참석자당 파일 수
} as const;

const mib = (n: number) => `${n / MiB} MiB`;

/** AI 호출 한도(src/ai/jobs.ts의 createRun, 회의 초안은 src/server/meeting-draft.ts가 검사). */
export const AI_LIMITS = {
  extractMaxChars: 120_000,
  callsPerParticipantPerHour: 30,
  concurrentPerMeeting: 4,
  /** 서버 전체 동시 실행(체험이 아닌 회의의 queued/running 실행 + 진행 중인 회의 초안). 체험 회의의 재생은 세지 않는다. */
  concurrentPerServer: 6,
  /**
   * 동시 실행·중복 실행으로 세는 queued/running 행의 최대 나이. 실행 하나는 형식 재시도까지 길어야 2 × 호출 제한 9분이라
   * 이보다 오래 남은 행은 끝나지 못한 행으로 보고 세지 않는다(실패 기록이 안 된 행이 자리를 영구히 차지하지 않게).
   */
  activeRunMaxAgeMs: 20 * 60 * 1000,
} as const;

export { isSensitiveName, scanSensitiveContent } from "@/domain/sensitive";
import { isSensitiveName, scanSensitiveContent } from "@/domain/sensitive";
import { isTextFileName } from "@/domain/file";

/**
 * 줄 나누기 규칙. \r\n과 \n을 줄바꿈으로 보고, 끝이 줄바꿈이면 마지막 빈 줄은 세지 않는다.
 * "a\nb" → 2줄, "a\nb\n" → 2줄, "a\n\n" → 2줄(빈 줄 1개 포함).
 * 줄 번호(1부터)는 이 배열의 index + 1이다.
 */
export function splitLines(content: string): string[] {
  const lines = content.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export interface ExistingArtifacts {
  count: number;
  totalBytes: number;
}

/**
 * 작업물 하나를 올리기 전에 검사한다. 통과하면 저장할 파생 값을 돌려준다.
 * existing은 같은 참석자가 이미 올린 작업물의 수와 바이트 합계.
 */
export function checkArtifact(
  input: { name: string; content: string },
  existing: ExistingArtifacts,
): { bytes: number; sha256: string; lineCount: number } {
  // 민감 이름을 먼저 본다. .env.local처럼 확장자 판정에서 먼저 걸리는 이름이 더 구체적인 사유로 거부되도록.
  if (isSensitiveName(input.name)) {
    throw invalid("비밀 정보가 담길 수 있는 파일 이름(.env, *.pem, id_rsa, *.key, .npmrc, .netrc, *.tfvars, secrets, credentials)은 올릴 수 없습니다.");
  }
  // 확장자 검사는 /api/participant/stance와 /api/command 두 경로를 동시에 막는다.
  if (!isTextFileName(input.name)) {
    throw invalid("텍스트 파일만 올릴 수 있습니다(.md .txt .json .ts 등). PDF·이미지·압축 파일은 지원하지 않습니다.");
  }
  if (!input.content.isWellFormed()) {
    throw invalid("UTF-8 텍스트가 아닌 내용이 있습니다. 텍스트 파일만 올릴 수 있습니다.");
  }
  if (input.content.includes("\u0000")) {
    throw invalid("NUL 바이트가 들어 있어 텍스트 파일로 볼 수 없습니다. 텍스트 파일만 올릴 수 있습니다.");
  }
  const sensitiveReason = scanSensitiveContent(input.content);
  if (sensitiveReason) {
    throw invalid(sensitiveReason);
  }
  const bytes = Buffer.byteLength(input.content, "utf8");
  if (bytes > ARTIFACT_LIMITS.fileBytes) {
    throw invalid(`작업물 하나(텍스트)는 ${mib(ARTIFACT_LIMITS.fileBytes)}를 넘을 수 없습니다. 나눠서 올리세요.`);
  }
  if (existing.count + 1 > ARTIFACT_LIMITS.files) {
    throw invalid(`작업물은 한 사람당 ${ARTIFACT_LIMITS.files.toLocaleString("en-US")}개까지 올릴 수 있습니다.`);
  }
  if (existing.totalBytes + bytes > ARTIFACT_LIMITS.totalBytes) {
    throw invalid(`한 사람이 올린 작업물 합계는 ${mib(ARTIFACT_LIMITS.totalBytes)}를 넘을 수 없습니다. 쓰지 않는 작업물을 지운 뒤 다시 올리세요.`);
  }
  return { bytes, sha256: sha256Hex(input.content), lineCount: splitLines(input.content).length };
}
