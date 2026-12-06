// 호출 기록, 비용 추정, 예산 상한. 모든 평가 호출은 RecordingTransport를 지난다.
// 오류 문장은 redact 후 저장한다.
import { DomainError } from "@/domain/errors";
import { MODEL_PRICES, estimateCostUsd as estimateModelCostUsd, modelPrice } from "@/ai/models";
import { redact, type AiCallRequest, type AiCallResult, type AiTransport, type AiUsage } from "@/ai/transport";

/**
 * 1M 토큰당 USD 추정 단가. 앱과 같은 표(src/ai/models.ts MODEL_PRICES)를 그대로 쓴다.
 * 결과 JSON의 pricesPerMTokUsd·보고서가 이 이름으로 기록하므로 이름을 남겨 둔다.
 */
export const PRICES = MODEL_PRICES;

export function estimateCostUsd(model: string, usage: AiUsage | null): number | null {
  return estimateModelCostUsd(model, usage);
}

/** 프롬프트 글자 수로 입력 비용 하한을 어림한다(한국어·JSON 혼합 약 2자/토큰). 예산 검사 전용. */
export function roughInputCostUsd(model: string, chars: number): number {
  const p = modelPrice(model);
  return p ? (chars / 2) * p.input / 1_000_000 : 0;
}

export interface CallRecord {
  seq: number;
  scenarioId: string;
  run: number;
  /** product: 제품 단계(평가 대상), evaluator: 시뮬레이션 참석자·판정기. 이 구분이 없는 실행기도 있다. */
  side?: CallSide;
  schema: string; // extract | cases | compare | sim-answer | judge
  /** 요청한 모델(단가·예산 계산 기준). */
  model: string;
  /** 전송이 돌려준 실제 응답 모델. 실패하면 null. */
  resolvedModel: string | null;
  effort: string;
  promptChars: number;
  /** 입력 요약(역할·안건·개수). 원문은 넣지 않는다. */
  inputSummary: string;
  startedAt: string;
  latencyMs: number;
  ok: boolean;
  error: string | null;
  usage: AiUsage | null;
  /** 헤더 비용이 있으면 그것, 없으면 토큰×단가 추정. */
  costUsd: number | null;
  costSource: "header" | "estimate" | null;
}

export type CallSide = "product" | "evaluator";

export class Budget {
  readonly calls: CallRecord[] = [];
  private reserved = 0;
  private seq = 0;
  refused = 0;
  /** 호출 수 상한(maxCalls)으로 보내지 않은 호출 수. */
  callLimitRefused = 0;

  private active = 0;
  private readonly waiting: (() => void)[] = [];

  /**
   * maxConcurrent: 동시에 보내는 호출 수 상한(시나리오를 함께 돌릴 때).
   * maxCalls: 보낼 호출 수 상한. 단가를 모르는 모델은 예산이 막지 못하므로 이것으로 폭주를 막는다. null이면 없음.
   */
  constructor(readonly limitUsd: number | null, readonly maxConcurrent = 6, readonly maxCalls: number | null = null) {}

  /** 보낸 호출 수가 상한 아래인지. 보낸 호출마다 nextSeq()가 1씩 올리므로 seq가 곧 보낸 수다. */
  withinCallLimit(): boolean {
    return this.maxCalls === null || this.seq < this.maxCalls;
  }

  async acquire(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active++;
      return;
    }
    await new Promise<void>((r) => this.waiting.push(r));
  }

  releaseSlot(): void {
    const next = this.waiting.shift();
    if (next) next(); // 자리를 그대로 넘긴다
    else this.active--;
  }

  spent(): number {
    // costUsd가 null인 호출은 비용을 모르지만 0원이 아니다. 프롬프트 글자 수로 하한을 더한다(보수적 상한 쪽).
    return this.calls.reduce((sum, c) => sum + (c.costUsd ?? roughInputCostUsd(c.model, c.promptChars)), 0);
  }

  /** 호출 전에 부른다. 상한을 넘으면 false. */
  reserve(amount: number): boolean {
    if (this.limitUsd !== null && this.spent() + this.reserved + amount > this.limitUsd) return false;
    this.reserved += amount;
    return true;
  }

  release(amount: number): void {
    this.reserved = Math.max(0, this.reserved - amount);
  }

  nextSeq(): number {
    return ++this.seq;
  }
}

export class BudgetExceededError extends DomainError {
  constructor(limit: number, spent: number) {
    super("ai_failed", `평가 예산 $${limit.toFixed(2)}에 닿아 호출하지 않았습니다(지금까지 약 $${spent.toFixed(3)}).`);
    this.name = "BudgetExceededError";
  }
}

export class CallLimitError extends DomainError {
  constructor(limit: number) {
    super("ai_failed", `평가 호출 상한 ${limit}회에 닿아 호출하지 않았습니다(--max-calls).`);
    this.name = "CallLimitError";
  }
}

/** 안쪽 transport를 감싸 호출마다 지연·토큰·비용·오류를 남긴다. 시나리오·실행 번호(와 제품/평가 구분)를 붙인다. */
export class RecordingTransport implements AiTransport {
  constructor(
    private readonly inner: AiTransport,
    private readonly budget: Budget,
    private readonly tag: { scenarioId: string; run: number; side?: CallSide },
  ) {}

