// GET /api/settings: 단계별 설정·키 존재·관리자·테스트 모드. PUT: 관리자 모드에서 단계별 모델·강도 저장.
import { z } from "zod";
import type { SettingsView } from "@/domain/view-types";
import { handle, ok, parseWith, readJson, requireAdmin } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { gatewayBaseUrl, getStageSettings, isAdmin, isTestMode, keyPresent, setStageSettings } from "@/server/settings";
import type { Db } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PutSchema = z.strictObject({
  stages: z.array(z.strictObject({
    stage: z.enum(["extract", "cases", "compare", "decision-draft"]),
    model: z.string().trim().min(1).max(80),
    effort: z.enum(["low", "medium", "high", "xhigh"]),
  })).min(1).max(4),
});

function settingsView(db: Db): SettingsView {
  return { stages: getStageSettings(db), keyPresent: keyPresent(), admin: isAdmin(), testMode: isTestMode(), gatewayBaseUrl: gatewayBaseUrl() };
}

export async function GET() {
  return handle(() => ok({ settings: settingsView(getRuntime().db) }));
}

export async function PUT(request: Request) {
  return handle(async () => {
    requireAdmin(request);
    const body = parseWith(PutSchema, await readJson(request, 64 * 1024));
    const db = getRuntime().db;
    setStageSettings(db, body.stages);
    return ok({ settings: settingsView(db) });
  });
}
