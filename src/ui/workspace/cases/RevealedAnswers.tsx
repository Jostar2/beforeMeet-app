"use client";
// 공개된 사례의 답 비교표: 역할을 열로(4명 넘으면 기본 목록). 표는 위아래 선 하나, 칸 안 카드 없음, 인용은 작은 글자 링크.
// 좁으면 역할마다 한 덩이로 쌓는다. 분류함 상세에서도 쓴다.
import { useId, useState } from "react";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { CitationChip, CitationList } from "../../kit/CitationChip";
import styles from "./cases.module.css";
import { answerCardCitation, answerColumns, personOf } from "./model";

const COLUMN_MAX = 4;

export function RevealedAnswers({ view, c, title = "공개된 답" }: { view: MeetingView; c: CaseView; title?: string }) {
  const columns = answerColumns(c);
  const many = columns.length > COLUMN_MAX;
  const [listMode, setListMode] = useState(many);
  const titleId = useId();
  const stacked = listMode || columns.length <= 1;

  return (
    <div className={styles.section}>
      <div className={styles.sectionHead}>
        <h4 id={titleId} className={styles.sectionTitle}>{title} <span className={styles.count}>{columns.length}명</span></h4>
        {columns.length > 1 ? (
          <Button size="sm" variant="ghost" aria-pressed={listMode} onClick={() => setListMode((v) => !v)}>목록으로 보기</Button>
        ) : null}
      </div>
      {columns.length === 0 ? <p className={styles.muted}>답한 사람이 없습니다.</p> : (
        <div className={styles.answers}>
          <table className={[styles.table, stacked ? styles.stacked : ""].filter(Boolean).join(" ")} aria-labelledby={titleId}>
            <thead>
              <tr>
                {columns.map(({ participantId }) => {
                  const who = personOf(view, participantId);
                  return <th key={participantId} scope="col">{who.roleLabel || "역할 없음"} <span>· {who.name}</span></th>;
                })}
              </tr>
            </thead>
            <tbody>
              <tr>
                {columns.map(({ participantId, answer, missing }) => {
                  const who = personOf(view, participantId);
                  return (
                    <td key={participantId}>
                      <div className={styles.cell}>
                        <p className={styles.cellWho}>{who.roleLabel || "역할 없음"} <span>· {who.name}</span></p>
                        {!answer ? <p className={styles.missing}>{missing ? "미제출(공개 때 기록)" : "답 없음"}</p> : (
                          <>
                            <p className={[styles.answerText, answer.stance === "not-mine" ? styles.missing : ""].filter(Boolean).join(" ")}>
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
