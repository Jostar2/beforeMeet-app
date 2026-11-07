// 쓰임새: 회색 12px 메타 한 줄(확정자·시각·출처·수). 항목을 " · "로 잇는다. 빈 항목(null, false, "")은 건너뛴다(ui-rules 7절).
import { Fragment, type ReactNode } from "react";
import styles from "./Meta.module.css";

export interface MetaProps {
  items: ReactNode[];
  /** 한 줄로 자르기(목록 행). 기본은 줄 바꿈 허용(좁은 화면에서 정보가 잘리지 않게). */
  truncate?: boolean;
  as?: "p" | "span" | "div";
  className?: string;
  id?: string;
}

export function Meta({ items, truncate, as: Tag = "p", className, id }: MetaProps) {
  const shown = items.filter((x) => x !== null && x !== undefined && x !== false && x !== "");
  if (shown.length === 0) return null;
  const cls = [styles.meta, truncate ? styles.truncate : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <Tag className={cls} id={id}>
      {shown.map((item, i) => (
        <Fragment key={i}>
          {i > 0 ? <><span className={styles.sep} aria-hidden="true"> · </span><span className="sr-only">, </span></> : null}
          <span className={styles.item}>{item}</span>
        </Fragment>
      ))}
    </Tag>
  );
}
