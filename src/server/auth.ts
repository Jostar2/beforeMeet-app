// 링크 토큰. 담당: A1. 명세: docs/spec/architecture.md "링크 토큰"
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Ctx, Actor } from "./context";
import type { Id } from "@/domain/types";
import { DomainError } from "@/domain/errors";
import { get } from "./repo";

const MAX_TOKEN_LENGTH = 256;
const ID_PATTERN = /^[A-Za-z0-9_-]{3,80}$/;
const MAC_PATTERN = /^[A-Za-z0-9_-]+$/;

function mac(secret: Buffer, participantId: Id, tokenVersion: number): string {
  return createHmac("sha256", secret).update(`${participantId}:${tokenVersion}`, "utf8").digest("base64url");
}

function unauthorized(): DomainError {
  return new DomainError("unauthorized", "링크가 올바르지 않거나 더 이상 유효하지 않습니다.");
}

/** `${participantId}.${base64url(HMAC-SHA256(secret, `${participantId}:${tokenVersion}`))}` */
export function issueToken(secret: Buffer, participantId: Id, tokenVersion: number): string {
  return `${participantId}.${mac(secret, participantId, tokenVersion)}`;
}

/** 토큰을 검증하고 행위자를 돌려준다. 형식 오류·서명 불일치·삭제된 참석자는 DomainError("unauthorized"). */
export function resolveActor(ctx: Ctx, token: string): Actor {
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) throw unauthorized();
  const parts = token.split(".");
  if (parts.length !== 2) throw unauthorized();
  const [participantId, given] = parts;
  if (!ID_PATTERN.test(participantId) || !MAC_PATTERN.test(given)) throw unauthorized();

  const participant = get(ctx.db, "participants", { id: participantId });
  if (!participant) throw unauthorized();

  const expected = Buffer.from(mac(ctx.secret, participantId, participant.tokenVersion), "utf8");
  const actual = Buffer.from(given, "utf8");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw unauthorized();
  if (participant.removedAt !== null) throw unauthorized();

  return { participantId: participant.id, meetingId: participant.meetingId, isOrganizer: participant.isOrganizer };
}

export const SESSION_COOKIE_NAME = "bm_session";

function cookieToken(request: Request): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    const raw = part.slice(eq + 1).trim();
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/** HTTPS 직접 접속 또는 리버스 프록시(Caddy 등) TLS 종단 뒤 요청인지 판정한다. */
export function isSecureRequest(request?: Pick<Request, "url" | "headers"> | null, requestUrl?: string): boolean {
  if (process.env.BM_HTTPS === "1") return true;
  const forwarded = request?.headers?.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded === "https") return true;
  const url = request?.url ?? requestUrl;
  return Boolean(url && url.startsWith("https://"));
}

export function sessionCookieHeader(token: string, requestOrUrl?: string | Pick<Request, "url" | "headers">): string {
  const secure = typeof requestOrUrl === "string"
    ? isSecureRequest(null, requestOrUrl)
    : isSecureRequest(requestOrUrl);
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure ? "; Secure" : ""}`;
}

/** Authorization: Bearer <token> 우선, 없으면 HttpOnly 세션 쿠키(bm_session)에서 토큰을 꺼낸다. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (match) return match[1];
  return cookieToken(request);
}
