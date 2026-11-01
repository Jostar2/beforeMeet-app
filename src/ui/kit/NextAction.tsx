// 쓰임새: 탭 맨 위 "지금 상태 한 줄 + 주 버튼 1개"(ui-rules 1절). 탭마다 하나만 둔다. 다른 조작은 아래 본문이나 ⋯ 메뉴로.
import type { ReactNode } from "react";
import styles from "./NextAction.module.css";

export interface NextActionProps {
  /** 지금 상태 한 문장(예: "입장 후보 3개를 확인하면 제출할 수 있습니다") */
  status: ReactNode;
  /** 상태 아래 회색 메타 한 줄(선택) */
  detail?: ReactNode;
  /** 주 버튼 1개(보통 <Button variant="primary">). 할 일이 없으면 비운다. */
  action?: ReactNode;
  /** human: 사람이 행동해야 함(왼쪽 coral 막대). done: 이 단계에서 할 일 없음(중립). */
  tone?: "default" | "human" | "done";
  /** 상태 문장 앞 아이콘(aria-hidden) */
  icon?: ReactNode;
  id?: string;
}

export function NextAction({ status, detail, action, tone = "default", icon, id }: NextActionProps) {
  const cls = [styles.next, tone === "human" ? styles.human : "", tone === "done" ? styles.done : ""].filter(Boolean).join(" ");
  return (
    <div className={cls} id={id}>
      {icon ? <span className={styles.icon} aria-hidden="true">{icon}</span> : null}
      <div className={styles.text}>
        <p className={styles.status}>{status}</p>
        {detail ? <p className={styles.detail}>{detail}</p> : null}
      </div>
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
