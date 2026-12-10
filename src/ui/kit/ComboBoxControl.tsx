"use client";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type Ref } from "react";
import { addCustomRole, useAllRoleSuggestions } from "../roles-catalog";
import { AnchoredLayer } from "./Layer";
import styles from "./ComboBoxControl.module.css";

export interface ComboBoxControlProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "list"> {
  value: string;
  onValueChange: (value: string) => void;
  suggestions: readonly string[];
  /** 목록에 없는 입력값을 내 역할 목록에 추가하는 옵션을 노출할지 여부 */
  allowCustomRole?: boolean;
  /** 커스텀 항목 추가 시 호출할 핸들러(지정하면 allowCustomRole이 자동 활성화됨) */
  onAddCustomRole?: (raw: string) => string | null;
  ref?: Ref<HTMLInputElement>;
}

/** 자유 입력을 유지하는 역할 제안. 목록 선택은 Enter/클릭일 때만 입력에 반영한다. */
export function ComboBoxControl({
  value,
  onValueChange,
  suggestions,
  allowCustomRole,
  onAddCustomRole,
  ref,
  className,
  disabled,
  readOnly,
  onKeyDown,
  onFocus,
  onBlur,
  ...rest
}: ComboBoxControlProps) {
  const anchorRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => anchorRef.current!, []);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const customEnabled = Boolean(allowCustomRole || onAddCustomRole);
  const mergedRoles = useAllRoleSuggestions(suggestions);
  const effectiveSuggestions = customEnabled ? mergedRoles : suggestions;
  const trimmed = value.trim();
  const options = effectiveSuggestions.filter((option) => option.toLocaleLowerCase().includes(trimmed.toLocaleLowerCase()));
  const canAddCustom =
    customEnabled &&
    trimmed.length > 0 &&
    !effectiveSuggestions.some((opt) => opt.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
  const totalOptions = options.length + (canAddCustom ? 1 : 0);
  const activeIndex = active >= 0 && active < totalOptions ? active : -1;

  function close(restoreFocus = true) {
    setOpen(false);
    setActive(-1);
    if (restoreFocus) anchorRef.current?.focus();
  }

  function commitAddCustom() {
    const saveFn = onAddCustomRole ?? addCustomRole;
    const saved = saveFn(value);
    if (saved) onValueChange(saved);
    close();
  }

  function choose(index: number) {
    if (index >= 0 && index < options.length) {
      onValueChange(options[index]);
      close();
      return;
    }
    if (canAddCustom && index === options.length) {
      commitAddCustom();
    }
  }

  useEffect(() => {
    if (open && activeIndex >= 0) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, listId]);

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (disabled || readOnly) return;
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      if (open && event.key === "Enter") event.preventDefault();
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      close(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (totalOptions > 0) {
        setActive(
          event.key === "ArrowDown"
            ? (activeIndex + 1) % totalOptions
            : activeIndex <= 0
              ? totalOptions - 1
              : activeIndex - 1,
        );
      }
    } else if (open && activeIndex >= 0 && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : totalOptions - 1);
    } else if (open && event.key === "Enter") {
      event.preventDefault();
      if (activeIndex >= 0) {
        choose(activeIndex);
      } else {
        const exactIndex = options.findIndex((opt) => opt.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
        if (exactIndex >= 0) choose(exactIndex);
        else close();
      }
    }
  }

  return <>
    <span className={styles.wrap}>
      <input {...rest} ref={anchorRef} value={value} disabled={disabled} readOnly={readOnly} role="combobox"
        className={[styles.input, className].filter(Boolean).join(" ")} autoComplete="off"
        aria-expanded={open} aria-autocomplete="list" aria-haspopup="listbox" aria-controls={open ? listId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        onChange={(event) => { onValueChange(event.target.value); setActive(-1); setOpen(true); }}
        onFocus={(event) => { onFocus?.(event); if (!disabled && !readOnly) setOpen(true); }}
        onBlur={(event) => { onBlur?.(event); close(false); }}
        onKeyDown={(event) => { onKeyDown?.(event); if (!event.defaultPrevented) handleKey(event); }} />
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled || readOnly}
        className={styles.toggle}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          if (disabled || readOnly) return;
          setOpen((was) => !was);
          anchorRef.current?.focus();
        }}
      >
        <ChevronDown size={16} aria-hidden="true" />
      </button>
    </span>
    <AnchoredLayer open={open} anchorRef={anchorRef} onClose={close} id={listId} role="listbox"
      aria-label={rest["aria-label"]} aria-labelledby={rest["aria-labelledby"] ?? rest.id} className={styles.list}
      onPointerDown={(event) => { if (event.target === event.currentTarget) event.preventDefault(); }}
      onKeyDown={handleKey}>
      {options.map((option, index) => <div key={option} id={`${listId}-${index}`} role="option" aria-selected={option === value}
        className={[styles.option, index === activeIndex ? styles.active : ""].filter(Boolean).join(" ")}
        onPointerMove={() => setActive(index)} onPointerDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
        <span>{option}</span>{option === value ? <Check size={16} aria-hidden="true" /> : null}
      </div>)}
      {options.length === 0 ? <p role="presentation" className={styles.empty}>일치하는 제안이 없습니다. 입력한 역할을 그대로 사용할 수 있어요.</p> : null}
      {canAddCustom ? (
        <div
          id={`${listId}-${options.length}`}
          role="option"
          aria-selected={false}
          className={[styles.addCustom, activeIndex === options.length ? styles.active : ""].filter(Boolean).join(" ")}
          onPointerMove={() => setActive(options.length)}
          onPointerDown={(event) => event.preventDefault()}
          onClick={commitAddCustom}
        >
          {`+ "${trimmed}" 내 역할 목록에 추가`}
        </div>
      ) : null}
    </AnchoredLayer>
  </>;
}
