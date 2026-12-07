// 쓰임새: 완료(ui-rules 11절 상태 4종의 "완료"). 상자 없이 선형 체크 + 짧은 확인 문장 한 줄(+ 이어서 볼 링크 하나).
// 방금 끝난 일을 알릴 때는 announce로 낭독기에 읽힌다. 축하 그림·움직임은 쓰지 않는다.
import { CircleCheck } from "lucide-react";
import type { ReactNode } from "react";
import styles from "./DoneNote.module.css";

export interface DoneNoteProps {
  children: ReactNode;
  /** 이어서 볼 것(링크 하나, 선택) */
  action?: ReactNode;
  /** 방금 끝났으면 true(role="status"). 늘 있던 표시면 false. */
  announce?: boolean;
  id?: string;
}

export function DoneNote({ children, action, announce = false, id }: DoneNoteProps) {
  return (
    <div className={styles.done} id={id} role={announce ? "status" : undefined}>
      <CircleCheck size={16} className={styles.icon} aria-hidden="true" />
      <p className={styles.text}>{children}</p>
      {action ? <span className={styles.action}>{action}</span> : null}
    </div>
  );
}
