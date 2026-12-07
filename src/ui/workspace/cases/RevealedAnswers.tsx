"use client";
// 공개된 사례의 답: 역할별 답 카드가 같은 높이로 나란히(RoleCardRow: 넓으면 4열, 좁으면 2·1열, 5명 이상은 다음 줄). 분류함 상세에서도 쓴다.
// 사례 행에서는 질문 바로 아래(제목 줄 없이) 이 카드 줄이 먼저 오고, 상황·판별 이유는 그 아래 한 덩어리다(CaseRow).
// 갈린 지점(서버·AI가 준 값)이 이 사례에 걸려 있으면 그 요지를 카드 줄 위에 먼저 두고, 갈린 지점이 근거로 인용한 답 카드에만
// 코랄 "갈림" 표시를 준다(answerSplitMark). 인용되지 않은 답은 표시 없이 조용하게 둔다. 화면이 갈림을 판정하지 않는다.
import { useId } from "react";
import type { Divergence } from "@/domain/types";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { EmptyState } from "../../kit/EmptyState";
import { Label } from "../../kit/Label";
import { DIVERGENCE_STATUS_LABEL } from "../../labels";
import { DivergenceLine } from "../triage/DivergenceCard";
import styles from "./cases.module.css";
import { RevealedRoles } from "./CaseRoles";
import { answerColumns, caseSplits, personOf } from "./model";

export interface RevealedAnswersProps {
  view: MeetingView;
  c: CaseView;
  title?: string;
  /** 제목을 화면에서 숨긴다(사례 행: 질문 바로 아래 카드 줄이 주인공이라 제목 줄을 두지 않는다. 보조기기에는 그대로 읽힌다). */
  titleHidden?: boolean;
  /** 이 갈린 지점 하나만 표시(분류함 상세). 없으면 이 사례에 걸린 갈린 지점 전부. */
  only?: Divergence;
  /** 갈린 지점 요지를 표 위에 보일지(분류함 상세는 제목이 이미 요지라 끈다) */
  showSplits?: boolean;
  /**
   * 공개 순간 전환 상태(사례 행이 그 화면에서 잠김 → 공개로 바뀐 그 한 번만): playing(가림이 걷히는 중) → done(끝남).
   * 공개 순간이 아니면(새로고침·탭 이동·이미 공개된 것을 펼침·분류함 상세) 없음.
   */
  unveil?: "playing" | "done" | null;
  /** 가림이 다 걷혔을 때(첫 animationend) */
  onUnveilEnd?: () => void;
  /** 답한 사람 자신의 근거 카드를 "근거 카드 #3"/"근거 카드 n장"으로(사례 탭만. 분류함 상세는 이전 칩 그대로) */
  ownCitations?: boolean;
  /** 카드 줄 id(사례 탭: 공개 전 줄과 같은 값이라 공개 순간 같은 화면 y에 둔다) */
  cardsId?: string;
  /** 답 묶음 id(사례 탭: 내 답으로 공개되면 포커스가 여기로 온다. tabIndex -1) */
  groupId?: string;
}

export function RevealedAnswers({ view, c, title = "공개된 답", titleHidden = false, only, showSplits = true, unveil = null, onUnveilEnd, ownCitations = false, cardsId, groupId }: RevealedAnswersProps) {
  const columns = answerColumns(c);
  const titleId = useId();
  // 기각·병합된 항목은 갈림으로 보이지 않는다.
  const splits = only ? (only.status === "declined" || only.status === "merged" ? [] : [only]) : caseSplits(view, c.id);

  return (
    <div className={titleHidden ? styles.revealed : styles.section}>
      <div className={titleHidden ? "sr-only" : styles.sectionHead}>
        <h4 id={titleId} className={styles.sectionTitle}>{title} <span className={styles.count}>{columns.length}명</span></h4>
      </div>
      {showSplits && splits.length > 0 ? (
        // 갈린 지점 요지(E4 2차, 담당 B): 항목마다 "갈림/갈림 후보 + 문장" 한두 줄, 인용 카드는 "근거 n개 보기"로 펼친다
        // (사례 탭은 답을 나란히 보는 곳이라 답 카드 줄이 멀리 밀리지 않게). 펼친 인용은 분류함 카드와 같은 인용 카드. 상자 없이 구분선.
        // 참석자에게는 서버가 수락된 것만 준다("갈림"). 여는 사람에게는 후보·보류도 "갈림 후보"로(보류는 상태 하나를 더).
        // 자리는 카드 줄 바로 위: "갈림 + 요지"를 먼저 읽고 바로 아래 같은 "갈림" 표시가 붙은 답 카드로 눈이 이어진다.
        <ul className={styles.splits} aria-label="이 사례의 갈린 지점">
          {splits.map((d) => (
            <li key={d.id} className={styles.split}>
              <DivergenceLine view={view} d={d}
                status={d.status === "snoozed" ? <Label>{DIVERGENCE_STATUS_LABEL.snoozed}</Label> : null}
                meta={[d.participantIds.map((id) => { const p = personOf(view, id); return p.roleLabel ? `${p.roleLabel} ${p.name}` : p.name; }).join(" · ") || null]} />
            </li>
          ))}
        </ul>
      ) : null}
      {columns.length === 0 ? <EmptyState message="답한 사람이 없습니다." /> : (
        // 역할별 답 카드 줄(답 표 자리). 공개 순간이면 남의 답 카드 위 가림이 같은 순간에 걷힌다(RoleCard unveil).
        // data-first-reveal: playing(걷히는 중) → done(끝남). 끝나면 가림을 DOM에서 뺀다(접었다 펴도 다시 돌지 않는다).
        <div className={styles.answers} id={groupId} tabIndex={groupId ? -1 : undefined}
          data-first-reveal={unveil ?? undefined}
          onAnimationEnd={(e) => { if (unveil === "playing" && (e.target as HTMLElement).hasAttribute("data-veil")) onUnveilEnd?.(); }}
          aria-labelledby={titleId} role="group">
          <RevealedRoles view={view} c={c} splits={splits} unveil={unveil === "playing"} ownCitations={ownCitations} id={cardsId} />
        </div>
      )}
    </div>
  );
}
