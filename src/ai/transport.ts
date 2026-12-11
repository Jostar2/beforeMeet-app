// AI 전송 계층: 공식 Claude Code 구독 CLI(`claude -p`) 헤드리스 호출(기본), 테스트 고정 응답,
// 그리고 BM_AI_PROVIDER로 고르는 직접 API 호출(anthropic: Claude CLI가 없는 배포 서버용, openai).
// 기본 모드는 상용 API 키를 읽지 않으며, 자식 프로세스 환경에서 API 키 변수를 제거해
// 로컬에 로그인된 Claude 구독(claude.ai)으로만 실행한다. API 키는 해당 provider 모드에서만 읽는다.
import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { DomainError } from "@/domain/errors";
import type { Effort } from "@/domain/types";
import type { ClaudeAuthStatus } from "@/domain/view-types";
import { isTestMode, resolveClaudeBin } from "@/server/settings";
import { estimateCostUsd } from "./models";
import { classifyCliFailure, failureLogTag, isTransientHttp, providerErrorCode } from "./failure";

export type { ClaudeAuthStatus };

export interface AiUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
}

export interface AiCallRequest {
  model: string;
  effort: Effort;
  system: string;
  user: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  /** 단계 입력 객체 원본. 고정 응답 transport가 자리표시자를 실제 id로 바꾸는 데 쓴다. */
  input: unknown;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface AiCallResult {
  output: unknown;
  usage: AiUsage | null;
  model: string;
}

export interface AiTransport {
  callStructured(request: AiCallRequest): Promise<AiCallResult>;
  /** true면 처리량(aiRuns.inputChars)에 넣지 않는다. 체험 회의 재생 전송(src/ai/demo-replay.ts)만 쓴다. */
  readonly unmetered?: boolean;
}

/**
 * 실패 분류. 화면 오류 문장은 이 분류로만 만든다(src/ai/failure.ts describeAiFailure, 원응답을 넣지 않음).
 * format: 모델 응답 형식 오류, http: 원격 HTTP 오류, timeout: 시간 초과, stream: 출력 끊김,
 * model: CLI/모델 실행 실패, network: 프로세스 기동·연결 실패, cancel: 취소, config: CLI 설치·구독 로그인·키·모델 설정,
 * app: 앱이 만든 안내 문장(체험 재생 불가, 처리량 재검사 등). app만 문장을 그대로 보인다.
 */
export type AiFailureKind = "format" | "http" | "timeout" | "stream" | "model" | "network" | "cancel" | "config" | "app";

/** 모델 출력이 JSON이 아니거나 스키마 재시도 한도를 넘김. 단계 검증이 재시도 대상으로 본다. */
export class AiOutputError extends Error {
  constructor(message: string, public readonly usage: AiUsage | null = null, public readonly kind: "format" | "stream" = "format") {
    super(message);
    this.name = "AiOutputError";
  }
}

/**
 * 단계가 재시도하지 않는 전송 실패. message는 자세한 문장(화면·로그에 내지 않는다), kind·status·providerCode로 화면 문장을 만든다.
 * usage: 실패했어도 과금된 호출(예: 거절된 API 응답)의 사용량. 계량에 합산한다.
 * providerCode: 제공사 오류 본문의 짧은 코드(예: invalid_api_key, insufficient_quota) 또는 연결 오류 코드(예: ECONNREFUSED). 분류와 서버 로그에만 쓴다.
 */
export class AiCallError extends DomainError {
  constructor(
    message: string,
    public readonly kind: AiFailureKind,
    public readonly status: number | null = null,
    public readonly usage: AiUsage | null = null,
    public readonly providerCode: string | null = null,
  ) {
    super("ai_failed", message);
    this.name = "AiCallError";
  }
}

const aiFailed = (message: string, kind: AiFailureKind = "config") => new AiCallError(message, kind);

// ── 공용 도우미 ────────────────────────────────────────────

/** 키·토큰처럼 보이는 문자열을 가린다. 응답·오류 문장을 남기기 전에 쓴다. */
export function redact(text: string, secrets: (string | null | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join("***");
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer ***")
    .replace(/\bsk-[A-Za-z0-9._-]{6,}/g, "sk-***");
}

/** claude CLI stdout 끝에 붙을 수 있는 `\x1b(B` 등 ANSI 시퀀스를 제거한다. */
export const ANSI_ESCAPE_RE = /\x1b(?:\[[0-9;]*[A-Za-z]|\([A-Za-z])/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, "");
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** CLI 비용 값이 없으면 토큰 × 단가(src/ai/models.ts MODEL_PRICES)로 채운다. */
export function fillCost(usage: AiUsage | null, model: string): AiUsage | null {
  if (!usage || usage.costUsd !== null) return usage;
  return { ...usage, costUsd: estimateCostUsd(model, usage) };
}

export function parseJsonText(text: string, usage: AiUsage | null): unknown {
  let raw = stripAnsi(text).trim();
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(raw);
  if (fence) raw = fence[1].trim();
  if (!raw) throw new AiOutputError("모델이 빈 응답을 보냈습니다.", usage);
  try {
    return JSON.parse(raw);
  } catch {
    throw new AiOutputError(`모델 응답이 JSON이 아닙니다: ${redact(raw).slice(0, 120)}`, usage);
  }
}

/** 도메인 모델 ID를 공식 claude CLI 별칭으로 매핑한다. */
export function toCliModel(model: string): "opus" | "sonnet" {
  const normalized = model.trim().toLowerCase();
  if (!normalized) throw aiFailed("모델 이름이 비어 있습니다.", "config");
  return normalized.includes("opus") ? "opus" : "sonnet";
}

/** claude -p 구조화 호출 인자 배열. 사용자 입력(req.user)은 길이 제한을 피하기 위해 stdin으로 전달한다. */
export function buildCliArgs(req: AiCallRequest): string[] {
  return [
    "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(req.jsonSchema),
    "--system-prompt", req.system,
    "--model", toCliModel(req.model),
    "--effort", req.effort,
    "--tools", "",
    "--no-session-persistence",
    "--safe-mode",
  ];
}

/** 자식 프로세스에서 제거할 환경변수 목록. 오직 로컬 Claude 구독(claude.ai)으로만 실행되게 보장한다(CLAUDE_CONFIG_DIR은 유지). */
export const STRIPPED_SUBPROCESS_ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_CUSTOM_HEADERS",
  "ANTHROPIC_PROFILE",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "LAB_API_KEY",
  "LAB_GATEWAY_URL",
  "OPENAI_API_KEY",
  "CLAUDECODE",
] as const;

export function claudeSubprocessEnv(baseEnv: Record<string, string | undefined> = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...(baseEnv as NodeJS.ProcessEnv) };
  for (const key of STRIPPED_SUBPROCESS_ENV_KEYS) {
    delete env[key];
  }
  return env;
}

export function extractCliUsage(parsed: Record<string, unknown>, requestedModel: string): AiUsage | null {
  const u = parsed.usage && typeof parsed.usage === "object" ? (parsed.usage as Record<string, unknown>) : null;
  const inBase = u ? num(u.input_tokens) : null;
  const cacheCreate = u ? num(u.cache_creation_input_tokens) : null;
  const cacheRead = u ? num(u.cache_read_input_tokens) : null;
  const hasAnyIn = inBase !== null || cacheCreate !== null || cacheRead !== null;
  const inputTokens = hasAnyIn ? (inBase ?? 0) + (cacheCreate ?? 0) + (cacheRead ?? 0) : null;
  const outputTokens = u ? num(u.output_tokens) : null;
  const totalCost = num(parsed.total_cost_usd);
  if (inputTokens === null && outputTokens === null && totalCost === null) return null;
  return fillCost({ inputTokens, outputTokens, costUsd: totalCost }, requestedModel);
}

// ── 공식 Claude 구독 CLI transport ────────────────────────

export type ClaudeSpawnFn = (
  command: string,
  args: readonly string[],
  options: SpawnOptionsWithoutStdio,
) => Pick<ChildProcessWithoutNullStreams, "stdin" | "stdout" | "stderr" | "kill" | "on" | "exitCode" | "signalCode">;

export interface ClaudeCliOptions {
  bin?: string;
  env?: Record<string, string | undefined>;
  spawn?: ClaudeSpawnFn;
  /** SIGTERM 이후 프로세스가 종료되지 않을 때 SIGKILL을 보내기까지 기다리는 시간(ms). */
  killGraceMs?: number;
}

function terminateChild(
  child: Pick<ChildProcessWithoutNullStreams, "kill" | "exitCode" | "signalCode">,
  graceMs: number,
): ReturnType<typeof setTimeout> | null {
  if (child.exitCode !== null || child.signalCode !== null) return null;
  try { child.kill("SIGTERM"); } catch { /* 이미 종료됨 */ }
  const killTimer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill("SIGKILL"); } catch { /* 이미 종료됨 */ }
    }
  }, graceMs);
  killTimer.unref?.();
  return killTimer;
}

