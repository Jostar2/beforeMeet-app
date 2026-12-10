// 파일·폴더·ZIP 올리기의 자동 제외와 묶기. 순수 함수 + 브라우저 API(TextDecoder, crypto.subtle)만 쓴다.
// 명세: docs/spec/screens.md "작업물 올리기", architecture.md "제한"
import type { ArtifactKind } from "@/domain/types";
import { UPLOAD_LIMITS } from "@/domain/plan";
import type { PlanView } from "@/domain/view-types";
import { isSensitiveName, scanSensitiveContent } from "@/domain/sensitive";
import { extensionOf, guessKind, isParseFileName } from "./stance";

/** 저장하는 작업물 텍스트 한도(서버 src/server/limits.ts ARTIFACT_LIMITS.fileBytes와 같다). */
export const TEXT_MAX_BYTES = 2 * 1024 * 1024;
/** add-artifacts 한 번에 보낼 양(본문 5 MiB 한도 안). */
export const BATCH_MAX_BYTES = 2.5 * 1024 * 1024;
export const BATCH_MAX_ITEMS = 200;

export const EXCLUDED_DIRS = [".git", "node_modules", "dist", "build", ".next", "out", "coverage", "vendor", "__pycache__", ".venv"] as const;
export const LOCK_FILES = [
  "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "bun.lock", "npm-shrinkwrap.json", "composer.lock", "gemfile.lock",
  "poetry.lock", "pipfile.lock", "cargo.lock", "go.sum", "podfile.lock", "pubspec.lock", "mix.lock", "uv.lock",
] as const;
/** 내용을 읽지 않고 빼는 바이너리·이미지 확장자. 그 밖의 모르는 확장자는 UTF-8로 읽혀야 넣는다. */
export const BINARY_EXTENSIONS = [
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg", ".tif", ".tiff", ".heic", ".avif", ".psd", ".sketch", ".fig",
  ".mp3", ".mp4", ".mov", ".avi", ".wav", ".flac", ".ogg", ".webm", ".m4a",
  ".zip", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".tar", ".jar", ".war",
  ".exe", ".dll", ".so", ".dylib", ".o", ".a", ".class", ".pyc", ".wasm", ".bin", ".dat", ".db", ".sqlite", ".sqlite3",
  ".woff", ".woff2", ".ttf", ".otf", ".eot", ".xls", ".xlsx", ".ppt", ".pptx", ".doc", ".hwp", ".key", ".pages", ".numbers", ".dmg", ".iso", ".map",
] as const;

export type ExcludeReason = string;

const segments = (path: string) => path.split(/[\\/]/).filter(Boolean);

/** 경로만 보고 뺄 이유. 없으면 null(내용을 더 봐야 한다). */
export function pathExcludeReason(path: string, plan: Pick<PlanView, "formats" | "label">): ExcludeReason | null {
  const parts = segments(path);
  const dir = parts.slice(0, -1).find((p) => (EXCLUDED_DIRS as readonly string[]).includes(p.toLowerCase()));
  if (dir) return `제외 폴더(${dir})`;
  const base = (parts[parts.length - 1] ?? "").toLowerCase();
  if ((LOCK_FILES as readonly string[]).includes(base) || base.endsWith(".lock")) return "잠금 파일";
  if (isSensitiveName(path)) return "비밀 정보가 담길 수 있는 이름";
  const ext = extensionOf(base);
  if ((BINARY_EXTENSIONS as readonly string[]).includes(ext)) return "바이너리·이미지 파일";
  if (isParseFileName(base) && !plan.formats.includes("docx")) return `${plan.label} 요금제는 DOCX·PDF를 변환하지 않음`;
  return null;
}

