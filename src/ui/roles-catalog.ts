// 범용 직군·도메인별 역할 카탈로그 및 사용자 정의 역할 저장소(localStorage).
// IT 기업에 치우치지 않도록 일반 조직·사업·재무/인사/행정·교육/연구/의료/현장·콘텐츠/디자인·데이터/기술 6개 축을 균형 있게 제공하며,
// 사용자가 직접 새 역할을 추가·삭제하면 이 브라우저에 유지되어 다음 회의와 참석자 추가에서도 바로 고를 수 있다.

import { useMemo, useSyncExternalStore } from "react";

export interface RoleCategory {
  readonly id: "general" | "business" | "corp" | "field" | "creative" | "tech";
  readonly label: string;
  readonly shortLabel: string;
  readonly roles: readonly string[];
}

export const ROLE_CATEGORIES: readonly RoleCategory[] = [
  {
    id: "general",
    label: "공통 · 기획/운영",
    shortLabel: "공통·운영",
    roles: ["기획", "운영", "총괄·리드", "현장 담당", "고객지원", "조율·PM"],
  },
  {
    id: "business",
    label: "사업 · 영업 · 마케팅",
    shortLabel: "사업·마케팅",
    roles: ["사업기획", "영업", "마케팅", "홍보·브랜드", "제휴·파트너십", "상품·MD"],
  },
  {
    id: "corp",
    label: "재무 · 법무 · 인사 · 행정",
    shortLabel: "재무·인사·행정",
    roles: ["재무·회계", "법무·감사", "인사·총무", "구매·조달", "정책·행정", "경영지원"],
  },
  {
    id: "field",
    label: "교육 · 연구 · 의료 · 현장",
    shortLabel: "교육·연구·현장",
    roles: ["연구", "교수·교사", "임상·의료", "생산·제조", "물류·품질", "안전·시설"],
  },
  {
    id: "creative",
    label: "콘텐츠 · 디자인 · 공간",
    shortLabel: "콘텐츠·디자인",
    roles: ["디자인", "콘텐츠·편집", "영상·미디어", "건축·공간", "행사·전시", "퍼블리셔"],
  },
  {
    id: "tech",
    label: "데이터 · IT · 엔지니어링",
    shortLabel: "데이터·IT",
    roles: ["데이터·분석", "서비스 기획", "개발", "프론트", "백엔드", "인프라", "QA", "PM", "PO"],
  },
] as const;

export const DEFAULT_ROLE_SUGGESTIONS: readonly string[] = Array.from(
  new Set(ROLE_CATEGORIES.flatMap((category) => category.roles)),
);

export const CUSTOM_ROLES_STORAGE_KEY = "beforemeet.customRoles";
export const MAX_CUSTOM_ROLE_LENGTH = 40;
const MAX_CUSTOM_ROLES = 30;

let cachedRaw: string | null = null;
let cachedList: readonly string[] = [];
const listeners = new Set<() => void>();

function normalizeRole(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_CUSTOM_ROLE_LENGTH);
}

function parseCustomRoles(raw: string | null): readonly string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const cleaned = normalizeRole(item);
      if (!cleaned) continue;
      const key = cleaned.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
      if (out.length >= MAX_CUSTOM_ROLES) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function getCustomRoles(): readonly string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_ROLES_STORAGE_KEY);
    if (raw === cachedRaw) return cachedList;
    cachedRaw = raw;
    cachedList = parseCustomRoles(raw);
    return cachedList;
  } catch {
    return cachedList;
  }
}

function writeCustomRoles(next: readonly string[]): void {
  const raw = JSON.stringify(next);
  cachedRaw = raw;
  cachedList = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CUSTOM_ROLES_STORAGE_KEY, raw);
    } catch {
      // 사생활 보호 모드 등 저장소 쓰기 제한 시 메모리 캐시만 유지한다.
    }
  }
  for (const listener of listeners) listener();
}

/** 사용자 정의 역할을 저장하고 정규화된 이름을 돌려준다. 빈 문자열이면 null. */
export function addCustomRole(raw: string): string | null {
  const cleaned = normalizeRole(raw);
  if (!cleaned) return null;
  const key = cleaned.toLocaleLowerCase();
  const current = getCustomRoles();
  const withoutDup = current.filter((item) => item.toLocaleLowerCase() !== key);
  writeCustomRoles([cleaned, ...withoutDup].slice(0, MAX_CUSTOM_ROLES));
  return cleaned;
}

/** 저장된 사용자 정의 역할을 삭제한다. */
export function removeCustomRole(role: string): void {
  const key = normalizeRole(role).toLocaleLowerCase();
  if (!key) return;
  const current = getCustomRoles();
  const next = current.filter((item) => item.toLocaleLowerCase() !== key);
  if (next.length !== current.length) writeCustomRoles(next);
}

function subscribeCustomRoles(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CUSTOM_ROLES_STORAGE_KEY) {
      cachedRaw = null;
      onStoreChange();
    }
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onStoreChange);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

const SERVER_EMPTY: readonly string[] = [];

export function useCustomRoles(): readonly string[] {
  return useSyncExternalStore(subscribeCustomRoles, getCustomRoles, () => SERVER_EMPTY);
}

export function mergeRoleSuggestions(
  customRoles: readonly string[],
  base: readonly string[] = DEFAULT_ROLE_SUGGESTIONS,
): readonly string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const role of [...customRoles, ...base]) {
    const cleaned = normalizeRole(role);
    if (!cleaned) continue;
    const key = cleaned.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(cleaned);
  }
  return merged;
}

export function useAllRoleSuggestions(base: readonly string[] = DEFAULT_ROLE_SUGGESTIONS): readonly string[] {
  const custom = useCustomRoles();
  return useMemo(() => mergeRoleSuggestions(custom, base), [custom, base]);
}
