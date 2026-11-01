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

/** Authorization: Bearer <token> 에서 토큰을 꺼낸다. 없으면 null. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}
