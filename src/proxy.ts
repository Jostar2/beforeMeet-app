// /p/[token] 진입 시 HttpOnly·SameSite=Lax 세션 쿠키를 설정해 토큰 노출 위험을 줄인다.
// 클라이언트 요청의 명시적 Authorization: Bearer 헤더가 항상 우선하므로 다중 탭 동작은 그대로 유지된다.
import { NextResponse, type NextRequest } from "next/server";

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{3,80}\.[A-Za-z0-9_-]+$/;
const SESSION_COOKIE = "bm_session";

export function proxy(request: NextRequest) {
  const match = /^\/p\/([^/?#]+)/.exec(request.nextUrl.pathname);
  const response = NextResponse.next();
  if (!match) return response;

  response.headers.set("Cache-Control", "no-store");

  let token = match[1];
  try {
    token = decodeURIComponent(token);
  } catch {
    return response;
  }

  if (token.length <= 256 && TOKEN_SHAPE.test(token)) {
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    const secure = process.env.BM_HTTPS === "1" || forwardedProto === "https" || request.nextUrl.protocol === "https:";
    response.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
      secure,
    });
  }
  return response;
}

export const config = {
  matcher: ["/p/:token*"],
};
