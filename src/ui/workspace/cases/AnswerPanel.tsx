"use client";
// 열린 사례의 내 카드(answer-case). 역할 카드 줄 안의 "내 카드" 자리에서 답을 쓰고, 낸 뒤에는 같은 자리에 내 답이 남는다.
// 공개 전에는 몇 번이든 고쳐 다시 낼 수 있다. 남의 답은 서버가 내려주지 않는다(남의 카드에는 칸이 없다).
import { useEffect, useId, useState, type FormEvent } from "react";
import { Compass } from "lucide-react";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { DoneNote } from "../../kit/DoneNote";
import { Checkbox, TextArea } from "../../kit/Field";
import { RoleCard } from "../../kit/RoleCard";
import { ANSWER_STANCE_LABEL, CARD_KIND_LABEL, CASE_CARD_TEXT, LOCK_TEXT } from "../../labels";
import { roleAvatarSrc, rolePerson } from "../../role";
import { readDraft, writeDraft } from "../../store";
import type { TabProps } from "../types";
import styles from "./cases.module.css";
import { useAction } from "./hooks";
import { AnswerCitations } from "./AnswerCitations";
import { visibleSharedCards } from "./model";
import { Note } from "./Note";
import { noticeStage, useStageNotice } from "../stageNotice";

export interface AnswerPanelProps {
  view: MeetingView;
  send: TabProps["send"];
  c: CaseView;
}

export const answerFieldId = (caseId: string) => `${caseId}-answer`;

export interface StoredAnswerDraft {
  stance: "answer" | "not-mine";
  answer: string;
  reason: string;
  cardIds: string[];
}

function parseAnswerDraft(raw: unknown): StoredAnswerDraft | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const stance = o.stance === "not-mine" ? "not-mine" : o.stance === "answer" ? "answer" : null;
  if (!stance || typeof o.answer !== "string" || typeof o.reason !== "string" || !Array.isArray(o.cardIds)) return null;
  const cardIds = o.cardIds.filter((x): x is string => typeof x === "string");
  return { stance, answer: o.answer, reason: o.reason, cardIds };
}

export function readCaseAnswerDraft(participantId: string, caseId: string): StoredAnswerDraft | null {
  return readDraft(participantId, caseId, parseAnswerDraft);
}

