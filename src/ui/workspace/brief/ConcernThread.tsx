"use client";
// 이의 목록과 "이의 걸기". 브리프 항목·결정에서 함께 쓴다. 담당: B3.
// 권한은 서버가 판정한다. 화면은 할 수 있는 사람에게만 버튼을 보이고, 거부되면 서버 문장을 그대로 보인다.
import { MessageSquareWarning } from "lucide-react";
import { useId, useState } from "react";
import type { Command } from "@/domain/commands";
import type { Concern, ConcernTarget } from "@/domain/types";
import { errorMessage } from "../../api";
import { formatDateTime } from "../../format";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { TextArea } from "../../kit/Field";
import { ConcernStatus } from "../../kit/StatusLozenge";
import { CONCERN_STATUS_LABEL, CONCERN_TARGET_LABEL } from "../../labels";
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
  /** 이의를 걸 수 없을 때 이유(예: 승인된 결정). 있으면 "이의 걸기" 대신 이 문장. */
  raiseBlocked?: string | null;
  /** 대상 이름(보조기기용, 예: "회의에서 정할 것: 재시도 몇 번?") */
  targetLabel: string;
}

export function ConcernThread({ concerns, target, meId, canDismiss, people, send, raiseBlocked, targetLabel }: ConcernThreadProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const formId = useId();

  const openOnes = concerns.filter((c) => c.status === "open");
  const closed = concerns.filter((c) => c.status !== "open");

  async function run(key: string, command: Command, done: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await send(command);
      setNotice(done);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function raise() {
    const ok = await run("raise", { type: "raise-concern", targetType: target.type, targetId: target.id, text: text.trim() }, "이의를 걸었습니다.");
    if (ok) { setText(""); setOpen(false); }
  }

  return (
    <div className={styles.thread}>
      <div className={styles.head}>
        <ConcernStatus open={openOnes.length} resolved={closed.length} />
        {raiseBlocked ? (
          <span className={styles.muted}>{raiseBlocked}</span>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            icon={<MessageSquareWarning size={13} aria-hidden="true" />}
            aria-expanded={open}
            aria-controls={formId}
            aria-label={`이의 걸기: ${targetLabel}`}
            onClick={() => setOpen((v) => !v)}
          >
            이의 걸기
          </Button>
        )}
      </div>

      <div id={formId} hidden={!open || !!raiseBlocked}>
        {open && !raiseBlocked ? (
          <form className={styles.form} onSubmit={(e) => { e.preventDefault(); if (text.trim()) void raise(); }}>
            <TextArea
              label="이의 내용"
              hint="무엇이 맞지 않는지 한두 문장으로. 열린 이의가 있으면 관련 결정을 승인할 수 없습니다."
              rows={2}
              maxLength={1000}
              required
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
            />
            <div className={styles.row}>
              <Button type="submit" size="sm" variant="primary" loading={busy === "raise"} disabled={!text.trim()}>이의 걸기</Button>
              <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setText(""); }}>취소</Button>
            </div>
          </form>
        ) : null}
      </div>

      <LiveRegion>
        {error ? <Alert tone="error" announce={false} onDismiss={() => setError(null)}>{error}</Alert> : null}
        {!error && notice ? <Alert tone="success" announce={false} onDismiss={() => setNotice(null)}>{notice}</Alert> : null}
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
  run: (key: string, command: Command, done: string) => Promise<boolean>;
}) {
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const mine = c.raiserId === meId;
  const isOpen = c.status === "open";
  const other = c.targetType !== target.type || c.targetId !== target.id;

  return (
    <li id={c.id} tabIndex={-1} className={[styles.item, isOpen ? styles.itemOpen : ""].filter(Boolean).join(" ")}>
      <p className={styles.meta}>
        <strong>{people.label(c.raiserId)}</strong>
        <span>{formatDateTime(c.createdAt)}</span>
        <Badge tone={isOpen ? "danger" : c.status === "resolved" ? "success" : "neutral"}>{`이의 ${CONCERN_STATUS_LABEL[c.status]}`}</Badge>
        {other ? <Badge outline>{CONCERN_TARGET_LABEL[c.targetType]}에 건 이의</Badge> : null}
      </p>
      <p className={styles.text}>{c.text}</p>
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