/** UTF-8 텍스트로 읽히면 문자열, 아니면 null(NUL 바이트도 텍스트가 아니다). 앞의 BOM은 뗀다. */
export function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    return text.includes("\u0000") ? null : text;
  } catch {
    return null;
  }
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** 순수 SHA-256(FIPS 180-4). 비보안 문맥(LAN http)에는 crypto.subtle이 없어 그때만 쓴다. */
export function sha256HexFallback(data: Uint8Array): string {
  const length = data.length;
  const padded = new Uint8Array(((length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000), false);
  view.setUint32(padded.length - 4, (length << 3) >>> 0, false);
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return h.map((x) => x.toString(16).padStart(8, "0")).join("");
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (subtle?.digest) {
    try {
      const digest = await subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    } catch { /* 아래 순수 구현으로 */ }
  }
  return sha256HexFallback(bytes);
}

/** 작업물 이름(200자 한도). 길면 앞을 줄여 파일 이름 쪽을 남긴다. */
export function artifactName(path: string): string {
  const clean = segments(path).join("/");
  return clean.length <= 200 ? clean : `…${clean.slice(clean.length - 199)}`;
}

export interface IntakeEntry {
  path: string;
  size: number;
  /** 원본 바이트. DOCX·PDF면 서버 변환에 쓴다. */
  read: () => Promise<Uint8Array>;
}

export interface IntakeItem { key: string; name: string; kind: ArtifactKind; content: string; bytes: number; sha256: string }
export interface IntakeResult { accepted: IntakeItem[]; excluded: { path: string; reason: ExcludeReason }[] }

/** JSON 설정 파일은 그대로 두고, 알려진 대화 내보내기 구조만 변환 경로로 보낸다. */
export function isChatExportJson(raw: string): boolean {
  const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const conversation = (v: unknown) => object(v) && (object(v.mapping) || Array.isArray(v.chat_messages) || Array.isArray(v.messages));
  try {
    const value: unknown = JSON.parse(raw);
    return conversation(value) || (Array.isArray(value) && value.length > 0 && (
      value.some(conversation) || value.every((v) => object(v) && (typeof v.role === "string" || typeof v.sender === "string") && (v.content !== undefined || v.text !== undefined))
    ));
  } catch { return false; }
}

/**
 * 고른 파일들을 거른다. 순서: 개수 한도 → 경로 규칙 → 원본 크기 → 내용(UTF-8·변환) → 텍스트 크기 → 같은 내용 중복.
 * existingSha256은 이미 올린 작업물과 이번에 대기 중인 파일의 sha256(같은 내용은 다시 올리지 않는다).
 */
export async function intake(
  entries: IntakeEntry[],
  plan: Pick<PlanView, "formats" | "label" | "fileMaxBytes">,
  existingSha256: ReadonlySet<string>,
  parse: (entry: IntakeEntry) => Promise<string>,
  options: { maxAccepted?: number } = {},
): Promise<IntakeResult> {
  const accepted: IntakeItem[] = [];
  const excluded: IntakeResult["excluded"] = [];
  const seen = new Map<string, string>();
  let count = 0;
  for (const entry of entries) {
    const reason = pathExcludeReason(entry.path, plan);
    if (reason) { excluded.push({ path: entry.path, reason }); continue; }
    if (count >= UPLOAD_LIMITS.filesPerUpload) {
      excluded.push({ path: entry.path, reason: `한 번에 ${UPLOAD_LIMITS.filesPerUpload.toLocaleString("ko-KR")}개까지` });
      continue;
    }
    // 좁은 진입(새 회의)은 남은 자리만 받는다. 제외·중복 파일은 자리를 쓰지 않는다.
    if (options.maxAccepted !== undefined && accepted.length >= options.maxAccepted) {
      excluded.push({ path: entry.path, reason: "추가할 수 있는 자료 수를 초과했습니다." });
      continue;
    }
    if (entry.size > plan.fileMaxBytes) {
      excluded.push({ path: entry.path, reason: `파일 크기 ${plan.fileMaxBytes / 1024 / 1024}MB 초과` });
      continue;
    }
    let content: string | null;
    let chatConverted = false;
    try {
      content = isParseFileName(entry.path) ? await parse(entry) : decodeUtf8(await entry.read());
      if (content !== null && extensionOf(entry.path) === ".json" && plan.formats.includes("chat-json") && isChatExportJson(content)) {
        content = await parse(entry);
        chatConverted = true;
      }
    } catch (e) {
      excluded.push({ path: entry.path, reason: e instanceof Error ? e.message : "읽지 못함" });
      continue;
    }
    if (content === null) { excluded.push({ path: entry.path, reason: "UTF-8 텍스트가 아님(바이너리)" }); continue; }
    if (!content.trim()) { excluded.push({ path: entry.path, reason: "내용이 비어 있음" }); continue; }
    const sensitiveReason = scanSensitiveContent(content);
    if (sensitiveReason) { excluded.push({ path: entry.path, reason: sensitiveReason }); continue; }
    const bytes = new TextEncoder().encode(content).length;
    if (bytes > TEXT_MAX_BYTES) { excluded.push({ path: entry.path, reason: "텍스트 2MB 초과(나눠서 올리세요)" }); continue; }
    let sha: string;
    try {
      sha = await sha256Hex(content);
    } catch (e) {
      excluded.push({ path: entry.path, reason: e instanceof Error ? e.message : "내용 확인 실패" });
      continue;
    }
    const first = seen.get(sha);
    if (first !== undefined || existingSha256.has(sha)) {
      excluded.push({ path: entry.path, reason: first ? `같은 내용 중복(${first})` : "이미 올린 것과 같은 내용" });
      continue;
    }
    const name = artifactName(isParseFileName(entry.path) ? `${entry.path}.txt` : entry.path);
    seen.set(sha, name);
    count++;
    accepted.push({ key: `${name}:${sha.slice(0, 12)}`, name, kind: chatConverted ? "ai-chat" : guessKind(name), content, bytes, sha256: sha });
  }
  return { accepted, excluded };
}

/** add-artifacts로 보낼 묶음. 한 묶음은 BATCH_MAX_ITEMS개·BATCH_MAX_BYTES 이하(파일 하나가 더 크면 그것만 한 묶음). */
export function batches<T extends { bytes: number }>(items: T[]): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const item of items) {
    if (cur.length > 0 && (cur.length >= BATCH_MAX_ITEMS || size + item.bytes > BATCH_MAX_BYTES)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(item);
    size += item.bytes;
  }
  if (cur.length) out.push(cur);
  return out;
}

