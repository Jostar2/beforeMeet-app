"use client";
// 이의 목록과 "이의 걸기". 브리프 항목·결정에서 함께 쓴다. 담당: B3.
// 권한은 서버가 판정한다. 화면은 할 수 있는 사람에게만 버튼을 보이고, 거부되면 서버 문장을 그대로 보인다.
// 상자 없이 그린다: 열린 이의가 있을 때만 수와 목록, 처리된 이의는 한 줄로 접는다(ui-rules 4·5절).
import { MessageSquareWarning } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import type { Command } from "@/domain/commands";
import type { Concern, ConcernTarget } from "@/domain/types";
import { errorMessage } from "../../api";
import { formatDateTime } from "../../format";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { DoneNote } from "../../kit/DoneNote";
import { TextArea } from "../../kit/Field";
import { Meta } from "../../kit/Meta";
import { ConcernStatus } from "../../kit/StatusLozenge";
import { useStageNotice } from "../stageNotice";
import { CONCERN_STATUS_LABEL, CONCERN_TARGET_LABEL } from "../../labels";
import { useFocusAfterAction } from "../navFocus";
import type { People } from "./shared";
import styles from "./concerns.module.css";

export interface ConcernThreadProps {
  /** 이 대상에 보일 이의(직접 건 것 + 함께 보일 관련 대상의 것) */
  concerns: Concern[];
  /** "이의 걸기"가 만드는 이의의 대상 */
  target: { type: ConcernTarget; id: string };
  meId: string;
  /** 이 이의를 기각할 수 있는지(결정: 결정권자, 그 밖: 여는 사람) */
  canDismiss: (c: Concern) => boolean;
  people: People;
  send: (command: Command) => Promise<unknown>;
  /** 이의를 걸 수 없으면 true(예: 승인된 결정). "이의 걸기"를 그리지 않는다. */
  raiseBlocked?: boolean;
  /** 대상 이름(보조기기용, 예: "회의에서 정할 것: 재시도 몇 번?") */
  targetLabel: string;
  /** 머리 줄 왼쪽에 둘 내용(항목의 메타 줄). 이의 수와 "이의 걸기"가 같은 줄 오른쪽에 붙는다. */
  lead?: ReactNode;
  /** 마우스 기기에서 "이의 걸기"를 항목에 올리거나 포커스했을 때만 보인다(revealScope 클래스 안에서). */
  revealRaise?: boolean;
  /** 성공 알림을 묶을 회의 단계(stageNotice.noticeStage). 주면 단계가 바뀐 뒤 그 알림을 그리지 않는다. notice를 주면 쓰지 않는다. */
  stage?: string;
  /**
   * 성공 알림을 밖에서 들 때(한 화면에 대상이 여럿인 브리프): 이 대상에 그릴 글자와 바꾸는 함수.
   * 주면 이 대상 안에 따로 상태를 두지 않는다. 단계에 묶는 것도 든 쪽이 한다.
   */
  notice?: { text: string | null; set: (text: string | null) => void };
}

/** revealRaise를 쓸 때 항목 바깥 요소에 붙이는 클래스(이 안에 마우스를 올리거나 포커스하면 "이의 걸기"가 보인다). */
export const revealScope = styles.revealScope;

