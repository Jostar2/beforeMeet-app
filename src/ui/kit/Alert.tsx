// 쓰임새: 일어난 자리 가까이의 성공·오류·주의 문장(옅은 바탕 상자 1단). 늘 떠 있는 안내문에는 쓰지 않는다.
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import styles from "./Alert.module.css";

export type AlertTone = "success" | "error" | "warn" | "info";

const ICON = { success: CircleCheck, error: CircleAlert, warn: TriangleAlert, info: Info } as const;

export interface AlertProps {
  tone: AlertTone;
  children: ReactNode;
  title?: string;
  /** 있으면 닫기 버튼 */
  onDismiss?: () => void;
  /** 오른쪽 동작(다시 시도 등) */
  action?: ReactNode;
  /**
   * 화면 낭독기에 바로 알릴지. 기본: 오류·경고는 alert(바로), 성공·정보는 status(차례대로).
   * 처음부터 화면에 있던 안내문이면 false.
   */
  announce?: boolean;
}

/** 인라인 성공·오류 문장. 일어난 자리 가까이에 둔다. */
export function Alert({ tone, children, title, onDismiss, action, announce = true }: AlertProps) {
  const Icon = ICON[tone];
  const role = !announce ? undefined : tone === "error" || tone === "warn" ? "alert" : "status";
  return (
    <div className={[styles.alert, styles[tone]].join(" ")} role={role}>
      <Icon size={16} aria-hidden="true" />
      <div className={styles.content}>
        {title ? <p className={styles.title}>{title}</p> : null}
        <div>{children}</div>
      </div>
      {action}
      {onDismiss ? (
        <button type="button" className={styles.close} onClick={onDismiss} aria-label="알림 닫기">
          <X size={16} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * 늘 붙어 있는 알림 자리. 안의 내용이 바뀌면 낭독기가 읽는다(role이 붙은 요소가 처음부터 있어야 확실히 읽힌다).
 * 예: <LiveRegion>{message && <Alert tone="success" announce={false}>{message}</Alert>}</LiveRegion>
 */
export function LiveRegion({ children, assertive = false }: { children?: ReactNode; assertive?: boolean }) {
  return <div className={styles.live} aria-live={assertive ? "assertive" : "polite"} aria-atomic="true">{children}</div>;
}
