// 링크 토큰. 담당: A1. 명세: docs/spec/architecture.md "링크 토큰"
import type { Ctx, Actor } from "./context";
import type { Id } from "@/domain/types";

/** `${participantId}.${base64url(HMAC-SHA256(secret, `${participantId}:${tokenVersion}`))}` */
export function issueToken(secret: Buffer, participantId: Id, tokenVersion: number): string {
  void secret; void participantId; void tokenVersion;
  throw new Error("issueToken: 아직 구현되지 않음");
}

/** 토큰을 검증하고 행위자를 돌려준다. 형식 오류·서명 불일치·삭제된 참석자는 DomainError("unauthorized"). */
export function resolveActor(ctx: Ctx, token: string): Actor {
  void ctx; void token;
  throw new Error("resolveActor: 아직 구현되지 않음");
}

/** Authorization: Bearer <token> 에서 토큰을 꺼낸다. 없으면 null. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}
