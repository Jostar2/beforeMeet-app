// 쓰임새: 영역이 비었을 때 한 문장 + 행동 하나. 상자 없이 회색 글자(ui-rules 1절).
import type { ReactNode } from "react";
import { Inbox } from "lucide-react";
import styles from "./EmptyState.module.css";

/** 빈 상태: 다음에 할 일 한 문장 + 선택적 동작. 구현되지 않은 기능 버튼은 넣지 않는다. */
export function EmptyState({ message, action }: { message: string; action?: ReactNode }) {
  return (
    <div className={styles.empty}>
      <span className={styles.icon} aria-hidden="true"><Inbox size={20} /></span>
      <p>{message}</p>
      {action}
    </div>
  );
}
