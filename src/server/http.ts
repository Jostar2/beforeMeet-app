// route handler 공용: 응답 형식, 오류 변환, 본문 읽기, 행위자 해석, 관리자 요청 확인.
// 요청 본문·토큰·헤더는 로그에 남기지 않는다.
import { timingSafeEqual } from "node:crypto";
import type { z } from "zod";
import { DomainError, HTTP_STATUS, forbidden, invalid, type ErrorCode } from "@/domain/errors";
import type { Actor, Ctx } from "./context";
import { bearerToken, resolveActor } from "./auth";
import { isLocalAdminRun } from "./settings";
import { getAdminToken } from "./runtime";

const BASE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

/** 본문 상한. 작업물 1 MiB가 JSON 이스케이프로 늘어나는 것을 감안했다. */
/** 명령 본문 상한. 작업물 텍스트 2 MiB(JSON 이스케이프로 늘어나는 몫 포함)와 add-artifacts 묶음이 들어가게 잡았다. */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;

export function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: BASE_HEADERS });
}

export function ok(body: Record<string, unknown> = {}): Response {
  return jsonResponse({ ...body, ok: true });
}

export function textResponse(body: string, contentType: string): Response {
  return new Response(body, { status: 200, headers: { ...BASE_HEADERS, "Content-Type": contentType } });
}

export function errorResponse(code: ErrorCode, message: string, status = HTTP_STATUS[code]): Response {
  return jsonResponse({ ok: false, error: { code, message } }, status);
}

/** 개발 서버 핫리로드로 클래스가 둘이 돼도 DomainError를 알아본다. */
function asDomainError(error: unknown): DomainError | null {
  if (error instanceof DomainError) return error;
  if (error instanceof Error && error.name === "DomainError") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code in HTTP_STATUS) return error as DomainError;
  }
  return null;
}

export function toErrorResponse(error: unknown): Response {
  const domain = asDomainError(error);
  if (domain) {
    // AI 실패(src/ai/failure.ts AiFailedError)는 화면이 "다시 시도"를 둘지 함께 보낸다.
    const retryable = (domain as { retryable?: unknown }).retryable;
    if (typeof retryable === "boolean") return jsonResponse({ ok: false, error: { code: domain.code, message: domain.message, retryable } }, HTTP_STATUS[domain.code]);
    return errorResponse(domain.code, domain.message);
  }
  // 스택만 남긴다. 요청 본문·토큰·헤더는 남기지 않는다.
  console.error(error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : "Error가 아닌 값이 던져짐");
  return errorResponse("internal", "서버 오류가 났습니다.");
}

/** route handler 본문을 감싸 오류를 응답으로 바꾼다. */
export async function handle(fn: () => Promise<Response> | Response): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    return toErrorResponse(error);
  }
}

/** 본문을 상한까지만 읽고 JSON으로 해석한다. */
export async function readJson(request: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const tooLarge = () => invalid(`요청 본문이 너무 큽니다(최대 ${Math.floor(maxBytes / 1024 / 1024)} MiB).`);
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge();
  if (!request.body) throw invalid("요청 본문이 비어 있습니다.");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }

  let raw: string;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw invalid("요청 본문이 UTF-8 텍스트가 아닙니다.");
  }
  if (!raw.trim()) throw invalid("요청 본문이 비어 있습니다.");
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw invalid("요청 본문이 올바른 JSON이 아닙니다.");
  }
}

/** zod 검증. 실패하면 첫 문제를 dispatch.parseCommand와 같은 형식의 invalid로 던진다. */
export function parseWith<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw invalid(`요청 형식이 맞지 않습니다: ${issue ? `${issue.path.join(".") || "(본문)"} ${issue.message}` : "알 수 없는 오류"}`);
  }
  return parsed.data;
}

/** Authorization: Bearer 토큰으로 행위자를 해석한다. */
export function requireActor(ctx: Ctx, request: Request): Actor {
  const token = bearerToken(request);
  if (!token) throw new DomainError("unauthorized", "링크가 없습니다. 받은 개인 링크로 다시 여세요.");
  return resolveActor(ctx, token);
}

/** 링크(Bearer 또는 세션 쿠키)가 가리키는 행위자. 링크가 없거나 유효하지 않으면 null(던지지 않는다: 관리자 경로의 판정을 바꾸지 않게). */
export function optionalActor(ctx: Ctx, request: Request): Actor | null {
  const token = bearerToken(request);
  if (!token) return null;
  try {
    return resolveActor(ctx, token);
  } catch {
    return null;
  }
}

const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

function hostHeaderHostname(host: string): string {
  const trimmed = host.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    return end >= 0 ? trimmed.slice(0, end + 1) : trimmed;
  }
  const colon = trimmed.indexOf(":");
  return colon >= 0 ? trimmed.slice(0, colon) : trimmed;
}

