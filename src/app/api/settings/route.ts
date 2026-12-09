// GET /api/settings: 단계별 설정·Claude CLI 설치 여부·이 요청의 관리자 여부·LAN·테스트 모드·요금제와 이번 달 처리량.
// PUT: 관리자만 단계별 모델·강도·요금제 저장.
import { z } from "zod";
import type { SettingsView } from "@/domain/view-types";
import { adminAccess, handle, ok, parseWith, readJson, requireAdmin, type AdminVia } from "@/server/http";
import { getRuntime } from "@/server/runtime";
import { claudeCliPresent, getStageSettings, isLan, isTestMode, setPlan, setStageSettings } from "@/server/settings";
import { planView } from "@/server/usage";
import { AI_STAGES, SELECTABLE_MODELS } from "@/ai/models";
import type { Db } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PutSchema = z.strictObject({
  stages: z.array(z.strictObject({
    stage: z.enum(AI_STAGES),
    model: z.string().trim().min(1).max(80),
    effort: z.enum(["low", "medium", "high", "xhigh"]),
  })).min(1).max(AI_STAGES.length).optional(),
  plan: z.enum(["free", "team"]).optional(),
}).refine((b) => b.stages !== undefined || b.plan !== undefined, { message: "바꿀 설정이 없습니다." });

function activeAiProvider(): "claude-cli" | "anthropic" | "openai" {
  const provider = process.env.BM_AI_PROVIDER?.trim().toLowerCase();
  if (provider === "anthropic" || provider === "openai") return provider;
  return "claude-cli";
}

function settingsView(db: Db, adminVia: AdminVia | null): SettingsView & { aiProvider: "claude-cli" | "anthropic" | "openai" } {
  return {
    stages: getStageSettings(db),
    cliPresent: claudeCliPresent(),
    aiProvider: activeAiProvider(),
    admin: adminVia !== null,
    adminVia,
    lan: isLan(),
    testMode: isTestMode(),
    plan: planView(db, null, new Date().toISOString()),
    selectableModels: [...SELECTABLE_MODELS],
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
    if (body.stages) setStageSettings(db, body.stages);
    if (body.plan) setPlan(db, body.plan);
    return ok({ settings: settingsView(db, via) });
  });
}
