"use client";
// 쓰임새: 실패(ui-rules 11절 상태 4종의 "실패"). 원인 문장 + 다음 행동. 복구 안내 카드(Card tone="alert": 네 면 같은 1px 중립 테두리,
// 굵은 강조선 없음)를 감싸 제목·원인·행동의 순서를 고정한다. 운영자 조치가 필요한 실패(retryable=false, ai.md "실패 분류와 재시도")에는
// onRetry를 넘겨도 "다시 시도"를 그리지 않는다. AI 실행 한 줄의 실패는 RunStatus가 그린다(같은 retryable 규칙).
import { CircleAlert, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./Button";
import { Card } from "./Card";
import styles from "./FailureNote.module.css";

export interface FailureNoteProps {
  /** 무엇이 안 됐는지 한 문장(예: "이 링크로는 열 수 없습니다") */
  title: ReactNode;
  /** 원인 문장(왜 안 됐는지, 사람이 할 일) */
  cause: ReactNode;
  /** 원인 아래 회색 12px(서버 응답 문장 등, 선택) */
  detail?: ReactNode;
  /** false면 다시 시도를 그리지 않는다(운영자 조치·만료·권한 없음). 기본 true. */
  retryable?: boolean;
  onRetry?: () => void;
  retrying?: boolean;
  retryLabel?: string;
  /** 다른 다음 행동(링크·버튼). 다시 시도보다 앞에 둔다(주 행동). */
  action?: ReactNode;
  /** 제목을 제목 요소로 둘 때 수준. 화면 전체가 실패면 1. 없으면 강조 글자. */
  headingLevel?: 1 | 2 | 3;
  /** page: 화면 전체를 대신하는 실패(넓은 여백). inline: 영역 안의 실패. */
  size?: "page" | "inline";
  /** 낭독기에 바로 알릴지(role="alert"). 처음부터 화면에 있던 안내면 false. */
  announce?: boolean;
  id?: string;
}

export function FailureNote({ title, cause, detail, retryable = true, onRetry, retrying, retryLabel = "다시 시도", action, headingLevel, size = "inline", announce = true, id }: FailureNoteProps) {
  const H = headingLevel ? (`h${headingLevel}` as const) : "p";
  const retry = retryable && onRetry
    ? <Button icon={<RotateCw size={14} aria-hidden="true" />} onClick={onRetry} loading={retrying}>{retryLabel}</Button>
    : null;
  return (
    <Card tone="alert" id={id} role={announce ? "alert" : undefined} className={[styles.note, size === "page" ? styles.page : styles.inline].join(" ")}>
      <div className={styles.head}>
        <span className={styles.icon} aria-hidden="true"><CircleAlert size={18} /></span>
        <H className={styles.title}>{title}</H>
      </div>
      <p className={styles.cause}>{cause}</p>
      {detail ? <p className={styles.detail}>{detail}</p> : null}
      {action || retry ? <div className={styles.actions}>{action}{retry}</div> : null}
    </Card>
  );
}
