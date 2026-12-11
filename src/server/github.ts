// GitHub 저장소 연동 서비스: 설정 암호화 저장, 폴더·파일 가져오기, 승인된 결정 PR 생성.
// 보안 규칙: PAT는 settings 테이블(github_config)에 AES-256-GCM 암호화 저장하고, 로그·응답·오류 문장에 절대 남기지 않는다.
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { DomainError, invalid } from "@/domain/errors";
import { isSensitiveName, scanSensitiveContent } from "@/domain/sensitive";
import type { ArtifactKind } from "@/domain/types";
import { getSetting, setSetting } from "./repo";
import { decryptSlackField, encryptSlackField } from "./slack";

const GITHUB_SETTINGS_KEY = "github_config";
const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const GITHUB_USER_AGENT = "beforeMeet-app";
const GITHUB_FETCH_TIMEOUT_MS = 12_000;

const MAX_IMPORT_FILES = 15;
const MAX_IMPORT_SUBDIRS = 8;
const MAX_FILE_BYTES = 120 * 1024;
const MAX_TOTAL_BYTES = 500 * 1024;
const WEB_PR_MAX_CONTENT_CHARS = 4_500;

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const TOKEN_PATTERN_RE = /\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{20,})\b/g;

const EXCLUDED_DIRS = new Set([
  ".git", "node_modules", "dist", "build", ".next", "out", "coverage", "vendor", "__pycache__", ".venv", ".idea", ".vscode",
]);
const LOCK_FILES = new Set([
  "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "bun.lock", "npm-shrinkwrap.json", "composer.lock",
  "gemfile.lock", "poetry.lock", "pipfile.lock", "cargo.lock", "go.sum", "podfile.lock", "pubspec.lock", "mix.lock", "uv.lock",
]);
const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg", ".tif", ".tiff", ".heic", ".avif", ".psd", ".sketch", ".fig",
  ".mp3", ".mp4", ".mov", ".avi", ".wav", ".flac", ".ogg", ".webm", ".m4a",
  ".zip", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".tar", ".jar", ".war",
  ".exe", ".dll", ".so", ".dylib", ".o", ".a", ".class", ".pyc", ".wasm", ".bin", ".dat", ".db", ".sqlite", ".sqlite3",
  ".woff", ".woff2", ".ttf", ".otf", ".eot", ".pdf", ".xls", ".xlsx", ".ppt", ".pptx", ".doc", ".docx", ".hwp",
  ".key", ".pages", ".numbers", ".dmg", ".iso", ".map",
]);
const CONFIG_EXTENSIONS = new Set([
  ".json", ".jsonc", ".yaml", ".yml", ".toml", ".ini", ".conf", ".cfg", ".xml", ".properties", ".editorconfig",
]);
const CONFIG_BASENAMES = new Set([
  "dockerfile", "makefile", "justfile", "procfile", ".gitignore", ".gitattributes", ".prettierrc", ".eslintrc", ".browserslistrc",
]);
const CODE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs", ".java", ".kt", ".kts",
  ".c", ".cc", ".cpp", ".cxx", ".h", ".hpp", ".cs", ".rb", ".php", ".swift", ".scala", ".sh", ".bash", ".zsh",
  ".sql", ".css", ".scss", ".sass", ".less", ".html", ".htm", ".vue", ".svelte", ".graphql", ".gql", ".prisma", ".proto",
]);
const AI_CHAT_NAME_RE = /(chat|conversation|transcript|claude|chatgpt|gpt|gemini|prompt)/i;

export interface GithubConfigView {
  configured: boolean;
  via: "settings" | "env" | null;
  defaultRepo: string | null;
}

interface StoredGithubConfig {
  tokenEnc?: unknown;
  defaultRepo?: unknown;
}

/** 오류·응답 문자열에서 GitHub 토큰 흔적을 모두 치환한다. */
function redactToken(text: string, token?: string | null): string {
  let out = text.replace(TOKEN_PATTERN_RE, "***");
  const trimmed = token?.trim();
  if (trimmed && trimmed.length >= 6) {
    out = out.split(trimmed).join("***");
  }
  return out;
}

