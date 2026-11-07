"use client";
// 열린 사례의 내 답(answer-case). 공개 전에는 몇 번이든 고쳐 다시 낼 수 있다. 남의 답은 서버가 내려주지 않는다.
import { Lock } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { CitationChip, CitationList } from "../../kit/CitationChip";
import { Checkbox, TextArea } from "../../kit/Field";
import { Meta } from "../../kit/Meta";
import { ANSWER_STANCE_LABEL, CARD_KIND_LABEL } from "../../labels";
import type { TabProps } from "../types";
import styles from "./cases.module.css";
import { useAction } from "./hooks";
import { answerCardCitation, visibleSharedCards } from "./model";
import { Note } from "./Note";

export interface AnswerPanelProps {
  view: MeetingView;
  send: TabProps["send"];
  c: CaseView;
}

export const answerFieldId = (caseId: string) => `${caseId}-answer`;

/**
 * onRevealed: 내 답으로 모두 답해 사례가 공개되면 부른다. 공개되면 이 패널은 사라지므로(사례가 open이 아님)
 * 알림과 포커스는 사례 행이 맡는다. primary: 화면의 주 버튼(답 제출)을 이 양식에 둘지.
 */
export function AnswerPanel({ view, send, c, onRevealed, primary }: AnswerPanelProps & { onRevealed: (message: string) => void; primary: boolean }) {
  const mine = c.myAnswer;
  const [editing, setEditing] = useState(!mine);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className={styles.section}>
      <h4 className={styles.sectionTitle}>내 답</h4>
      <div aria-live="polite">{notice ? <Note tone="success" onDismiss={() => setNotice(null)}>{notice}</Note> : null}</div>
      {editing ? (
        <AnswerForm view={view} send={send} c={c} primary={primary}
          onDone={(revealed) => {
            if (revealed) { onRevealed("답을 냈습니다. 모두 답해 사례가 공개되었습니다."); return; }
            setEditing(false);
            setNotice("답을 냈습니다. 공개 전까지 고칠 수 있습니다.");
          }}
          onCancel={mine ? () => setEditing(false) : undefined} />
      ) : mine ? (
        <div className={styles.myAnswer}>
          <Meta items={[
            "제출함",
            mine.stance === "not-mine" ? ANSWER_STANCE_LABEL["not-mine"] : null,
            <span key="lock" className={styles.lockNote}><Lock size={12} aria-hidden="true" />공개 전까지 나만 봅니다</span>,
          ]} />
          {mine.stance === "answer" ? <p className={styles.answerText}>{mine.answer}</p> : null}
          {mine.reason ? <p className={styles.reason}>이유: {mine.reason}</p> : null}
          {mine.cardIds.length > 0 ? (
            <CitationList label="내 답의 근거 카드">
              {mine.cardIds.map((id) => <CitationChip key={id} citation={answerCardCitation(view, id)} />)}
            </CitationList>
          ) : null}
          <div className={styles.actions}>
            <Button size="sm" onClick={() => { setNotice(null); setEditing(true); }}>답 고치기</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AnswerForm({ view, send, c, onDone, onCancel, primary }: AnswerPanelProps & { onDone: (revealed: boolean) => void; onCancel?: () => void; primary: boolean }) {
  const mine = c.myAnswer;
  const [stance, setStance] = useState<"answer" | "not-mine">(mine?.stance ?? "answer");
  const [answer, setAnswer] = useState(mine?.answer ?? "");
  const [reason, setReason] = useState(mine?.reason ?? "");
  const [cardIds, setCardIds] = useState<string[]>(mine?.cardIds ?? []);
  const [tried, setTried] = useState(false);
  const action = useAction();
  const id = useId();
  const myCards = visibleSharedCards(view, c.agendaId).filter((card) => card.participantId === view.me.participantId);

  const isAnswer = stance === "answer";
  const answerError = tried && isAnswer && !answer.trim() ? "답을 적으세요." : null;
  const reasonError = tried && isAnswer && !reason.trim() ? "이유를 적으세요." : null;

  function toggleCard(cardId: string, on: boolean) {
    setCardIds((ids) => (on ? [...ids, cardId] : ids.filter((x) => x !== cardId)));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (isAnswer && (!answer.trim() || !reason.trim())) return;
    let revealed = false;
    const ok = await action.run(async () => {
      const r = await send<{ revealed?: boolean }>({
        type: "answer-case", caseId: c.id, stance,
        answer: isAnswer ? answer.trim() : "",
        reason: reason.trim(),
        cardIds: isAnswer ? cardIds.filter((x) => myCards.some((card) => card.id === x)) : [],
      });
      revealed = r?.revealed === true;
    });
    if (ok) onDone(revealed);
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label="내 답 내기">
      <fieldset>
        <legend className={styles.legend}>답하는 방식</legend>
        <div className={styles.radios}>
          <label className={styles.radio}>
            <input type="radio" name={`${id}-stance`} value="answer" checked={isAnswer} onChange={() => setStance("answer")} />
            답한다
          </label>
          <label className={styles.radio}>
            <input type="radio" name={`${id}-stance`} value="not-mine" checked={!isAnswer} onChange={() => setStance("not-mine")} />
            내 소관 아님
          </label>
        </div>
      </fieldset>
      {isAnswer ? (
        <>
          <TextArea id={answerFieldId(c.id)} label="답" required rows={2} value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={2000} error={answerError} />
          <TextArea id={`${id}-reason`} label="이유" required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} error={reasonError} />
          {myCards.length > 0 ? (
            <fieldset>
              <legend className={styles.legend}>근거로 고를 내 입장 카드 <span className={styles.count}>(선택)</span></legend>
              <div className={styles.checks}>
                {myCards.map((card) => (
                  <Checkbox key={card.id} id={`${id}-card-${card.id}`} checked={cardIds.includes(card.id)} onChange={(e) => toggleCard(card.id, e.target.checked)}
                    label={<><span className={styles.kind}>{CARD_KIND_LABEL[card.kind]} · </span>{card.text}</>} />
                ))}
              </div>
            </fieldset>
          ) : <p className={styles.muted}>이 안건에 공유한 내 입장 카드가 없어 근거 카드는 고르지 않습니다.</p>}
        </>
      ) : (
        <TextArea id={`${id}-reason-nm`} label="이유" optional rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000}
          hint="누구 소관인지 알면 적어 주세요." />
      )}
      {action.error ? <Note tone="error" onDismiss={action.clearError}>{action.error}</Note> : null}
      <div className={styles.actions}>
        <Button type="submit" variant={primary ? "primary" : "secondary"} loading={action.pending}>{mine ? "다시 제출" : "답 제출"}</Button>
        {onCancel ? <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button> : null}
        <span className={styles.muted}>공개 전까지 다른 사람은 내 답을 보지 못합니다.</span>
      </div>
    </form>
  );
}