export class ClaudeCliTransport implements AiTransport {
  private readonly bin: string;
  private readonly baseEnv: Record<string, string | undefined>;
  private readonly spawnImpl: ClaudeSpawnFn;
  private readonly killGraceMs: number;

  constructor(options: ClaudeCliOptions = {}) {
    this.bin = options.bin ?? resolveClaudeBin();
    this.baseEnv = options.env ?? process.env;
    this.spawnImpl = options.spawn ?? ((cmd, args, opts) => spawn(cmd, args, opts));
    this.killGraceMs = options.killGraceMs ?? 2_000;
  }

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    const args = buildCliArgs(req);
    if (req.signal?.aborted) {
      throw aiFailed("모델 호출이 취소되었습니다.", "cancel");
    }

    const env = claudeSubprocessEnv(this.baseEnv);
    return new Promise<AiCallResult>((resolvePromise, rejectPromise) => {
      let settled = false;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
      let child: ReturnType<ClaudeSpawnFn>;

      const cleanup = () => {
        if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
        if (killTimer) { clearTimeout(killTimer); killTimer = null; }
        if (req.signal) req.signal.removeEventListener("abort", onAbort);
      };

      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        rejectPromise(err);
      };

      const finishResolve = (res: AiCallResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolvePromise(res);
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
        if (req.signal) req.signal.removeEventListener("abort", onAbort);
        if (child) killTimer = terminateChild(child, this.killGraceMs);
        rejectPromise(aiFailed("모델 호출이 취소되었습니다.", "cancel"));
      };

      try {
        child = this.spawnImpl(this.bin, args, {
          env,
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "ENOENT") {
          finishReject(aiFailed(`Claude CLI 실행 파일을 찾지 못했습니다(${this.bin}). Claude Code를 설치하고 'claude auth login'으로 로그인하세요.`, "config"));
          return;
        }
        finishReject(aiFailed(`Claude CLI 실행에 실패했습니다: ${redact(err instanceof Error ? err.message : String(err))}`, "network"));
        return;
      }

      if (req.signal) {
        req.signal.addEventListener("abort", onAbort, { once: true });
      }
      if (req.timeoutMs > 0) {
        timeoutTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          if (req.signal) req.signal.removeEventListener("abort", onAbort);
          killTimer = terminateChild(child, this.killGraceMs);
          rejectPromise(aiFailed(`모델 응답이 ${Math.max(1, Math.round(req.timeoutMs / 1000))}초 안에 끝나지 않았습니다.`, "timeout"));
        }, req.timeoutMs);
        timeoutTimer.unref?.();
      }

      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      child.stdout.on("data", (chunk: Buffer | string) => {
        outChunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
      });
      child.stderr.on("data", (chunk: Buffer | string) => {
        errChunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
      });

