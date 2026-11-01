"use client";
// 쓰임새: 본인만 보는 영역. 머리 줄에 자물쇠 + "나만 보임"을 고정한다. 바깥 상자 없이 머리 줄과 구분선만.
import { Eye, EyeOff, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { useId } from "react";
import { useHidePrivate } from "../store";
import styles from "./PrivateZone.module.css";

export interface PrivateZoneProps {
  /** 영역 제목(예: "내 작업물") */
  title: string;
  children: ReactNode;
  /** 제목 수준. 기본 h2. */
  level?: 2 | 3;
  id?: string;
  /**
   * "비공개 영역 가리기" 토글을 이 머리에 둘지. 기본 true. 한 화면에 영역이 여럿이면 하나만 두고 나머지는 false로
   * (같은 이름 버튼 2개 이하, ui-rules 6절). 토글은 모든 PrivateZone이 함께 따르므로 기능은 같다.
   */
  toggle?: boolean;
}

/**
 * 본인만 보는 영역. 머리에 자물쇠와 "나만 보임"을 고정하고, 화면 공유용 "비공개 영역 가리기" 토글을 둔다.
 * 토글은 화면의 모든 PrivateZone이 함께 따른다(store의 전역 상태).
 * 서버가 이미 본인 것만 내려준다. 이 영역은 보는 사람에게 알리는 표시이지 접근 제어가 아니다.
 */
export function PrivateZone({ title, children, level = 2, id, toggle = true }: PrivateZoneProps) {
  const [hidden, setHidden] = useHidePrivate();
  const autoId = useId();
  const headingId = `${id ?? autoId}-title`;
  const H = `h${level}` as const;
  return (
    <section id={id} className={styles.zone} aria-labelledby={headingId}>
      <div className={styles.head}>
        <span className={styles.lock}><Lock size={14} aria-hidden="true" />나만 보임</span>
        <H id={headingId} className={styles.title}>{title}</H>
        {toggle ? (
          <button type="button" className={styles.toggle} aria-pressed={hidden} onClick={() => setHidden(!hidden)}>
            {hidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
            비공개 영역 가리기
          </button>
        ) : null}
      </div>
      {hidden ? (
        <p className={styles.hidden}>화면 공유 중이라 가렸습니다. 다시 보려면 &quot;비공개 영역 가리기&quot;를 끄세요.</p>
      ) : (
        <div className={styles.body}>{children}</div>
      )}
    </section>
  );
}
