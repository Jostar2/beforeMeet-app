// AI 단계 설정, 키, 관리자·테스트 모드. 담당: A4. 명세: docs/spec/ai.md
import type { Db } from "./db";
import type { StageSetting } from "@/domain/view-types";
import type { AiStage } from "@/domain/types";

export const GATEWAY_BASE_URL_DEFAULT = "https://gateway.aitestbed.kr";

export function gatewayBaseUrl(): string {
  return process.env.LAB_GATEWAY_URL || GATEWAY_BASE_URL_DEFAULT;
}

/** settings 테이블 값, 없으면 docs/spec/ai.md 기본값. 4단계 모두 돌려준다. */
export function getStageSettings(db: Db): StageSetting[] {
  void db;
  throw new Error("getStageSettings: 아직 구현되지 않음");
}

export function getStageSetting(db: Db, stage: AiStage): StageSetting {
  const found = getStageSettings(db).find((s) => s.stage === stage);
  if (!found) throw new Error(`단계 설정 없음: ${stage}`);
  return found;
}

/** 검증 후 저장. 모델 이름 형식, effort 값 검사. */
export function setStageSettings(db: Db, stages: StageSetting[]): void {
  void db; void stages;
  throw new Error("setStageSettings: 아직 구현되지 않음");
}

/** LAB_API_KEY 또는 macOS 키체인. 값은 이 모듈 밖으로 로그·응답에 내보내지 않는다. 없으면 null. */
export function readApiKey(): string | null {
  throw new Error("readApiKey: 아직 구현되지 않음");
}

export function keyPresent(): boolean {
  return readApiKey() !== null;
}

/** BM_LAN이 없으면 관리자(설정 쓰기 허용). */
export function isAdmin(): boolean {
  return process.env.BM_LAN !== "1";
}

/** 고정 AI 응답 테스트 모드: BM_TEST_MODE=1 이고 BM_AI_TRANSPORT=fixture. */
export function isTestMode(): boolean {
  return process.env.BM_TEST_MODE === "1" && process.env.BM_AI_TRANSPORT === "fixture";
}