      child.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") {
          finishReject(aiFailed(`Claude CLI 실행 파일을 찾지 못했습니다(${this.bin}). Claude Code를 설치하고 'claude auth login'으로 로그인하세요.`, "config"));
          return;
        }
        finishReject(aiFailed(`Claude CLI 실행에 실패했습니다: ${redact(err.message)}`, "network"));
      });

      child.stdin.on("error", () => { /* 조기 종료 시 EPIPE 무시 */ });
      child.stdin.end(req.user, "utf8");

      child.on("close", (code) => {
        if (settled) return;
        const cleanOut = stripAnsi(Buffer.concat(outChunks).toString("utf8")).trim();
        const cleanErr = stripAnsi(Buffer.concat(errChunks).toString("utf8")).trim();

        if (!cleanOut) {
          const cls = classifyCliFailure(cleanErr);
          if (cls.kind === "config") {
            finishReject(aiFailed(`Claude 구독 로그인이 필요합니다. 터미널에서 'claude auth login'을 실행하세요.`, "config"));
            return;
          }
          if (code !== 0) {
            const detail = redact(cleanErr).replace(/\s+/g, " ").trim().slice(0, 240);
            finishReject(new AiCallError(`Claude CLI가 종료 코드 ${String(code)}로 실패했습니다${detail ? `: ${detail}` : "."}`, cls.kind, cls.status, null, cls.providerCode));
            return;
          }
          finishReject(new AiOutputError("모델이 빈 응답을 보냈습니다.", null));
          return;
        }

        let parsed: Record<string, unknown>;
        try {
          const v = JSON.parse(cleanOut) as unknown;
          if (!v || typeof v !== "object" || Array.isArray(v)) {
            finishReject(new AiOutputError("Claude CLI JSON 응답 형식이 객체가 아닙니다."));
            return;
          }
          parsed = v as Record<string, unknown>;
        } catch {
          if (code !== 0) {
            const detail = redact(cleanErr || cleanOut).replace(/\s+/g, " ").trim().slice(0, 240);
            const cls = classifyCliFailure(cleanErr || cleanOut);
            finishReject(new AiCallError(`Claude CLI가 종료 코드 ${String(code)}로 실패했습니다${detail ? `: ${detail}` : "."}`, cls.kind, cls.status, null, cls.providerCode));
            return;
          }
          finishReject(new AiOutputError(`Claude CLI 응답이 JSON이 아닙니다: ${redact(cleanOut).slice(0, 120)}`));
          return;
        }

        const usage = extractCliUsage(parsed, req.model);

        if (parsed.subtype === "error_max_structured_output_retries") {
          finishReject(new AiOutputError("모델이 지정된 JSON 스키마에 맞는 응답을 생성하지 못했습니다(error_max_structured_output_retries).", usage, "format"));
          return;
        }

        if (parsed.is_error === true) {
          // CLI의 오류 문장(result·error·stderr)은 분류에만 쓰고 오류 객체·로그에 남기지 않는다.
          // 남기는 것은 분류(종류·상태·코드)뿐이다(src/ai/failure.ts classifyCliFailure, failureLogTag).
          const rawMsg = [parsed.result, parsed.error, cleanErr].filter((v): v is string => typeof v === "string" && v.trim() !== "").join("\n");
          const cls = classifyCliFailure(rawMsg);
          finishReject(new AiCallError(`Claude CLI 호출이 실패했습니다(${failureLogTag(cls)}).`, cls.kind, cls.status, usage, cls.providerCode));
          return;
        }

        if (code !== 0 && parsed.structured_output === undefined && parsed.result === undefined) {
          const detail = redact(cleanErr).replace(/\s+/g, " ").trim().slice(0, 240);
          const cls = classifyCliFailure(cleanErr);
          finishReject(new AiCallError(`Claude CLI가 종료 코드 ${String(code)}로 실패했습니다${detail ? `: ${detail}` : "."}`, cls.kind, cls.status, usage, cls.providerCode));
          return;
        }

        try {
          const output = parsed.structured_output !== undefined
            ? parsed.structured_output
            : parseJsonText(String(parsed.result ?? ""), usage);
          const resolvedModel = typeof parsed.model === "string" && parsed.model.trim() ? parsed.model : req.model;
          finishResolve({ output, usage, model: resolvedModel });
        } catch (err) {
          finishReject(err instanceof Error ? err : new AiOutputError(String(err), usage));
        }
      });
    });
  }
}

// ── 고정 응답 transport (테스트 모드 전용) ────────────────
// 고정 응답 파일 문제는 테스트 준비 문제라 kind "app"으로 던져 화면·e2e 오류에 문장이 그대로 보이게 한다.

export const DEFAULT_FIXTURE_DIR = "e2e/fixtures/ai";
const PLACEHOLDER = /^\$([A-Za-z_][A-Za-z0-9_]*(?:\[\d+\]|\.[A-Za-z_][A-Za-z0-9_]*)*)$/;

/** "$agenda[0].id" 같은 경로를 input에서 찾는다. 없으면 undefined. */
export function resolvePath(input: unknown, path: string): unknown {
  let cur: unknown = input;
  for (const part of path.match(/[A-Za-z_][A-Za-z0-9_]*|\[\d+\]/g) ?? []) {
    if (cur === null || cur === undefined) return undefined;
    if (part.startsWith("[")) {
      if (!Array.isArray(cur)) return undefined;
      cur = cur[Number(part.slice(1, -1))];
    } else {
      if (typeof cur !== "object" || Array.isArray(cur)) return undefined;
      cur = (cur as Record<string, unknown>)[part];
    }
  }
  return cur;
}

/** 템플릿 안의 "$경로" 문자열(값 전체가 자리표시자인 것만)을 input의 값으로 바꾼다. */
export function fillTemplate(template: unknown, input: unknown, file: string): unknown {
  if (typeof template === "string") {
    const m = PLACEHOLDER.exec(template);
    if (!m) return template;
    const value = resolvePath(input, m[1]);
    if (value === undefined) throw aiFailed(`고정 응답 ${file}의 자리표시자 ${template}에 맞는 입력이 없습니다. e2e/fixtures/ai/README.md의 조건을 확인하세요.`, "app");
    return value;
  }
  if (Array.isArray(template)) return template.map((t) => fillTemplate(t, input, file));
  if (template && typeof template === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template)) out[k] = fillTemplate(v, input, file);
    return out;
  }
  return template;
}

