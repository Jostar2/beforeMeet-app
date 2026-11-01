// 쓰임새: 진행 기록(제출, 공개, AI 실행, 승인). 상자 없이 "행위자 문장 · 시각" 한 줄 + 왼쪽 세로선(ui-rules 4절).
import type { ReactNode } from "react";
import styles from "./Timeline.module.css";

export function Timeline({ children, label = "진행 기록", className }: { children: ReactNode; label?: string; className?: string }) {
  return <ol className={[styles.timeline, className ?? ""].filter(Boolean).join(" ")} aria-label={label}>{children}</ol>;
}

export interface TimelineItemProps {
  /** 사람 이름, "AI", "자동 공개(모두 답함)", "시스템" 등 */
  actor?: ReactNode;
  /** 무슨 일이 있었는지 한 문장 */
  children: ReactNode;
  /** 보이는 시각 글자(예: "오후 6:26"). dateTime을 주면 <time>으로 감싼다. */
  time?: ReactNode;
  dateTime?: string;
  /** 점 대신 넣을 14px 아이콘(aria-hidden) */
  icon?: ReactNode;
  /** 오른쪽 끝 작은 동작(링크 등) */
  side?: ReactNode;
  id?: string;
}

export function TimelineItem({ actor, children, time, dateTime, icon, side, id }: TimelineItemProps) {
  return (
    <li className={styles.item} id={id}>
      <span className={styles.marker} aria-hidden="true">{icon ?? <span className={styles.dot} />}</span>
      <p className={styles.body}>
        {actor ? <><span className={styles.actor}>{actor}</span>{" "}</> : null}
        {children}
        {time ? (
          <>
            <span aria-hidden="true"> · </span>
            <span className="sr-only">, </span>
            {dateTime ? <time className={styles.time} dateTime={dateTime}>{time}</time> : <span className={styles.time}>{time}</span>}
          </>
        ) : null}
      </p>
      {side ? <span className={styles.side}>{side}</span> : null}
    </li>
  );
}