/** owner/repo, https://github.com/owner/repo(.git|/tree/...), git@github.com:owner/repo.git 를 정규화한다. */
export function parseGithubRepo(raw: string): { owner: string; repo: string; fullName: string } | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300 || CONTROL_CHAR_RE.test(trimmed)) return null;

  let owner = "";
  let repo = "";

  const sshMatch = /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (sshMatch) {
    owner = sshMatch[1];
    repo = sshMatch[2];
  } else if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase();
    if (host !== "github.com" && host !== "www.github.com") return null;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, "");
  } else {
    const cleaned = trimmed.replace(/^(?:www\.)?github\.com\//i, "").replace(/^\/+|\/+$/g, "");
    const parts = cleaned.split("/");
    if (parts.length !== 2) return null;
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, "");
  }

  if (!OWNER_RE.test(owner)) return null;
  if (!REPO_RE.test(repo) || repo === "." || repo === "..") return null;
  return { owner, repo, fullName: `${owner}/${repo}` };
}

/** 저장소 내 상대 경로 검증. 절대 경로·상위 이동(..)·역슬래시·제어문자를 거부한다. */
function normalizeSafeRelPath(raw: string | null | undefined, opts: { allowEmpty: boolean; label: string }): string {
  const value = (raw ?? "").trim();
  if (!value) {
    if (opts.allowEmpty) return "";
    throw invalid(`${opts.label}을(를) 입력하세요.`);
  }
  if (value.length > 400 || CONTROL_CHAR_RE.test(value) || value.includes("\\") || value.includes("://")) {
    throw invalid(`${opts.label}에 허용되지 않은 문자가 들어 있습니다.`);
  }
  if (value.startsWith("/")) {
    throw invalid(`${opts.label}은(는) 저장소 기준 상대 경로여야 합니다(맨 앞 '/' 제외).`);
  }
  const stripped = value.replace(/\/+$/, "");
  if (!stripped) {
    if (opts.allowEmpty) return "";
    throw invalid(`${opts.label}을(를) 입력하세요.`);
  }
  const segments = stripped.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw invalid(`${opts.label}에 상위 경로(..)나 빈 경로 조각을 쓸 수 없습니다.`);
    }
  }
  return segments.join("/");
}

