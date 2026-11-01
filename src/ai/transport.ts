// AI 전송 계층. 명세: docs/spec/ai.md "경로", "모델 계열별 호출 방식", "전송 계층"
// 키는 이 파일 안의 요청 헤더에만 들어간다. 오류 메시지·로그에 키와 Authorization 헤더를 넣지 않는다.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DomainError } from "@/domain/errors";
import type { Effort } from "@/domain/types";
import { gatewayBaseUrl, isTestMode, readApiKey } from "@/server/settings";
import { estimateCostUsd, modelFamily } from "./models";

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
 * 실패 분류. 공유 실행(privateTo null)의 오류 문장은 이 분류로만 만든다(원응답·게이트웨이 본문을 넣지 않음).
 * format: 모델 응답 형식 오류, http: 게이트웨이 HTTP 오류, timeout: 시간 초과, stream: 스트림 끊김,
 * model: 게이트웨이가 스트림 안에서 보낸 실패, network: 연결 실패, cancel: 취소, config: 키·모델 설정.
 */
export type AiFailureKind = "format" | "http" | "timeout" | "stream" | "model" | "network" | "cancel" | "config";

/** 모델 출력이 JSON이 아니거나 중간에 끊김. 단계 검증이 재시도 대상으로 본다. */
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

/** 키처럼 보이는 문자열을 가린다. 응답 본문을 오류에 넣기 전에 쓴다. */
export function redact(text: string, secrets: (string | null | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join("***");
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer ***")
    .replace(/\bsk-[A-Za-z0-9._-]{6,}/g, "sk-***");
}

function httpError(status: number, body: string, key: string | null): AiCallError {
  const head = redact(body, [key]).replace(/\s+/g, " ").trim().slice(0, 300);
  return new AiCallError(`게이트웨이가 HTTP ${status}로 응답했습니다${head ? `: ${head}` : "."}`, "http", status);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** 헤더 비용이 없으면 토큰 × 단가(src/ai/models.ts MODEL_PRICES)로 채운다. 모르는 모델이면 null 그대로. */
export function fillCost(usage: AiUsage | null, model: string): AiUsage | null {
  if (!usage || usage.costUsd !== null) return usage;
  return { ...usage, costUsd: estimateCostUsd(model, usage) };
}

function costFrom(headers: Headers): number | null {
  const raw = headers.get("x-litellm-response-cost");
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseJsonText(text: string, usage: AiUsage | null): unknown {
  let raw = text.trim();
  // 코드 펜스만 걷어 낸다. 그 밖의 복구는 하지 않는다.
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(raw);
  if (fence) raw = fence[1].trim();
  if (!raw) throw new AiOutputError("모델이 빈 응답을 보냈습니다.", usage);
  try {
    return JSON.parse(raw);
  } catch {
    throw new AiOutputError(`모델 응답이 JSON이 아닙니다: ${raw.slice(0, 120)}`, usage);
  }
}

/** SSE 본문에서 data 값을 하나씩 꺼낸다. 여러 줄 data는 \n으로 잇는다. */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  const flushLine = function* (rawLine: string): Generator<string> {
    const lineText = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (lineText === "") {
      if (data.length) yield data.join("\n");
      data = [];
      return;
    }
    if (lineText.startsWith(":")) return;
    if (lineText.startsWith("data:")) data.push(lineText.slice(5).replace(/^ /, ""));
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const lineText = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        yield* flushLine(lineText);
      }
      if (done) break;
    }
    if (buffer) yield* flushLine(buffer);
    if (data.length) yield data.join("\n");
  } finally {
    reader.releaseLock();
  }
}

