"use client";
// 사례 하나의 역할 카드 줄(화면 2, ui-rules 10절). 공개 전과 공개 뒤가 같은 자리 순서(roleOrder: 참석자 순서, 나는 맨 뒤)라
// 공개되는 순간 같은 줄의 카드가 제자리에서 내용 카드로 바뀐다.
// - 공개 전(OpenRoles): 답할 사람마다 낸 사람 locked("비공개로 냈음"), 아직 pending("아직"), 나는 내 카드(답 쓰기·낸 답).
//   남의 답은 서버 뷰에 없고 카드에도 칸이 없다(answerTargets·answeredIds만 쓴다).
// - 공개 뒤(RevealedRoles): 역할별 답·이유·근거 카드. "갈림" 표시는 갈린 지점이 그 답을 인용했을 때만(answerSplitMark).
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Divergence } from "@/domain/types";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { RoleCard, RoleCardRow } from "../../kit/RoleCard";
import { ANSWER_STANCE_LABEL, CASE_CARD_TEXT, ROLE_TEXT } from "../../labels";
import { roleAvatarSrc, rolePerson } from "../../role";
import type { TabProps } from "../types";
import { AnswerCitations } from "./AnswerCitations";
import { AnswerPanel, readCaseAnswerDraft } from "./AnswerPanel";
import styles from "./cases.module.css";
import { answerColumns, answerSplitMark, roleOrder } from "./model";

/** 사례 행의 카드 줄 id(공개 전·뒤 같은 값). 공개 순간 줄 위끝을 같은 화면 y에 두는 데 쓴다. */
export const caseCardsId = (caseId: string) => `${caseId}-cards`;

/**
 * primary: 이 양식의 "답 제출"이 화면의 주 버튼인지(탭 머리 "답하기"가 가리키는 사례이고 양식이 펼쳐져 있어 머리 버튼을 숨겼을 때).
 * beforeSubmit·afterSubmit: AnswerPanel로 그대로 넘긴다.
 */
export function OpenRoles({ view, send, c, onRevealed, primary = false, beforeSubmit, afterSubmit }: {
  view: MeetingView; send: TabProps["send"]; c: CaseView; onRevealed: (message: string) => void;
  primary?: boolean; beforeSubmit?: () => void; afterSubmit?: (revealed: boolean) => void;
}) {
  const me = view.me.participantId;
  const isTarget = c.answerTargets.includes(me);
  // 내 카드에서 답을 쓰는 동안은 줄의 폭 전체(넓은 줄에서는 남의 카드 줄 아래 한 줄)를 쓴다. 다른 탭을 다녀와도 고치던 초안이 있으면 펼친다.
  const [editing, setEditing] = useState(() => !c.myAnswer || readCaseAnswerDraft(me, c.id) !== null);
  const ids = roleOrder(view, c.answerTargets, me);
  const wideMine = isTarget && editing;
  return (
    <RoleCardRow id={caseCardsId(c.id)} label={CASE_CARD_TEXT.openRow} columns={wideMine ? ids.length - 1 : ids.length}>
      {ids.map((id) => {
        if (id === me && isTarget) {
          return <AnswerPanel key={id} view={view} send={send} c={c} primary={primary} onRevealed={onRevealed} editing={editing} onEditingChange={setEditing}
            beforeSubmit={beforeSubmit} afterSubmit={afterSubmit} />;
        }
        const who = rolePerson(view, id);
        return (
          <RoleCard key={id} state={c.answeredIds.includes(id) ? "locked" : "pending"}
            tone={who.tone} initial={who.initial} avatarSrc={roleAvatarSrc(who.tone)} roleLabel={who.roleLabel} name={who.name} synthetic={who.synthetic} />
        );
      })}
    </RoleCardRow>
  );
}

/**
 * unveil: 공개 순간 그 한 번(가려져 있던 남의 답 카드만 가림이 걷힌다. 내 카드는 이미 보이던 것이라 그대로).
 * ownCitations: 답한 사람 자신의 근거 카드를 "근거 카드 n장"으로(사례 탭). 끄면 모든 인용이 "역할 · 이름 · #번호" 칩(분류함 상세).
 */
