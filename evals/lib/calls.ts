// 호출 기록, 비용 추정, 예산 상한. 모든 평가 호출은 RecordingTransport를 지난다.
// 오류 문장은 redact 후 저장한다.
import { DomainError } from "@/domain/errors";
import { redact, type AiCallRequest, type AiCallResult, type AiTransport, type AiUsage } from "@/ai/transport";

/**
 * 1M 토큰당 USD 추정 단가. CLI가 total_cost_usd를 주지 않을 때 토큰 수 기반 추정에 쓴다.
 * 과거 봉인 기준선(gpt-6-*) 단가도 비교 재계산 호환을 위해 함께 둔다.
 */
export const PRICES: Record<string, { input: number; output: number }> = {
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-6-sol": { input: 2, output: 10 },
  "gpt-6-astra": { input: 10, output: 50 },
  "claude-sonnet-5-5": { input: 3, output: 15 },
  "claude-opus-5-5": { input: 15, output: 75 },
  sonnet: { input: 3, output: 15 },
  opus: { input: 15, output: 75 },
};

export function estimateCostUsd(model: string, usage: AiUsage | null): number | null {
  const p = PRICES[model];
  if (!p || !usage || usage.inputTokens === null || usage.outputTokens === null) return null;
  return (usage.inputTokens * p.input + usage.outputTokens * p.output) / 1_000_000;
}

/** 프롬프트 글자 수로 입력 비용 하한을 어림한다(한국어·JSON 혼합 약 2자/토큰). 예산 검사 전용. */
export function roughInputCostUsd(model: string, chars: number): number {
  const p = PRICES[model];
  return p ? (chars / 2) * p.input / 1_000_000 : 0;
}

export interface CallRecord {
  seq: number;
  scenarioId: string;
  run: number;
  schema: string; // extract | cases | compare | sim-answer | judge
  model: string;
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

export class Budget {
  readonly calls: CallRecord[] = [];
  private reserved = 0;
  private seq = 0;
  refused = 0;

  private active = 0;
  private readonly waiting: (() => void)[] = [];

  /** maxConcurrent: 게이트웨이에 동시에 보내는 호출 수 상한(시나리오를 함께 돌릴 때). */
  constructor(readonly limitUsd: number | null, readonly maxConcurrent = 6) {}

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

/** 안쪽 transport를 감싸 호출마다 지연·토큰·비용·오류를 남긴다. 시나리오·실행 번호를 붙인다. */
export class RecordingTransport implements AiTransport {
  constructor(
    private readonly inner: AiTransport,
    private readonly budget: Budget,
    private readonly tag: { scenarioId: string; run: number },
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
        ...base, latencyMs: Date.now() - t0, ok: true, error: null, usage: res.usage,
        costUsd: header ?? est, costSource: header !== null ? "header" : est !== null ? "estimate" : null,
      });
      return res;
    } catch (error) {
      const usage = (error as { usage?: AiUsage | null }).usage ?? null;
      const est = estimateCostUsd(req.model, usage);
      const message = error instanceof Error ? redact(error.message).slice(0, 300) : "알 수 없는 오류";
      this.budget.calls.push({ ...base, latencyMs: Date.now() - t0, ok: false, error: message, usage, costUsd: est, costSource: est !== null ? "estimate" : null });
      throw error;
    } finally {
      this.budget.release(hold);
    }
  }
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