function parseEvent(data: string): Record<string, unknown> | null {
  if (data === "[DONE]") return null;
  try {
    const v = JSON.parse(data) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function errorText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const v = value as Record<string, unknown>;
  const msg = typeof v.message === "string" ? v.message : typeof v.error === "object" ? errorText(v.error) : "";
  return msg.slice(0, 300);
}

// ── 계열별 요청 본문 ───────────────────────────────────────

export const ANTHROPIC_MAX_TOKENS = 16000;

export function buildRequest(req: AiCallRequest, baseUrl: string): { url: string; body: Record<string, unknown>; stream: boolean; family: "openai" | "anthropic" | "gemini" } {
  const family = modelFamily(req.model);
  const base = baseUrl.replace(/\/+$/, "");
  if (family === "openai") {
    return {
      family, stream: true, url: `${base}/v1/responses`,
      body: {
        model: req.model,
        stream: true,
        instructions: req.system,
        input: [{ role: "user", content: req.user }],
        text: { format: { type: "json_schema", name: req.schemaName, schema: req.jsonSchema, strict: true } },
        reasoning: { effort: req.effort },
      },
    };
  }
  if (family === "anthropic") {
    return {
      family, stream: true, url: `${base}/v1/messages`,
      body: {
        model: req.model,
        max_tokens: ANTHROPIC_MAX_TOKENS,
        stream: true,
        system: req.system,
        messages: [{ role: "user", content: req.user }],
        tools: [{ name: "emit", description: `${req.schemaName} 단계 결과를 이 도구 하나로 낸다. 입력은 스키마를 정확히 따른다.`, input_schema: req.jsonSchema }],
        tool_choice: { type: "tool", name: "emit" },
        output_config: { effort: req.effort },
      },
    };
  }
  if (family === "gemini") {
    return {
      family, stream: false, url: `${base}/v1/chat/completions`,
      body: {
        model: req.model,
        messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }],
        response_format: { type: "json_schema", json_schema: { name: req.schemaName, schema: req.jsonSchema, strict: true } },
        reasoning_effort: req.effort,
      },
    };
  }
  throw aiFailed(`모델 "${req.model}"의 호출 방식을 모릅니다. gpt-*, codex, claude-*, anthropic/*, gemini-* 중에서 고르세요.`);
}

