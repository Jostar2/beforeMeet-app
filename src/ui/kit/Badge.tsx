import type { ReactNode } from "react";
import styles from "./Badge.module.css";

export type BadgeTone = "neutral" | "info" | "warn" | "danger" | "success" | "coral";

export interface BadgeProps {
  tone?: BadgeTone;
  /** 배지는 항상 글자를 가진다(색만으로 구분하지 않는다). */
  children: string | number | (string | number)[];
  icon?: ReactNode;
  /** 마우스를 올렸을 때·보조기기에 줄 긴 설명 */
  title?: string;
  outline?: boolean;
  className?: string;
}

export function Badge({ tone = "neutral", children, icon, title, outline, className }: BadgeProps) {
  const cls = [styles.badge, styles[tone], outline ? styles.outline : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <span className={cls} title={title}>
      {icon}
      <span>{children}</span>
    </span>
  );
}