export class FixtureTransport implements AiTransport {
  constructor(private readonly dir: string = process.env.BM_AI_FIXTURE_DIR || DEFAULT_FIXTURE_DIR) {}

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(req.schemaName)) throw aiFailed("고정 응답 이름이 올바르지 않습니다.", "app");
    const scope = (req.input as { scope?: unknown } | null)?.scope;
    const candidates = scope === "goal" ? [`${req.schemaName}.goal.json`, `${req.schemaName}.json`] : [`${req.schemaName}.json`];
    const dir = resolve(this.dir);
    let raw: string | null = null;
    let file = candidates[0];
    for (const name of candidates) {
      try {
        raw = readFileSync(join(dir, name), "utf8");
        file = name;
        break;
      } catch {
        // 다음 후보
      }
    }
    if (raw === null) throw aiFailed(`고정 응답 파일 ${candidates[0]}이 없습니다.`, "app");
    let template: unknown;
    try {
      template = JSON.parse(raw);
    } catch {
      throw aiFailed(`고정 응답 ${file}이 JSON이 아닙니다.`, "app");
    }
    return { output: fillTemplate(template, req.input, file), usage: null, model: "fixture" };
  }
}

// ── 선택형 OpenAI 직접 API transport (BM_AI_PROVIDER=openai 전환 시 사용) ──

/**
 * 서버 기본 전송(createDefaultTransport)의 OpenAI 재시도. 429(사용 한도·결제·계정 코드 제외)·5xx·연결 실패만, 전체는 호출 제한 시간 안.
 * attemptTimeoutMs: 시도 1회의 제한 시간(응답 헤더·본문 수신 포함). 넘으면 시간 초과로 끝내고 다시 보내지 않는다.
 */
export const OPENAI_RETRY = { maxRetries: 2, delaysMs: [1_000, 3_000], retryAfterCapMs: 10_000, attemptTimeoutMs: 4 * 60 * 1000 } as const;

/** 요청이 서버에 닿지 못한 연결 단계 오류(DNS, 연결 거부·재설정·연결 시간 초과). 이것만 다시 보낸다. */
const CONNECT_ERROR_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"]);
/** 요청은 보냈는데 응답이 오지 않은 경우(내장 fetch의 약 300초 헤더·본문 시간 초과). 같은 큰 요청을 다시 보내지 않고 시간 초과로 끝낸다. */
const NO_RESPONSE_ERROR_CODES = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

/** fetch 예외의 오류 코드(err.code, cause, AggregateError.errors[0]를 차례로 본다). 없으면 null. */
export function fetchErrorCode(err: unknown): string | null {
  let cur: unknown = err;
  for (let depth = 0; depth < 5 && cur && typeof cur === "object"; depth++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
    const errors = (cur as { errors?: unknown }).errors;
    cur = Array.isArray(errors) && errors.length > 0 ? errors[0] : (cur as { cause?: unknown }).cause;
  }
  return null;
}

export interface OpenAiApiOptions {
  apiKey?: () => string | null;
  baseUrl?: string;
  defaultModel?: string;
  fetch?: typeof fetch;
  /**
   * 429·5xx·연결 실패를 다시 보내는 횟수. 기본 0: 평가 실행기(evals/lib/providers.ts)가 바깥에서 시도마다 상한·예산을 검사하며 다시 보낸다.
   * 서버 기본 전송은 OPENAI_RETRY.maxRetries(2).
   */
  maxRetries?: number;
  /** n번째 재시도 전 대기(ms). 기본 OPENAI_RETRY.delaysMs. Retry-After(-ms)가 있으면 retryAfterCapMs 안에서 그 값을 쓴다. */
  retryDelaysMs?: readonly number[];
  /** 대기 함수(테스트 주입용). signal이 끊기면 거절해야 한다. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** 시도 1회의 제한 시간(ms). 기본 OPENAI_RETRY.attemptTimeoutMs(4분). 전체는 호출의 timeoutMs를 넘지 않는다. */
  attemptTimeoutMs?: number;
}

/** Claude 모델 ID가 단계 설정에 저장돼 있어도 BM_AI_PROVIDER=openai 전환 시 코드 수정 없이 바로 매핑한다. */
export function toOpenAiModel(model: string, fallback: string = process.env.BM_OPENAI_MODEL || "gpt-5-mini"): string {
  const name = model.trim();
  if (!name || name.toLowerCase().startsWith("claude-") || name === "sonnet" || name === "opus") {
    return fallback;
  }
  return name;
}

