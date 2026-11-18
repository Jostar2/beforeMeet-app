// AI 전송 계층: 공식 Claude Code 구독 CLI(`claude -p`) 헤드리스 호출 및 테스트 고정 응답.
// 상용 API 키나 외부 중계 게이트웨이는 사용하지 않으며, 자식 프로세스 환경에서 API 키 변수를 제거해
// 로컬에 로그인된 Claude 구독(claude.ai)으로만 실행한다.
import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DomainError } from "@/domain/errors";
import type { Effort } from "@/domain/types";
import type { ClaudeAuthStatus } from "@/domain/view-types";
import { isTestMode, resolveClaudeBin } from "@/server/settings";
import { estimateCostUsd } from "./models";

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
}

/**
 * 실패 분류. 공유 실행(privateTo null)의 오류 문장은 이 분류로만 만든다(원응답을 넣지 않음).
 * format: 모델 응답 형식 오류, http: 원격 HTTP 오류, timeout: 시간 초과, stream: 출력 끊김,
 * model: CLI/모델 실행 실패, network: 프로세스 기동·연결 실패, cancel: 취소, config: CLI 설치·구독 로그인·모델 설정.
 */
export type AiFailureKind = "format" | "http" | "timeout" | "stream" | "model" | "network" | "cancel" | "config";

/** 모델 출력이 JSON이 아니거나 스키마 재시도 한도를 넘김. 단계 검증이 재시도 대상으로 본다. */
export class AiOutputError extends Error {
  constructor(message: string, public readonly usage: AiUsage | null = null, public readonly kind: "format" | "stream" = "format") {
    super(message);
    this.name = "AiOutputError";
  }
}

/** 재시도하지 않는 전송 실패. message는 자세한 문장(본인 전용 실행·서버 콘솔용), kind·status로 공유 문장을 만든다. */
export class AiCallError extends DomainError {
  constructor(message: string, public readonly kind: AiFailureKind, public readonly status: number | null = null) {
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

/** 자식 프로세스에서 제거할 환경변수 목록. 오직 로컬 Claude 구독(claude.ai)으로만 실행되게 보장한다. */
export const STRIPPED_SUBPROCESS_ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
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
          if (/not logged in|auth login|unauthorized|authentication/i.test(cleanErr)) {
            finishReject(aiFailed(`Claude 구독 로그인이 필요합니다. 터미널에서 'claude auth login'을 실행하세요.`, "config"));
            return;
          }
          if (code !== 0) {
            const detail = redact(cleanErr).replace(/\s+/g, " ").trim().slice(0, 240);
            finishReject(aiFailed(`Claude CLI가 종료 코드 ${String(code)}로 실패했습니다${detail ? `: ${detail}` : "."}`, "model"));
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
            finishReject(aiFailed(`Claude CLI가 종료 코드 ${String(code)}로 실패했습니다${detail ? `: ${detail}` : "."}`, "model"));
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
          const rawMsg = typeof parsed.result === "string" && parsed.result.trim()
            ? parsed.result
            : typeof parsed.error === "string" && parsed.error.trim()
              ? parsed.error
              : cleanErr;
          const detail = redact(rawMsg).replace(/\s+/g, " ").trim().slice(0, 240);
          const kind: AiFailureKind = /not logged in|auth login|unauthorized|authentication/i.test(detail) ? "config" : "model";
          finishReject(aiFailed(`Claude CLI 호출이 실패했습니다${detail ? `: ${detail}` : "."}`, kind));
          return;
        }

        if (code !== 0 && parsed.structured_output === undefined && parsed.result === undefined) {
          const detail = redact(cleanErr).replace(/\s+/g, " ").trim().slice(0, 240);
          finishReject(aiFailed(`Claude CLI가 종료 코드 ${String(code)}로 실패했습니다${detail ? `: ${detail}` : "."}`, "model"));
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
    if (value === undefined) throw aiFailed(`고정 응답 ${file}의 자리표시자 ${template}에 맞는 입력이 없습니다. e2e/fixtures/ai/README.md의 조건을 확인하세요.`);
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
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(req.schemaName)) throw aiFailed("고정 응답 이름이 올바르지 않습니다.");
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
    if (raw === null) throw aiFailed(`고정 응답 파일 ${candidates[0]}이 없습니다.`);
    let template: unknown;
    try {
      template = JSON.parse(raw);
    } catch {
      throw aiFailed(`고정 응답 ${file}이 JSON이 아닙니다.`);
    }
    return { output: fillTemplate(template, req.input, file), usage: null, model: "fixture" };
  }
}

