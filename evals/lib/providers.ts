// 평가 대상(제품 단계) 전송·모델 고르기. 명세: docs/spec/ai.md "평가", evals/README.md
// 제품 단계(extract·cases·compare 등)만 --provider·--model로 바꾸고, 시뮬레이션 참석자·판정기는
// 모든 실행에서 구독 CLI(ClaudeCliTransport)의 Sonnet으로 고정한다(모델 간 비교를 공정하게).
// 키 격리: 상용 키는 그 provider를 고른 실제 실행에서만 읽고, 값은 로그·결과·오류 문장 어디에도 적지 않는다.
import { SELECTABLE_MODELS, STAGE_DEFAULTS, isSelectableModel, modelPrice } from "@/ai/models";
import {
  AiCallError, AnthropicApiTransport, ClaudeCliTransport, OpenAiApiTransport, toCliModel,
  type AiCallRequest, type AiCallResult, type AiTransport,
} from "@/ai/transport";
import { DryTransport } from "./dry";
import { EVAL_MODELS } from "./pipeline";

export const PRODUCT_PROVIDERS = ["claude-cli", "openai", "anthropic"] as const;
export type ProductProvider = (typeof PRODUCT_PROVIDERS)[number];

export function isProductProvider(value: string): value is ProductProvider {
  return (PRODUCT_PROVIDERS as readonly string[]).includes(value);
}

/** 결과에 적는 제품 단계 전송·모델. */
export interface ProductInfo {
  provider: ProductProvider;
  /** 실제로 쓴 전송 클래스(--dry면 DryTransport). */
  transport: string;
  /** 모든 제품 단계에 쓴 모델(--model). null이면 단계 설정(STAGE_DEFAULTS) 그대로. */
  model: string | null;
  /** 단가표(MODEL_PRICES)에 있어 비용을 추정할 수 있는지. false면 비용은 null, 토큰만 적는다. */
  priced: boolean;
  /** 평가 실행기가 감싼 재시도(429·5xx). 전송 자체 재시도는 여기 없다. */
  retry: RetryPolicy | null;
  /** OpenAI 호출 주소(origin+path). 그 밖은 null. */
  endpoint: string | null;
}

/** 결과에 적는 시뮬레이션 참석자·판정기 전송·모델. */
export interface EvaluatorInfo {
  provider: "claude-cli" | "dry";
  transport: string;
  /** 구독 CLI에 실제로 넘긴 --model 별칭. --dry면 null. */
  cliModel: { sim: string; judge: string } | null;
}

export interface RetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
}

/** OpenAiApiTransport는 429·5xx를 재시도하지 않는다. 평가 실행기에서만 짧게 감싼다(2초, 4초). */
export const OPENAI_RETRY: RetryPolicy = { maxRetries: 2, baseDelayMs: 2_000 };

