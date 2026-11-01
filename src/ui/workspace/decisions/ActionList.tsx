"use client";
// 후속 작업: 결정권자가 추가·삭제(제안됨만), 담당자가 수락·반영(링크 필수). 담당: B3.
import { Plus } from "lucide-react";
import { useState } from "react";
import type { ActionItem, Decision } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { errorMessage } from "../../api";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Select, TextField } from "../../kit/Field";
import { ReflectionStatus } from "../../kit/StatusLozenge";
import type { TabProps } from "../types";
import { isWebLink, type People } from "../brief/shared";
import { reflectLinkError } from "./model";
import styles from "./decisions.module.css";

export function ActionList({ decision, view, send, people, isOwner }: {
  decision: Decision; view: MeetingView; send: TabProps["send"]; people: People; isOwner: boolean;
}) {
  const actions = view.actions.filter((a) => a.decisionId === decision.id);
  const reflected = actions.filter((a) => a.status === "reflected").length;
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [assignee, setAssignee] = useState("");
  const [text, setText] = useState("");

  async function act(key: string, command: Parameters<TabProps["send"]>[0], done: string) {
    setBusy(key);
    setMessage(null);
    try {
      await send(command);
      setMessage({ tone: "success", text: done });
      return true;
    } catch (e) {
      setMessage({ tone: "error", text: errorMessage(e) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={styles.actions} aria-labelledby={`actions-${decision.id}-title`}>
      <div className={styles.subHead}>
        <h4 id={`actions-${decision.id}-title`} className={styles.subTitle}>후속 작업</h4>
        <ReflectionStatus reflected={reflected} total={actions.length} />
      </div>
      {actions.length === 0 ? (
        <p className={styles.muted}>{isOwner ? "결정대로 누가 무엇을 바꿀지 담당자와 함께 적으세요." : "아직 후속 작업이 없습니다."}</p>
      ) : (
        <ul className={styles.actionList}>
          {actions.map((a) => (
            <ActionRow key={a.id} a={a} meId={view.me.participantId} isOwner={isOwner} people={people} busy={busy} act={act} />
          ))}
        </ul>
      )}

      {isOwner ? (
        <form
          className={styles.addAction}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!assignee || !text.trim()) return;
            const ok = await act("add", { type: "add-action", decisionId: decision.id, assigneeId: assignee, text: text.trim() }, "후속 작업을 추가했습니다. 담당자가 수락해야 합니다.");
            if (ok) { setText(""); setAssignee(""); }
          }}
        >
          <Select label="담당자" value={assignee} placeholder="고르세요" required options={view.participants.map((p) => ({ value: p.id, label: `${p.name} · ${p.roleLabel}` }))} onChange={(e) => setAssignee(e.target.value)} />
          <TextField label="할 일" value={text} required maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder="예: 결제 대기 화면 문구를 결정대로 고친다" />
          <Button type="submit" icon={<Plus size={14} aria-hidden="true" />} loading={busy === "add"} disabled={!assignee || !text.trim()}>추가</Button>
        </form>
      ) : null}

      <LiveRegion>
        {message ? <Alert tone={message.tone} announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert> : null}
      </LiveRegion>
    </section>
  );
}

function ActionRow({ a, meId, isOwner, people, busy, act }: {
  a: ActionItem; meId: string; isOwner: boolean; people: People; busy: string | null;
  act: (key: string, command: Parameters<TabProps["send"]>[0], done: string) => Promise<boolean>;
}) {
  const [reflecting, setReflecting] = useState(false);
  const [link, setLink] = useState("");
  const [touched, setTouched] = useState(false);
  const mine = a.assigneeId === meId;
  const linkError = touched ? reflectLinkError(link) : null;

  return (
    <li id={a.id} tabIndex={-1} className={styles.actionItem}>
      <div className={styles.actionMain}>
        <p><strong>{people.label(a.assigneeId)}</strong>{mine ? " (나)" : ""}: {a.text}</p>
        <ReflectionStatus status={a.status} />
      </div>
      {a.link ? (
        <p className={styles.muted}>
          반영 링크:{" "}
          {isWebLink(a.link) ? <a href={a.link} target="_blank" rel="noopener noreferrer nofollow" className={styles.link}>{a.link}</a> : <code className={styles.code}>{a.link}</code>}
        </p>
      ) : null}
      <div className={styles.actionsRow}>
        {mine && a.status === "proposed" ? (
          <Button size="sm" variant="primary" loading={busy === `accept:${a.id}`} onClick={() => void act(`accept:${a.id}`, { type: "accept-action", actionId: a.id }, "후속 작업을 수락했습니다.")}>수락</Button>
        ) : null}
        {mine && a.status === "accepted" && !reflecting ? <Button size="sm" variant="primary" onClick={() => setReflecting(true)}>반영함</Button> : null}
        {isOwner && a.status === "proposed" ? (
          <Button size="sm" variant="ghost" loading={busy === `remove:${a.id}`} onClick={() => void act(`remove:${a.id}`, { type: "remove-action", actionId: a.id }, "후속 작업을 지웠습니다.")} aria-label={`후속 작업 삭제: ${a.text}`}>삭제</Button>
        ) : null}
      </div>
      {mine && a.status === "accepted" && reflecting ? (
        <form
          className={styles.reflectForm}
          onSubmit={async (e) => {
            e.preventDefault();
            setTouched(true);
            if (reflectLinkError(link)) return;
            const ok = await act(`reflect:${a.id}`, { type: "reflect-action", actionId: a.id, link: link.trim() }, "반영함으로 표시했습니다.");
            if (ok) { setReflecting(false); setLink(""); setTouched(false); }
          }}
        >
          <TextField
            label="반영한 작업물 링크"
            hint="웹 주소(https://…) 또는 경로(예: src/pay/Retry.tsx, PR #128)"
            value={link}
            required
            maxLength={2000}
            error={linkError}
            onChange={(e) => setLink(e.target.value)}
            onBlur={() => setTouched(true)}
            autoFocus
          />
          <div className={styles.actionsRow}>
            <Button type="submit" size="sm" variant="primary" loading={busy === `reflect:${a.id}`}>반영함으로 표시</Button>
            <Button size="sm" variant="ghost" onClick={() => { setReflecting(false); setLink(""); setTouched(false); }}>취소</Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
