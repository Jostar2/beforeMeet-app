// AI 단계 설정, Claude CLI 경로 확인, 실행 모드(관리자 실행·LAN)·테스트 모드. 명세: docs/spec/ai.md
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import type { Db } from "./db";
import type { StageSetting } from "@/domain/view-types";
import type { AiStage, Effort } from "@/domain/types";
import { invalid } from "@/domain/errors";
import { getSetting, setSetting } from "./repo";
import { AI_STAGES, EFFORTS, SELECTABLE_MODELS, STAGE_DEFAULTS, isSelectableModel } from "@/ai/models";
import { DEFAULT_PLAN, PLANS, isPlanId, type Plan, type PlanId } from "@/domain/plan";

export const DEFAULT_LOCAL_CLAUDE_BIN = "/Users/jostar2/.local/bin/claude";

/** 공식 Claude Code CLI 실행 경로. BM_CLAUDE_BIN → 로컬 기본 설치 경로 → PATH의 "claude" 순서로 고른다. */
export function resolveClaudeBin(exists: (path: string) => boolean = existsSync): string {
  const custom = process.env.BM_CLAUDE_BIN?.trim();
  if (custom) return custom;
  if (exists(DEFAULT_LOCAL_CLAUDE_BIN)) return DEFAULT_LOCAL_CLAUDE_BIN;
  const homeBin = join(homedir(), ".local/bin/claude");
  if (homeBin !== DEFAULT_LOCAL_CLAUDE_BIN && exists(homeBin)) return homeBin;
  return "claude";
}

/** 서버에서 claude 실행 파일을 찾을 수 있는지 빠르게 확인한다(서브프로세스 미실행). */
export function claudeCliPresent(
  exists: (path: string) => boolean = existsSync,
  pathEnv: string | undefined = process.env.PATH,
): boolean {
  const bin = resolveClaudeBin(exists);
  if (isAbsolute(bin) || bin.includes("/")) return exists(bin);
  const dirs = (pathEnv ?? "").split(delimiter).filter(Boolean);
  return dirs.some((dir) => exists(join(/*turbopackIgnore: true*/ dir, bin)));
}

const SETTINGS_KEY = "stages";
export const MODEL_NAME = /^[A-Za-z0-9._:/-]{1,80}$/;

function isStage(value: unknown): value is AiStage {
  return typeof value === "string" && (AI_STAGES as readonly string[]).includes(value);
}
function isEffort(value: unknown): value is Effort {
  return typeof value === "string" && (EFFORTS as readonly string[]).includes(value);
}

/** settings 테이블 값, 없으면 docs/spec/ai.md 기본값. 모든 AI 단계를 돌려준다. */
export function getStageSettings(db: Db): StageSetting[] {
  const stored = new Map<AiStage, StageSetting>();
  const raw = getSetting(db, SETTINGS_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed as Record<string, unknown>[]) {
          if (item && isStage(item.stage) && typeof item.model === "string" && isSelectableModel(item.model) && isEffort(item.effort)) {
            stored.set(item.stage, { stage: item.stage, model: item.model, effort: item.effort });
          }
        }
      }
    } catch {
      // 깨진 JSON이면 전부 기본값
    }
  }
  return AI_STAGES.map((stage) => stored.get(stage) ?? { stage, ...STAGE_DEFAULTS[stage] });
}

export function getStageSetting(db: Db, stage: AiStage): StageSetting {
  const found = getStageSettings(db).find((s) => s.stage === stage);
  if (!found) throw new Error(`단계 설정 없음: ${stage}`);
  return found;
}

/** 검증 후 저장. 모델 이름 형식, effort 값 검사. 준 단계만 바꾸고 나머지는 그대로 둔다. */
export function setStageSettings(db: Db, stages: StageSetting[]): void {
  if (!Array.isArray(stages) || stages.length === 0) throw invalid("바꿀 단계 설정이 없습니다.");
  const seen = new Set<AiStage>();
  for (const s of stages as unknown as Record<string, unknown>[]) {
    if (!s || !isStage(s.stage)) throw invalid(`알 수 없는 AI 단계입니다: ${String(s?.stage).slice(0, 40)}`);
    if (seen.has(s.stage)) throw invalid(`같은 단계(${s.stage})가 두 번 들어 있습니다.`);
    seen.add(s.stage);
    if (typeof s.model !== "string" || !MODEL_NAME.test(s.model)) {
      throw invalid(`${s.stage} 단계의 모델 이름 형식이 맞지 않습니다. 영문·숫자·._:/- 로 80자 이내여야 합니다.`);
    }
    if (!isSelectableModel(s.model)) {
      throw invalid(`${s.stage} 단계의 모델 "${s.model}"은 고를 수 없습니다. ${SELECTABLE_MODELS.join(", ")} 중에서 고르세요.`);
    }
    if (!isEffort(s.effort)) throw invalid(`${s.stage} 단계의 추론 강도는 low, medium, high, xhigh 중 하나여야 합니다.`);
  }
  const next = getStageSettings(db).map((current) => {
    const change = stages.find((s) => s.stage === current.stage);
    return change ? { stage: current.stage, model: change.model, effort: change.effort } : current;
  });
  setSetting(db, SETTINGS_KEY, JSON.stringify(next));
}

const PLAN_KEY = "plan";

/** 선택한 요금제. 저장값이 없거나 깨졌으면 기본(team). v0은 결제 없이 설정에서 고른다. */
export function getPlanId(db: Db): PlanId {
  const raw = getSetting(db, PLAN_KEY);
  return isPlanId(raw) ? raw : DEFAULT_PLAN;
}

export function getPlan(db: Db): Plan {
  return PLANS[getPlanId(db)];
}

export function setPlan(db: Db, plan: unknown): void {
  if (!isPlanId(plan)) throw invalid("요금제는 free 또는 team이어야 합니다.");
  setSetting(db, PLAN_KEY, plan);
}

/** 같은 네트워크에 공개한 실행(npm run start:lan). 관리자 판정에는 쓰지 않는다(src/server/http.ts adminAccess). */
export function isLan(): boolean {
  return process.env.BM_LAN === "1";
}

/** 이 컴퓨터에서 루프백 주소로 띄운 실행(npm run dev, npm run start가 BM_ADMIN=1을 넣는다). */
export function isLocalAdminRun(): boolean {
  return process.env.BM_ADMIN === "1" && !isLan();
}

/** 고정 AI 응답 테스트 모드: BM_TEST_MODE=1 이고 BM_AI_TRANSPORT=fixture. */
export function isTestMode(): boolean {
  return process.env.BM_TEST_MODE === "1" && process.env.BM_AI_TRANSPORT === "fixture";
}
