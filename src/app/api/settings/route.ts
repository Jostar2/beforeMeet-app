// GET /api/settings: 단계별 설정·키 존재·이 요청의 관리자 여부·LAN·테스트 모드. PUT: 관리자만 단계별 모델·강도 저장.
import { z } from "zod";
import type { SettingsView } from "@/domain/view-types";
import { adminAccess, handle, ok, parseWith, readJson, requireAdmin, type AdminVia } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { gatewayBaseUrl, getStageSettings, isLan, isTestMode, keyPresent, setStageSettings } from "@/server/settings";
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

function settingsView(db: Db, adminVia: AdminVia | null): SettingsView {
  return {
    stages: getStageSettings(db), keyPresent: keyPresent(), admin: adminVia !== null, adminVia, lan: isLan(),
    testMode: isTestMode(), gatewayBaseUrl: gatewayBaseUrl(),
  };
}

export async function GET(request: Request) {
  return handle(() => {
    const db = getRuntime().db;
    return ok({ settings: settingsView(db, adminAccess(request)) });
  });
}

export async function PUT(request: Request) {
  return handle(async () => {
    const via = requireAdmin(request);
    const body = parseWith(PutSchema, await readJson(request, 64 * 1024));
    const db = getRuntime().db;
    setStageSettings(db, body.stages);
    return ok({ settings: settingsView(db, via) });
  });
}