export function RevealedRoles({ view, c, splits, unveil = false, ownCitations = false, id: rowId }: {
  view: MeetingView; c: CaseView; splits: readonly Divergence[]; unveil?: boolean; ownCitations?: boolean;
  /** 카드 줄 id(사례 탭: caseCardsId. 분류함 상세는 두지 않는다) */
  id?: string;
}) {
  const me = view.me.participantId;
  const columns = answerColumns(c);
  const ids = roleOrder(view, columns.map((x) => x.participantId), me);
  return (
    <RoleCardRow id={rowId} label={CASE_CARD_TEXT.revealedRow} columns={ids.length}>
      {ids.map((id) => {
        const { answer, missing } = columns.find((x) => x.participantId === id)!;
        const who = rolePerson(view, id);
        const base = { tone: who.tone, initial: who.initial, avatarSrc: roleAvatarSrc(who.tone), roleLabel: who.roleLabel, name: who.name, synthetic: who.synthetic };
        // 답이 없는 칸(강제 공개 때 미제출 기록). 내 칸이면 내 카드 모양("나"·역할 톤 테두리)은 그대로 둔다.
        if (!answer) return <RoleCard key={id} {...base} state={id === me ? "mine" : "pending"} footer={missing ? CASE_CARD_TEXT.missing : CASE_CARD_TEXT.noAnswer} />;
        const mark = answerSplitMark(splits, answer);
        return (
          <RoleCard key={id} {...base} state={id === me ? "mine" : "revealed"} unveil={unveil && id !== me}
            mark={mark ? <em className={styles.splitMark} data-split-mark="">{mark}</em> : undefined}>
            <div className={styles.cardBody}>
              <ClampBody who={ROLE_TEXT.tokenLabel(who.roleLabel, who.name)}>
                {answer.stance === "answer"
                  ? <p className={[styles.answerText, mark ? styles.splitAnswer : ""].filter(Boolean).join(" ")}>{answer.answer}</p>
                  : <p className={styles.notMine}>{ANSWER_STANCE_LABEL["not-mine"]}</p>}
                {answer.reason ? <p className={styles.reason}>이유 · {answer.reason}</p> : null}
              </ClampBody>
              <AnswerCitations view={view} ownerId={id} cardIds={answer.cardIds} label={`${who.name}의 근거 카드`} own={ownCitations} />
            </div>
          </RoleCard>
        );
      })}
    </RoleCardRow>
  );
}

/**
 * 공개된 답·이유를 8줄(24px × 8) 높이에서 접고 "더 보기"로 연다. 긴 답 하나가 같은 줄 카드 전체를 늘리지 않게 한다.
 * 넘침은 폭이 바뀔 때(ResizeObserver)와 글꼴을 다 받은 뒤(document.fonts.ready·loadingdone) 다시 잰다(QuoteCard와 같은 방식, 고정 지연 없음).
 * 버튼 이름은 카드마다 다르다("백엔드 · 다온 답 더 보기", 보이는 글자 포함).
 */
function ClampBody({ who, children }: { who: string; children: ReactNode }) {
  const bodyId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    let live = true;
    const measure = () => { if (live) setOverflows(el.scrollHeight > el.clientHeight + 1); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    void fonts?.ready.then(measure);
    fonts?.addEventListener("loadingdone", measure);
    return () => { live = false; observer.disconnect(); fonts?.removeEventListener("loadingdone", measure); };
  }, [open, children]);
  return (
    <>
      <div ref={ref} id={bodyId} className={[styles.clampBody, open ? "" : styles.clamped].filter(Boolean).join(" ")}>{children}</div>
      {overflows || open ? (
        <button type="button" className={styles.more} aria-expanded={open} aria-controls={bodyId} aria-label={CASE_CARD_TEXT.answerToggle(who, open)} onClick={() => setOpen((v) => !v)}>
          {open ? CASE_CARD_TEXT.answerLess : CASE_CARD_TEXT.answerMore}
        </button>
      ) : null}
    </>
  );
}
