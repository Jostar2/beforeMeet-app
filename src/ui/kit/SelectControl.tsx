"use client";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type Ref } from "react";
import { AnchoredLayer } from "./Layer";
import styles from "./SelectControl.module.css";

export interface SelectOption { value: string; label: string; disabled?: boolean }
export interface SelectControlProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "value" | "defaultValue" | "onChange"> {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  required?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** 선택형 combobox. DOM 포커스는 트리거에 두고 목록의 활성 항목을 알린다. */
export function SelectControl({ value, onValueChange, options, placeholder, required, ref, className, disabled, name, onKeyDown, ...rest }: SelectControlProps) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => anchorRef.current!, []);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typeahead = useRef({ text: "", at: 0 });
  const choices: readonly SelectOption[] = placeholder === undefined ? options : [{ value: "", label: placeholder }, ...options];
  const enabled = choices.map((option, index) => option.disabled ? -1 : index).filter((index) => index >= 0);
  const selected = choices.findIndex((option) => option.value === value);
  const activeIndex = enabled.includes(active) ? active : enabled.includes(selected) ? selected : (enabled[0] ?? -1);
  const shown = choices[selected]?.label ?? value;

  function close(restoreFocus = true) {
    setOpen(false);
    typeahead.current.text = "";
    if (restoreFocus) anchorRef.current?.focus();
  }
  function show(index = enabled.includes(selected) ? selected : (enabled[0] ?? -1)) {
    if (disabled) return;
    setActive(index);
    setOpen(true);
  }
  function choose(index: number) {
    const option = choices[index];
    if (!option || option.disabled) return;
    onValueChange(option.value);
    close();
  }
  useEffect(() => {
    if (open && activeIndex >= 0) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, listId]);

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || disabled) return;
    if (event.key === "Escape" && open) {
      event.preventDefault(); event.stopPropagation(); close();
    } else if (event.key === "Tab") close(false);
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (event.altKey && event.key === "ArrowUp") { close(); return; }
      if (!open) show();
      else {
        const at = enabled.indexOf(activeIndex);
        setActive(enabled[(at + (event.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length] ?? -1);
      }
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault(); show(event.key === "Home" ? enabled[0] : enabled[enabled.length - 1]);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) choose(activeIndex); else show();
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const now = Date.now();
      const text = (now - typeahead.current.at < 700 ? typeahead.current.text : "") + event.key.toLocaleLowerCase();
      typeahead.current = { text, at: now };
      const query = [...text].every((char) => char === text[0]) ? text[0] : text;
      const start = open ? activeIndex : selected;
      const ordered = [...enabled.filter((index) => index > start), ...enabled.filter((index) => index <= start)];
      const match = ordered.find((index) => choices[index].label.toLocaleLowerCase().startsWith(query));
      if (match !== undefined) show(match);
    }
  }

  return <>
    <button {...rest} ref={anchorRef} type="button" role="combobox" name={undefined} value={value}
      className={[styles.trigger, className].filter(Boolean).join(" ")} disabled={disabled}
      aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? listId : undefined}
      aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined} aria-required={required || undefined}
      onClick={() => open ? close() : show()}
      onKeyDown={(event) => { onKeyDown?.(event); if (!event.defaultPrevented) handleKey(event); }}>
      <span className={styles.value}>{shown || placeholder || "선택하세요"}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {name ? <input type="hidden" name={name} value={value} disabled={disabled} /> : null}
    <AnchoredLayer open={open} anchorRef={anchorRef} onClose={close} id={listId} role="listbox"
      aria-label={rest["aria-label"]} aria-labelledby={rest["aria-labelledby"] ?? rest.id}
      className={styles.list} onKeyDown={handleKey}>
      {choices.map((option, index) => <div key={option.value} id={`${listId}-${index}`} role="option"
        aria-selected={option.value === value} aria-disabled={option.disabled || undefined}
        className={[styles.option, index === activeIndex ? styles.active : ""].filter(Boolean).join(" ")}
        onPointerMove={() => { if (!option.disabled) setActive(index); }} onPointerDown={(event) => event.preventDefault()}
        onClick={() => choose(index)}>
        <span>{option.label}</span>{option.value === value ? <Check size={16} aria-hidden="true" /> : null}
      </div>)}
      {choices.length === 0 ? <p className={styles.empty}>선택할 항목이 없습니다.</p> : null}
    </AnchoredLayer>
  </>;
}