const MODEL_NAME = /^[A-Za-z0-9._:/-]{1,80}$/;
const KEY_ENV = { openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY" } as const;
const OPENAI_DEFAULT_BASE = "https://api.openai.com";

/** toOpenAiModel이 BM_OPENAI_MODEL로 바꿔 버리는 이름. */
function isClaudeName(model: string): boolean {
  const n = model.trim().toLowerCase();
  return n.startsWith("claude-") || n === "sonnet" || n === "opus";
}

/**
 * --provider·--model 조합 검사. 전송이 이름을 조용히 바꾸는 조합을 막는다
 * (CLI는 opus가 아닌 이름을 전부 sonnet으로, OpenAI 전송은 claude-*를 BM_OPENAI_MODEL로 바꾼다).
 */
export function checkProductModel(provider: ProductProvider, model: string | null): void {
  if (model !== null && !MODEL_NAME.test(model)) throw new Error("--model 이름 형식이 맞지 않습니다(영문·숫자·._:/- 80자 이내).");
  if (provider === "openai") {
    if (model === null) throw new Error("--provider openai에는 --model이 필요합니다(예: --model gpt-6.1-terra).");
    if (isClaudeName(model)) throw new Error(`--provider openai로는 Claude 모델(${model})을 부르지 않습니다. --provider claude-cli 또는 anthropic을 쓰세요.`);
    return;
  }
  if (model !== null && !isSelectableModel(model)) {
    throw new Error(`--provider ${provider}의 --model은 ${SELECTABLE_MODELS.join(", ")} 중 하나입니다(받은 값: ${model}).`);
  }
}

function normalizeModel(provider: ProductProvider, model: string | null): string | null {
  if (model === null) return null;
  return provider === "openai" ? model.trim() : model.trim().toLowerCase();
}

function isPriced(model: string | null): boolean {
  return model === null ? Object.values(STAGE_DEFAULTS).every((s) => modelPrice(s.model) !== null) : modelPrice(model) !== null;
}

/** 키 값이 아니라 이름만 오류에 쓴다. */
function readKey(provider: keyof typeof KEY_ENV, env: Record<string, string | undefined>): string {
  const name = KEY_ENV[provider];
  const value = env[name]?.trim();
  if (!value) throw new Error(`--provider ${provider}에는 ${name} 환경변수가 필요합니다. AI를 부르지 않고 끝냅니다.`);
  return value;
}

function openAiEndpoint(env: Record<string, string | undefined>): string {
  const raw = env.BM_OPENAI_BASE_URL?.trim() || OPENAI_DEFAULT_BASE;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("BM_OPENAI_BASE_URL이 URL 형식이 아닙니다.");
  }
  if (url.username || url.password || url.search) throw new Error("BM_OPENAI_BASE_URL에는 계정 정보·쿼리를 넣지 않습니다.");
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export interface EvalSetup {
  /** 제품 단계 전송(감싸기 전). */
  product: AiTransport;
  /** 시뮬레이션 참석자·판정기 전송(감싸기 전). 언제나 구독 CLI(또는 --dry 고정 응답). */
  evaluator: AiTransport;
  productInfo: ProductInfo;
  evaluatorInfo: EvaluatorInfo;
}

/**
 * 실행 옵션으로 두 전송을 만든다. --dry면 어떤 키도 읽지 않고 AI를 부르는 전송도 만들지 않는다.
 * 상용 키는 고른 provider의 것 하나만 env에서 읽는다(OpenAiApiTransport·AnthropicApiTransport에 함수로 넘긴다).
 * 구독 CLI 자식 프로세스 환경에서 상용 키를 지우는 것은 ClaudeCliTransport가 그대로 한다.
 */
export function createEvalSetup(
  opts: { provider: ProductProvider; model: string | null; dry: boolean },
  env: Record<string, string | undefined> = process.env,
): EvalSetup {
  checkProductModel(opts.provider, opts.model);
  const model = normalizeModel(opts.provider, opts.model);
  const base = { provider: opts.provider, model, priced: isPriced(model) };
  if (opts.dry) {
    return {
      product: new DryTransport(),
      evaluator: new DryTransport(),
      productInfo: { ...base, transport: "DryTransport", retry: null, endpoint: null },
      evaluatorInfo: { provider: "dry", transport: "DryTransport", cliModel: null },
    };
  }
  const evaluatorInfo: EvaluatorInfo = {
    provider: "claude-cli",
    transport: "ClaudeCliTransport",
    cliModel: { sim: toCliModel(EVAL_MODELS.sim.model), judge: toCliModel(EVAL_MODELS.judge.model) },
  };
  if (opts.provider === "openai") {
    const key = readKey("openai", env);
    const endpoint = openAiEndpoint(env);
    return {
      product: new OpenAiApiTransport({ apiKey: () => key, baseUrl: endpoint, defaultModel: model! }),
      evaluator: new ClaudeCliTransport(),
      productInfo: { ...base, transport: "OpenAiApiTransport", retry: OPENAI_RETRY, endpoint },
      evaluatorInfo,
    };
  }
  if (opts.provider === "anthropic") {
    const key = readKey("anthropic", env);
    // AnthropicApiTransport는 SDK가 429·5xx를 2회 재시도하므로 실행기에서 다시 감싸지 않는다.
    return {
      product: new AnthropicApiTransport({ apiKey: () => key }),
      evaluator: new ClaudeCliTransport(),
      productInfo: { ...base, transport: "AnthropicApiTransport", retry: null, endpoint: null },
      evaluatorInfo,
    };
  }
  return {
    product: new ClaudeCliTransport(),
    evaluator: new ClaudeCliTransport(),
    productInfo: { ...base, transport: "ClaudeCliTransport", retry: null, endpoint: null },
    evaluatorInfo,
  };
}

/** 제품 단계 요청의 모델을 --model로 바꾼다. 단계 설정(DB)은 그대로 두므로 제품의 나머지 동작(effort·사용량 판정)은 같다. */
export class ModelOverrideTransport implements AiTransport {
  constructor(private readonly inner: AiTransport, readonly model: string) {}

  callStructured(req: AiCallRequest): Promise<AiCallResult> {
    return this.inner.callStructured({ ...req, model: this.model });
  }
}

export function isRetryableHttp(error: unknown): boolean {
  return error instanceof AiCallError && error.kind === "http" && error.status !== null && (error.status === 429 || error.status >= 500);
}

/** 429·5xx만 지수 대기 후 다시 보낸다. 시도마다 안쪽 RecordingTransport가 따로 기록·계수한다. */
export class RetryTransport implements AiTransport {
  constructor(
    private readonly inner: AiTransport,
    private readonly policy: RetryPolicy,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    private readonly onRetry: (line: string) => void = () => {},
  ) {}

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.inner.callStructured(req);
      } catch (error) {
        if (attempt >= this.policy.maxRetries || !isRetryableHttp(error) || req.signal?.aborted) throw error;
        const waitMs = this.policy.baseDelayMs * 2 ** attempt;
        this.onRetry(`${req.schemaName} HTTP ${(error as AiCallError).status} → ${waitMs / 1000}초 뒤 재시도(${attempt + 1}/${this.policy.maxRetries})`);
        await this.sleep(waitMs);
      }
    }
  }
}

/** --provider·--model 없이 넘어온 evaluate() 호출(테스트·기존 호출)용 기본 기록값. */
export function defaultProductInfo(dry: boolean): ProductInfo {
  return { provider: "claude-cli", transport: dry ? "DryTransport" : "ClaudeCliTransport", model: null, priced: isPriced(null), retry: null, endpoint: null };
}

export function defaultEvaluatorInfo(dry: boolean): EvaluatorInfo {
  return dry
    ? { provider: "dry", transport: "DryTransport", cliModel: null }
    : { provider: "claude-cli", transport: "ClaudeCliTransport", cliModel: { sim: toCliModel(EVAL_MODELS.sim.model), judge: toCliModel(EVAL_MODELS.judge.model) } };
}
