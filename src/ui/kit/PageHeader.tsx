import type { ReactNode } from "react";
import styles from "./PageHeader.module.css";

export interface PageHeaderProps {
  title: ReactNode;
  /** 제목 위 작은 글자(예: "회의") */
  eyebrow?: ReactNode;
  /** 속성줄. 보통 <PropertyList>. */
  meta?: ReactNode;
  /** 오른쪽 위 동작 버튼들 */
  actions?: ReactNode;
  /** 머리 아래쪽(탭 등) */
  children?: ReactNode;
}

export function PageHeader({ title, eyebrow, meta, actions, children }: PageHeaderProps) {
  return (
    <header className={styles.header}>
      <div className={styles.top}>
        <div className={styles.titles}>
          {eyebrow ? <p className={styles.eyebrow}>{eyebrow}</p> : null}
          <h1>{title}</h1>
        </div>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </div>
      {meta}
      {children}
    </header>
  );
}

/** 속성줄(Linear 프로젝트 속성처럼 "이름 값" 나열). */
export function PropertyList({ children, label = "회의 속성" }: { children: ReactNode; label?: string }) {
  return <dl className={styles.props} aria-label={label}>{children}</dl>;
}

export function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.prop}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
