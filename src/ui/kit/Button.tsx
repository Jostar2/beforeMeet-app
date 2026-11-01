import { LoaderCircle } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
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
export function Button({ variant = "secondary", size = "md", loading = false, loadingLabel, icon, block, className, children, disabled, type = "button", ref, ...rest }: ButtonProps) {
  const cls = [styles.button, styles[variant], size === "sm" ? styles.small : "", block ? styles.block : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <button ref={ref} type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <LoaderCircle size={14} className={styles.spinner} aria-hidden="true" /> : icon}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );
}
