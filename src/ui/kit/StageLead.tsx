"use client";
// 쓰임새: 탭 맨 위 "큰 문장 + 한 줄 설명 + 다음 행동 1개"(ui-rules 1절·11절). 탭마다 하나, 상자 없이 둔다.
// 화면의 큰 문장(28/34·700)은 이것 하나다(작업공간 제목은 20/700). 모든 탭 머리가 같은 크기다(E4 6차, 결정 탭 포함). size="section"(16/24)은 탭 머리가 아닌 자리용.
// 체험 안내(n/5)는 작업공간 틀이 LeadSlot으로 넘기면 받침 줄 첫 줄에 그리고, 원래 설명 줄은 그 바로 아래에 그대로 둔다(설명이 담은 사실을 지우지 않는다.
// 체험 중에만 한 줄 늘어난다). 이 부품은 체험 안내를 모른다.
// 큰 문장이 화면에서 가장 먼저 읽히도록 맥락(eyebrow)은 큰 문장 위가 아니라 설명 줄 앞에 붙인다("맥락 · 설명").
import Image from "next/image";
import type { ReactNode } from "react";
import { useLeadSlot } from "./LeadSlot";
import { useStageArt } from "./StageArt";
import styles from "./StageLead.module.css";

export interface StageLeadProps {
  /** 이 화면의 큰 문장(지금 상태 또는 이 화면에서 할 일). 짧게. */
  title: ReactNode;
  /** 큰 문장 아래 한 줄 설명(회색). */
  description?: ReactNode;
  /** 다음 행동 하나(주 버튼 또는 링크). 할 일이 없으면 비운다. */
  action?: ReactNode;
  /** 맥락(예: "사전 브리프 · 게시 전 초안"). 큰 문장 아래 설명 줄 앞에 굵게 붙는다. */
  eyebrow?: ReactNode;
  /** lead: 28/34(기본). section: 16/24(본문 문장이 더 커야 하는 화면). */
  size?: "lead" | "section";
  /** 큰 문장의 제목 수준. 작업공간 제목(h1) 아래라 기본 2. */
  level?: 2 | 3;
  id?: string;
  headingId?: string;
  /** false면 틀이 넘기는 받침 줄(체험 안내)을 받지 않는다: 설명 줄이 방금 한 일의 결과(role="status")라 바꿔 그리면 안 되는 머리(분류함·브리프). 그때 안내는 틀이 탭 맨 위에 따로 그린다. */
  slot?: boolean;
  /** 설명 아래 덧붙는 것(다른 할 일 접기 줄 등). */
  children?: ReactNode;
}

export function StageLead({ title, description, action, eyebrow, size = "lead", level = 2, id, headingId, slot: takesSlot = true, children }: StageLeadProps) {
  const H = `h${level}` as const;
  const slot = useLeadSlot(takesSlot);
  const art = useStageArt();
  return (
    <div className={[styles.lead, size === "section" ? styles.section : ""].filter(Boolean).join(" ")} id={id}>
      <div className={styles.main}>
        <div className={styles.identity}>
          {art && size === "lead" ? (
            <span className={styles.artBadge} aria-hidden="true">
              <Image src={art.src} alt="" width={40} height={40} unoptimized className={styles.artImg} />
            </span>
          ) : null}
          <div className={styles.text}>
            <H id={headingId} className={styles.title}>{title}</H>
            {slot}
            {eyebrow || description ? (
              <p className={styles.description}>
                {eyebrow ? <span className={styles.eyebrow}>{eyebrow}</span> : null}
                {eyebrow && description ? <span aria-hidden="true" className={styles.sep}> · </span> : null}
                {description}
              </p>
            ) : null}
          </div>
        </div>
        {action ? <div className={styles.action}>{action}</div> : null}
      </div>
      {children}
    </div>
  );
}