/** Retry-After-Ms 또는 Retry-After(초, HTTP 날짜) → 대기 ms. 없거나 못 읽으면 null. */
export function retryAfterMs(headers: Headers, now: number = Date.now()): number | null {
  const ms = headers.get("retry-after-ms")?.trim();
  if (ms && /^\d+(\.\d+)?$/.test(ms)) return Number(ms);
  const value = headers.get("retry-after")?.trim();
  if (!value) return null;
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class OpenAiApiTransport implements AiTransport {
  private readonly apiKey: () => string | null;
  private readonly baseUrl: string;
  private readonly defaultModel: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly retryDelaysMs: readonly number[];
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly attemptTimeoutMs: number;

  constructor(options: OpenAiApiOptions = {}) {
    this.apiKey = options.apiKey ?? (() => process.env.OPENAI_API_KEY?.trim() || null);
    this.baseUrl = (options.baseUrl ?? process.env.BM_OPENAI_BASE_URL ?? "https://api.openai.com").replace(/\/+$/, "");
    this.defaultModel = options.defaultModel;
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
    const retries = Math.floor(options.maxRetries ?? 0);
    this.maxRetries = Number.isFinite(retries) ? Math.max(0, retries) : 0;
    this.retryDelaysMs = options.retryDelaysMs?.length ? options.retryDelaysMs : OPENAI_RETRY.delaysMs;
    this.sleep = options.sleep ?? abortableSleep;
    const attempt = options.attemptTimeoutMs ?? OPENAI_RETRY.attemptTimeoutMs;
    this.attemptTimeoutMs = Number.isFinite(attempt) && attempt > 0 ? attempt : OPENAI_RETRY.attemptTimeoutMs;
  }

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    const key = this.apiKey();
    if (!key) throw aiFailed("BM_AI_PROVIDER=openai 모드에는 OPENAI_API_KEY 환경변수가 필요합니다.", "config");
    const targetModel = toOpenAiModel(req.model, this.defaultModel);
    if (req.signal?.aborted) throw aiFailed("OpenAI 호출이 취소되었습니다.", "cancel");
    // 재시도와 대기를 합친 전체 마감. 시도마다 새로 재지 않는다.
    const timeout = AbortSignal.timeout(req.timeoutMs);
    const signal = req.signal ? AbortSignal.any([timeout, req.signal]) : timeout;
    const deadline = Date.now() + req.timeoutMs;
    const timedOut = () => aiFailed(`OpenAI 응답이 ${Math.max(1, Math.round(req.timeoutMs / 1000))}초 안에 끝나지 않았습니다.`, "timeout");
    const cancelled = () => aiFailed("OpenAI 호출이 취소되었습니다.", "cancel");
    /** 끊긴 신호가 있으면 취소·시간 초과 실패, 없으면 null. */
    const aborted = (): AiCallError | null => (req.signal?.aborted ? cancelled() : timeout.aborted ? timedOut() : null);
    const body = JSON.stringify({
      model: targetModel,
      instructions: req.system,
      input: [{ role: "user", content: req.user }],
      text: {
        format: {
          type: "json_schema",
          name: req.schemaName,
          schema: req.jsonSchema,
          strict: true,
        },
      },
      reasoning: { effort: req.effort === "xhigh" ? "high" : req.effort },
    });

    /** 다시 보낼지 정하고 기다린다. 횟수를 다 썼거나 기다리면 마감을 넘기면 false(마지막 실패를 그대로 던진다). */
    const backoff = async (attempt: number, why: string, headers: Headers | null): Promise<boolean> => {
      if (attempt >= this.maxRetries) return false;
      const hinted = headers ? retryAfterMs(headers) : null;
      const base = this.retryDelaysMs[Math.min(attempt, this.retryDelaysMs.length - 1)];
      // 힌트가 기본 대기보다 짧으면(0, 음수, 지난 날짜) 기본 대기를 쓴다. 길면 상한 안에서 따른다.
      const waitMs = hinted !== null ? Math.min(Math.max(hinted, base), Math.max(base, OPENAI_RETRY.retryAfterCapMs)) : base;
      if (Date.now() + waitMs >= deadline) return false;
      console.warn(`[ai] OpenAI ${why} → ${Math.round(waitMs / 100) / 10}초 뒤 다시 보냄(${attempt + 1}/${this.maxRetries})`);
      try {
        await this.sleep(waitMs, signal);
      } catch {
        throw aborted() ?? cancelled();
      }
      return true;
    };

    for (let attempt = 0; ; attempt++) {
      // 시도 1회 제한 시간. 남은 전체 시간보다 길지 않게 둔다.
      const attemptMs = Math.max(1, Math.min(this.attemptTimeoutMs, deadline - Date.now()));
      const attemptTimer = AbortSignal.timeout(attemptMs);
      const attemptSignal = AbortSignal.any([signal, attemptTimer]);
      const attemptTimedOut = () => aiFailed(`OpenAI 응답이 시도 1회 제한 ${Math.max(1, Math.round(attemptMs / 1000))}초 안에 오지 않았습니다.`, "timeout");
      const stopped = (): AiCallError | null => aborted() ?? (attemptTimer.aborted ? attemptTimedOut() : null);
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.baseUrl}/v1/responses`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${key}`,
            "content-type": "application/json",
          },
          body,
          signal: attemptSignal,
        });
      } catch (err) {
        const stop = stopped();
        if (stop) throw stop;
        const name = err instanceof Error ? err.name : "";
        if (name === "TimeoutError") throw timedOut();
        if (name === "AbortError") throw cancelled();
        const code = fetchErrorCode(err);
        // 요청을 보낸 뒤 응답 없이 끊긴 것은 시간 초과로 보고 같은 요청을 다시 보내지 않는다.
        if (code && NO_RESPONSE_ERROR_CODES.has(code)) throw new AiCallError(`OpenAI 응답이 오지 않아 연결이 끊겼습니다(${code}).`, "timeout", null, null, code);
        if (code && CONNECT_ERROR_CODES.has(code) && await backoff(attempt, `연결 실패 ${code}`, null)) continue;
        throw new AiCallError(`OpenAI API 서버에 연결하지 못했습니다${code ? `(${code})` : ""}.`, "network", null, null, code && /^[A-Z0-9_]{1,40}$/.test(code) ? code : null);
      }

      const raw = await res.text().catch(() => "");
      const stop = stopped();
      if (stop) throw stop;
      if (!res.ok) {
        const code = providerErrorCode(raw);
        if (isTransientHttp(res.status, code) && await backoff(attempt, `HTTP ${res.status}${code ? ` ${code}` : ""}`, res.headers)) continue;
        const detail = redact(raw, [key]).replace(/\s+/g, " ").trim().slice(0, 240);
        throw new AiCallError(`OpenAI API가 HTTP ${res.status}로 응답했습니다${detail ? `: ${detail}` : "."}`, "http", res.status, null, code);
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        throw new AiOutputError("OpenAI API 응답이 JSON이 아닙니다.");
      }

      const u = (parsed.usage ?? {}) as Record<string, unknown>;
      const usage = fillCost({
        inputTokens: num(u.input_tokens),
        outputTokens: num(u.output_tokens),
        costUsd: null,
      }, targetModel);

      if (typeof parsed.refusal === "string" && parsed.refusal.trim()) {
        throw new AiCallError("OpenAI 모델이 요청을 거절했습니다(refusal).", "model", null, usage);
      }
      let outText = typeof parsed.output_text === "string" ? parsed.output_text : "";
      if (Array.isArray(parsed.output)) {
        const parts: string[] = [];
        for (const item of parsed.output as Record<string, unknown>[]) {
          if (item?.type !== "message" || !Array.isArray(item.content)) continue;
          for (const c of item.content as Record<string, unknown>[]) {
            if (c?.type === "refusal") {
              throw new AiCallError("OpenAI 모델이 요청을 거절했습니다(refusal).", "model", null, usage);
            }
            if (!outText && c?.type === "output_text" && typeof c.text === "string") parts.push(c.text);
          }
        }
        if (!outText) outText = parts.join("");
      }

      return {
        output: parseJsonText(outText, usage),
        usage,
        model: typeof parsed.model === "string" ? parsed.model : targetModel,
      };
    }
  }
}

