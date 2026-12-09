// 범용 6대 직군·도메인 역할 카탈로그 및 사용자 정의 역할(localStorage) 단위 테스트.
// src/ui/ 경계 규칙(node:* import 금지)을 준수하기 위해 내장 경량 단언 헬퍼를 사용한다.
import {
  addCustomRole,
  CUSTOM_ROLES_STORAGE_KEY,
  DEFAULT_ROLE_SUGGESTIONS,
  getCustomRoles,
  MAX_CUSTOM_ROLE_LENGTH,
  mergeRoleSuggestions,
  removeCustomRole,
  ROLE_CATEGORIES,
} from "../roles-catalog";

function assertOk(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function assertDeepEqual(actual: unknown, expected: unknown, message?: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`${message ?? "Mismatch"}: expected ${e}, got ${a}`);
  }
}

function installMockWindow() {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() { return store.size; },
  };
  const mockWindow = {
    localStorage: mockLocalStorage,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as unknown as { window: unknown }).window = mockWindow;
  return { store, mockLocalStorage };
}

function runCase(name: string, fn: () => void): void {
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;
  installMockWindow();
  window.localStorage.setItem(CUSTOM_ROLES_STORAGE_KEY, "[]");
  getCustomRoles();
  try {
    fn();
    console.log(`✔ ${name}`);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window: unknown }).window = originalWindow;
    }
  }
}

runCase("6개 범용 직군 카테고리를 모두 제공하며 비IT 역할이 IT 역할보다 앞에 배치된다", () => {
  assertDeepEqual(ROLE_CATEGORIES.length, 6);
  assertDeepEqual(
    ROLE_CATEGORIES.map((c) => c.shortLabel),
    ["공통·운영", "사업·마케팅", "재무·인사·행정", "교육·연구·현장", "콘텐츠·디자인", "데이터·IT"],
  );

  const expectedNonIt = [
    "기획", "운영", "재무·회계", "법무·감사", "인사·총무",
    "마케팅", "영업", "연구", "임상·의료", "생산·제조",
  ];
  for (const role of expectedNonIt) {
    assertOk(DEFAULT_ROLE_SUGGESTIONS.includes(role), `비IT 역할 누락: ${role}`);
  }

  const firstGeneralIdx = DEFAULT_ROLE_SUGGESTIONS.indexOf("기획");
  const firstNonItCorpIdx = DEFAULT_ROLE_SUGGESTIONS.indexOf("재무·회계");
  const firstItIdx = DEFAULT_ROLE_SUGGESTIONS.indexOf("개발");
  assertOk(firstGeneralIdx >= 0 && firstNonItCorpIdx > firstGeneralIdx, "일반 직군이 먼저 와야 합니다");
  assertOk(firstItIdx > firstNonItCorpIdx, "일반·사업·관리 직군이 IT 직군보다 먼저 추천되어야 합니다");
});

runCase("addCustomRole은 공백을 정규화하고 localStorage에 저장하며 빈 문자열을 무시한다", () => {
  assertDeepEqual(addCustomRole("   "), null);
  assertDeepEqual(addCustomRole(""), null);
  assertDeepEqual(getCustomRoles(), []);

  const added = addCustomRole("  원무과  ");
  assertDeepEqual(added, "원무과");
  assertDeepEqual(getCustomRoles(), ["원무과"]);

  const raw = window.localStorage.getItem(CUSTOM_ROLES_STORAGE_KEY);
  assertDeepEqual(raw, JSON.stringify(["원무과"]));
});

runCase("addCustomRole은 대소문자를 구분하지 않고 중복을 제거해 맨 앞으로 이동하며 최대 길이를 제한한다", () => {
  assertDeepEqual(addCustomRole("QA Lead"), "QA Lead");
  assertDeepEqual(addCustomRole("원무과"), "원무과");
  assertDeepEqual(addCustomRole("qa lead"), "qa lead");
  assertDeepEqual(getCustomRoles(), ["qa lead", "원무과"]);

  const longInput = "가".repeat(MAX_CUSTOM_ROLE_LENGTH + 15);
  const trimmed = addCustomRole(longInput);
  assertDeepEqual(trimmed?.length, MAX_CUSTOM_ROLE_LENGTH);
});

runCase("removeCustomRole은 저장된 역할을 제거한다", () => {
  addCustomRole("원무과");
  addCustomRole("학부모 대표");
  assertDeepEqual(getCustomRoles(), ["학부모 대표", "원무과"]);

  removeCustomRole("원무과");
  assertDeepEqual(getCustomRoles(), ["학부모 대표"]);

  removeCustomRole("없는역할");
  assertDeepEqual(getCustomRoles(), ["학부모 대표"]);
});

runCase("mergeRoleSuggestions는 사용자 역할을 앞에 두고 기본 목록과 중복 없이 병합한다", () => {
  const merged = mergeRoleSuggestions(["원무과", "기획", "  운영  "], ["기획", "운영", "개발"]);
  assertDeepEqual(merged, ["원무과", "기획", "운영", "개발"]);
});

runCase("다양한 비IT 도메인 고유 역할이 addCustomRole · getCustomRoles · mergeRoleSuggestions · removeCustomRole을 왕복한다", () => {
  const universalRoles = ["원무과", "학부모 위원", "노무사", "안전관리자", "편집장", "지점장"];
  for (const role of universalRoles) {
    assertDeepEqual(addCustomRole(`  ${role}  `), role);
  }
  const expectedOrder = [...universalRoles].reverse();
  assertDeepEqual(getCustomRoles(), expectedOrder);

  const merged = mergeRoleSuggestions(getCustomRoles());
  for (let i = 0; i < expectedOrder.length; i++) {
    assertDeepEqual(merged[i], expectedOrder[i], "사용자 추가 비IT 역할이 추천 목록 최상단에 유지되어야 합니다");
  }

  removeCustomRole("노무사");
  removeCustomRole("편집장");
  assertDeepEqual(getCustomRoles(), ["지점장", "안전관리자", "학부모 위원", "원무과"]);
});
