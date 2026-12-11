// POST /api/github/pr: 승인된 결정 노트를 마크다운 문서로 GitHub PR을 생성하거나(토큰 설정 시),
// 토큰 미설정 시 GitHub 웹에서 바로 PR을 올릴 수 있는 링크(web-fallback)를 준비한다.
// 비공개 작업물 원문·후보는 절대 포함하지 않고 승인된 결정·후속 작업만 사용한다.
import { z } from "zod";
import { forbidden, invalid, notFound } from "@/domain/errors";
import type { Meeting } from "@/domain/types";
import { emit } from "@/server/context";
import { DEMO_UNSUPPORTED_MESSAGE, isDemoMeeting } from "@/server/demo/marker";
import {
  buildDecisionPrMarkdown, buildGithubWebPrUrl, createGithubDecisionPr, decisionPrFilePath,
  getGithubConfig, parseGithubRepo, resolveGithubToken,
} from "@/server/github";
import {
  adminAccess, assertMutationCsrf, createRateLimiter, handle, ok, parseWith, readJson, requireActor,
} from "@/server/http";
import { transaction } from "@/server/db";
import { get, query, update } from "@/server/repo";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PrSchema = z.strictObject({
  precedentCode: z.string().trim().min(2, "결정 노트 코드를 입력하세요.").max(40),
  actionId: z.string().trim().min(1).max(80).nullable().optional(),
  repo: z.string().trim().min(1).max(300).nullable().optional(),
  baseBranch: z.string().trim().min(1).max(120).nullable().optional(),
  docsPath: z.string().trim().min(1).max(200).nullable().optional(),
  title: z.string().trim().min(1).max(200).nullable().optional(),
  body: z.string().trim().max(4000).nullable().optional(),
});

const prLimiter = createRateLimiter({
  limit: 10,
  windowMs: 60_000,
  message: "GitHub PR 생성 요청이 너무 많습니다. 잠시 후 다시 시도하세요.",
});

type MeetingWithGithub = Meeting & {
  githubRepo?: string | null;
  githubBaseBranch?: string | null;
  githubDocsPath?: string | null;
};