export function ConcernThread({ concerns, target, meId, canDismiss, people, send, raiseBlocked, targetLabel, lead, revealRaise, stage = "", notice: outer }: ConcernThreadProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 성공은 상자 없이 한 줄(DoneNote, 성공 알림 공통 규칙). 실패는 그대로 Alert.
  const [ownNotice, setOwnNotice] = useStageNotice(stage);
  const notice = outer ? outer.text : ownNotice;
  const setNotice = outer ? outer.set : setOwnNotice;
  const formId = useId();
  // 이의를 걸면 양식(누른 버튼)이 사라진다: 방금 건 이의 행으로 포커스를 옮긴다(그 행의 "해결"이 다음 조작).
  // 포커스를 잃었을 때만(응답을 기다리는 동안 다른 칸으로 옮겼으면 빼앗지 않는다, navFocus.useFocusAfterAction).
  const focusAfter = useFocusAfterAction();

  const openOnes = concerns.filter((c) => c.status === "open");
  const closed = concerns.filter((c) => c.status !== "open");

  /** 명령을 보내고 성공 문장을 둔다. 성공하면 서버 결과를, 실패하면 null. */
  async function run(key: string, command: Command, done: string): Promise<{ result: unknown } | null> {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const result = await send(command);
      setNotice(done);
      return { result };
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return null;
      setError(errorMessage(e));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function raise() {
    const ok = await run("raise", { type: "raise-concern", targetType: target.type, targetId: target.id, text: text.trim() }, "이의를 걸었습니다.");
    if (!ok) return;
    setText("");
    setOpen(false);
    const id = (ok.result as { concernId?: string } | null | undefined)?.concernId;
    // 결정 이의는 결정 탭이 그 결정의 이의 영역으로 옮긴다(DecisionsTab, 걸기·해결·기각 모두 같은 자리). 여기서 먼저 옮기면 그 규칙을 막는다.
    if (id && target.type !== "decision") focusAfter(id);
  }

  const showHead = !!lead || openOnes.length > 0 || !raiseBlocked;

  return (
    <div className={styles.thread}>
      {showHead ? (
        <div className={styles.head}>
          {lead ? <div className={styles.lead}>{lead}</div> : null}
          <span className={styles.headSide}>
            {openOnes.length > 0 ? <ConcernStatus open={openOnes.length} /> : null}
            {raiseBlocked ? null : (
              <Button
                size="sm"
                variant="ghost"
                className={revealRaise ? styles.reveal : undefined}
                icon={<MessageSquareWarning size={14} aria-hidden="true" />}
                aria-expanded={open}
                aria-controls={formId}
                aria-label={`이의 걸기: ${targetLabel}`}
                onClick={() => setOpen((v) => !v)}
              >
                이의 걸기
              </Button>
            )}
          </span>
        </div>
      ) : null}

      <div id={formId} hidden={!open || !!raiseBlocked}>
        {open && !raiseBlocked ? (
          <form className={styles.form} onSubmit={(e) => { e.preventDefault(); if (text.trim()) void raise(); }}>
            <TextArea
              label="이의 내용"
              hint="열린 이의가 있으면 관련 결정을 승인할 수 없습니다."
              rows={2}
              maxLength={1000}
              required
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
            />
            <div className={styles.row}>
              <Button type="submit" size="sm" variant="secondary" loading={busy === "raise"} disabled={!text.trim()}>이의 걸기</Button>
              <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setText(""); }}>취소</Button>
            </div>
          </form>
        ) : null}
      </div>

      <LiveRegion>
        {error ? <Alert tone="error" announce={false} onDismiss={() => setError(null)}>{error}</Alert> : null}
        {!error && notice ? <DoneNote>{notice}</DoneNote> : null}
      </LiveRegion>

      {openOnes.length > 0 ? (
        <ul className={styles.list} aria-label="열린 이의">
          {openOnes.map((c) => (
            <ConcernRow key={c.id} c={c} target={target} meId={meId} canDismiss={canDismiss(c)} people={people} busy={busy} run={run} />
          ))}
        </ul>
      ) : null}
      {closed.length > 0 ? (
        <details className={styles.closed}>
          <summary>처리된 이의 {closed.length}개</summary>
          <ul className={styles.list}>
            {closed.map((c) => (
              <ConcernRow key={c.id} c={c} target={target} meId={meId} canDismiss={false} people={people} busy={busy} run={run} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function ConcernRow({ c, target, meId, canDismiss, people, busy, run }: {
  c: Concern;
  target: { type: ConcernTarget; id: string };
  meId: string;
  canDismiss: boolean;
  people: People;
  busy: string | null;
  run: (key: string, command: Command, done: string) => Promise<{ result: unknown } | null>;
}) {
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const mine = c.raiserId === meId;
  const isOpen = c.status === "open";
  const other = c.targetType !== target.type || c.targetId !== target.id;

  return (
    <li id={c.id} tabIndex={-1} className={[styles.item, isOpen ? styles.itemOpen : ""].filter(Boolean).join(" ")}>
      <p className={styles.text}>{c.text}</p>
      <Meta
        items={[
          people.label(c.raiserId),
          formatDateTime(c.createdAt),
          isOpen ? null : `이의 ${CONCERN_STATUS_LABEL[c.status]}`,
          other ? `${CONCERN_TARGET_LABEL[c.targetType]}에 건 이의` : null,
        ]}
      />
      {!isOpen && c.resolvedBy ? (
        <p className={styles.muted}>
          {people.name(c.resolvedBy)} {c.status === "resolved" ? "해결" : "기각"}{c.resolvedAt ? ` · ${formatDateTime(c.resolvedAt)}` : ""}
          {c.reason ? <>: <span className={styles.reason}>{c.reason}</span></> : null}
        </p>
      ) : null}
      {isOpen && (mine || canDismiss) ? (
        <div className={styles.row}>
          {mine ? (
            <Button size="sm" loading={busy === `resolve:${c.id}`} onClick={() => void run(`resolve:${c.id}`, { type: "resolve-concern", concernId: c.id }, "이의를 해결로 표시했습니다.")}>
              해결
            </Button>
          ) : null}
          {canDismiss && !dismissing ? <Button size="sm" variant="danger" onClick={() => setDismissing(true)}>기각</Button> : null}
        </div>
      ) : null}
      {isOpen && canDismiss && dismissing ? (
        <form
          className={styles.form}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!reason.trim()) return;
            const ok = await run(`dismiss:${c.id}`, { type: "dismiss-concern", concernId: c.id, reason: reason.trim() }, "이의를 기각했습니다.");
            if (ok) { setDismissing(false); setReason(""); }
          }}
        >
          <TextArea label="기각 사유" hint="이의를 건 사람과 모두에게 보입니다." rows={2} maxLength={1000} required value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          <div className={styles.row}>
            <Button type="submit" size="sm" variant="danger" loading={busy === `dismiss:${c.id}`} disabled={!reason.trim()}>사유 남기고 기각</Button>
            <Button size="sm" variant="ghost" onClick={() => { setDismissing(false); setReason(""); }}>취소</Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
