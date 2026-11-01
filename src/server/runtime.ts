// 서버 프로세스 하나에 하나뿐인 실행 맥락. route handler는 getRuntime()으로 Ctx를 얻는다.
// dev 핫리로드로 모듈이 다시 읽혀도 DB 연결과 AI 실행기를 새로 만들지 않도록 globalThis에 둔다.
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { openDb } from "./db";
import { update } from "./repo";
import { makeIdFactory, type AiRunner, type Ctx } from "./context";
import { isTestMode } from "./settings";
import { createAiRunner } from "@/ai/jobs";
import type { Id } from "@/domain/types";

const SECRET_BYTES = 32;

export function dataDir(): string {
  return process.env.BM_DATA_DIR || ".data";
}

/** 링크 서명 키. 없으면 만들고(권한 600), 있으면 읽는다. 기존 키를 덮어쓰지 않는다(덮어쓰면 모든 링크가 죽는다). */
export function loadOrCreateSecret(path: string): Buffer {
  try {
    return readSecret(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  try {
    writeFileSync(path, randomBytes(SECRET_BYTES), { flag: "wx", mode: 0o600 });
  } catch (error) {
    // 다른 프로세스가 먼저 만들었으면 그것을 쓴다.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return readSecret(path);
}

function readSecret(path: string): Buffer {
  const secret = readFileSync(path);
  if (secret.length < SECRET_BYTES) throw new Error(`링크 서명 키 파일이 손상됐습니다(${secret.length}바이트): ${path}`);
  if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600);
  return secret;
}

/**
 * createAiRunner는 첫 AI 실행 때 만든다. 만들거나 시작하다 실패하면 실행이 queued로 남지 않게
 * 그 실행을 failed로 기록한다(AiRunner.start는 throw하지 않는다는 계약).
 */
export function lazyAiRunner(create: () => AiRunner, getCtx: () => Ctx): AiRunner {
  let runner: AiRunner | null = null;
  const markFailed = (runId: Id) => {
    try {
      const ctx = getCtx();
      update(ctx.db, "aiRuns", { id: runId }, { status: "failed", error: "AI 실행기를 시작하지 못했습니다. 서버 로그를 확인하세요.", finishedAt: ctx.now() });
    } catch (error) {
      console.error(error instanceof Error ? error.stack : "AI 실행 실패 기록 중 오류");
    }
  };
  return {
    start(runId) {
      try {
        runner ??= create();
        runner.start(runId);
      } catch (error) {
        console.error(error instanceof Error ? error.stack : "AI 실행기 오류");
        markFailed(runId);
      }
    },
    async drain() {
      if (runner) await runner.drain();
    },
  };
}

function createRuntime(): Ctx {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = openDb(join(dir, "beforemeet.sqlite"));
  // 지난 프로세스에서 끝나지 못한 실행은 다시 이어 갈 수 없다. 실패로 닫아 동시 실행 한도에 잡히지 않게 한다.
  db.prepare("UPDATE aiRuns SET status = 'failed', error = ?, finishedAt = ? WHERE status IN ('queued', 'running')")
    .run("서버가 다시 시작되어 실행이 중단되었습니다. 다시 실행하세요.", new Date().toISOString());
  const secret = loadOrCreateSecret(join(dir, "secret"));
  const getCtx = () => ctx;
  const ctx: Ctx = {
    db,
    now: () => new Date().toISOString(),
    newId: makeIdFactory(),
    secret,
    ai: lazyAiRunner(() => createAiRunner({ getCtx }), getCtx),
    testMode: isTestMode(),
  };
  return ctx;
}

const globalKey = Symbol.for("beforemeet.runtime");
type RuntimeGlobal = typeof globalThis & { [globalKey]?: Ctx };

/** 프로세스 싱글턴 Ctx. 요청 처리 중에만 부른다(빌드 때 DB를 열지 않도록). */
export function getRuntime(): Ctx {
  const g = globalThis as RuntimeGlobal;
  g[globalKey] ??= createRuntime();
  return g[globalKey];
}
