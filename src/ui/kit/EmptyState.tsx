// 쓰임새: 영역이 비었을 때 한 문장 + 행동 하나. 상자·점선 없이(ui-rules 1절, 11절 상태 4종의 "빈 상태").
// 첫 사용·검색 결과 없음·아직 오지 않은 단계를 구분해 문장을 고르고, 다음 행동이 있으면 action에 하나만 둔다.
import type { ReactNode } from "react";
import Image from "next/image";
import styles from "./EmptyState.module.css";

export interface EmptyStateProps {
  /** 지금 비어 있는 이유와 다음에 할 일 한 문장 */
  message: ReactNode;
  /** 문장 위 짧은 제목(선택, 16/600). 영역 제목이 따로 있으면 비운다. */
  title?: ReactNode;
  /** 제목을 제목 요소(h2·h3)로 둘 때(화면의 유일한 내용이 빈 상태일 때). 없으면 강조 글자. */
  titleLevel?: 2 | 3;
  /** 다음 행동 하나(버튼 또는 링크). 구현되지 않은 기능은 넣지 않는다. */
  action?: ReactNode;
  /** 앞 아이콘(장식). 기본은 받은편지함 선형 아이콘. null이면 그리지 않는다. */
  icon?: ReactNode | null;
  id?: string;
}

/** 빈 상태: 다음에 할 일 한 문장 + 선택적 동작. 상자 없이 회색 글자와 아이콘 하나(기본은 3D 문서). */
export function EmptyState({ message, title, titleLevel, action, icon, id }: EmptyStateProps) {
  // 기본 표시는 3D 문서 아이콘(장식, E4 6차). 파일이 없어도 자리만 비고 문장은 그대로 읽힌다.
  const isArt = icon === undefined;
  const mark = isArt ? <Image src="/images/3d/document.webp" alt="" width={44} height={44} unoptimized className={styles.art} /> : icon;
  const T = titleLevel ? (`h${titleLevel}` as const) : "p";
  return (
    <div className={styles.empty} id={id}>
      {mark ? <span className={[styles.icon, isArt ? styles.stageArt : styles.stageIcon].join(" ")} aria-hidden="true">{mark}</span> : null}
      <div className={styles.text}>
        {title ? <T className={styles.title}>{title}</T> : null}
        <p className={styles.message}>{message}</p>
      </div>
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
