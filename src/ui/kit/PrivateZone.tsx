"use client";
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
}

/**
 * 본인만 보는 영역. 머리에 자물쇠와 "나만 보임"을 고정하고, 화면 공유용 "비공개 영역 가리기" 토글을 둔다.
 * 토글은 화면의 모든 PrivateZone이 함께 따른다(store의 전역 상태).
 * 서버가 이미 본인 것만 내려준다. 이 영역은 보는 사람에게 알리는 표시이지 접근 제어가 아니다.
 */
export function PrivateZone({ title, children, level = 2, id }: PrivateZoneProps) {
  const [hidden, setHidden] = useHidePrivate();
  const autoId = useId();
  const headingId = `${id ?? autoId}-title`;
  const H = `h${level}` as const;
  return (
    <section id={id} className={styles.zone} aria-labelledby={headingId}>
      <div className={styles.head}>
        <span className={styles.lock}><Lock size={12} aria-hidden="true" />나만 보임</span>
        <H id={headingId} className={styles.title}>{title}</H>
        <button type="button" className={styles.toggle} aria-pressed={hidden} onClick={() => setHidden(!hidden)}>
          {hidden ? <Eye size={13} aria-hidden="true" /> : <EyeOff size={13} aria-hidden="true" />}
          비공개 영역 가리기
        </button>
      </div>
      {hidden ? (
        <p className={styles.hidden}>화면 공유 중이라 가렸습니다. 다시 보려면 &quot;비공개 영역 가리기&quot;를 끄세요.</p>
      ) : (
        <div className={styles.body}>{children}</div>
      )}
    </section>
  );
}