function normalizeBranch(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  if (
    value.length > 120
    || CONTROL_CHAR_RE.test(value)
    || /\s/.test(value)
    || value.startsWith("/")
    || value.endsWith("/")
    || value.endsWith(".lock")
    || value.includes("..")
    || value.includes("@{")
    || /[~^:?*\[\\]/.test(value)
  ) {
    throw invalid("브랜치 이름 형식이 올바르지 않습니다.");
  }
  return value;
}

function encodePathSegments(relPath: string): string {
  return relPath
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function readStoredRaw(db: DatabaseSync): StoredGithubConfig {
  const raw = getSetting(db, GITHUB_SETTINGS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as StoredGithubConfig;
    }
  } catch { /* ignore */ }
  return {};
}

function envGithubToken(): string | null {
  const t = process.env.GITHUB_TOKEN?.trim();
  return t ? t : null;
}

export function resolveGithubToken(db: DatabaseSync, secret?: Buffer): string | null {
  const stored = readStoredRaw(db);
  const decrypted = decryptSlackField(stored.tokenEnc, secret)?.trim();
  if (decrypted) return decrypted;
  return envGithubToken();
}

export function getGithubConfig(db: DatabaseSync, secret?: Buffer): GithubConfigView {
  const stored = readStoredRaw(db);
  const hasSettingsToken = Boolean(decryptSlackField(stored.tokenEnc, secret)?.trim());
  const via: "settings" | "env" | null = hasSettingsToken ? "settings" : envGithubToken() ? "env" : null;
  const parsedRepo = typeof stored.defaultRepo === "string" ? parseGithubRepo(stored.defaultRepo) : null;
  return {
    configured: via !== null,
    via,
    defaultRepo: parsedRepo?.fullName ?? null,
  };
}

export function saveGithubSettings(
  db: DatabaseSync,
  secret: Buffer,
  patch: { token?: string | null; defaultRepo?: string | null },
): GithubConfigView {
  const prev = readStoredRaw(db);

  let nextTokenEnc: string | null = typeof prev.tokenEnc === "string" && prev.tokenEnc ? prev.tokenEnc : null;
  if ("token" in patch) {
    const rawToken = patch.token;
    if (rawToken === null || rawToken === undefined || rawToken.trim() === "") {
      nextTokenEnc = null;
    } else {
      const trimmed = rawToken.trim();
      if (trimmed.length < 10 || trimmed.length > 400 || /\s/.test(trimmed) || CONTROL_CHAR_RE.test(trimmed)) {
        throw invalid("GitHub 토큰 형식이 올바르지 않습니다. 공백 없이 Personal Access Token을 입력하세요.");
      }
      nextTokenEnc = encryptSlackField(trimmed, secret);
    }
  }

  let nextDefaultRepo: string | null = typeof prev.defaultRepo === "string"
    ? (parseGithubRepo(prev.defaultRepo)?.fullName ?? null)
    : null;
  if ("defaultRepo" in patch) {
    const rawRepo = patch.defaultRepo;
    if (rawRepo === null || rawRepo === undefined || rawRepo.trim() === "") {
      nextDefaultRepo = null;
    } else {
      const parsed = parseGithubRepo(rawRepo);
      if (!parsed) {
        throw invalid("기본 GitHub 저장소 형식이 올바르지 않습니다. owner/repo 또는 https://github.com/owner/repo 형식으로 입력하세요.");
      }
      nextDefaultRepo = parsed.fullName;
    }
  }

  setSetting(db, GITHUB_SETTINGS_KEY, JSON.stringify({
    tokenEnc: nextTokenEnc,
    defaultRepo: nextDefaultRepo,
  }));

  return getGithubConfig(db, secret);
}

function githubHeaders(token?: string | null, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": GITHUB_USER_AGENT,
    ...extra,
  };
  const trimmed = token?.trim();
  if (trimmed) headers.Authorization = `Bearer ${trimmed}`;
  return headers;
}

async function readGithubErrorMessage(res: Response, token?: string | null): Promise<string> {
  try {
    const json = await res.json() as { message?: unknown };
    if (typeof json.message === "string" && json.message.trim()) {
      return redactToken(json.message.trim().slice(0, 180), token);
    }
  } catch { /* ignore */ }
  return "";
}

function mapGithubHttpError(
  status: number,
  apiMessage: string,
  rateRemaining: string | null,
  token: string | null | undefined,
  context: "auth" | "read" | "write",
): DomainError {
  const safeMsg = redactToken(apiMessage, token);
  if (status === 401) {
    return new DomainError("unauthorized", "GitHub 토큰 인증에 실패했습니다. 설정에서 토큰이 만료되거나 잘못되지 않았는지 확인하세요.");
  }
  if (status === 403) {
    if (rateRemaining === "0" || /rate limit/i.test(safeMsg)) {
      return new DomainError("rate_limited", "GitHub API 호출 한도에 도달했습니다. 잠시 후 다시 시도하거나 설정에 GitHub 토큰을 등록하세요.");
    }
    return new DomainError(
      "forbidden",
      context === "write"
        ? "GitHub 저장소에 브랜치·파일·PR을 만들 권한이 없습니다. 토큰에 Contents(Read and write)와 Pull requests(Read and write) 권한을 부여하세요."
        : "GitHub 저장소에 접근할 권한이 없습니다. 토큰 권한을 확인하세요.",
    );
  }
  if (status === 404) {
    return new DomainError(
      "not_found",
      context === "write"
        ? "GitHub 저장소 또는 기준 브랜치를 찾을 수 없습니다. 저장소 이름·브랜치와 토큰 권한을 확인하세요."
        : "GitHub 저장소, 브랜치 또는 경로를 찾을 수 없습니다. 비공개 저장소라면 설정에 GitHub 토큰을 등록하세요.",
    );
  }
  if (status === 409) {
    return new DomainError("conflict", "GitHub 저장소 상태가 충돌했습니다. 잠시 후 다시 시도하세요.");
  }
  if (status === 422) {
    const suffix = safeMsg ? ` (${safeMsg})` : "";
    return invalid(`GitHub 요청이 거부되었습니다. 브랜치·경로·PR 입력값을 확인하세요.${suffix}`);
  }
  return new DomainError("ai_failed", `GitHub API 요청이 실패했습니다(HTTP ${status}). 잠시 후 다시 시도하세요.`);
}

