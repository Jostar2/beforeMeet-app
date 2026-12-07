"use client";
// 열린 사례의 내 카드(answer-case). 역할 카드 줄 안의 "내 카드" 자리에서 답을 쓰고, 낸 뒤에는 같은 자리에 내 답이 남는다.
// 공개 전에는 몇 번이든 고쳐 다시 낼 수 있다. 남의 답은 서버가 내려주지 않는다(남의 카드에는 칸이 없다).
import { useId, useState, type FormEvent } from "react";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { DoneNote } from "../../kit/DoneNote";
import { Checkbox, TextArea } from "../../kit/Field";
import { RoleCard } from "../../kit/RoleCard";
import { ANSWER_STANCE_LABEL, CARD_KIND_LABEL, CASE_CARD_TEXT, LOCK_TEXT } from "../../labels";
import { rolePerson } from "../../role";
import type { TabProps } from "../types";
import styles from "./cases.module.css";
import { useAction } from "./hooks";
import { AnswerCitations } from "./AnswerCitations";
import { visibleSharedCards } from "./model";
import { Note } from "./Note";
import { noticeStage, useStageNotice } from "./notice";

export interface AnswerPanelProps {
  view: MeetingView;
  send: TabProps["send"];
  c: CaseView;
}

export const answerFieldId = (caseId: string) => `${caseId}-answer`;

/**
 * 내 카드(mine). editing이면 줄의 폭 전체를 쓰는 답 양식, 아니면 낸 답과 "답 고치기".
 * onRevealed: 내 답으로 모두 답해 사례가 공개되면 부른다. 공개되면 이 카드는 공개된 답 카드로 바뀌므로(사례가 open이 아님)
 * 알림과 포커스는 사례 행이 맡는다. primary: 화면의 주 버튼(답 제출)을 이 양식에 둘지.
 * beforeSubmit·afterSubmit: 보내기 직전과 끝(공개됐는지, 실패면 false). 사례 행이 공개 순간 카드 줄 자리를 기억했다가 버리는 데 쓴다.
 */
export function AnswerPanel({ view, send, c, onRevealed, primary, editing, onEditingChange, beforeSubmit, afterSubmit }: AnswerPanelProps & {
  onRevealed: (message: string) => void;
  primary: boolean;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  beforeSubmit?: () => void;
  afterSubmit?: (revealed: boolean) => void;
}) {
  const mine = c.myAnswer;
  // 성공 알림: 결과 자리(내 카드)에 DoneNote 한 줄, 둘 때의 회의 단계가 바뀌면 그리지 않는다(E4 3차 지시 7.1의 4)
  const notice = useStageNotice(noticeStage(view));
  const setNotice = notice.set;
  const who = rolePerson(view, view.me.participantId);

  return (
    <RoleCard state="mine" wide={editing} tone={who.tone} initial={who.initial} roleLabel={who.roleLabel} name={who.name} synthetic={who.synthetic}
      footer={!editing && mine ? CASE_CARD_TEXT.mineSent : undefined}>
      <div className={styles.cardBody}>
        <div className={styles.liveSlot} aria-live="polite">{notice.text ? <DoneNote>{notice.text}</DoneNote> : null}</div>
        {editing ? (
          <AnswerForm view={view} send={send} c={c} primary={primary} beforeSubmit={beforeSubmit} afterSubmit={afterSubmit}
            onDone={(revealed) => {
              if (revealed) { onRevealed(LOCK_TEXT.answeredAndOpened); return; }
              onEditingChange(false);
              setNotice(LOCK_TEXT.answered);
            }}
            onCancel={mine ? () => onEditingChange(false) : undefined} />
        ) : mine ? (
          <>
            {mine.stance === "answer" ? <p className={styles.answerText}>{mine.answer}</p> : <p className={styles.notMine}>{ANSWER_STANCE_LABEL["not-mine"]}</p>}
            {mine.reason ? <p className={styles.reason}>이유 · {mine.reason}</p> : null}
            <AnswerCitations view={view} ownerId={view.me.participantId} cardIds={mine.cardIds} label="내 답의 근거 카드" />
            <div className={styles.actions}>
              <Button size="sm" onClick={() => { setNotice(null); onEditingChange(true); }}>답 고치기</Button>
            </div>
          </>
        ) : null}
      </div>
    </RoleCard>
  );
}

function AnswerForm({ view, send, c, onDone, onCancel, primary, beforeSubmit, afterSubmit }: AnswerPanelProps & {
  onDone: (revealed: boolean) => void; onCancel?: () => void; primary: boolean;
  beforeSubmit?: () => void; afterSubmit?: (revealed: boolean) => void;
}) {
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
    beforeSubmit?.();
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
    afterSubmit?.(ok && revealed);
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
        <span className={styles.muted}>{LOCK_TEXT.formNote}</span>
      </div>
    </form>
  );
}