function authHeaders(family: "openai" | "anthropic" | "gemini", key: string): Record<string, string> {
  if (family === "anthropic") return { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" };
  return { authorization: `Bearer ${key}`, "content-type": "application/json" };
}

// ── 응답 해석 ──────────────────────────────────────────────

async function readResponsesStream(res: Response, cost: number | null): Promise<{ output: unknown; usage: AiUsage; model: string | null }> {
  let text = "";
  let usage: AiUsage = { inputTokens: null, outputTokens: null, costUsd: cost };
  let model: string | null = null;
  let completed = false;
  let finalText: string | null = null;
  for await (const data of readSse(res.body!)) {
    const ev = parseEvent(data);
    if (!ev) continue;
    const type = ev.type;
    if (type === "response.output_text.delta" && typeof ev.delta === "string") text += ev.delta;
    else if (type === "response.completed") {
      completed = true;
      const r = (ev.response ?? {}) as Record<string, unknown>;
      const u = (r.usage ?? {}) as Record<string, unknown>;
      usage = { inputTokens: num(u.input_tokens), outputTokens: num(u.output_tokens), costUsd: cost };
      if (typeof r.model === "string") model = r.model;
      // 델타가 하나도 없었을 때를 위해 최종 응답의 본문도 모아 둔다.
      const outputs = Array.isArray(r.output) ? r.output : [];
      const parts: string[] = [];
      for (const o of outputs as Record<string, unknown>[]) {
        if (o?.type !== "message" || !Array.isArray(o.content)) continue;
        for (const c of o.content as Record<string, unknown>[]) if (c?.type === "output_text" && typeof c.text === "string") parts.push(c.text);
      }
      if (parts.length) finalText = parts.join("");
    } else if (type === "response.incomplete") {
      throw new AiOutputError("모델 응답이 중간에 끊겼습니다(response.incomplete).", usage);
    } else if (type === "response.failed" || type === "error") {
      const detail = errorText((ev.response as Record<string, unknown> | undefined)?.error ?? ev.error ?? ev);
      throw aiFailed(`모델 호출이 실패했습니다${detail ? `: ${detail}` : "."}`, "model");
    }
  }
  if (!completed) throw new AiOutputError("모델 응답 스트림이 완료 신호 없이 끝났습니다.", usage, "stream");
  return { output: parseJsonText(text || finalText || "", usage), usage, model };
}

async function readMessagesStream(res: Response, cost: number | null): Promise<{ output: unknown; usage: AiUsage; model: string | null }> {
  let json = "";
  let sawTool = false;
  let stopReason: string | null = null;
  let model: string | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let toolIndex: number | null = null;
  let fromStart = false; // 시작 블록의 input을 임시로 쓰는 중인지
  for await (const data of readSse(res.body!)) {
    const ev = parseEvent(data);
    if (!ev) continue;
    const type = ev.type;
    if (type === "message_start") {
      const m = (ev.message ?? {}) as Record<string, unknown>;
      if (typeof m.model === "string") model = m.model;
      const u = (m.usage ?? {}) as Record<string, unknown>;
      inputTokens = num(u.input_tokens) ?? inputTokens;
      outputTokens = num(u.output_tokens) ?? outputTokens;
    } else if (type === "content_block_start") {
      const block = (ev.content_block ?? {}) as Record<string, unknown>;
      if (block.type === "tool_use" && toolIndex === null) {
        sawTool = true;
        toolIndex = num(ev.index);
        // 일부 중계는 input을 시작 블록에 통째로 싣는다.
        if (block.input && typeof block.input === "object" && Object.keys(block.input).length) {
          json = JSON.stringify(block.input);
          fromStart = true;
        }
      }
    } else if (type === "content_block_delta") {
      const delta = (ev.delta ?? {}) as Record<string, unknown>;
      if (delta.type === "input_json_delta" && typeof delta.partial_json === "string" && (toolIndex === null || num(ev.index) === toolIndex)) {
        if (fromStart) {
          json = "";
          fromStart = false;
        }
        json += delta.partial_json;
        sawTool = true;
      }
    } else if (type === "message_delta") {
      const d = (ev.delta ?? {}) as Record<string, unknown>;
      if (typeof d.stop_reason === "string") stopReason = d.stop_reason;
      const u = (ev.usage ?? {}) as Record<string, unknown>;
      inputTokens = num(u.input_tokens) ?? inputTokens;
      outputTokens = num(u.output_tokens) ?? outputTokens;
    } else if (type === "error") {
      const detail = errorText(ev.error ?? ev);
      throw aiFailed(`모델 호출이 실패했습니다${detail ? `: ${detail}` : "."}`, "model");
    }
  }
  const usage: AiUsage = { inputTokens, outputTokens, costUsd: cost };
  if (stopReason === "max_tokens") throw new AiOutputError(`모델 응답이 최대 길이(${ANTHROPIC_MAX_TOKENS} 토큰)에서 끊겼습니다.`, usage);
  if (!sawTool) throw new AiOutputError("모델이 emit 도구로 답하지 않았습니다.", usage);
  return { output: parseJsonText(json, usage), usage, model };
}

async function readChatResponse(res: Response, cost: number | null): Promise<{ output: unknown; usage: AiUsage; model: string | null }> {
  const raw = await res.text();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new AiOutputError("게이트웨이 응답이 JSON이 아닙니다.");
  }
  const u = (body.usage ?? {}) as Record<string, unknown>;
  const usage: AiUsage = { inputTokens: num(u.prompt_tokens), outputTokens: num(u.completion_tokens), costUsd: cost };
  const choice = (Array.isArray(body.choices) ? body.choices[0] : null) as Record<string, unknown> | null;
  const message = (choice?.message ?? {}) as Record<string, unknown>;
  if (choice?.finish_reason === "length") throw new AiOutputError("모델 응답이 최대 길이에서 끊겼습니다.", usage);
  const content = typeof message.content === "string" ? message.content : "";
  return { output: parseJsonText(content, usage), usage, model: typeof body.model === "string" ? body.model : null };
}

// ── 실제 transport ────────────────────────────────────────

export interface LabGatewayOptions {
  baseUrl?: string;
  /** 키를 주는 함수. 기본은 settings.readApiKey. */
  apiKey?: () => string | null;
  fetch?: typeof fetch;
}

const NO_KEY = "실험실 게이트웨이 키가 없습니다. LAB_API_KEY 환경변수나 macOS 키체인(aitestbed-team-key)에 키를 넣은 뒤 서버를 다시 시작하세요.";

function combinedSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

function networkError(error: unknown, timeoutMs: number): DomainError {
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError") return aiFailed(`모델 응답이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다.`, "timeout");
  if (name === "AbortError") return aiFailed("모델 호출이 취소되었습니다.", "cancel");
  return aiFailed("게이트웨이에 연결하지 못했습니다. 네트워크와 게이트웨이 주소를 확인하세요.", "network");
}

export class LabGatewayTransport implements AiTransport {
  private readonly baseUrl: string;
  private readonly apiKey: () => string | null;
  private readonly fetchImpl: typeof fetch;