async function githubRequest(
  path: string,
  init: { method?: string; token?: string | null; body?: unknown; context: "auth" | "read" | "write"; signal?: AbortSignal },
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: number; json: unknown; rateRemaining: string | null }> {
  const url = `${GITHUB_API_BASE}${path}`;
  const timeoutSignal = AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS);
  const signal = init.signal ? AbortSignal.any([timeoutSignal, init.signal]) : timeoutSignal;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: init.method ?? "GET",
      headers: githubHeaders(
        init.token,
        init.body !== undefined ? { "Content-Type": "application/json; charset=utf-8" } : {},
      ),
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal,
    });
  } catch (err) {
    if (init.signal?.aborted) {
      throw new DomainError("invalid", "요청이 취소되었습니다.");
    }
    const isTimeout = timeoutSignal.aborted || (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError"));
    throw new DomainError(
      "ai_failed",
      isTimeout
        ? "GitHub 응답 시간이 초과되었습니다. 잠시 후 다시 시도하세요."
        : "GitHub 서버에 연결하지 못했습니다. 네트워크 상태를 확인하세요.",
    );
  }

  const rateRemaining = res.headers.get("x-ratelimit-remaining");
  if (!res.ok) {
    const apiMessage = await readGithubErrorMessage(res, init.token);
    throw mapGithubHttpError(res.status, apiMessage, rateRemaining, init.token, init.context);
  }

  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    throw new DomainError("ai_failed", "GitHub 응답을 해석하지 못했습니다.");
  }
  return { status: res.status, json, rateRemaining };
}

export async function testGithubToken(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; login?: string; error?: string }> {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length < 10 || /\s/.test(trimmed) || CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, error: "올바른 GitHub 토큰을 입력하세요." };
  }
  try {
    const { json } = await githubRequest("/user", { token: trimmed, context: "auth" }, fetchImpl);
    const login = typeof (json as { login?: unknown })?.login === "string"
      ? (json as { login: string }).login
      : undefined;
    return { ok: true, login };
  } catch (err) {
    const msg = err instanceof DomainError
      ? redactToken(err.message, trimmed)
      : "GitHub 토큰 연결 시험 중 오류가 났습니다.";
    return { ok: false, error: msg };
  }
}

function extensionOf(name: string): string {
  const base = name.split("/").pop()?.toLowerCase() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot) : "";
}

function excludeReasonForPath(relPath: string): string | null {
  const parts = relPath.split("/").filter(Boolean);
  const badDir = parts.slice(0, -1).find((p) => EXCLUDED_DIRS.has(p.toLowerCase()));
  if (badDir) return `제외 폴더(${badDir})`;
  const base = (parts[parts.length - 1] ?? "").toLowerCase();
  if (LOCK_FILES.has(base) || base.endsWith(".lock")) return "잠금 파일";
  if (isSensitiveName(relPath)) return "비밀 정보가 담길 수 있는 파일 이름";
  const ext = extensionOf(base);
  if (BINARY_EXTENSIONS.has(ext)) return "바이너리·이미지 파일";
  return null;
}

function guessArtifactKind(relPath: string): ArtifactKind {
  const base = (relPath.split("/").pop() ?? "").toLowerCase();
  const ext = extensionOf(base);
  if (AI_CHAT_NAME_RE.test(base) && (ext === ".md" || ext === ".txt" || ext === ".json" || ext === "")) {
    return "ai-chat";
  }
  if (CONFIG_BASENAMES.has(base) || CONFIG_EXTENSIONS.has(ext)) {
    return "config";
  }
  if (CODE_EXTENSIONS.has(ext)) {
    return "code";
  }
  return "doc";
}

