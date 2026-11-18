"use client";
// 쓰임새: 라벨이 붙은 입력칸(TextField, TextArea, Select, Checkbox). 라벨 14/600, 도움말·오류 12px.
import { CircleAlert } from "lucide-react";
import type { InputHTMLAttributes, ReactNode, Ref, TextareaHTMLAttributes } from "react";
import { useId, useImperativeHandle } from "react";
import { ComboBoxControl } from "./ComboBoxControl";
import { SelectControl, type SelectControlProps } from "./SelectControl";
import { useTooltip } from "./Tooltip";
export type { SelectOption } from "./SelectControl";
import styles from "./Field.module.css";

interface FieldBase {
  label: ReactNode;
  /** 입력 아래 도움말 */
  hint?: ReactNode;
  /** 오류 문장. 있으면 aria-invalid와 함께 보인다. */
  error?: string | null;
  /** 라벨 옆 "(선택)" 표시 */
  optional?: boolean;
}

function useFieldIds(id: string | undefined, hint: unknown, error: unknown) {
  const auto = useId();
  const controlId = id ?? auto;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  return { controlId, hintId, errorId, describedBy: [hintId, errorId].filter(Boolean).join(" ") || undefined };
}

function Label({ htmlFor, label, optional, required }: { htmlFor: string; label: ReactNode; optional?: boolean; required?: boolean }) {
  return (
    <label id={`${htmlFor}-label`} htmlFor={htmlFor} className={styles.label}>
      {label}
      {required ? <span className={styles.required} aria-hidden="true">*</span> : null}
      {optional ? <span className={styles.optional}>(선택)</span> : null}
    </label>
  );
}

function Messages({ hint, hintId, error, errorId }: { hint?: ReactNode; hintId?: string; error?: string | null; errorId?: string }) {
  return (
    <>
      {hint ? <p id={hintId} className={styles.hint}>{hint}</p> : null}
      {error ? <p id={errorId} className={styles.error}><CircleAlert size={13} aria-hidden="true" />{error}</p> : null}
    </>
  );
}

export type TextFieldProps = FieldBase & Omit<InputHTMLAttributes<HTMLInputElement>, "children"> & { ref?: Ref<HTMLInputElement> } & (
  | { suggestions: readonly string[]; onValueChange: (value: string) => void; onChange?: never }
  | { suggestions?: undefined; onValueChange?: undefined }
);

export function TextField({ label, hint, error, optional, id, className, ref, suggestions, onValueChange, onChange, ...rest }: TextFieldProps) {
  const ids = useFieldIds(id, hint, error);
  return (
    <div className={[styles.field, className ?? ""].filter(Boolean).join(" ")}>
      <Label htmlFor={ids.controlId} label={label} optional={optional} required={rest.required} />
      {suggestions !== undefined ? <ComboBoxControl {...rest} ref={ref} id={ids.controlId} className={styles.control}
        aria-labelledby={`${ids.controlId}-label`} aria-invalid={error ? true : undefined} aria-describedby={ids.describedBy}
        value={String(rest.value ?? "")} suggestions={suggestions} onValueChange={onValueChange} />
        : <input ref={ref} id={ids.controlId} className={styles.control} aria-invalid={error ? true : undefined} aria-describedby={ids.describedBy} {...rest} onChange={onChange} />}
      <Messages hint={hint} hintId={ids.hintId} error={error} errorId={ids.errorId} />
    </div>
  );
}

export type TextAreaProps = FieldBase & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "children"> & { ref?: Ref<HTMLTextAreaElement> };

export function TextArea({ label, hint, error, optional, id, className, rows = 4, ref, ...rest }: TextAreaProps) {
  const ids = useFieldIds(id, hint, error);
  return (
    <div className={[styles.field, className ?? ""].filter(Boolean).join(" ")}>
      <Label htmlFor={ids.controlId} label={label} optional={optional} required={rest.required} />
      <textarea ref={ref} id={ids.controlId} rows={rows} className={styles.control} aria-invalid={error ? true : undefined} aria-describedby={ids.describedBy} {...rest} />
      <Messages hint={hint} hintId={ids.hintId} error={error} errorId={ids.errorId} />
    </div>
  );
}

export type SelectProps = FieldBase & SelectControlProps;

export function Select({ label, hint, error, optional, id, className, options, placeholder, ref, ...rest }: SelectProps) {
  const ids = useFieldIds(id, hint, error);
  return (
    <div className={[styles.field, className ?? ""].filter(Boolean).join(" ")}>
      <Label htmlFor={ids.controlId} label={label} optional={optional} required={rest.required} />
      <SelectControl ref={ref} id={ids.controlId} className={styles.control} aria-labelledby={`${ids.controlId}-label`}
        aria-invalid={error ? true : undefined} aria-describedby={ids.describedBy} options={options} placeholder={placeholder} {...rest} />
      <Messages hint={hint} hintId={ids.hintId} error={error} errorId={ids.errorId} />
    </div>
  );
}

export type CheckboxProps = Omit<FieldBase, "optional"> & Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "children"> & { ref?: Ref<HTMLInputElement> };

export function Checkbox({ label, hint, error, id, className, ref, title, onPointerEnter, onPointerLeave, onPointerDown, onFocus, onBlur, ...rest }: CheckboxProps) {
  const ids = useFieldIds(id, hint, error);
  const { anchorRef, triggerProps, tooltip } = useTooltip<HTMLInputElement>(title, [ids.describedBy, rest["aria-describedby"]].filter(Boolean).join(" "), title !== label);
  useImperativeHandle(ref, () => anchorRef.current!, [anchorRef]);
  return (
    <div className={[styles.field, className ?? ""].filter(Boolean).join(" ")}>
      <div className={styles.check}>
        <input {...rest} {...triggerProps} ref={anchorRef} type="checkbox" id={ids.controlId} aria-invalid={error ? true : undefined}
          onPointerEnter={(event) => { triggerProps.onPointerEnter?.(event); onPointerEnter?.(event); }}
          onPointerLeave={(event) => { triggerProps.onPointerLeave?.(event); onPointerLeave?.(event); }}
          onPointerDown={(event) => { triggerProps.onPointerDown?.(event); onPointerDown?.(event); }}
          onFocus={(event) => { triggerProps.onFocus?.(event); onFocus?.(event); }}
          onBlur={(event) => { triggerProps.onBlur?.(event); onBlur?.(event); }} />
        <div className={styles.checkText}>
          <label htmlFor={ids.controlId} className={styles.label}>{label}</label>
          <Messages hint={hint} hintId={ids.hintId} error={error} errorId={ids.errorId} />
        </div>
      </div>
      {tooltip}
    </div>
  );
}
