// AI 단계 설정, 키, 실행 모드(관리자 실행·LAN)·테스트 모드. 담당: A4. 명세: docs/spec/ai.md
import { execFileSync } from "node:child_process";
import type { Db } from "./db";
import type { StageSetting } from "@/domain/view-types";
import type { AiStage, Effort } from "@/domain/types";
import { invalid } from "@/domain/errors";
import { getSetting, setSetting } from "./repo";
import { AI_STAGES, EFFORTS, SELECTABLE_MODELS, STAGE_DEFAULTS, isSelectableModel } from "@/ai/models";
import { DEFAULT_PLAN, PLANS, isPlanId, type Plan, type PlanId } from "@/domain/plan";

export const GATEWAY_BASE_URL_DEFAULT = "https://gateway.aitestbed.kr";

export function gatewayBaseUrl(): string {
  return process.env.LAB_GATEWAY_URL || GATEWAY_BASE_URL_DEFAULT;
}

const SETTINGS_KEY = "stages";
export const MODEL_NAME = /^[A-Za-z0-9._:/-]{1,80}$/;

function isStage(value: unknown): value is AiStage {
  return typeof value === "string" && (AI_STAGES as readonly string[]).includes(value);
}
function isEffort(value: unknown): value is Effort {
  return typeof value === "string" && (EFFORTS as readonly string[]).includes(value);
}

/** settings 테이블 값, 없으면 docs/spec/ai.md 기본값. 4단계 모두 돌려준다. */
export function getStageSettings(db: Db): StageSetting[] {
  const stored = new Map<AiStage, StageSetting>();
  const raw = getSetting(db, SETTINGS_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed as Record<string, unknown>[]) {
          // 저장값이 깨졌으면 그 단계만 기본값으로 돌린다.
          // 고를 수 없는 모델(옛 기본값 gpt-* 등)이 저장돼 있으면 그 단계는 기본값으로 돌린다.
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

// 키체인 결과 캐시. 실패는 잠깐만 기억해 키를 넣은 뒤 다시 읽을 수 있게 한다.
let keychainCache: { value: string | null; at: number } | null = null;
const KEYCHAIN_MISS_TTL_MS = 60_000;

function readKeychain(): string | null {
  if (process.platform !== "darwin") return null;
  if (keychainCache && (keychainCache.value !== null || Date.now() - keychainCache.at < KEYCHAIN_MISS_TTL_MS)) return keychainCache.value;
  let value: string | null = null;
  try {
    const out = execFileSync("/usr/bin/security", ["find-generic-password", "-a", "jostar2", "-s", "aitestbed-team-key", "-w"], {
      timeout: 5000,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    value = out || null;
  } catch {
    value = null; // 오류 내용(stderr)은 버린다
  }
  keychainCache = { value, at: Date.now() };
  return value;
}

/**
 * LAB_API_KEY → macOS 키체인 순서로 찾는다. 게이트웨이 단일이므로 OPENAI_API_KEY·ANTHROPIC_API_KEY는
 * 읽지 않는다(2026-11-01 결정). 전송 주소가 항상 게이트웨이 하나뿐이라, 개인 키를 집으면 그 키를
 * 게이트웨이 Bearer로 보내 401이 나고 키체인의 팀 키를 가로챈다.
 * 값은 이 모듈 밖으로 로그·응답에 내보내지 않는다. 없으면 null.
 */
export function readApiKey(): string | null {
  const lab = process.env.LAB_API_KEY?.trim();
  if (lab) return lab;
  return readKeychain();
}

export function keyPresent(): boolean {
  return readApiKey() !== null;
}

/** 읽은 키 출처 라벨(값 아님). 시작 로그에 쓴다. 게이트웨이 단일 원칙. */
export function keySource(): string | null {
  if (process.env.LAB_API_KEY?.trim()) return "LAB_API_KEY";
  return readKeychain() ? "keychain(aitestbed-team-key)" : null;
}

/** 게이트웨이 단일 원칙에 따라 절대 읽지 않는 개인 구독 키 환경변수 이름. 시작 로그에서 무시 대상으로 표시한다. */
export const IGNORED_PERSONAL_KEY_ENVS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] as const;

/** 같은 네트워크에 공개한 실행(npm run start:lan). 관리자 판정에는 쓰지 않는다(src/server/http.ts adminAccess). */
export function isLan(): boolean {
  return process.env.BM_LAN === "1";
}

/** 이 컴퓨터에서 루프백 주소로 띄운 실행(npm run dev, npm run start가 BM_ADMIN=1을 넣는다). */
export function isLocalAdminRun(): boolean {
  // LAN 공개 실행에서는 BM_ADMIN을 함께 줘도 관리자 모드로 보지 않는다(네트워크 전체가 관리자가 되지 않게). 관리자 토큰을 쓴다.
  return process.env.BM_ADMIN === "1" && !isLan();
}

/** 고정 AI 응답 테스트 모드: BM_TEST_MODE=1 이고 BM_AI_TRANSPORT=fixture. */
export function isTestMode(): boolean {
  return process.env.BM_TEST_MODE === "1" && process.env.BM_AI_TRANSPORT === "fixture";
}
