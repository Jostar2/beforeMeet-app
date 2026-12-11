// POST /api/github/import: GitHub 저장소의 파일·폴더(하위 1단계)를 안전 필터링해 가져온다.
// 공개 저장소는 토큰 없이도 동작하며, 서버에 GitHub 토큰이 설정되어 있으면 비공개 저장소도 읽는다.
import { z } from "zod";
import { fetchGithubFolderFiles, parseGithubRepo, resolveGithubToken } from "@/server/github";
import { rejectDemoActor } from "@/server/demo/marker";
import {
  adminAccess, assertMutationCsrf, createRateLimiter, handle, ok, optionalActor, parseWith, readJson, requireActor,
} from "@/server/http";
import { get } from "@/server/repo";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ImportSchema = z.strictObject({
  repo: z.string().trim().min(1, "GitHub 저장소를 입력하세요.").max(300),
  path: z.string().trim().max(400).optional(),
  branch: z.string().trim().max(120).optional(),
});

const importLimiter = createRateLimiter({
  limit: 20,
  windowMs: 60_000,
  message: "GitHub 가져오기 요청이 너무 많습니다. 잠시 후 다시 시도하세요.",
});

export async function POST(request: Request) {
  return handle(async () => {
    assertMutationCsrf(request);
    const ctx = getRuntime();
    const admin = adminAccess(request);
    const actor = optionalActor(ctx, request);
    if (!actor && !admin) {
      requireActor(ctx, request);
    }
    if (actor && !admin) {
      rejectDemoActor(ctx.db, actor);
    }

    importLimiter.check();
    const body = parseWith(ImportSchema, await readJson(request, 16 * 1024));
    importLimiter.record();

    // 일반 참석자 요청은 해당 회의에 연결된 GitHub 저장소(meeting.githubRepo)와 일치할 때만 서버 PAT를 사용한다.
    // 다른 저장소를 지정하면 토큰 없이 공개 저장소만 읽을 수 있다(Confused Deputy 차단).
    const parsedRepo = parseGithubRepo(body.repo);
    const meeting = !admin && actor ? get(ctx.db, "meetings", { id: actor.meetingId }) : null;
    const canUseServerToken = Boolean(
      admin || (meeting?.githubRepo && parsedRepo && parsedRepo.fullName === meeting.githubRepo),
    );
    const token = canUseServerToken ? resolveGithubToken(ctx.db, ctx.secret) : null;

    const result = await fetchGithubFolderFiles({
      repo: body.repo,
      path: body.path,
      branch: body.branch,
      token,
      signal: request.signal,
    });
    return ok({ ...result });
  });
}