function decodeUtf8Strict(buf: Buffer): string | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(buf);
    return text.includes("\u0000") ? null : text;
  } catch {
    return null;
  }
}

interface GithubContentEntry {
  type?: unknown;
  name?: unknown;
  path?: unknown;
  size?: unknown;
  encoding?: unknown;
  content?: unknown;
}

function asContentEntry(value: unknown): GithubContentEntry | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as GithubContentEntry)
    : null;
}

export async function fetchGithubFolderFiles(
  opts: { repo: string; path?: string; branch?: string; token?: string | null; signal?: AbortSignal },
  fetchImpl: typeof fetch = fetch,
): Promise<{
  repo: string;
  branch: string;
  files: { name: string; content: string; kind: ArtifactKind }[];
  excluded: { path: string; reason: string }[];
}> {
  const parsed = parseGithubRepo(opts.repo);
  if (!parsed) {
    throw invalid("GitHub 저장소 형식이 올바르지 않습니다. owner/repo 또는 https://github.com/owner/repo 형식으로 입력하세요.");
  }
  const relPath = normalizeSafeRelPath(opts.path, { allowEmpty: true, label: "저장소 경로" });
  let branch = normalizeBranch(opts.branch);
  const token = opts.token?.trim() || null;

  if (!branch) {
    const { json: repoInfo } = await githubRequest(
      `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
      { token, context: "read", signal: opts.signal },
      fetchImpl,
    );
    const def = (repoInfo as { default_branch?: unknown })?.default_branch;
    branch = typeof def === "string" && def.trim() ? def.trim() : "main";
  }

  const contentsPath = relPath
    ? `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/contents/${encodePathSegments(relPath)}?ref=${encodeURIComponent(branch)}`
    : `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/contents?ref=${encodeURIComponent(branch)}`;

  const { json: rootData } = await githubRequest(contentsPath, { token, context: "read", signal: opts.signal }, fetchImpl);

  const files: { name: string; content: string; kind: ArtifactKind }[] = [];
  const excluded: { path: string; reason: string }[] = [];
  let totalBytes = 0;

  const inspectFile = async (entry: GithubContentEntry) => {
    const entryPath = typeof entry.path === "string" ? entry.path : typeof entry.name === "string" ? entry.name : "";
    if (!entryPath) return;

    const pathReason = excludeReasonForPath(entryPath);
    if (pathReason) {
      excluded.push({ path: entryPath, reason: pathReason });
      return;
    }

    const declaredSize = typeof entry.size === "number" ? entry.size : 0;
    if (declaredSize > MAX_FILE_BYTES) {
      excluded.push({ path: entryPath, reason: "파일 크기 120KB 초과" });
      return;
    }
    if (files.length >= MAX_IMPORT_FILES) {
      excluded.push({ path: entryPath, reason: `최대 ${MAX_IMPORT_FILES}개 파일 한도 초과` });
      return;
    }
    if (totalBytes + declaredSize > MAX_TOTAL_BYTES) {
      excluded.push({ path: entryPath, reason: "누적 가져오기 용량(500KB) 초과" });
      return;
    }

    let encodedContent = typeof entry.content === "string" && entry.encoding === "base64" ? entry.content : null;
    if (encodedContent === null) {
      const fileApiPath = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/contents/${encodePathSegments(entryPath)}?ref=${encodeURIComponent(branch!)}`;
      const { json: detail } = await githubRequest(fileApiPath, { token, context: "read", signal: opts.signal }, fetchImpl);
      const detailEntry = asContentEntry(detail);
      if (!detailEntry || detailEntry.type !== "file" || typeof detailEntry.content !== "string" || detailEntry.encoding !== "base64") {
        excluded.push({ path: entryPath, reason: "텍스트 파일 내용을 읽을 수 없음" });
        return;
      }
      encodedContent = detailEntry.content;
    }

    const rawBytes = Buffer.from(encodedContent.replace(/\s+/g, ""), "base64");
    if (rawBytes.byteLength > MAX_FILE_BYTES) {
      excluded.push({ path: entryPath, reason: "파일 크기 120KB 초과" });
      return;
    }
    if (totalBytes + rawBytes.byteLength > MAX_TOTAL_BYTES) {
      excluded.push({ path: entryPath, reason: "누적 가져오기 용량(500KB) 초과" });
      return;
    }

    const text = decodeUtf8Strict(rawBytes);
    if (text === null) {
      excluded.push({ path: entryPath, reason: "UTF-8 텍스트가 아닌 바이너리 파일" });
      return;
    }

    const sensitiveReason = scanSensitiveContent(text);
    if (sensitiveReason) {
      excluded.push({ path: entryPath, reason: "민감정보(키·개인식별정보)가 포함되어 자동 제외" });
      return;
    }

    totalBytes += rawBytes.byteLength;
    files.push({
      name: entryPath,
      content: text,
      kind: guessArtifactKind(entryPath),
    });
  };

  if (Array.isArray(rootData)) {
    const entries = rootData.map(asContentEntry).filter((e): e is GithubContentEntry => e !== null);
    const rootFiles = entries.filter((e) => e.type === "file");
    const subDirs = entries.filter((e) => e.type === "dir");

    for (const fileEntry of rootFiles) {
      await inspectFile(fileEntry);
    }

    let inspectedSubDirs = 0;
    for (const dirEntry of subDirs) {
      const dirPath = typeof dirEntry.path === "string" ? dirEntry.path : "";
      const dirName = typeof dirEntry.name === "string" ? dirEntry.name : "";
      if (!dirPath) continue;
      if (EXCLUDED_DIRS.has(dirName.toLowerCase()) || isSensitiveName(dirPath)) {
        excluded.push({ path: dirPath, reason: `제외 폴더(${dirName || dirPath})` });
        continue;
      }
      if (files.length >= MAX_IMPORT_FILES || totalBytes >= MAX_TOTAL_BYTES) break;
      if (inspectedSubDirs >= MAX_IMPORT_SUBDIRS) break;
      inspectedSubDirs += 1;

      const subApiPath = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/contents/${encodePathSegments(dirPath)}?ref=${encodeURIComponent(branch)}`;
      const { json: subData } = await githubRequest(subApiPath, { token, context: "read", signal: opts.signal }, fetchImpl);
      if (!Array.isArray(subData)) continue;
      for (const child of subData.map(asContentEntry).filter((e): e is GithubContentEntry => e !== null)) {
        if (child.type === "file") {
          await inspectFile(child);
        }
      }
    }
  } else {
    const single = asContentEntry(rootData);
    if (!single || single.type !== "file") {
      throw invalid("지정한 경로는 파일이나 폴더가 아닙니다.");
    }
    await inspectFile(single);
  }

  return {
    repo: parsed.fullName,
    branch,
    files,
    excluded,
  };
}

const ACTION_STATUS_KO: Record<string, string> = {
  proposed: "제안됨",
  accepted: "수락됨",
  reflected: "반영함",
};

const singleLine = (text: string): string => text.replace(/[\r\n]+/g, " ").trim();

/** 승인된 결정·후속 작업만으로 결정 기록(ADR) 마크다운을 조립한다. 비공개 원문·후보는 포함하지 않는다. */
export function buildDecisionPrMarkdown(input: {
  code: string;
  meetingTitle: string;
  agendaQuestion: string;
  statement: string;
  rationale: string;
  dissent?: string | null;
  consequences?: string | null;
  confirmation?: string | null;
  ownerLabel: string;
  approvedAt: string;
  actions?: { assignee: string; text: string; status: string }[];
  focusAction?: { assignee: string; text: string } | null;
}): string {
  const safeCode = singleLine(input.code);
  const lines: string[] = [
    `# ${safeCode}: ${singleLine(input.agendaQuestion)}`,
    "",
    `- **회의**: ${singleLine(input.meetingTitle)}`,
    `- **결정권자**: ${singleLine(input.ownerLabel)}`,
    `- **승인 시각**: ${singleLine(input.approvedAt)}`,
    `- **결정 노트 코드**: \`${safeCode}\``,
    "",
    "## 확정된 결정",
    "",
    input.statement.trim(),
    "",
    "## 결정 이유",
    "",
    input.rationale.trim(),
  ];

  if (input.dissent?.trim()) {
    lines.push("", "## 기록된 반대 의견", "", input.dissent.trim());
  }
  if (input.consequences?.trim()) {
    lines.push("", "## 감수하는 영향", "", input.consequences.trim());
  }
  if (input.confirmation?.trim()) {
    lines.push("", "## 확인 방법", "", input.confirmation.trim());
  }

  if (input.focusAction) {
    lines.push(
      "",
      "## 이번 PR 반영 대상 후속 작업",
      "",
      `- [ ] **${singleLine(input.focusAction.assignee)}**: ${singleLine(input.focusAction.text)}`,
    );
  }

  if (input.actions && input.actions.length > 0) {
    lines.push("", "## 후속 작업 목록", "");
    for (const a of input.actions) {
      const done = a.status === "reflected";
      const statusLabel = ACTION_STATUS_KO[a.status] ?? a.status;
      lines.push(`- [${done ? "x" : " "}] **${singleLine(a.assignee)}**: ${singleLine(a.text)} (${statusLabel})`);
    }
  }

  lines.push("", "---", "_beforeMeet에서 사람이 최종 승인한 결정 기록입니다._", "");
  return lines.join("\n");
}

/** 결정 노트 코드와 문서 폴더로 안전한 저장소 상대 파일 경로를 만든다. */
export function decisionPrFilePath(docsPath: string, code: string): string {
  const cleanDir = normalizeSafeRelPath(docsPath, { allowEmpty: true, label: "문서 폴더 경로" });
  const safeCode = code.trim().replace(/[^A-Za-z0-9_-]/g, "");
  if (!safeCode || safeCode.length > 40) {
    throw invalid("결정 노트 코드 형식이 올바르지 않습니다.");
  }
  const filename = `${safeCode.toLowerCase()}.md`;
  return cleanDir ? `${cleanDir}/${filename}` : filename;
}

export function buildGithubWebPrUrl(opts: {
  repo: string;
  baseBranch: string;
  filePath: string;
  content: string;
  title: string;
}): string {
  const parsed = parseGithubRepo(opts.repo);
  if (!parsed) {
    throw invalid("GitHub 저장소 형식이 올바르지 않습니다.");
  }
  const baseBranch = normalizeBranch(opts.baseBranch) ?? "main";
  const cleanPath = normalizeSafeRelPath(opts.filePath, { allowEmpty: false, label: "파일 경로" });
  const clippedContent = opts.content.length > WEB_PR_MAX_CONTENT_CHARS
    ? `${opts.content.slice(0, WEB_PR_MAX_CONTENT_CHARS)}\n\n<!-- 내용이 길어 일부 생략되었습니다. beforeMeet에서 복사한 전체 마크다운을 붙여 넣어 주세요. -->`
    : opts.content;
  const params = new URLSearchParams({
    filename: cleanPath,
    value: clippedContent,
    message: opts.title.trim().slice(0, 140),
  });
  return `https://github.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/new/${encodePathSegments(baseBranch)}?${params.toString()}`;
}

export async function createGithubDecisionPr(
  opts: {
    repo: string;
    baseBranch: string;
    docsPath: string;
    code: string;
    actionId?: string | null;
    title: string;
    body: string;
    fileContent: string;
    token: string;
    signal?: AbortSignal;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<{ prUrl: string; prNumber: number; branchName: string; filePath: string }> {
  const parsed = parseGithubRepo(opts.repo);
  if (!parsed) {
    throw invalid("GitHub 저장소 형식이 올바르지 않습니다.");
  }
  const baseBranch = normalizeBranch(opts.baseBranch) ?? "main";
  const filePath = decisionPrFilePath(opts.docsPath, opts.code);
  const token = opts.token.trim();
  if (!token) {
    throw invalid("GitHub 토큰이 설정되지 않았습니다.");
  }

  const safeCode = opts.code.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const actionSlug = opts.actionId
    ? `-${opts.actionId.trim().toLowerCase().replace(/[^a-z0-9]/g, "").slice(-8)}`
    : "";
  const stamp = `${Date.now().toString(36)}-${randomBytes(2).toString("hex")}`;
  const branchName = `beforemeet/${safeCode}${actionSlug}-${stamp}`;
  const repoPrefix = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;

  // 1) 기준 브랜치 HEAD SHA 조회
  const { json: refJson } = await githubRequest(
    `${repoPrefix}/git/ref/heads/${encodePathSegments(baseBranch)}`,
    { token, context: "write", signal: opts.signal },
    fetchImpl,
  );
  const baseSha = (refJson as { object?: { sha?: unknown } })?.object?.sha;
  if (typeof baseSha !== "string" || !baseSha) {
    throw new DomainError("ai_failed", "GitHub 기준 브랜치의 최신 커밋 정보를 읽지 못했습니다.");
  }

  // 2) 작업 브랜치 생성
  await githubRequest(
    `${repoPrefix}/git/refs`,
    {
      method: "POST",
      token,
      body: { ref: `refs/heads/${branchName}`, sha: baseSha },
      context: "write",
      signal: opts.signal,
    },
    fetchImpl,
  );

  let prJson: unknown;
  try {
    // 3) 기존 파일 SHA 조회(있으면 덮어쓰기용 sha 포함)
    let existingSha: string | null = null;
    try {
      const { json: existing } = await githubRequest(
        `${repoPrefix}/contents/${encodePathSegments(filePath)}?ref=${encodeURIComponent(branchName)}`,
        { token, context: "write", signal: opts.signal },
        fetchImpl,
      );
      const sha = (existing as { sha?: unknown })?.sha;
      if (typeof sha === "string" && sha) existingSha = sha;
    } catch (err) {
      if (!(err instanceof DomainError && err.code === "not_found")) {
        throw err;
      }
    }

    // 4) 결정 마크다운 커밋(PUT /contents)
    const commitPayload: Record<string, unknown> = {
      message: opts.title.trim().slice(0, 140),
      content: Buffer.from(opts.fileContent, "utf8").toString("base64"),
      branch: branchName,
    };
    if (existingSha) commitPayload.sha = existingSha;

    await githubRequest(
      `${repoPrefix}/contents/${encodePathSegments(filePath)}`,
      {
        method: "PUT",
        token,
        body: commitPayload,
        context: "write",
        signal: opts.signal,
      },
      fetchImpl,
    );

    // 5) Pull Request 생성
    const res = await githubRequest(
      `${repoPrefix}/pulls`,
      {
        method: "POST",
        token,
        body: {
          title: opts.title.trim().slice(0, 140),
          body: opts.body.trim(),
          head: branchName,
          base: baseBranch,
        },
        context: "write",
        signal: opts.signal,
      },
      fetchImpl,
    );
    prJson = res.json;
  } catch (err) {
    // 브랜치 생성 이후 실패 시 원격 저장소에 고아 브랜치가 남지 않도록 best-effort 정리한다.
    await githubRequest(
      `${repoPrefix}/git/refs/heads/${encodePathSegments(branchName)}`,
      { method: "DELETE", token, context: "write" },
      fetchImpl,
    ).catch(() => {});
    throw err;
  }

  const prUrl = (prJson as { html_url?: unknown })?.html_url;
  const prNumber = (prJson as { number?: unknown })?.number;
  if (typeof prUrl !== "string" || typeof prNumber !== "number") {
    throw new DomainError("ai_failed", "GitHub Pull Request 응답 형식이 올바르지 않습니다.");
  }

  return { prUrl, prNumber, branchName, filePath };
}
