// 쓰임새: Card = 독립 객체 하나(안건, 사례, 결정)의 상자(테두리 1, 그림자 없음, 중첩 금지). Section = 제목(h2/h3)이 붙은 상자 없는 영역.
import type { HTMLAttributes, ReactNode } from "react";
import { useId } from "react";
import styles from "./Card.module.css";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** alert: 복구 안내. 중립 테두리를 유지하고 제목·설명·행동으로 상태를 전달한다. ai: 옛 값(실선과 같다. 출처는 "AI 제안" 글자로). */
  tone?: "default" | "ai" | "alert";
  padding?: "md" | "sm" | "none";
  as?: "div" | "article" | "li" | "section";
}

export function Card({ tone = "default", padding = "md", as: Tag = "div", className, ...rest }: CardProps) {
  const cls = [styles.card, tone !== "default" ? styles[tone] : "", padding === "sm" ? styles.compact : padding === "none" ? styles.flush : "", className ?? ""].filter(Boolean).join(" ");
  return <Tag className={cls} {...rest} />;
}

export interface SectionProps {
  title: ReactNode;
  /** 제목 수준. 페이지 제목(h1) 아래면 기본 h2. */
  level?: 2 | 3 | 4;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  id?: string;
}

/** 제목이 붙은 영역. aria-labelledby로 제목과 묶인다. */
export function Section({ title, level = 2, description, actions, children, className, id }: SectionProps) {
  const autoId = useId();
  const headingId = `${id ?? autoId}-title`;
  const H = `h${level}` as const;
  return (
    <section id={id} className={[styles.section, className ?? ""].filter(Boolean).join(" ")} aria-labelledby={headingId}>
      <div className={styles.sectionHead}>
        <div>
          <H id={headingId} className={styles.sectionTitle}>{title}</H>
          {description ? <p className={styles.sectionDesc}>{description}</p> : null}
        </div>
        {actions ? <div className={styles.sectionActions}>{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}
