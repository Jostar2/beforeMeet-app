// GET /api/join?code=... : 초대코드 합류 사전 미리보기 (비공개 원문·토큰 없음).
// POST /api/join : 초대코드·이름·역할로 회의 합류 및 개인 서명 토큰 발급.
import { z } from "zod";
import { DomainError, invalid } from "@/domain/errors";
import { assertMutationCsrf, handle, ok, parseWith, readJson } from "@/server/http";
import { joinMeetingByCode, lookupJoinPreview } from "@/server/invite";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_WINDOW_MS = 60_000;
const MAX_TRACKED_IPS = 2_000;

function createIpLimiter(limit: number, message: string) {
  const hitsByIp = new Map<string, number[]>();
  return (ip: string, now = Date.now()) => {
    const cutoff = now - RATE_WINDOW_MS;
    const recent = (hitsByIp.get(ip) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= limit) {
      hitsByIp.set(ip, recent);
      throw new DomainError("rate_limited", message);
    }
    recent.push(now);
    if (!hitsByIp.has(ip) && hitsByIp.size >= MAX_TRACKED_IPS) {
      const oldestKey = hitsByIp.keys().next().value;
      if (oldestKey !== undefined) hitsByIp.delete(oldestKey);
    }
    hitsByIp.set(ip, recent);
  };
}

const checkLookupLimit = createIpLimiter(60, "초대코드 조회 요청이 너무 많습니다. 1분 뒤 다시 시도하세요.");
const checkJoinLimit = createIpLimiter(30, "합류 요청이 너무 많습니다. 1분 뒤 다시 시도하세요.");

function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (fwd) return fwd;
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  return "local";
}

const JoinSchema = z.strictObject({
  code: z.string().trim().min(1, "초대코드를 입력하세요.").max(32),
  name: z.string().trim().min(1, "이름을 입력하세요.").max(60, "이름은 60자 이내로 입력하세요."),
  roleLabel: z.string().trim().min(1, "역할을 입력하세요.").max(40, "역할은 40자 이내로 입력하세요."),
});

export async function GET(request: Request) {
  return handle(() => {
    checkLookupLimit(clientIp(request));
    const code = new URL(request.url).searchParams.get("code") ?? "";
    if (!code.trim()) throw invalid("초대코드를 입력하세요.");
    const preview = lookupJoinPreview(getRuntime().db, code);
    return ok({ ...preview });
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    assertMutationCsrf(request);
    checkJoinLimit(clientIp(request));
    const body = parseWith(JoinSchema, await readJson(request, 16 * 1024));
    const result = joinMeetingByCode(getRuntime(), body);
    return ok({ ...result });
  });
}
