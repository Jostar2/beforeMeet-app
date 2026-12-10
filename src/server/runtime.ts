// 서버 프로세스 하나에 하나뿐인 실행 맥락. route handler는 getRuntime()으로 Ctx를 얻는다.
// dev 핫리로드로 모듈이 다시 읽혀도 DB 연결과 AI 실행기를 새로 만들지 않도록 globalThis에 둔다.
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { openDb, type Db } from "./db";
import { update } from "./repo";
import { makeIdFactory, type AiRunner, type Ctx } from "./context";
import { isTestMode } from "./settings";
import { createAiRunner } from "@/ai/jobs";
import { AI_FAILURE_MESSAGES } from "@/ai/failure";
import { cleanupExpiredDemos } from "./demo/lifecycle";
import type { Id } from "@/domain/types";

const SECRET_BYTES = 32;
const ADMIN_TOKEN_BYTES = 32;
/** base64url(32바이트) = 43자. 이보다 짧으면 손상된 파일로 본다. */
const ADMIN_TOKEN_MIN_LENGTH = 43;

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

/** 관리자 토큰 파일 경로(데이터 폴더의 admin-token). */
export function adminTokenPath(dir = dataDir()): string {
  return join(dir, "admin-token");
}

/**
 * 관리자 토큰. 없으면 randomBytes로 만들고(권한 600), 있으면 읽는다. 기존 토큰을 덮어쓰지 않는다.
 * LAN 실행에서 다른 컴퓨터가 설정을 바꾸거나 회의를 만들려면 이 값을 x-admin-token 헤더로 보낸다.
 */
