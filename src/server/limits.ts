// 작업물 크기·형식·민감 이름 검사와 AI 호출 한도 상수. 명세: docs/spec/architecture.md "제한"
import { createHash } from "node:crypto";
import { invalid } from "@/domain/errors";
import { isTextFileName } from "@/domain/file";

const MiB = 1024 * 1024;

export const ARTIFACT_LIMITS = {
  fileBytes: 1 * MiB, // 파일당
  totalBytes: 5 * MiB, // 참석자당 합계
  files: 200, // 참석자당 파일 수
} as const;

/** AI 호출 한도(src/ai/jobs.ts의 createRun이 검사). */
export const AI_LIMITS = {
  extractMaxChars: 120_000,
  callsPerParticipantPerHour: 30,
  concurrentPerMeeting: 4,
} as const;

// 이름의 경로 조각 하나라도 맞으면 거부한다. 대소문자 무시.
const SENSITIVE_NAME_PATTERNS: RegExp[] = [
  /^\.env/i, // .env*
  /\.pem$/i, // *.pem
  /^id_rsa/i, // id_rsa*
  /\.key$/i, // *.key
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /\.tfvars$/i, // *.tfvars
  /^secrets/i, // secrets*
  /^credentials/i, // credentials*
];

/** 민감 파일 이름인지. "config/.env.local"처럼 경로가 붙어 와도 조각마다 본다. */
export function isSensitiveName(name: string): boolean {
  return name
    .split(/[\\/]/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
    .some((segment) => SENSITIVE_NAME_PATTERNS.some((pattern) => pattern.test(segment)));
}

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
  const bytes = Buffer.byteLength(input.content, "utf8");
  if (bytes > ARTIFACT_LIMITS.fileBytes) {
    throw invalid("작업물 하나는 1 MiB를 넘을 수 없습니다.");
  }
  if (existing.count + 1 > ARTIFACT_LIMITS.files) {
    throw invalid(`작업물은 한 사람당 ${ARTIFACT_LIMITS.files}개까지 올릴 수 있습니다.`);
  }
  if (existing.totalBytes + bytes > ARTIFACT_LIMITS.totalBytes) {
    throw invalid("한 사람이 올린 작업물 합계는 5 MiB를 넘을 수 없습니다. 쓰지 않는 작업물을 지운 뒤 다시 올리세요.");
  }
  return { bytes, sha256: sha256Hex(input.content), lineCount: splitLines(input.content).length };
}
