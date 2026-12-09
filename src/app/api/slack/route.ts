// GET /api/slack: 연동 상태(비밀값 없음). PUT: 관리자만 Webhook·Bot Token·Signing Secret 저장.
import { z } from "zod";
import { handle, ok, parseWith, readJson, requireAdmin } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { getSlackSettings, sendWebhook, setSlackSettings, slackStatus } from "@/server/slack";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 넘긴 항목만 바꾼다. null은 그 값을 지운다. */
const PutSchema = z.strictObject({
  webhookUrl: z.string().trim().max(300).nullable().optional(),
  botToken: z.string().trim().max(300).nullable().optional(),
  signingSecret: z.string().trim().max(100).nullable().optional(),
});

export async function GET(request: Request) {
  return handle(() => {
    requireAdmin(request);
    const ctx = getRuntime();
    return ok({ slack: slackStatus(ctx.db, ctx.secret) });
  });
}

export async function PUT(request: Request) {
  return handle(async () => {
    requireAdmin(request);
    const body = parseWith(PutSchema, await readJson(request, 8 * 1024));
    const ctx = getRuntime();
    setSlackSettings(ctx.db, body, ctx.secret);
    return ok({ slack: slackStatus(ctx.db, ctx.secret) });
  });
}

/** POST /api/slack/test: 실제로 한 건 보내 본다(관리자). 값은 저장된 것을 쓴다. */
export async function POST(request: Request) {
  return handle(async () => {
    requireAdmin(request);
    const ctx = getRuntime();
    const settings = getSlackSettings(ctx.db, ctx.secret);
    if (!settings.webhookUrl) {
      return ok({ slack: slackStatus(ctx.db, ctx.secret), sent: false, error: "Webhook URL을 먼저 저장하세요." });
    }
    const result = await sendWebhook(settings, {
      text: "beforeMeet 연결 시험입니다. 이 메시지가 보이면 연동이 끝났습니다.",
      blocks: [{ type: "section", text: { type: "mrkdwn", text: "*beforeMeet 연결 시험*\n이 메시지가 보이면 연동이 끝났습니다." } }],
    });
    return ok({ slack: slackStatus(ctx.db, ctx.secret), sent: result.ok, error: result.error });
  });
}
