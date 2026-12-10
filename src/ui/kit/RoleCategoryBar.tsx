"use client";
import { Plus, X } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import {
  addCustomRole,
  findDefaultRoleCategory,
  MAX_CUSTOM_ROLE_LENGTH,
  removeCustomRole,
  ROLE_CATEGORIES,
  useCustomRoles,
  type RoleCategory,
} from "../roles-catalog";
import styles from "./RoleCategoryBar.module.css";

export interface RoleCategoryBarProps {
  /** 역할 칩을 누르거나 새 역할을 추가했을 때 호출 */
  onSelectRole: (role: string) => void;
  /** 현재 활성화된 역할 값(있으면 강조 표시) */
  selectedRole?: string;
  /** 좁은 폼 안에 넣을 때 여백 축소 */
  compact?: boolean;
  /** 보조기기용 영역 이름 */
  label?: string;
}

type ActiveDomain = RoleCategory["id"] | "custom";

export function RoleCategoryBar({
  onSelectRole,
  selectedRole,
  compact = false,
  label = "분야별 역할 추천 및 직접 추가",
}: RoleCategoryBarProps) {
  const customRoles = useCustomRoles();
  const [domain, setDomain] = useState<ActiveDomain>("general");
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const inputId = useId();
  const tabRefs = useRef<Partial<Record<ActiveDomain, HTMLButtonElement | null>>>({});
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());
  const addTriggerRef = useRef<HTMLButtonElement>(null);

  const activeDomain: ActiveDomain = domain === "custom" && customRoles.length === 0 ? "general" : domain;
  const tabIds: ActiveDomain[] = customRoles.length > 0
    ? ["custom", ...ROLE_CATEGORIES.map((cat) => cat.id)]
    : ROLE_CATEGORIES.map((cat) => cat.id);
  const activeRoles = activeDomain === "custom"
    ? customRoles
    : (ROLE_CATEGORIES.find((cat) => cat.id === activeDomain)?.roles ?? ROLE_CATEGORIES[0].roles);

  function restoreAddTriggerFocus() {
    requestAnimationFrame(() => {
      addTriggerRef.current?.focus();
    });
  }

  function closeAdding() {
    setAdding(false);
    setDraft("");
    restoreAddTriggerFocus();
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    const currentIndex = tabIds.indexOf(activeDomain);
    if (currentIndex < 0) return;
    event.preventDefault();
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabIds.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabIds.length) % tabIds.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabIds.length - 1;
    const nextDomain = tabIds[nextIndex];
    setDomain(nextDomain);
    tabRefs.current[nextDomain]?.focus();
  }

  function commitCustomRole() {
    const builtIn = findDefaultRoleCategory(draft);
    if (builtIn) {
      setDraft("");
      setAdding(false);
      setDomain(builtIn.categoryId);
      onSelectRole(builtIn.role);
      restoreAddTriggerFocus();
      return;
    }
    const saved = addCustomRole(draft);
    if (!saved) return;
    setDraft("");
    setAdding(false);
    setDomain("custom");
    onSelectRole(saved);
    restoreAddTriggerFocus();
  }

  function handleRemoveCustomRole(role: string, index: number) {
    const remaining = customRoles.filter((item) => item !== role);
    removeCustomRole(role);
    requestAnimationFrame(() => {
      const nextRole = remaining[index] ?? remaining[index - 1];
      if (nextRole) chipRefs.current.get(nextRole)?.focus();
      else (tabRefs.current.general ?? addTriggerRef.current)?.focus();
    });
  }

  return (
    <div className={[styles.bar, compact ? styles.compact : ""].filter(Boolean).join(" ")} role="region" aria-label={label}>
      <div className={styles.domains} role="tablist" aria-label="역할 분야" onKeyDown={handleTabKeyDown}>
        {customRoles.length > 0 ? (
          <button
            ref={(el) => { tabRefs.current.custom = el; }}
            type="button"
            role="tab"
            tabIndex={activeDomain === "custom" ? 0 : -1}
            aria-selected={activeDomain === "custom"}
            className={styles.domainTab}
            onClick={() => setDomain("custom")}
          >
            내 역할 ({customRoles.length})
          </button>
        ) : null}
        {ROLE_CATEGORIES.map((category) => (
          <button
            key={category.id}
            ref={(el) => { tabRefs.current[category.id] = el; }}
            type="button"
            role="tab"
            tabIndex={activeDomain === category.id ? 0 : -1}
            aria-selected={activeDomain === category.id}
            className={styles.domainTab}
            onClick={() => setDomain(category.id)}
          >
            {category.shortLabel}
          </button>
        ))}
      </div>

      <div className={styles.chips}>
        {activeRoles.map((role, index) => {
          const isSelected = selectedRole?.trim().toLocaleLowerCase() === role.toLocaleLowerCase();
          const isCustom = activeDomain === "custom";
          return (
            <span key={role} className={styles.chipGroup}>
              <button
                ref={(el) => {
                  if (el) chipRefs.current.set(role, el);
                  else chipRefs.current.delete(role);
                }}
                type="button"
                className={[styles.chip, isSelected ? styles.chipSelected : ""].filter(Boolean).join(" ")}
                aria-pressed={selectedRole !== undefined ? isSelected : undefined}
                onClick={() => onSelectRole(role)}
              >
                {role}
              </button>
              {isCustom ? (
                <button
                  type="button"
                  className={styles.removeChip}
                  aria-label={`${role} 역할 목록에서 지우기`}
                  onClick={() => handleRemoveCustomRole(role, index)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              ) : null}
            </span>
          );
        })}

        {adding ? (
          <span className={styles.customForm}>
            <label htmlFor={inputId} className="sr-only">새 역할 이름</label>
            <input
              id={inputId}
              type="text"
              maxLength={MAX_CUSTOM_ROLE_LENGTH}
              value={draft}
              autoFocus
              placeholder="예: 원무과, 학부모 대표, 편집장"
              className={styles.customInput}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                  commitCustomRole();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  closeAdding();
                }
              }}
            />
            <button type="button" className={styles.saveBtn} onClick={commitCustomRole} disabled={!draft.trim()}>
              추가
            </button>
            <button type="button" className={styles.cancelBtn} onClick={closeAdding}>
              취소
            </button>
          </span>
        ) : (
          <button ref={addTriggerRef} type="button" className={styles.addTrigger} onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden="true" />
            새 역할 추가
          </button>
        )}
      </div>
    </div>
  );
}
