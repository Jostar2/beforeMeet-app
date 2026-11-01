"use client";
// 공개된 사례의 답: 역할을 열로 나란히(4명 넘으면 기본 목록). 분류함 상세에서도 쓴다.
import { useState } from "react";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { CitationChip, CitationList } from "../../kit/CitationChip";
import { ANSWER_STANCE_LABEL } from "../../labels";
import styles from "./cases.module.css";
import { answerCardCitation, answerColumns, personOf } from "./model";

const COLUMN_MAX = 4;

export function RevealedAnswers({ view, c, title = "공개된 답" }: { view: MeetingView; c: CaseView; title?: string }) {
  const columns = answerColumns(c);
  const many = columns.length > COLUMN_MAX;
  const [listMode, setListMode] = useState(many);
  const asList = listMode || columns.length <= 1;

  return (
    <div className={styles.rules}>
      <div className={styles.answersHead}>
        <h4 className={styles.subhead}>{title} <span className={styles.muted}>{columns.length}명</span></h4>
        {columns.length > 1 ? (
          <Button size="sm" variant="ghost" aria-pressed={listMode} onClick={() => setListMode((v) => !v)}>
            목록으로 보기
          </Button>
        ) : null}
      </div>
      {columns.length === 0 ? <p className={styles.muted}>답한 사람이 없습니다.</p> : (
        <ul className={asList ? styles.answerList : styles.answerGrid} style={asList ? undefined : { ["--cols" as string]: String(columns.length) }}>
          {columns.map(({ participantId, answer, missing }) => {
            const who = personOf(view, participantId);
            return (
              <li key={participantId} className={[styles.answerCell, !answer ? styles.missing : ""].filter(Boolean).join(" ")}>
                <div className={styles.answerWho}>
                  <div>{who.roleLabel || "역할 없음"} <span>· {who.name}</span></div>
                  {answer ? <div><Badge tone={answer.stance === "answer" ? "info" : "neutral"}>{ANSWER_STANCE_LABEL[answer.stance]}</Badge></div> : null}
                  {!answer ? <div><Badge tone="warn">{missing ? "미제출(공개 때 기록)" : "답 없음"}</Badge></div> : null}
                </div>
                {answer ? (
                  <div className={styles.answerBody}>
                    {answer.stance === "answer" ? <p className={styles.answerText}>{answer.answer}</p> : <p className={styles.answerText}>내 소관 아님</p>}
                    {answer.reason ? <p className={styles.reason}>이유: {answer.reason}</p> : null}
                    {answer.cardIds.length > 0 ? (
                      <CitationList label={`${who.name}의 근거 카드`}>
                        {answer.cardIds.map((id) => <CitationChip key={id} citation={answerCardCitation(view, id)} />)}
                      </CitationList>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
