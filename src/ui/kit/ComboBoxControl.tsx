"use client";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type Ref } from "react";
import { ROLE_SUGGESTIONS } from "../labels";
import { addCustomRole, useAllRoleSuggestions } from "../roles-catalog";
import { AnchoredLayer } from "./Layer";
import styles from "./ComboBoxControl.module.css";

export interface ComboBoxControlProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "list"> {
  value: string;
  onValueChange: (value: string) => void;
  suggestions: readonly string[];
  ref?: Ref<HTMLInputElement>;
}

/** 자유 입력을 유지하는 역할 제안. 목록 선택은 Enter/클릭일 때만 입력에 반영한다. */
export function ComboBoxControl({ value, onValueChange, suggestions, ref, className, disabled, readOnly, onKeyDown, onFocus, onBlur, ...rest }: ComboBoxControlProps) {
  const anchorRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => anchorRef.current!, []);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const mergedRoles = useAllRoleSuggestions(suggestions);
  const effectiveSuggestions = suggestions === ROLE_SUGGESTIONS ? mergedRoles : suggestions;
  const trimmed = value.trim();
  const options = effectiveSuggestions.filter((option) => option.toLocaleLowerCase().includes(trimmed.toLocaleLowerCase()));
  const canAddCustom =
    suggestions === ROLE_SUGGESTIONS &&
    trimmed.length > 0 &&
    !effectiveSuggestions.some((opt) => opt.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
  const activeIndex = active < options.length ? active : -1;
  function close(restoreFocus = true) {
    setOpen(false); setActive(-1);
    if (restoreFocus) anchorRef.current?.focus();
  }
  function choose(index: number) {
    if (options[index] === undefined) return;
    onValueChange(options[index]); close();
  }
  useEffect(() => {
    if (open && activeIndex >= 0) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, listId]);

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || disabled || readOnly) return;
    if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === "Tab") close(false);
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (options.length) setActive(event.key === "ArrowDown" ? (activeIndex + 1) % options.length : (activeIndex < 0 ? options.length - 1 : (activeIndex - 1 + options.length) % options.length));
    } else if (open && activeIndex >= 0 && (event.key === "Home" || event.key === "End")) {
      event.preventDefault(); setActive(event.key === "Home" ? 0 : options.length - 1);
    } else if (open && activeIndex >= 0 && event.key === "Enter") { event.preventDefault(); choose(activeIndex); }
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
      {options.length === 0 && !canAddCustom ? <p className={styles.empty}>일치하는 제안이 없습니다. 입력한 역할을 그대로 사용할 수 있어요.</p> : null}
      {canAddCustom ? (
        <button
          type="button"
          className={styles.addCustom}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            const saved = addCustomRole(value);
            if (saved) onValueChange(saved);
            close();
          }}
        >
          {`+ "${trimmed}" 내 역할 목록에 추가`}
        </button>
      ) : null}
    </AnchoredLayer>
  </>;
}
