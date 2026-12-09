import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  addCustomRole,
  CUSTOM_ROLES_STORAGE_KEY,
  DEFAULT_ROLE_SUGGESTIONS,
  getCustomRoles,
  MAX_CUSTOM_ROLE_LENGTH,
  mergeRoleSuggestions,
  removeCustomRole,
  ROLE_CATEGORIES,
} from "../src/ui/roles-data";
import { MEETING_TEAM_TEMPLATES, PREVIEW_SCENARIOS } from "../src/ui/universal-presets";

describe("universal roles catalog & custom role persistence", () => {
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;

  beforeEach(() => {
    const store = new Map<string, string>();
    const mockLocalStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() { return store.size; },
    };
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: mockLocalStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    mockLocalStorage.setItem(CUSTOM_ROLES_STORAGE_KEY, "[]");
    getCustomRoles();
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window: unknown }).window = originalWindow;
    }
  });

  it("6개 범용 직군 카테고리를 모두 제공하며 비IT 역할이 IT 역할보다 앞에 배치된다", () => {
    assert.equal(ROLE_CATEGORIES.length, 6);
    assert.deepEqual(
      ROLE_CATEGORIES.map((c) => c.shortLabel),
      ["공통·운영", "사업·마케팅", "재무·인사·행정", "교육·연구·현장", "콘텐츠·디자인", "데이터·IT"],
    );
    for (const role of ["기획", "운영", "재무·회계", "법무·감사", "인사·총무", "마케팅", "영업", "연구", "임상·의료", "생산·제조"]) {
      assert.ok(DEFAULT_ROLE_SUGGESTIONS.includes(role), `비IT 역할 누락: ${role}`);
    }
    assert.ok(DEFAULT_ROLE_SUGGESTIONS.indexOf("재무·회계") < DEFAULT_ROLE_SUGGESTIONS.indexOf("개발"));
  });

  it("addCustomRole은 공백을 정규화하고 localStorage에 저장하며 중복·최대 길이를 처리한다", () => {
    assert.equal(addCustomRole("   "), null);
    assert.equal(addCustomRole("  원무과  "), "원무과");
    assert.deepEqual(getCustomRoles(), ["원무과"]);

    addCustomRole("학부모 위원");
    addCustomRole("노무사");
    addCustomRole("원무과");
    assert.deepEqual(getCustomRoles(), ["원무과", "노무사", "학부모 위원"]);

    const trimmed = addCustomRole("가".repeat(MAX_CUSTOM_ROLE_LENGTH + 12));
    assert.equal(trimmed?.length, MAX_CUSTOM_ROLE_LENGTH);
  });

  it("removeCustomRole과 mergeRoleSuggestions가 다양한 비IT 고유 역할을 정확히 병합·제거한다", () => {
    for (const role of ["원무과", "학부모 위원", "노무사", "안전관리자", "편집장", "지점장"]) {
      assert.equal(addCustomRole(role), role);
    }
    const merged = mergeRoleSuggestions(getCustomRoles());
    assert.equal(merged[0], "지점장");
    assert.equal(merged[5], "원무과");

    removeCustomRole("노무사");
    assert.ok(!getCustomRoles().includes("노무사"));
  });

  it("프리뷰 도메인 시나리오 4종과 원클릭 팀 템플릿 5종이 범용 도메인을 포괄한다", () => {
    assert.deepEqual(PREVIEW_SCENARIOS.map((s) => s.id), ["corp", "public", "field", "product"]);
    assert.deepEqual(MEETING_TEAM_TEMPLATES.map((t) => t.id), ["dept", "policy", "public", "field", "product"]);
    for (const s of PREVIEW_SCENARIOS) {
      assert.equal(s.people.filter((p) => p.split).length, 2);
    }
  });
});