// ── 선택형 Anthropic Messages API transport (BM_AI_PROVIDER=anthropic, Claude CLI가 없는 배포 서버용) ──

/** 서버 측 거절 fallback 베타. 안전 분류기 거절만 같은 호출 안에서 다른 Claude 모델로 다시 돌린다. */
export const ANTHROPIC_FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** 스트리밍 출력 한도. 생각(thinking) 토큰도 여기에 든다. 실제 과금은 쓴 만큼이다. */
export const ANTHROPIC_MAX_TOKENS = 64_000;
const ANTHROPIC_BASE_URL = "https://api.anthropic.com";

export interface AnthropicApiOptions {
  apiKey?: () => string | null;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** SDK 자동 재시도 횟수(408·409·429·5xx·529·연결 오류, retry-after 준수). 기본 2. */
  maxRetries?: number;
  maxTokens?: number;
  /** 서버 측 거절 fallback(`fallbacks: "default"`). 기본 켬, 환경변수 BM_ANTHROPIC_FALLBACK=0이면 끔. */
  fallbacks?: boolean;
}

/** 단계 설정에 저장된 Claude 모델 ID를 Messages API 모델 ID로 쓴다. CLI 별칭은 5.5 ID로 바꾼다. */
export function toAnthropicModel(model: string): string {
  const name = model.trim().toLowerCase();
  if (!name) throw aiFailed("모델 이름이 비어 있습니다.", "config");
  if (name === "opus") return "claude-opus-5-5";
  if (name === "sonnet") return "claude-sonnet-5-5";
  const bare = name.startsWith("anthropic/") ? name.slice("anthropic/".length) : name;
  if (bare.startsWith("claude-")) return bare;
  throw aiFailed(`BM_AI_PROVIDER=anthropic 모드에서는 Claude 모델만 호출합니다(받은 모델: ${model.trim().slice(0, 80)}).`, "config");
}

type AnthropicUsage = Anthropic.Beta.Messages.BetaUsage;
type AnthropicHop = Anthropic.Beta.Messages.BetaMessageIterationUsage | Anthropic.Beta.Messages.BetaFallbackMessageIterationUsage;

function anthropicInputTokens(u: { input_tokens: number | null; cache_creation_input_tokens: number | null; cache_read_input_tokens: number | null }): number {
  return (num(u.input_tokens) ?? 0) + (num(u.cache_creation_input_tokens) ?? 0) + (num(u.cache_read_input_tokens) ?? 0);
}

/**
 * Messages API usage → AiUsage. 입력 토큰은 캐시 생성·읽기를 포함한다(extractCliUsage와 같은 기준).
 * fallback이 돌았으면 최상위 usage는 마지막 시도만 담으므로 usage.iterations의 시도별 값을 합하고, 비용도 시도한 모델 단가로 각각 계산한다.
 */
export function extractAnthropicUsage(usage: AnthropicUsage | null | undefined, model: string): AiUsage | null {
  if (!usage) return null;
  const hops = (usage.iterations ?? []).filter((it): it is AnthropicHop => it.type === "message" || it.type === "fallback_message");
  if (hops.length === 0) {
    return fillCost({ inputTokens: anthropicInputTokens(usage), outputTokens: num(usage.output_tokens), costUsd: null }, model);
  }
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd: number | null = 0;
  for (const hop of hops) {
    const hopIn = anthropicInputTokens(hop);
    const hopOut = num(hop.output_tokens) ?? 0;
    inputTokens += hopIn;
    outputTokens += hopOut;
    const hopCost = estimateCostUsd(hop.model ?? model, { inputTokens: hopIn, outputTokens: hopOut });
    costUsd = costUsd === null || hopCost === null ? null : costUsd + hopCost;
  }
  return { inputTokens, outputTokens, costUsd };
}

export class AnthropicApiTransport implements AiTransport {
  private readonly apiKey: () => string | null;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly maxRetries: number;
  private readonly maxTokens: number;
  private readonly fallbacks: boolean;

