"use client";
// 개요의 회의 정보(목적 전문)와 여는 사람 편집(update-meeting).
import { Pencil } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { TabProps } from "../types";
import { formatDateTime, isoToLocalInput, localInputToIso } from "../../format";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Card, Section } from "../../kit/Card";
import { TextArea, TextField } from "../../kit/Field";
import { useAction } from "./hooks";
import styles from "./Overview.module.css";

export function MeetingInfo({ view, send }: Pick<TabProps, "view" | "send">) {
  const [editing, setEditing] = useState(false);
  const m = view.meeting;
  return (
    <Section
      id="overview-meeting"
      title="회의 정보"
      actions={view.me.isOrganizer && !editing ? <Button size="sm" variant="ghost" icon={<Pencil size={13} aria-hidden="true" />} onClick={() => setEditing(true)} aria-label="회의 정보 고치기">고치기</Button> : null}
    >
      <Card padding="sm">
        {editing ? (
          <MeetingForm view={view} send={send} onDone={() => setEditing(false)} />
        ) : (
          <dl className={styles.info}>
            <div><dt>일시</dt><dd>{m.scheduledAt ? formatDateTime(m.scheduledAt) : "정하지 않음"}</dd></div>
            <div><dt>목표</dt><dd>{m.goal ?? <span className={styles.noGoal}>목적 미정. 참석자들이 이해한 목적의 차이가 첫 안건이 됩니다.</span>}</dd></div>
            <div><dt>비목표</dt><dd>{m.nonGoals ?? "정하지 않음"}</dd></div>
            <div><dt>성공 기준</dt><dd>{m.successCriteria ?? "정하지 않음"}</dd></div>
          </dl>
        )}
      </Card>
    </Section>
  );
}

function MeetingForm({ view, send, onDone }: Pick<TabProps, "view" | "send"> & { onDone: () => void }) {
  const id = useId();
  const m = view.meeting;
  const [title, setTitle] = useState(m.title);
  const [when, setWhen] = useState(isoToLocalInput(m.scheduledAt));
  const [goal, setGoal] = useState(m.goal ?? "");
  const [nonGoals, setNonGoals] = useState(m.nonGoals ?? "");
  const [success, setSuccess] = useState(m.successCriteria ?? "");
  const [errors, setErrors] = useState<{ title?: string; when?: string }>({});
  const action = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = {
      title: title.trim() ? undefined : "회의 제목을 적으세요.",
      when: when.trim() && !localInputToIso(when) ? "날짜와 시각을 모두 고르세요." : undefined,
    };
    setErrors(next);
    if (next.title || next.when) {
      document.getElementById(next.title ? `${id}-title` : `${id}-when`)?.focus();
      return;
    }
    const ok = await action.run(() => send({
      type: "update-meeting",
      title: title.trim(),
      scheduledAt: localInputToIso(when),
      goal: goal.trim() || null,
      nonGoals: nonGoals.trim() || null,
      successCriteria: success.trim() || null,
    }));
    if (ok) onDone();
  }

  return (
    <form className={styles.info} onSubmit={submit} noValidate aria-label="회의 정보 고치기" onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onDone(); }}>
      <TextField id={`${id}-title`} label="제목" required maxLength={200} value={title} autoFocus
        onChange={(e) => { setTitle(e.target.value); setErrors((x) => ({ ...x, title: undefined })); }} error={errors.title} />
      <TextField id={`${id}-when`} label="일시" type="datetime-local" optional value={when} hint="서울 시각"
        onChange={(e) => { setWhen(e.target.value); setErrors((x) => ({ ...x, when: undefined })); }} error={errors.when} />
      <TextArea label="목표" optional rows={2} maxLength={2000} value={goal} onChange={(e) => setGoal(e.target.value)}
        hint={goal.trim() ? undefined : "목적이 없으면 참석자들이 이해한 목적의 차이가 첫 안건이 됩니다."} />
      <TextArea label="비목표" optional rows={2} maxLength={2000} value={nonGoals} onChange={(e) => setNonGoals(e.target.value)} />
      <TextArea label="성공 기준" optional rows={2} maxLength={2000} value={success} onChange={(e) => setSuccess(e.target.value)} />
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div className={styles.formButtons}>
        <Button type="submit" variant="primary" loading={action.pending}>저장</Button>
        <Button variant="ghost" onClick={onDone} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}