export function clearCaseAnswerDraft(participantId: string, caseId: string): void {
  writeDraft(participantId, caseId, null);
}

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
  const [notice, setNotice] = useStageNotice(noticeStage(view));
  const who = rolePerson(view, view.me.participantId);

  return (
    <RoleCard state="mine" wide={editing} tone={who.tone} initial={who.initial} avatarSrc={roleAvatarSrc(who.tone)} roleLabel={who.roleLabel} name={who.name} synthetic={who.synthetic}
      footer={!editing && mine ? CASE_CARD_TEXT.mineSent : undefined}>
      <div className={styles.cardBody}>
        <div className={styles.liveSlot} aria-live="polite">{notice ? <DoneNote>{notice}</DoneNote> : null}</div>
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
  const participantId = view.me.participantId;
  const mine = c.myAnswer;
  const myCards = visibleSharedCards(view, c.agendaId).filter((card) => card.participantId === participantId);
  const baseStance = mine?.stance ?? "answer";
  const baseAnswer = mine?.answer ?? "";
  const baseReason = mine?.reason ?? "";
  const baseCardsKey = (mine?.cardIds ?? []).join(",");

  const [initial] = useState<StoredAnswerDraft>(() => {
    const saved = c.status === "open" ? readCaseAnswerDraft(participantId, c.id) : null;
    if (!saved) return { stance: baseStance, answer: baseAnswer, reason: baseReason, cardIds: mine?.cardIds ?? [] };
    return {
      stance: saved.stance,
      answer: saved.answer,
      reason: saved.reason,
      cardIds: saved.cardIds.filter((x) => myCards.some((card) => card.id === x)),
    };
  });

  const [stance, setStance] = useState<"answer" | "not-mine">(initial.stance);
  const [answer, setAnswer] = useState(initial.answer);
  const [reason, setReason] = useState(initial.reason);
  const [cardIds, setCardIds] = useState<string[]>(initial.cardIds);
  const [tried, setTried] = useState(false);
  const action = useAction();
  const id = useId();

  useEffect(() => {
    if (c.status !== "open") {
      clearCaseAnswerDraft(participantId, c.id);
      return;
    }
    const same = stance === baseStance
      && answer === baseAnswer
      && reason === baseReason
      && cardIds.join(",") === baseCardsKey;
    if (same) clearCaseAnswerDraft(participantId, c.id);
    else writeDraft(participantId, c.id, { stance, answer, reason, cardIds });
  }, [c.status, c.id, participantId, stance, answer, reason, cardIds, baseStance, baseAnswer, baseReason, baseCardsKey]);

  const isAnswer = stance === "answer";
  const ready = !isAnswer || (Boolean(answer.trim()) && Boolean(reason.trim()));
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
    if (ok) clearCaseAnswerDraft(participantId, c.id);
    afterSubmit?.(ok && revealed);
    if (ok) onDone(revealed);
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label="내 답 내기">
      {/* 답을 쓰는 동안 상황 문장은 양식 맨 위(질문은 상황 없이는 뜻을 알 수 없다. #50 검토 높음). 행의 상황 줄은 이때 두지 않는다(CaseRow). */}
      <div className={styles.scenarioBox}>
        <p className={styles.scenarioLabel}>
          <Compass size={14} aria-hidden="true" className={styles.factIcon} />
          <span>상황</span>
        </p>
        <p className={styles.scenarioText} data-case-scenario="">{c.scenario}</p>
      </div>
      <fieldset>
        {/* 선택지(답한다·내 소관 아님)는 그대로 두고 그 위 제목 줄은 보이지 않게(E4 6차: 보이는 입력은 답·이유 둘). 보조기기에는 읽힌다. */}
        <legend className="sr-only">답하는 방식</legend>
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
          {/* 근거 카드 고르기는 선택이라 접힘 한 줄로(E4 6차 덜어내기: 보이는 입력은 답·이유 둘과 버튼 하나). 고를 카드가 없으면 줄도 두지 않는다. */}
          {myCards.length > 0 ? (
            <Collapsible title={CASE_CARD_TEXT.pickCards} summary={cardIds.length > 0 ? CASE_CARD_TEXT.pickedCards(cardIds.length) : CASE_CARD_TEXT.pickOptional}>
              <fieldset>
                <legend className="sr-only">{CASE_CARD_TEXT.pickCards}</legend>
                <div className={styles.checks}>
                  {myCards.map((card) => (
                    <Checkbox key={card.id} id={`${id}-card-${card.id}`} checked={cardIds.includes(card.id)} onChange={(e) => toggleCard(card.id, e.target.checked)}
                      label={<><span className={styles.kind}>{CARD_KIND_LABEL[card.kind]} · </span>{card.text}</>} />
                  ))}
                </div>
              </fieldset>
            </Collapsible>
          ) : null}
        </>
      ) : (
        <TextArea id={`${id}-reason-nm`} label="이유" optional rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
      )}
      {action.error ? <Note tone="error" onDismiss={action.clearError}>{action.error}</Note> : null}
      <div className={styles.actions} data-ready={ready ? "true" : undefined}>
        <Button type="submit" variant={primary ? "primary" : "secondary"} loading={action.pending}>{mine ? "다시 제출" : "답 제출"}</Button>
        {onCancel ? <Button variant="ghost" onClick={() => { clearCaseAnswerDraft(participantId, c.id); onCancel(); }} disabled={action.pending}>취소</Button> : null}
        {/* "공개 전까지 다른 사람은 내 답을 보지 못합니다"는 낸 뒤 내 카드 바닥(비공개로 냈음 · 공개 전까지 나만 봅니다)과
            탭 머리 설명(공개 전에는 여는 사람도 남의 답을 볼 수 없습니다)이 말한다(E4 6차: 회색 설명 줄 덜기). */}
      </div>
    </form>
  );
}
