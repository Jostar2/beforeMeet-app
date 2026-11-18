"use client";
// 쓰임새: 모든 버튼. primary(진한 주 버튼)는 화면에 1개, 나머지는 secondary·ghost. 행마다 붙는 조작은 Overflow(⋯)로.
import { LoaderCircle } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { useImperativeHandle } from "react";
import { useTooltip } from "./Tooltip";
import styles from "./Button.module.css";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "sm";
  /** 진행 중이면 눌리지 않고 돌아가는 표시와 loadingLabel(없으면 원래 글자)을 보인다. */
  loading?: boolean;
  loadingLabel?: string;
  icon?: ReactNode;
  block?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** 기본 type은 "button"(폼 안에서 뜻하지 않게 제출하지 않게). */
export function Button({ variant = "secondary", size = "md", loading = false, loadingLabel, icon, block, className, children, disabled, type = "button", ref, title, onPointerEnter, onPointerLeave, onPointerDown, onFocus, onBlur, ...rest }: ButtonProps) {
  const cls = [styles.button, styles[variant], size === "sm" ? styles.small : "", block ? styles.block : "", className ?? ""].filter(Boolean).join(" ");
  const { anchorRef, triggerProps, tooltip } = useTooltip<HTMLButtonElement>(title, rest["aria-describedby"], title !== (rest["aria-label"] ?? children));
  useImperativeHandle(ref, () => anchorRef.current!, [anchorRef]);
  return (
    <><button {...rest} {...triggerProps} ref={anchorRef} type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined}
      onPointerEnter={(event) => { triggerProps.onPointerEnter?.(event); onPointerEnter?.(event); }}
      onPointerLeave={(event) => { triggerProps.onPointerLeave?.(event); onPointerLeave?.(event); }}
      onPointerDown={(event) => { triggerProps.onPointerDown?.(event); onPointerDown?.(event); }}
      onFocus={(event) => { triggerProps.onFocus?.(event); onFocus?.(event); }}
      onBlur={(event) => { triggerProps.onBlur?.(event); onBlur?.(event); }}>
      {loading ? <LoaderCircle size={14} className={styles.spinner} aria-hidden="true" /> : icon}
      {loading && loadingLabel ? loadingLabel : children}
    </button>{tooltip}</>
  );
}