  async callStructured(req: AiCallRequest): Promise<AiCallResult> {
    await this.budget.acquire();
    try {
      return await this.record(req);
    } finally {
      this.budget.releaseSlot();
    }
  }

  private async record(req: AiCallRequest): Promise<AiCallResult> {
    const promptChars = req.system.length + req.user.length;
    if (!this.budget.withinCallLimit()) {
      this.budget.callLimitRefused++;
      throw new CallLimitError(this.budget.maxCalls ?? 0);
    }
    const hold = roughInputCostUsd(req.model, promptChars);
    if (!this.budget.reserve(hold)) {
      this.budget.refused++;
      throw new BudgetExceededError(this.budget.limitUsd ?? 0, this.budget.spent());
    }
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    const base = {
      seq: this.budget.nextSeq(), ...this.tag, schema: req.schemaName, model: req.model, effort: req.effort,
      promptChars, inputSummary: describeInput(req.schemaName, req.input), startedAt,
    };
    try {
      const res = await this.inner.callStructured(req);
      const header = res.usage?.costUsd ?? null;
      const est = estimateCostUsd(req.model, res.usage);
      this.budget.calls.push({
        ...base, resolvedModel: res.model, latencyMs: Date.now() - t0, ok: true, error: null, usage: res.usage,
        costUsd: header ?? est, costSource: header !== null ? "header" : est !== null ? "estimate" : null,
      });
      return res;
    } catch (error) {
      const usage = (error as { usage?: AiUsage | null }).usage ?? null;
      const est = estimateCostUsd(req.model, usage);
      const message = error instanceof Error ? redact(error.message).slice(0, 300) : "알 수 없는 오류";
      this.budget.calls.push({ ...base, resolvedModel: null, latencyMs: Date.now() - t0, ok: false, error: message, usage, costUsd: est, costSource: est !== null ? "estimate" : null });
      throw error;
    } finally {
      this.budget.release(hold);
    }
  }
}

export interface CallTotals {
  calls: number;
  failedCalls: number;
  inputTokens: number;
  outputTokens: number;
  /** 아는 비용의 합. 비용을 아는 호출이 하나도 없으면(단가표에 없는 모델) null. */
  costUsd: number | null;
  /** 비용을 모르는 호출 수. 이 호출들은 costUsd 합에 없다. */
  costUnknownCalls: number;
  /** 전송이 돌려준 실제 응답 모델(중복 없이). */
  respondedModels: string[];
}

/** 호출 묶음의 토큰·비용 합계. 단가를 몰라도 토큰 합계는 늘 낸다. */
export function totalsOf(calls: CallRecord[]): CallTotals {
  const known = calls.filter((c) => c.costUsd !== null);
  return {
    calls: calls.length,
    failedCalls: calls.filter((c) => !c.ok).length,
    inputTokens: calls.reduce((n, c) => n + (c.usage?.inputTokens ?? 0), 0),
    outputTokens: calls.reduce((n, c) => n + (c.usage?.outputTokens ?? 0), 0),
    costUsd: calls.length > 0 && known.length === 0 ? null : known.reduce((n, c) => n + (c.costUsd ?? 0), 0),
    costUnknownCalls: calls.length - known.length,
    respondedModels: [...new Set(calls.map((c) => c.resolvedModel).filter((m): m is string => m !== null))],
  };
}

type Loose = Record<string, unknown> | null | undefined;
const arr = (v: unknown): Loose[] => (Array.isArray(v) ? (v as Loose[]) : []);
const str = (v: unknown, n = 40): string => (typeof v === "string" ? v.slice(0, n) : "?");

/** 단계 입력에서 역할·안건·개수만 뽑는다. 작업물 원문·카드 문장은 넣지 않는다. */
export function describeInput(schema: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const agenda = i.agenda as Loose;
  switch (schema) {
    case "extract": {
      const arts = arr(i.artifacts).map((a) => `${str(a?.name, 60)}(${arr(a?.lines).length}줄)`);
      return `역할=${str((i.me as Loose)?.roleLabel)} 작업물=${arts.join(", ")}`;
    }
    case "cases": {
      const ps = arr(i.participants);
      return `안건="${str(agenda?.question)}" 참석자=${ps.length} 카드=${ps.reduce((n, p) => n + arr(p?.cards).length, 0)}`;
    }
    case "compare": {
      const cs = arr(i.cases);
      return `범위=${str(i.scope)}${agenda ? ` 안건="${str(agenda.question)}"` : ""} 참석자=${arr(i.participants).length} 사례=${cs.length} 답=${cs.reduce((n, c) => n + arr(c?.answers).length, 0)}`;
    }
    case "sim-answer":
      return `역할=${str((i.me as Loose)?.role)} 안건="${str(agenda?.question)}" 사례=${arr(i.cases).length} 내카드=${arr(i.myCards).length}`;
    case "judge":
      return `정답=${arr(i.planted).length} 후보=${arr(i.candidates).length}`;
    default:
      return "";
  }
}

/** 동시 실행 수를 제한해 순서대로 결과를 모은다. */
export async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