  constructor(options: LabGatewayOptions = {}) {
    this.baseUrl = options.baseUrl ?? gatewayBaseUrl();
    this.apiKey = options.apiKey ?? readApiKey;
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
  }

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    const built = buildRequest(req, this.baseUrl);
    const key = this.apiKey();
    if (!key) throw aiFailed(NO_KEY);
    const signal = combinedSignal(req.timeoutMs, req.signal);
    const t0 = Date.now();
    let res: Response;
    try {
      res = await this.fetchImpl(built.url, {
        method: "POST",
        headers: { ...authHeaders(built.family, key), accept: built.stream ? "text/event-stream" : "application/json" },
        body: JSON.stringify(built.body),
        signal,
      });
    } catch (error) {
      throw networkError(error, req.timeoutMs);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw httpError(res.status, body, key);
    }
    const cost = costFrom(res.headers);
    try {
      if (built.stream && !res.body) throw new AiOutputError("게이트웨이가 빈 스트림을 보냈습니다.");
      const read = built.family === "openai" ? await readResponsesStream(res, cost)
        : built.family === "anthropic" ? await readMessagesStream(res, cost)
          : await readChatResponse(res, cost);
      return { output: read.output, usage: fillCost(read.usage, req.model), model: read.model ?? req.model };
    } catch (error) {
      if (error instanceof AiOutputError) throw new AiOutputError(error.message, fillCost(error.usage, req.model), error.kind);
      if (error instanceof DomainError) throw error;
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") throw networkError(error, req.timeoutMs);
      // 응답 헤더를 받은 뒤 본문이 끊겼다(연결 종료 등). 재시도 대상.
      const sec = Math.round((Date.now() - t0) / 1000);
      throw new AiOutputError(`모델 응답 스트림이 ${sec}초 뒤 끊겼습니다.`, null, "stream");
    }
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
    // 목적 비교는 사례가 없어 따로 둔다: compare.goal.json이 있으면 그것을 쓴다.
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

/** 서버가 쓸 transport를 고르는 유일한 곳. 테스트 모드면 고정 응답, 아니면 실험실 게이트웨이. */
export function createDefaultTransport(): AiTransport {
  return isTestMode() ? new FixtureTransport() : new LabGatewayTransport();
}

// ── 설정 화면용 ──────────────────────────────────────────

export interface GatewayPing {
  ok: boolean;
  latencyMs: number;
  spendUsd: number | null;
  models: string[];
  error: string | null;
}

async function getModels(options: LabGatewayOptions, timeoutMs: number): Promise<{ res: Response; models: string[]; latencyMs: number }> {
  const key = (options.apiKey ?? readApiKey)();
  if (!key) throw aiFailed(NO_KEY);
  const base = (options.baseUrl ?? gatewayBaseUrl()).replace(/\/+$/, "");
  const fetchImpl = options.fetch ?? fetch;
  const t0 = Date.now();
  let res: Response;
  try {
    res = await fetchImpl(`${base}/v1/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw networkError(error, timeoutMs);
  }
  const latencyMs = Date.now() - t0;
  const raw = await res.text().catch(() => "");
  if (!res.ok) throw httpError(res.status, raw, key);
  let models: string[] = [];
  try {
    const body = JSON.parse(raw) as { data?: { id?: unknown }[] };
    models = (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string").sort();
  } catch {
    throw aiFailed("모델 목록 응답이 JSON이 아닙니다.");
  }
  return { res, models, latencyMs };
}

/** GET /v1/models. 정렬된 모델 id 목록. */
export async function listModels(options: LabGatewayOptions = {}): Promise<string[]> {
  return (await getModels(options, 15_000)).models;
}

/** 연결 시험. 실패해도 throw하지 않고 ok:false와 오류 문장을 돌려준다. */
export async function pingGateway(options: LabGatewayOptions = {}): Promise<GatewayPing> {
  const t0 = Date.now();
  try {
    const { res, models, latencyMs } = await getModels(options, 15_000);
    const spendRaw = res.headers.get("x-litellm-key-spend");
    const spend = spendRaw === null || spendRaw.trim() === "" ? null : Number(spendRaw);
    return { ok: true, latencyMs, spendUsd: spend !== null && Number.isFinite(spend) ? spend : null, models, error: null };
  } catch (error) {
    const message = error instanceof DomainError ? error.message : "게이트웨이 연결 시험 중 알 수 없는 오류가 났습니다.";
    return { ok: false, latencyMs: Date.now() - t0, spendUsd: null, models: [], error: message };
  }
}