  constructor(options: AnthropicApiOptions = {}) {
    this.apiKey = options.apiKey ?? (() => process.env.ANTHROPIC_API_KEY?.trim() || null);
    this.baseUrl = (options.baseUrl ?? ANTHROPIC_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = options.fetch;
    this.maxRetries = options.maxRetries ?? 2;
    this.maxTokens = options.maxTokens ?? ANTHROPIC_MAX_TOKENS;
    this.fallbacks = options.fallbacks ?? process.env.BM_ANTHROPIC_FALLBACK?.trim() !== "0";
  }

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    const key = this.apiKey();
    if (!key) throw aiFailed("BM_AI_PROVIDER=anthropic 모드에는 ANTHROPIC_API_KEY 환경변수가 필요합니다.", "config");
    const targetModel = toAnthropicModel(req.model);
    if (req.signal?.aborted) throw aiFailed("Anthropic API 호출이 취소되었습니다.", "cancel");

    // 전체 마감(SDK 재시도·스트림 수신 포함). SDK timeout은 응답 헤더를 받을 때까지만 재므로 따로 둔다.
    const deadline = new AbortController();
    const timer = req.timeoutMs > 0 ? setTimeout(() => deadline.abort(), req.timeoutMs) : null;
    timer?.unref?.();
    const signal = req.signal ? AbortSignal.any([deadline.signal, req.signal]) : deadline.signal;

    const client = new Anthropic({
      apiKey: key, // 키를 넘기면 SDK는 ANTHROPIC_AUTH_TOKEN·프로필·연합 인증 변수를 읽지 않는다.
      baseURL: this.baseUrl, // 명시해 ANTHROPIC_BASE_URL을 읽지 않는다.
      maxRetries: this.maxRetries,
      logLevel: "off", // ANTHROPIC_LOG=debug 환경에서도 비공개 작업물 원문이 로그로 남지 않게 차단한다.
      openTelemetry: false, // 회의 자료가 추적 span에 실리지 않게 한다.
      ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
    });

    const runStream = async (useFallbacks: boolean): Promise<Anthropic.Beta.Messages.BetaMessage> => {
      // 긴 입력·출력과 9분 제한 때문에 스트리밍으로 받고 finalMessage()로 모은다.
      const stream = client.beta.messages.stream({
        model: targetModel,
        max_tokens: this.maxTokens,
        system: req.system,
        messages: [{ role: "user", content: req.user }],
        thinking: { type: "adaptive" },
        output_config: { effort: req.effort, format: { type: "json_schema", schema: req.jsonSchema } },
        ...(useFallbacks ? { betas: [ANTHROPIC_FALLBACK_BETA], fallbacks: "default" as const } : {}),
      }, { signal, ...(req.timeoutMs > 0 ? { timeout: req.timeoutMs } : {}) });
      return stream.finalMessage();
    };

    let message: Anthropic.Beta.Messages.BetaMessage;
    try {
      try {
        message = await runStream(this.fallbacks);
      } catch (err) {
        const betaUnenrolled = this.fallbacks
          && !signal.aborted
          && err instanceof Anthropic.APIError
          && err.status === 400
          && (
            providerErrorCode(err.error) === "organization_not_enrolled_in_beta"
            || /organization_not_enrolled_in_beta|server-side-fallback/i.test(err.message)
          );
        if (!betaUnenrolled) throw err;
        message = await runStream(false);
      }
    } catch (err) {
      throw anthropicFailure(err, req, deadline.signal.aborted, key);
    } finally {
      if (timer) clearTimeout(timer);
    }

    const resolvedModel = typeof message.model === "string" && message.model.trim() ? message.model : targetModel;
    const usage = extractAnthropicUsage(message.usage, targetModel);
    if (message.stop_reason === "refusal") {
      const category = message.stop_details?.category ?? "없음";
      throw new AiCallError(`Claude가 요청을 거절했습니다(stop_reason=refusal, 분류: ${category}, 모델: ${resolvedModel}).`, "model", null, usage);
    }
    if (message.stop_reason === "model_context_window_exceeded") {
      throw new AiCallError(
        `모델 컨텍스트 한도를 넘었습니다(stop_reason=model_context_window_exceeded, 모델: ${resolvedModel}).`,
        "http",
        400,
        usage,
        "context_length_exceeded",
      );
    }
    if (message.stop_reason === "max_tokens") {
      throw new AiOutputError(`모델 출력이 끝나기 전에 잘렸습니다(stop_reason=${message.stop_reason}, max_tokens=${this.maxTokens}).`, usage, "stream");
    }
    if (message.stop_reason === null) {
      throw new AiOutputError("Anthropic API 응답 스트림이 끝 표시 없이 끊겼습니다.", usage, "stream");
    }
    // 스트리밍 중 거절로 fallback이 돌면 fallback 모델이 앞 부분 출력에 이어 쓴다. 그래서 text 블록을 차례로 잇는다.
    const text = message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    return { output: parseJsonText(text, usage), usage, model: resolvedModel };
  }
}

/** SDK 오류 → 전송 실패 분류. 하위 클래스부터 본다(APIConnectionTimeoutError ⊂ APIConnectionError ⊂ APIError). */
function anthropicFailure(err: unknown, req: AiCallRequest, timedOut: boolean, key: string): AiCallError | AiOutputError {
  if (req.signal?.aborted) return aiFailed("Anthropic API 호출이 취소되었습니다.", "cancel");
  if (timedOut || err instanceof Anthropic.APIConnectionTimeoutError) {
    return aiFailed(`Anthropic API 응답이 ${Math.max(1, Math.round(req.timeoutMs / 1000))}초 안에 끝나지 않았습니다.`, "timeout");
  }
  if (err instanceof Anthropic.APIUserAbortError) return aiFailed("Anthropic API 호출이 취소되었습니다.", "cancel");
  if (err instanceof Anthropic.APIConnectionError) return aiFailed("Anthropic API 서버에 연결하지 못했습니다.", "network");
  const clean = (text: string) => redact(text, [key]).replace(/\s+/g, " ").trim().slice(0, 240);
  if (err instanceof Anthropic.APIError) {
    const rid = err.requestID ? ` (request-id ${err.requestID})` : "";
    if (typeof err.status === "number") {
      let code = providerErrorCode(err.error);
      if (
        err.status === 400
        && (!code || code === "invalid_request_error")
        && /prompt is too long|context window|context_length_exceeded|too many tokens/i.test(err.message)
      ) {
        code = "context_length_exceeded";
      }
      return new AiCallError(`Anthropic API가 HTTP ${err.status}로 응답했습니다${rid}: ${clean(err.message)}`, "http", err.status, null, code);
    }
    // 스트림 도중 온 error 이벤트(예: overloaded_error). 출력이 끊긴 것으로 보고 단계가 1회 다시 부르게 한다.
    return new AiOutputError(`Anthropic API 응답 스트림이 오류로 끊겼습니다${rid}: ${clean(err.message)}`, null, "stream");
  }
  if (err instanceof Anthropic.AnthropicError || err instanceof SyntaxError) {
    return new AiOutputError(`Anthropic API 응답 스트림을 읽지 못했습니다: ${clean(err.message)}`, null, "stream");
  }
  return aiFailed(`Anthropic API 호출에 실패했습니다: ${clean(err instanceof Error ? err.message : String(err))}`, "network");
}

/**
 * 서버가 쓸 기본 transport를 고르는 곳(체험 회의는 이 함수를 거치지 않는다: jobs.ts transportForRun이 재생 전송을 고른다).
 * 1) 테스트 모드(BM_TEST_MODE=1 & BM_AI_TRANSPORT=fixture) → FixtureTransport
 * 2) BM_AI_PROVIDER=anthropic → AnthropicApiTransport (Claude CLI가 없는 배포 서버, ANTHROPIC_API_KEY)
 * 3) BM_AI_PROVIDER=openai → OpenAiApiTransport (OPENAI_API_KEY, 429·5xx·연결 실패 최대 2회 재시도)
 * 4) 기본값(미지정·claude-cli) → 공식 Claude 구독 CLI(ClaudeCliTransport)
 */
