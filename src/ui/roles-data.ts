// 범용 직군·도메인별 역할 정적 데이터 및 localStorage 저장소(순수 TypeScript — Server Component 및 테스트 호환).
// IT 기업에 치우치지 않도록 일반 조직·사업·재무/인사/행정·교육/연구/의료/현장·콘텐츠/디자인·데이터/기술 6개 축을 균형 있게 제공한다.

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

let cachedWindow: Window | null = null;
let cachedRaw: string | null = null;
let cachedList: readonly string[] = [];
let memoryFallback = false;
const listeners = new Set<() => void>();

function normalizeRole(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_CUSTOM_ROLE_LENGTH);
}

const DEFAULT_ROLE_KEYS: ReadonlySet<string> = new Set(
  DEFAULT_ROLE_SUGGESTIONS.map((role) => normalizeRole(role).toLocaleLowerCase()),
);

/** 입력한 역할이 기본 제공 39종 직군에 대소문자 구분 없이 일치하면 해당 카테고리와 정본 이름을 돌려준다. */
export function findDefaultRoleCategory(raw: string): { categoryId: RoleCategory["id"]; role: string } | null {
  const cleaned = normalizeRole(raw);
  if (!cleaned) return null;
  const key = cleaned.toLocaleLowerCase();
  for (const category of ROLE_CATEGORIES) {
    const found = category.roles.find((role) => normalizeRole(role).toLocaleLowerCase() === key);
    if (found) return { categoryId: category.id, role: found };
  }
  return null;
}

function syncWindowContext(): void {
  if (typeof window === "undefined") return;
  if (window !== cachedWindow) {
    cachedWindow = window;
    cachedRaw = null;
    cachedList = [];
    memoryFallback = false;
  }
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
      if (DEFAULT_ROLE_KEYS.has(key) || seen.has(key)) continue;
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
  syncWindowContext();
  if (memoryFallback) return cachedList;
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
  syncWindowContext();
  const raw = JSON.stringify(next);
  cachedRaw = raw;
  cachedList = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CUSTOM_ROLES_STORAGE_KEY, raw);
      memoryFallback = false;
    } catch {
      // 저장소 쓰기 제한·용량 초과 시 memoryFallback으로 메모리 캐시를 보존한다.
      memoryFallback = true;
    }
  }
  for (const listener of listeners) listener();
}

/** 사용자 정의 역할을 저장하고 정규화된 이름을 돌려준다. 기본 역할과 중복이면 저장 없이 정본 이름을 돌려주고, 빈 문자열이면 null. */
export function addCustomRole(raw: string): string | null {
  const cleaned = normalizeRole(raw);
  if (!cleaned) return null;
  const builtIn = findDefaultRoleCategory(cleaned);
  if (builtIn) return builtIn.role;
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

export function subscribeCustomRoles(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CUSTOM_ROLES_STORAGE_KEY) {
      memoryFallback = false;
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
