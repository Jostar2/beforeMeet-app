"use client";
// 공개된 사례의 답 비교표: 역할을 열로(4명 넘으면 기본 목록). 표는 위아래 선 하나, 칸 안 카드 없음, 인용은 작은 글자 링크.
// 좁으면 역할마다 한 덩이로 쌓는다. 분류함 상세에서도 쓴다.
// 갈린 지점(서버·AI가 준 값)이 이 사례에 걸려 있으면 그 요지를 표 위에 먼저 두고, 갈린 지점이 근거로 인용한 답 칸에만
// 코랄 "갈림" 표시와 옅은 면을 준다(answerSplitMark). 인용되지 않은 답은 표시 없이 조용하게 둔다. 화면이 갈림을 판정하지 않는다.
import { useEffect, useId, useState } from "react";
import type { Divergence } from "@/domain/types";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { CitationChip, CitationList } from "../../kit/CitationChip";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { CATEGORY_LABEL, DIVERGENCE_STATUS_LABEL, ORIGIN_LABEL } from "../../labels";
import { isSynthetic } from "../../demo/model";
import { SyntheticMark } from "../../demo/SyntheticMark";
import styles from "./cases.module.css";
import { answerCardCitation, answerColumns, answerSplitMark, caseSplits, personOf, splitLabel } from "./model";

const COLUMN_MAX = 4;

export interface RevealedAnswersProps {
  view: MeetingView;
  c: CaseView;
  title?: string;
  /** 이 갈린 지점 하나만 표시(분류함 상세). 없으면 이 사례에 걸린 갈린 지점 전부. */
  only?: Divergence;
  /** 갈린 지점 요지를 표 위에 보일지(분류함 상세는 제목이 이미 요지라 끈다) */
  showSplits?: boolean;
}

export function RevealedAnswers({ view, c, title = "공개된 답", only, showSplits = true }: RevealedAnswersProps) {
  const columns = answerColumns(c);
  const firstReveal = useFirstReveal(view.me.participantId, c.id);
  const many = columns.length > COLUMN_MAX;
  const [listMode, setListMode] = useState(many);
  const titleId = useId();
  const stacked = listMode || columns.length <= 1;
  // 기각·병합된 항목은 갈림으로 보이지 않는다.
  const splits = only ? (only.status === "declined" || only.status === "merged" ? [] : [only]) : caseSplits(view, c.id);

  return (
    <div className={styles.section}>
      <div className={styles.sectionHead}>
        <h4 id={titleId} className={styles.sectionTitle}>{title} <span className={styles.count}>{columns.length}명</span></h4>
        {columns.length > 1 ? (
          <Button size="sm" variant="ghost" aria-pressed={listMode} onClick={() => setListMode((v) => !v)}>목록으로 보기</Button>
        ) : null}
      </div>
      {showSplits && splits.length > 0 ? (
        <ul className={styles.splits} aria-label="이 사례의 갈린 지점">
          {splits.map((d) => (
            <li key={d.id} className={styles.split}>
              <Label tone="accent">{splitLabel(d)}</Label>
              <div className={styles.splitText}>
                <p className={styles.splitSummary}>{d.summary}</p>
                <Meta items={[
                  CATEGORY_LABEL[d.category],
                  d.participantIds.map((id) => { const p = personOf(view, id); return p.roleLabel ? `${p.roleLabel} ${p.name}` : p.name; }).join(" · ") || null,
                  ORIGIN_LABEL[d.origin],
                  DIVERGENCE_STATUS_LABEL[d.status],
                ]} />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {columns.length === 0 ? <p className={styles.muted}>답한 사람이 없습니다.</p> : (
        <div className={[styles.answers, firstReveal ? "enter-rise" : ""].filter(Boolean).join(" ")} data-first-reveal={firstReveal || undefined}>
          <table className={[styles.table, stacked ? styles.stacked : ""].filter(Boolean).join(" ")} aria-labelledby={titleId}>
            <thead>
              <tr>
                {columns.map(({ participantId, answer }) => {
                  const who = personOf(view, participantId);
                  const mark = answerSplitMark(splits, answer);
                  return (
                    <th key={participantId} scope="col" className={mark ? styles.splitCell : undefined}>
                      {who.roleLabel || "역할 없음"} <span>· {who.name}</span>
                      {isSynthetic(view, participantId) ? <SyntheticMark /> : null}
                      {mark ? <em className={styles.splitMark}>{mark}</em> : null}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              <tr>
                {columns.map(({ participantId, answer, missing }) => {
                  const who = personOf(view, participantId);
                  const mark = answerSplitMark(splits, answer);
                  return (
                    <td key={participantId} className={mark ? styles.splitCell : undefined}>
                      <div className={styles.cell}>
                        <p className={styles.cellWho}>
                          {who.roleLabel || "역할 없음"} <span>· {who.name}</span>
                          {isSynthetic(view, participantId) ? <SyntheticMark /> : null}
                          {mark ? <em className={styles.splitMark}>{mark}</em> : null}
                        </p>
                        {!answer ? <p className={styles.missing}>{missing ? "미제출(공개 때 기록)" : "답 없음"}</p> : (
                          <>
                            <p className={[styles.answerText, mark ? styles.splitAnswer : "", answer.stance === "not-mine" ? styles.missing : ""].filter(Boolean).join(" ")}>
                              {answer.stance === "answer" ? answer.answer : "내 소관 아님"}
                            </p>
                            {answer.reason ? <p className={styles.reason}>이유: {answer.reason}</p> : null}
                            {answer.cardIds.length > 0 ? (
                              <CitationList label={`${who.name}의 근거 카드`}>
                                {answer.cardIds.map((id) => <CitationChip key={id} citation={answerCardCitation(view, id)} />)}
                              </CitationList>
                            ) : null}
                          </>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * 공개 순간 전환(ui-rules "움직임"): 그 사람이 그 사례의 공개된 답을 처음 볼 때 한 번만, 답 표 전체가 한꺼번에 떠오른다
 * (전역 토큰 .enter-rise: 8px·240ms·ease-out, 투명도 그대로, prefers-reduced-motion이면 없음). 본 사례는 이 브라우저에 적어 두고
 * 다시 그리거나 펼칠 때는 재생하지 않는다. 처음 그릴 때의 값만 쓴다.
 */
export const revealSeenKey = (participantId: string, caseId: string) => `beforemeet.revealSeen.${participantId}.${caseId}`;

function useFirstReveal(participantId: string, caseId: string): boolean {
  const key = revealSeenKey(participantId, caseId);
  const [first] = useState(() => {
    try { return typeof window !== "undefined" && window.localStorage.getItem(key) === null; } catch { return false; }
  });
  useEffect(() => {
    try { window.localStorage.setItem(key, "1"); } catch { /* 저장이 막히면 다음에 한 번 더 움직일 뿐이다 */ }
  }, [key]);
  return first;
}