function isAllowedLocalHost(request: Request): boolean {
  const host = request.headers.get("host");
  if (host !== null) return LOCAL_HOSTNAMES.has(hostHeaderHostname(host));
  try {
    return LOCAL_HOSTNAMES.has(new URL(request.url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** BM_ADMIN=1 로컬 실행에서 DNS rebinding을 막기 위해 로컬 호스트만 허용한다. */
export function assertAllowedHost(request: Request): void {
  if (!isLocalAdminRun()) return;
  if (!isAllowedLocalHost(request)) {
    throw forbidden("허용되지 않은 호스트 요청입니다.");
  }
}

/** 브라우저가 Origin을 보냈다면 이 서버의 Host와 같아야 한다(다른 사이트에서 보낸 요청 차단). */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) return;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw forbidden("다른 사이트에서 보낸 요청은 받지 않습니다.");
  }
  if (originHost !== request.headers.get("host")) throw forbidden("다른 사이트에서 보낸 요청은 받지 않습니다.");
}

/** 변이(POST/PUT/DELETE) 요청의 호스트·출처·쿠키 CSRF를 검사한다. */
export function assertMutationCsrf(request: Request, opts?: { allowMultipart?: boolean }): void {
  assertAllowedHost(request);
  assertSameOrigin(request);

  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site" || secFetchSite === "same-site") {
    throw forbidden("다른 사이트에서 보낸 요청은 받지 않습니다.");
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const hasBearer = /^Bearer\s+\S+/i.test(authHeader);
  const cookieHeader = request.headers.get("cookie") ?? "";
  const hasSessionCookie = /(?:^|;\s*)bm_session=/.test(cookieHeader);

  if (!hasBearer && hasSessionCookie) {
    const origin = request.headers.get("origin");
    if (!origin && secFetchSite !== "same-origin") {
      throw forbidden("출처를 확인할 수 없는 쿠키 요청은 받지 않습니다.");
    }
    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    const mediaType = contentType.split(";")[0].trim();
    const allowed = mediaType === "application/json" || (Boolean(opts?.allowMultipart) && mediaType === "multipart/form-data");
    if (!allowed) {
      throw forbidden("허용되지 않은 요청 형식입니다.");
    }
  }
}

export type AdminVia = "local" | "token";

const ADMIN_TOKEN_HEADER = "x-admin-token";
const MAX_ADMIN_TOKEN_LENGTH = 256;

/** 헤더 값과 관리자 토큰을 같은 길이일 때만 상수 시간으로 비교한다. */
export function adminTokenMatches(given: string | null, expected: string): boolean {
  if (!given || given.length > MAX_ADMIN_TOKEN_LENGTH) return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * 이 요청이 관리자인지. Host 헤더로 관리자를 판정하지 않는다(단, 로컬 실행은 로컬 호스트만 허용).
 * - local: 서버를 BM_ADMIN=1로 띄움(npm run dev·start, 127.0.0.1에만 열림).
 * - token: x-admin-token 헤더가 데이터 폴더 admin-token 파일 값과 같음.
 */
export function adminAccess(request: Request): AdminVia | null {
  if (isLocalAdminRun()) {
    return isAllowedLocalHost(request) ? "local" : null;
  }
  const given = request.headers.get(ADMIN_TOKEN_HEADER);
  if (!given) return null;
  return adminTokenMatches(given.trim(), getAdminToken()) ? "token" : null;
}

/** 설정 쓰기·연결 시험·회의 만들기: 관리자이고 같은 출처 요청만. */
export function requireAdmin(request: Request): AdminVia {
  assertAllowedHost(request);
  assertSameOrigin(request);
  const via = adminAccess(request);
  if (!via) {
    throw forbidden("관리자만 할 수 있습니다. 서버를 띄운 컴퓨터에서 npm run start로 열거나, 데이터 폴더의 admin-token 값을 관리자 토큰으로 넣으세요.");
  }
  return via;
}

/** 프로세스 메모리 기준, 최근 windowMs 안에 성공한 요청 수 제한(슬라이딩 창). 재시작하면 비워진다. */
export function createRateLimiter(options: { limit: number; windowMs: number; message: string; now?: () => number }) {
  const hits: number[] = [];
  const now = options.now ?? Date.now;
  const prune = () => {
    const cutoff = now() - options.windowMs;
    while (hits.length > 0 && hits[0] <= cutoff) hits.shift();
  };
  return {
    /** 한도에 닿았으면 rate_limited를 던진다. */
    check(): void {
      prune();
      if (hits.length >= options.limit) throw new DomainError("rate_limited", options.message);
    },
    /** 성공한 요청 하나를 센다. */
    record(): void {
      prune();
      hits.push(now());
    },
  };
}