export function loadOrCreateAdminToken(path: string): string {
  try {
    return readAdminToken(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  try {
    writeFileSync(path, `${randomBytes(ADMIN_TOKEN_BYTES).toString("base64url")}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return readAdminToken(path);
}

function readAdminToken(path: string): string {
  const token = readFileSync(path, "utf8").trim();
  if (token.length < ADMIN_TOKEN_MIN_LENGTH) throw new Error(`관리자 토큰 파일이 손상됐습니다(${token.length}자): ${path}`);
  if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600);
  return token;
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
      update(ctx.db, "aiRuns", { id: runId }, { status: "failed", error: AI_FAILURE_MESSAGES.internal, finishedAt: ctx.now() });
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
    cancel(runId) {
      return runner?.cancel?.(runId) ?? false;
    },
    abortAll(reason) {
      return runner?.abortAll?.(reason) ?? 0;
    },
  };
}

/**
 * 지난 프로세스에서 끝나지 못한 실행은 다시 이어 갈 수 없다. 실패로 닫아 동시 실행 한도(회의당·서버 전체)에 잡히지 않게 한다.
 * 문장은 다시 시도할 실패의 분류 문장(src/ai/failure.ts)이다.
 */
export function closeInterruptedRuns(db: Db, now: string): void {
  db.prepare("UPDATE aiRuns SET status = 'failed', error = ?, finishedAt = ? WHERE status IN ('queued', 'running')").run(AI_FAILURE_MESSAGES.restart, now);
  db.prepare("UPDATE meetingDraftRuns SET status = 'failed', finishedAt = ? WHERE status = 'running'").run(now);
}

function createRuntime(): Ctx {
  const g = globalThis as RuntimeGlobal;
  g[drainKey] = false;
  g[drainPromiseKey] = undefined;
  const dir = dataDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = openDb(join(dir, "beforemeet.sqlite"));
  closeInterruptedRuns(db, new Date().toISOString());
  const secret = loadOrCreateSecret(join(dir, "secret"));
  const tokenPath = adminTokenPath(dir);
  g[adminKey] = loadOrCreateAdminToken(tokenPath);
  // LAN 실행에서는 관리자가 토큰 파일 위치를 알아야 한다. 토큰 값은 출력하지 않는다.
  if (process.env.BM_LAN === "1") console.log(`관리자 토큰 파일: ${resolve(tokenPath)}`);
  const getCtx = () => ctx;
  const ctx: Ctx = {
    db,
    now: () => new Date().toISOString(),
    newId: makeIdFactory(),
    secret,
    ai: lazyAiRunner(() => createAiRunner({ getCtx }), getCtx),
    testMode: isTestMode(),
  };
  // 보관 기간이 지난 체험 회의를 지운다(체험 표식이 있는 회의만). 실패해도 서버 시작을 막지 않는다.
  try {
    cleanupExpiredDemos(ctx);
  } catch (error) {
    console.error(`[demo] 시작 때 체험 회의 정리 실패: ${error instanceof Error ? error.message : "알 수 없는 오류"}`);
  }
  registerShutdownHandlers();
  return ctx;
}

const globalKey = Symbol.for("beforemeet.runtime");
const adminKey = Symbol.for("beforemeet.adminToken");
const drainKey = Symbol.for("beforemeet.draining");
const drainPromiseKey = Symbol.for("beforemeet.drainPromise");
const shutdownKey = Symbol.for("beforemeet.shutdownHook");
type RuntimeGlobal = typeof globalThis & {
  [globalKey]?: Ctx;
  [adminKey]?: string;
  [drainKey]?: boolean;
  [drainPromiseKey]?: Promise<void>;
  [shutdownKey]?: boolean;
};

/** 프로세스 종료 드레이닝 진행 중 여부(/api/health 503 판정용). */
export function isRuntimeDraining(): boolean {
  return Boolean((globalThis as RuntimeGlobal)[drainKey]);
}

/**
 * 진행 중인 AI 호출을 모두 끊고(AbortController, 서버 종료 사유) 실행기가 실패를 기록하기를 최대 10초 기다린 뒤
 * WAL 체크포인트와 DB 닫기를 수행한다. 호출은 길면 9분이라 종료 대기 안에 끝나기를 기대하지 않는다:
 * 먼저 끊어야 Claude CLI 자식 프로세스가 고아로 남지 않고, 행도 재시작 문장으로 바로 닫힌다.
 * 중복 호출되면 같은 종료 Promise를 재사용한다.
 */
export function drainRuntime(options: { timeoutMs?: number } = {}): Promise<void> {
  const g = globalThis as RuntimeGlobal;
  g[drainKey] = true;
  if (g[drainPromiseKey]) return g[drainPromiseKey];

  const timeoutMs = options.timeoutMs ?? 10_000;
  g[drainPromiseKey] = (async () => {
    const ctx = g[globalKey];
    if (!ctx) return;
    try {
      const aborted = ctx.ai.abortAll?.("shutdown") ?? 0;
      if (aborted > 0) console.log(`[ai] 서버 종료: 진행 중인 AI 실행 ${aborted}개를 중단함`);
    } catch {
      // 끊지 못해도 종료를 막지 않는다. 남은 행은 다음 시작 때 closeInterruptedRuns가 닫는다.
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        ctx.ai.drain(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    try {
      ctx.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // 이미 닫혔거나 읽기 전용인 경우 종료를 막지 않는다.
    }
    try {
      ctx.db.close();
    } catch {
      // 이미 닫힌 DB는 무시한다.
    }
    g[globalKey] = undefined;
    g[adminKey] = undefined;
  })();

  return g[drainPromiseKey];
}

function registerShutdownHandlers(): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  const g = globalThis as RuntimeGlobal;
  if (g[shutdownKey]) return;
  g[shutdownKey] = true;

  const onSignal = () => {
    void drainRuntime().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once("SIGTERM", onSignal);
  process.once("SIGINT", onSignal);
}

/** 프로세스 싱글턴 Ctx. 요청 처리 중에만 부른다(빌드 때 DB를 열지 않도록). */
export function getRuntime(): Ctx {
  const g = globalThis as RuntimeGlobal;
  g[globalKey] ??= createRuntime();
  return g[globalKey];
}

/** 이 프로세스의 관리자 토큰(runtime 시작 때 읽거나 만든 값). 응답·로그에 내보내지 않는다. */
export function getAdminToken(): string {
  getRuntime();
  const g = globalThis as RuntimeGlobal;
  // 런타임이 이미 있는데 토큰이 없으면(이 모듈이 다시 읽히기 전 버전이 만든 런타임) 지금 읽는다.
  g[adminKey] ??= loadOrCreateAdminToken(adminTokenPath());
  return g[adminKey];
}
