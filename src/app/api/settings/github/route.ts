// GET/PUT/POST /api/settings/github: 관리자 전용 GitHub 토큰·기본 저장소 설정 및 연결 시험.
// 토큰 원문은 절대 응답·로그에 남기지 않는다.
import { z } from "zod";
import { invalid } from "@/domain/errors";
import { getGithubConfig, resolveGithubToken, saveGithubSettings, testGithubToken } from "@/server/github";
import { assertMutationCsrf, errorResponse, handle, ok, parseWith, readJson, requireAdmin } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PutSchema = z.strictObject({
  token: z.string().trim().max(400).nullable().optional(),
  defaultRepo: z.string().trim().max(300).nullable().optional(),
}).refine((b) => b.token !== undefined || b.defaultRepo !== undefined, { message: "바꿀 GitHub 설정이 없습니다." });

const TestSchema = z.strictObject({
  token: z.string().trim().max(400).nullable().optional(),
});

export async function GET(request: Request) {
  return handle(() => {
    requireAdmin(request);
    const ctx = getRuntime();
    return ok({ github: getGithubConfig(ctx.db, ctx.secret) });
  });
}

export async function PUT(request: Request) {
  return handle(async () => {
    assertMutationCsrf(request);
    requireAdmin(request);
    const body = parseWith(PutSchema, await readJson(request, 8 * 1024));
    const ctx = getRuntime();
    const github = saveGithubSettings(ctx.db, ctx.secret, body);
    return ok({ github });
  });
}

const MAX_TEST_BODY_BYTES = 8 * 1024;

async function readOptionalJson(request: Request): Promise<unknown | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_TEST_BODY_BYTES) {
    throw invalid("요청 본문이 너무 큽니다.");
  }
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_TEST_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      throw invalid("요청 본문이 너무 큽니다.");
    }
    chunks.push(value);
  }
  let rawText: string;
  try {
    rawText = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw invalid("요청 본문이 UTF-8 텍스트가 아닙니다.");
  }
  if (!rawText.trim()) return null;
  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    throw invalid("요청 본문이 올바른 JSON이 아닙니다.");
  }
}

/** POST /api/settings/github: 입력 토큰 또는 저장된 토큰으로 GitHub /user 연결을 시험하고 { ok, login }만 반환한다. */
export async function POST(request: Request) {
  return handle(async () => {
    assertMutationCsrf(request);
    requireAdmin(request);
    const ctx = getRuntime();

    let inputToken: string | null = null;
    const parsed = await readOptionalJson(request);
    if (parsed !== null) {
      const body = parseWith(TestSchema, parsed);
      inputToken = body.token?.trim() || null;
    }

    const token = inputToken ?? resolveGithubToken(ctx.db, ctx.secret);
    if (!token) {
      return errorResponse("invalid", "시험할 GitHub 토큰이 없습니다. 토큰을 입력하거나 먼저 저장하세요.");
    }

    const result = await testGithubToken(token);
    if (!result.ok) {
      return errorResponse("invalid", result.error ?? "GitHub 토큰 연결에 실패했습니다.");
    }
    return ok({ login: result.login ?? null });
  });
}
