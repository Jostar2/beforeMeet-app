// 쓰임새: 화면 머리. 제목 → 상태 1개 + 메타 한 줄 → 탭(GitHub PR 머리, ui-rules 8절). 동작은 제목 줄 오른쪽.
import type { ReactNode } from "react";
import styles from "./PageHeader.module.css";

export interface PageHeaderProps {
  title: ReactNode;
  className?: string;
  /** 제목 위 작은 맥락 글자(예: "판례집", "회의"). 12px 회색. */
  eyebrow?: ReactNode;
  /** 화면의 주 상태 1개(<StateLabel>). 메타 줄 맨 앞에 둔다. */
  status?: ReactNode;
  /** 메타 한 줄. 보통 <PropertyList> 또는 <Meta>. */
  meta?: ReactNode;
  /** 제목 줄 오른쪽 동작(주 버튼 1개 + ⋯) */
  actions?: ReactNode;
  /** 머리 아래쪽(탭 등) */
  children?: ReactNode;
  /** 머리 아래 구분선. 바로 아래에 탭이 오면 탭 선이 구분선이므로 false. 기본 true. */
  divider?: boolean;
}

export function PageHeader({ title, className, eyebrow, status, meta, actions, children, divider = true }: PageHeaderProps) {
  return (
    <header className={[styles.header, divider ? styles.divider : "", className].filter(Boolean).join(" ")}>
      <div className={styles.top}>
        <div className={styles.titles}>
          {eyebrow ? <p className={styles.eyebrow}>{eyebrow}</p> : null}
          <h1>{title}</h1>
        </div>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </div>
      {status || meta ? (
        <div className={styles.statusLine}>
          {status}
          {meta}
        </div>
      ) : null}
      {children}
    </header>
  );
}

/** 속성줄: "이름 값 · 이름 값"을 회색 12px 한 흐름으로. */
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
