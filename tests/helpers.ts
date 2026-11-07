// 테스트 공용 도구. 시계와 id를 결정적으로 만든다.
import { openDb } from "@/server/db";
import type { AiRunner, Ctx } from "@/server/context";
import { ID_PREFIX, type IdKind } from "@/domain/ids";

export const NO_AI: AiRunner = {
  start() { throw new Error("이 테스트는 AI 실행기를 주입하지 않았습니다"); },
  async drain() {},
};

export function makeTestCtx(options: { ai?: AiRunner; start?: string; path?: string } = {}): Ctx {
  let tick = 0;
  const base = Date.parse(options.start ?? "2026-11-01T00:00:00.000Z");
  const counters = new Map<IdKind, number>();
  return {
    db: openDb(options.path ?? ":memory:"),
    now: () => new Date(base + (tick++) * 1000).toISOString(),
    newId: (kind) => {
      const n = (counters.get(kind) ?? 0) + 1;
      counters.set(kind, n);
      return `${ID_PREFIX[kind]}_${String(n).padStart(4, "0")}`;
    },
    secret: Buffer.alloc(32, 7),
    ai: options.ai ?? NO_AI,
    testMode: true,
  };
}
