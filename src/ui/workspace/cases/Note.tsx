"use client";
// 상자 없는 알림 한 줄. 사례 목록·분류함 목록 안처럼 상자를 더 둘 수 없는 곳에서 Alert 대신 쓴다(ui-rules 4절).
import { CircleAlert, CircleCheck, X } from "lucide-react";
import type { ReactNode } from "react";
import styles from "./cases.module.css";

export function Note({ tone, children, onDismiss }: { tone: "success" | "error"; children: ReactNode; onDismiss?: () => void }) {
  const Icon = tone === "error" ? CircleAlert : CircleCheck;
  return (
    <p className={[styles.note, tone === "error" ? styles.noteError : styles.noteSuccess].join(" ")} role={tone === "error" ? "alert" : undefined}>
      <Icon size={14} aria-hidden="true" />
      <span>{children}</span>
      {onDismiss ? (
        <button type="button" className={styles.noteClose} onClick={onDismiss} aria-label="알림 닫기">
          <X size={14} aria-hidden="true" />
        </button>
      ) : null}
    </p>
  );
}