// ── 선택형 OpenAI 직접 API transport (BM_AI_PROVIDER=openai 전환 시 사용) ──

export interface OpenAiApiOptions {
  apiKey?: () => string | null;
  baseUrl?: string;
  defaultModel?: string;
  fetch?: typeof fetch;
}

/** Claude 모델 ID가 단계 설정에 저장돼 있어도 BM_AI_PROVIDER=openai 전환 시 코드 수정 없이 바로 매핑한다. */
export function toOpenAiModel(model: string, fallback: string = process.env.BM_OPENAI_MODEL || "gpt-5-mini"): string {
  const name = model.trim();
  if (!name || name.toLowerCase().startsWith("claude-") || name === "sonnet" || name === "opus") {
    return fallback;
  }
  return name;
}

export class OpenAiApiTransport implements AiTransport {
  private readonly apiKey: () => string | null;
  private readonly baseUrl: string;
  private readonly defaultModel: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAiApiOptions = {}) {
    this.apiKey = options.apiKey ?? (() => process.env.OPENAI_API_KEY?.trim() || null);
    this.baseUrl = (options.baseUrl ?? process.env.BM_OPENAI_BASE_URL ?? "https://api.openai.com").replace(/\/+$/, "");
    this.defaultModel = options.defaultModel;
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
  }

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    const key = this.apiKey();
    if (!key) throw aiFailed("BM_AI_PROVIDER=openai 모드에는 OPENAI_API_KEY 환경변수가 필요합니다.", "config");
    const targetModel = toOpenAiModel(req.model, this.defaultModel);
    const timeout = AbortSignal.timeout(req.timeoutMs);
    const signal = req.signal ? AbortSignal.any([timeout, req.signal]) : timeout;

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/v1/responses`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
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
        }),
        signal,
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError") throw aiFailed(`OpenAI 응답이 ${Math.max(1, Math.round(req.timeoutMs / 1000))}초 안에 끝나지 않았습니다.`, "timeout");
      if (name === "AbortError") throw aiFailed("OpenAI 호출이 취소되었습니다.", "cancel");
      throw aiFailed("OpenAI API 서버에 연결하지 못했습니다.", "network");
    }

    const raw = await res.text().catch(() => "");
    if (!res.ok) {
      const detail = redact(raw, [key]).replace(/\s+/g, " ").trim().slice(0, 240);
      throw new AiCallError(`OpenAI API가 HTTP ${res.status}로 응답했습니다${detail ? `: ${detail}` : "."}`, "http", res.status);
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      throw new AiOutputError("OpenAI API 응답이 JSON이 아닙니다.");
    }

    const u = (body.usage ?? {}) as Record<string, unknown>;
    const usage = fillCost({
      inputTokens: num(u.input_tokens),
      outputTokens: num(u.output_tokens),
      costUsd: null,
    }, targetModel);

    let outText = typeof body.output_text === "string" ? body.output_text : "";
    if (!outText && Array.isArray(body.output)) {
      const parts: string[] = [];
      for (const item of body.output as Record<string, unknown>[]) {
        if (item?.type !== "message" || !Array.isArray(item.content)) continue;
        for (const c of item.content as Record<string, unknown>[]) {
          if (c?.type === "output_text" && typeof c.text === "string") parts.push(c.text);
        }
      }
      outText = parts.join("");
    }

    return {
      output: parseJsonText(outText, usage),
      usage,
      model: typeof body.model === "string" ? body.model : targetModel,
    };
  }
}

/**
 * 서버가 쓸 transport를 고르는 유일한 곳.
 * 1) 테스트 모드(BM_TEST_MODE=1 & BM_AI_TRANSPORT=fixture) → FixtureTransport
 * 2) BM_AI_PROVIDER=openai → OpenAiApiTransport (향후 OPENAI_API_KEY 연결 시 무수정 전환용)
 * 3) 기본값 → 공식 Claude 구독 CLI(ClaudeCliTransport)
 */
export function createDefaultTransport(): AiTransport {
  if (isTestMode()) return new FixtureTransport();
  if (process.env.BM_AI_PROVIDER?.trim().toLowerCase() === "openai") return new OpenAiApiTransport();
  return new ClaudeCliTransport();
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