export async function POST(request: Request) {
  return handle(async () => {
    assertMutationCsrf(request);
    const ctx = getRuntime();
    const admin = adminAccess(request);
    const actor = requireActor(ctx, request);

    if (isDemoMeeting(ctx.db, actor.meetingId)) {
      throw invalid(DEMO_UNSUPPORTED_MESSAGE);
    }
    if (!get(ctx.db, "submissions", { participantId: actor.participantId })?.submittedAt) {
      throw forbidden("먼저 내 입장을 제출해야 합니다.");
    }

    prLimiter.check();
    const body = parseWith(PrSchema, await readJson(request, 32 * 1024));

    const precedent = get(ctx.db, "precedents", { code: body.precedentCode });
    if (!precedent || precedent.meetingId !== actor.meetingId) {
      throw notFound(`결정 노트 ${body.precedentCode}`);
    }

    const decision = get(ctx.db, "decisions", { id: precedent.decisionId });
    if (!decision || decision.meetingId !== actor.meetingId || decision.status !== "approved") {
      throw notFound(`승인된 결정(${body.precedentCode})`);
    }

    const action = body.actionId ? get(ctx.db, "actions", { id: body.actionId }) : null;
    if (body.actionId && (!action || action.meetingId !== actor.meetingId || action.decisionId !== precedent.decisionId)) {
      throw notFound("후속 작업");
    }

    const isOwner = decision.ownerId === actor.participantId;
    const isAssignee = action !== null && action.assigneeId === actor.participantId;
    if (!actor.isOrganizer && !isOwner && !isAssignee) {
      throw forbidden("회의를 연 사람, 안건 결정권자 또는 해당 후속 작업 담당자만 GitHub PR을 만들 수 있습니다.");
    }

    const meeting = get(ctx.db, "meetings", { id: actor.meetingId }) as MeetingWithGithub | null;
    if (!meeting) throw notFound("회의");

    const githubCfg = getGithubConfig(ctx.db, ctx.secret);
    const rawRepo = admin !== null
      ? (body.repo ?? meeting.githubRepo ?? githubCfg.defaultRepo)
      : (body.repo ?? meeting.githubRepo);
    if (!rawRepo) {
      throw invalid("연동할 GitHub 저장소(owner/repo)를 먼저 설정하거나 입력하세요.");
    }
    const parsedRepo = parseGithubRepo(rawRepo);
    if (!parsedRepo) {
      throw invalid("GitHub 저장소 형식이 올바르지 않습니다. owner/repo 형식으로 입력하세요.");
    }
    if (!admin && meeting.githubRepo && parsedRepo.fullName !== meeting.githubRepo) {
      throw forbidden("이 회의에 연결된 GitHub 저장소에만 PR을 생성할 수 있습니다.");
    }
    const canUseServerToken = Boolean(
      admin || (meeting.githubRepo && parsedRepo.fullName === meeting.githubRepo),
    );

    const baseBranch = body.baseBranch ?? meeting.githubBaseBranch ?? "main";
    const docsPath = body.docsPath ?? meeting.githubDocsPath ?? "docs/decisions";

    const participants = query(ctx.db, "participants", "meetingId = ?", [actor.meetingId]);
    const nameById = new Map(participants.map((p) => [p.id, `${p.name} (${p.roleLabel})`]));
    const decisionActions = query(ctx.db, "actions", "decisionId = ?", [precedent.decisionId], "ORDER BY rowid");
    const snap = precedent.snapshot;
    const ownerLabel = `${snap.owner.name} (${snap.owner.roleLabel})`;

    const focusAction = action
      ? { assignee: nameById.get(action.assigneeId) ?? "담당자", text: action.text }
      : null;

    const fileContent = buildDecisionPrMarkdown({
      code: precedent.code,
      meetingTitle: snap.meetingTitle,
      agendaQuestion: snap.agendaQuestion,
      statement: snap.decision.statement,
      rationale: snap.decision.rationale,
      dissent: snap.decision.dissent,
      consequences: snap.decision.consequences,
      confirmation: snap.decision.confirmation,
      ownerLabel,
      approvedAt: snap.approvedAt,
      actions: decisionActions.map((a) => ({
        assignee: nameById.get(a.assigneeId) ?? "알 수 없음",
        text: a.text,
        status: a.status,
      })),
      focusAction,
    });

    const defaultTitle = focusAction
      ? `[${precedent.code}] ${focusAction.text}`
      : `[${precedent.code}] ${snap.agendaQuestion}`;
    const prTitle = (body.title ?? defaultTitle).trim().slice(0, 140);
    const prBody = (body.body ?? [
      `beforeMeet에서 승인된 결정 기록(\`${precedent.code}\`)을 반영합니다.`,
      "",
      `- **회의**: ${snap.meetingTitle}`,
      `- **안건**: ${snap.agendaQuestion}`,
      `- **확정된 결정**: ${snap.decision.statement}`,
      ...(focusAction ? [`- **반영 후속 작업**: ${focusAction.text} (${focusAction.assignee})`] : []),
    ].join("\n")).trim();

    const filePath = decisionPrFilePath(docsPath, precedent.code);
    const token = canUseServerToken ? resolveGithubToken(ctx.db, ctx.secret) : null;

    prLimiter.record();

    if (!token) {
      const webUrl = buildGithubWebPrUrl({
        repo: parsedRepo.fullName,
        baseBranch,
        filePath,
        content: fileContent,
        title: prTitle,
      });
      return ok({
        mode: "web-fallback",
        prUrl: null,
        webUrl,
        filePath,
        fileContent,
        title: prTitle,
        body: prBody,
        reason: canUseServerToken
          ? "서버에 GitHub 토큰이 설정되지 않아 GitHub 웹에서 바로 PR을 올릴 수 있는 링크를 준비했습니다."
          : "이 회의에 연결된 저장소가 없어 서버 토큰을 쓰지 않고 GitHub 웹 PR 작성 링크를 준비했습니다.",
      });
    }

    const prResult = await createGithubDecisionPr({
      repo: parsedRepo.fullName,
      baseBranch,
      docsPath,
      code: precedent.code,
      actionId: action?.id ?? null,
      title: prTitle,
      body: prBody,
      fileContent,
      token,
      signal: request.signal,
    });

    let actionReflected = false;
    if (action && action.assigneeId === actor.participantId) {
      transaction(ctx.db, () => {
        const fresh = get(ctx.db, "actions", { id: action.id });
        if (!fresh || fresh.meetingId !== actor.meetingId || fresh.assigneeId !== actor.participantId || fresh.status !== "accepted") {
          return;
        }
        const now = ctx.now();
        update(ctx.db, "actions", { id: fresh.id }, { status: "reflected", link: prResult.prUrl, updatedAt: now });
        emit(ctx, {
          meetingId: actor.meetingId,
          actorId: actor.participantId,
          type: "action.reflected",
          targetType: "action",
          targetId: fresh.id,
          payload: { decisionId: fresh.decisionId, link: prResult.prUrl, prNumber: prResult.prNumber },
        });
        actionReflected = true;
      });
    }

    return ok({
      mode: "api",
      ...prResult,
      actionReflected,
    });
  });
}
