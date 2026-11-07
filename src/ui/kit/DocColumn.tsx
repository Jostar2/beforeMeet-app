// 쓰임새: 읽는 글(브리프, 판례, 결정문)을 최대 720px 한 열로 둔다. 섹션은 h2와 목록, 카드로 감싸지 않는다(ui-rules 8절).
import type { ReactNode } from "react";
import styles from "./DocColumn.module.css";

export function DocColumn({ children, as: Tag = "div", className, id, labelledBy }: {
  children: ReactNode;
  as?: "div" | "article" | "section";
  className?: string;
  id?: string;
  labelledBy?: string;
}) {
  return <Tag className={[styles.doc, className ?? ""].filter(Boolean).join(" ")} id={id} aria-labelledby={labelledBy}>{children}</Tag>;
}