export function createDefaultTransport(): AiTransport {
  if (isTestMode()) return new FixtureTransport();
  const provider = process.env.BM_AI_PROVIDER?.trim().toLowerCase();
  if (provider === "anthropic") return new AnthropicApiTransport();
  if (provider === "openai") return new OpenAiApiTransport({ maxRetries: OPENAI_RETRY.maxRetries });
  return new ClaudeCliTransport();
}

// ── 설정 화면용 연결 점검 ──────────────────────────────────

const PROVIDER_KEY_ENV = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" } as const;

/**
 * 설정 화면 "연결 시험". BM_AI_PROVIDER가 anthropic·openai면 그 키 환경변수가 비어 있지 않은지만 본다
 * (키 값은 돌려주지 않고 API도 부르지 않는다). 그 밖(미지정·claude-cli)은 지금처럼 `claude auth status`.
 */
export async function checkAiConnection(
  env: Record<string, string | undefined> = process.env,
  checkCli: () => Promise<ClaudeAuthStatus> = () => checkClaudeAuthStatus(),
): Promise<ClaudeAuthStatus> {
  const provider = env.BM_AI_PROVIDER?.trim().toLowerCase();
  if (provider !== "anthropic" && provider !== "openai") return checkCli();
  const keyEnv = PROVIDER_KEY_ENV[provider];
  const present = Boolean(env[keyEnv]?.trim());
  return {
    ok: present,
    loggedIn: present,
    authMethod: keyEnv,
    subscriptionType: null,
    planTier: null,
    email: null,
    latencyMs: null,
    error: present ? null : `BM_AI_PROVIDER=${provider} 모드에는 ${keyEnv} 환경변수가 필요합니다.`,
    provider,
  };
}

// ── 설정 화면용 Claude 구독 연결 상태 점검 ────────────────

export interface AuthCheckOptions extends ClaudeCliOptions {
  timeoutMs?: number;
}

/**
 * `claude auth status`를 비동기로 실행해 로컬 Claude 구독 로그인 상태를 점검한다.
 * 실패해도 throw하지 않고 ok: false와 안내 문장을 반환한다.
 */
export async function checkClaudeAuthStatus(options: AuthCheckOptions = {}): Promise<ClaudeAuthStatus> {
  const bin = options.bin ?? resolveClaudeBin();
  const spawnImpl: ClaudeSpawnFn = options.spawn ?? ((cmd, args, opts) => spawn(cmd, args, opts));
  const env = claudeSubprocessEnv(options.env ?? process.env);
  const timeoutMs = options.timeoutMs ?? 10_000;
  const graceMs = options.killGraceMs ?? 1_000;
  const t0 = Date.now();

  const fail = (error: string): ClaudeAuthStatus => ({
    ok: false,
    loggedIn: false,
    authMethod: null,
    subscriptionType: null,
    planTier: null,
    email: null,
    latencyMs: Date.now() - t0,
    error,
  });

  return new Promise<ClaudeAuthStatus>((resolvePromise) => {
    let settled = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    let child: ReturnType<ClaudeSpawnFn>;

    const finish = (status: ClaudeAuthStatus) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      resolvePromise(status);
    };

    try {
      child = spawnImpl(bin, ["auth", "status"], { env, stdio: ["pipe", "pipe", "pipe"] });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      finish(fail(code === "ENOENT"
        ? `Claude CLI 실행 파일을 찾지 못했습니다(${bin}). Claude Code를 설치해 주세요.`
        : `Claude CLI 상태 확인 실행에 실패했습니다: ${redact(err instanceof Error ? err.message : String(err))}`));
      return;
    }

    child.stdin.on("error", () => {});
    child.stdin.end();

    timeoutTimer = setTimeout(() => {
      if (settled) return;
      killTimer = terminateChild(child, graceMs);
      finish(fail(`Claude CLI 상태 확인이 ${Math.max(1, Math.round(timeoutMs / 1000))}초 안에 끝나지 않았습니다.`));
    }, timeoutMs);
    timeoutTimer.unref?.();

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout.on("data", (c: Buffer | string) => outChunks.push(typeof c === "string" ? Buffer.from(c, "utf8") : c));
    child.stderr.on("data", (c: Buffer | string) => errChunks.push(typeof c === "string" ? Buffer.from(c, "utf8") : c));

    child.on("error", (err: NodeJS.ErrnoException) => {
      finish(fail(err.code === "ENOENT"
        ? `Claude CLI 실행 파일을 찾지 못했습니다(${bin}). Claude Code를 설치해 주세요.`
        : `Claude CLI 상태 확인 실행에 실패했습니다: ${redact(err.message)}`));
    });

    child.on("close", (code) => {
      if (settled) return;
      const latencyMs = Date.now() - t0;
      const cleanOut = stripAnsi(Buffer.concat(outChunks).toString("utf8")).trim();
      const cleanErr = stripAnsi(Buffer.concat(errChunks).toString("utf8")).trim();

      if (!cleanOut) {
        finish(fail(cleanErr ? redact(cleanErr).slice(0, 240) : `Claude CLI가 빈 출력을 반환했습니다(종료 코드 ${String(code)}).`));
        return;
      }

      try {
        const parsed = JSON.parse(cleanOut) as Record<string, unknown>;
        const loggedIn = parsed.loggedIn === true;
        const authMethod = typeof parsed.authMethod === "string" ? parsed.authMethod : null;
        const subscriptionType = typeof parsed.subscriptionType === "string" ? parsed.subscriptionType : null;
        const planTier = typeof parsed.planTier === "string" ? parsed.planTier : null;
        const email = typeof parsed.email === "string" ? parsed.email : null;
        if (!loggedIn) {
          finish({
            ok: false,
            loggedIn: false,
            authMethod,
            subscriptionType,
            planTier,
            email,
            latencyMs,
            error: "Claude 구독에 로그인되어 있지 않습니다. 터미널에서 'claude auth login'을 실행하세요.",
          });
          return;
        }
        finish({
          ok: true,
          loggedIn: true,
          authMethod,
          subscriptionType,
          planTier,
          email,
          latencyMs,
          error: null,
        });
      } catch {
        finish(fail(`Claude CLI 상태 응답을 해석하지 못했습니다: ${redact(cleanOut).slice(0, 120)}`));
      }
    });
  });
}
