// 쓰임새: 오른쪽 속성 열(320px)의 칸 목록. 칸 이름(12/600 muted) + 값 + 구분선. 카드로 감싸지 않는다(ui-rules 8절, GitHub PR 사이드바).
import type { ReactNode } from "react";
import styles from "./PropertyPanel.module.css";

export function PropertyPanel({ children, label, className }: { children: ReactNode; /** 보조기기용 이름 */ label?: string; className?: string }) {
  return <dl className={[styles.panel, className ?? ""].filter(Boolean).join(" ")} aria-label={label}>{children}</dl>;
}

export interface PropertyFieldProps {
  name: string;
  /** 값. 비면 empty 글자를 12px muted 한 줄로 보인다. */
  children?: ReactNode;
  /** 값이 없을 때 글자(예: "결정권자 없음"). 주지 않으면 빈 칸을 그리지 않는다. */
  empty?: string;
  /** 칸 이름 오른쪽 작은 동작(⋯, 편집) */
  action?: ReactNode;
  id?: string;
}

export function PropertyField({ name, children, empty, action, id }: PropertyFieldProps) {
  const has = children !== null && children !== undefined && children !== false && children !== "";
  if (!has && !empty) return null;
  return (
    <div className={styles.field} id={id}>
      <dt className={styles.name}>
        <span>{name}</span>
        {action ? <span className={styles.action}>{action}</span> : null}
      </dt>
      <dd className={styles.value}>{has ? children : <span className={styles.empty}>{empty}</span>}</dd>
    </div>
  );
}
