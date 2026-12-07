"use client";
// 공개된 사례의 답: 역할별 답 카드가 같은 높이로 나란히(RoleCardRow: 넓으면 4열, 좁으면 2·1열, 5명 이상은 다음 줄). 분류함 상세에서도 쓴다.
// 갈린 지점(서버·AI가 준 값)이 이 사례에 걸려 있으면 그 요지를 카드 줄 위에 먼저 두고, 갈린 지점이 근거로 인용한 답 카드에만
// 코랄 "갈림" 표시를 준다(answerSplitMark). 인용되지 않은 답은 표시 없이 조용하게 둔다. 화면이 갈림을 판정하지 않는다.
import { useEffect, useId, useState } from "react";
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
  /** 이 갈린 지점 하나만 표시(분류함 상세). 없으면 이 사례에 걸린 갈린 지점 전부. */
  only?: Divergence;
  /** 갈린 지점 요지를 표 위에 보일지(분류함 상세는 제목이 이미 요지라 끈다) */
  showSplits?: boolean;
  /** 공개 순간을 이 화면에서 봤는지(사례 행이 잠긴 상태로 그려진 뒤 공개됐을 때만). 그때 한 번 전환한다. */
  revealMoment?: boolean;
}

export function RevealedAnswers({ view, c, title = "공개된 답", only, showSplits = true, revealMoment = false }: RevealedAnswersProps) {
  const columns = answerColumns(c);
  const firstReveal = useRevealMoment(c.id, revealMoment);
  const [revealEnded, setRevealEnded] = useState(false);
  const titleId = useId();
  // 기각·병합된 항목은 갈림으로 보이지 않는다.
  const splits = only ? (only.status === "declined" || only.status === "merged" ? [] : [only]) : caseSplits(view, c.id);

  return (
    <div className={styles.section}>
      <div className={styles.sectionHead}>
        <h4 id={titleId} className={styles.sectionTitle}>{title} <span className={styles.count}>{columns.length}명</span></h4>
      </div>
      {showSplits && splits.length > 0 ? (
        // 갈린 지점 요지(E4 2차, 담당 B): 항목마다 "갈림/갈림 후보 + 문장" 한두 줄, 인용 카드는 "근거 n개 보기"로 펼친다
        // (사례 탭은 답을 나란히 보는 곳이라 답 카드 줄이 멀리 밀리지 않게). 펼친 인용은 분류함 카드와 같은 인용 카드. 상자 없이 구분선.
        // 참석자에게는 서버가 수락된 것만 준다("갈림"). 여는 사람에게는 후보·보류도 "갈림 후보"로(보류는 상태 하나를 더).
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
        // 역할별 답 카드 줄(답 표 자리). 공개 순간을 이 화면에서 봤으면 줄 전체가 한꺼번에 한 번 떠오른다.
        // 전환이 끝나면(animationend) 클래스를 뗀다: 행을 접었다 펴면(display: none → 다시 그림) CSS 애니메이션이 처음부터 다시 돌기 때문이다.
        // data-first-reveal: playing(도는 중) → done(끝남). 공개 순간이 아니면 없다.
        <div className={[styles.answers, firstReveal && !revealEnded ? "enter-rise" : ""].filter(Boolean).join(" ")}
          data-first-reveal={firstReveal ? (revealEnded ? "done" : "playing") : undefined}
          onAnimationEnd={(e) => { if (e.target === e.currentTarget) setRevealEnded(true); }}
          aria-labelledby={titleId} role="group">
          <RevealedRoles view={view} c={c} splits={splits} />
        </div>
      )}
    </div>
  );
}

/**
 * 공개 순간 전환(ui-rules "움직임"): 사례 탭에서 잠긴 사례가 눈앞에서 공개될 때 한 번만, 답 표 전체가 한꺼번에 떠오른다
 * (전역 토큰 .enter-rise: 8px·240ms·ease-out, 투명도 그대로, prefers-reduced-motion이면 없음).
 * 이미 공개된 사례를 펼치거나 다시 불러올 때, 분류함 상세에서는 움직이지 않는다. 한 번 재생한 사례는 이 탭에서 다시 재생하지 않는다(저장하지 않는다).
 */
const played = new Set<string>();

function useRevealMoment(caseId: string, revealMoment: boolean): boolean {
  const [first] = useState(() => revealMoment && !played.has(caseId));
  useEffect(() => {
    if (first) played.add(caseId);
  }, [first, caseId]);
  return first;
}
