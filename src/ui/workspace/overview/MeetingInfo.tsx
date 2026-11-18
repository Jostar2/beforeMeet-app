"use client";
// 개요 오른쪽 "회의 정보": 목적 전문(목표·비목표·성공 기준)을 칸 목록(PropertyPanel)으로. 기본은 접고(머리에 목적 한 줄이 있다),
// 펼치면 전문. 일시·여는 사람은 머리에만 둔다(ui-rules 7절).
// 여는 사람 편집(update-meeting)은 머리 ⋯ 메뉴("회의 정보 고치기")로 연다.
import { useId, useState, type FormEvent } from "react";
import type { TabProps } from "../types";
import { isoToLocalInput, localInputToIso } from "../../format";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { TextArea, TextField } from "../../kit/Field";
import { DateTimeField } from "../../kit/DateTimeField";
import { PropertyField, PropertyPanel } from "../../kit/PropertyPanel";
import { useAction } from "./hooks";
import { INTENT_EDIT_MEETING } from "./intents";
import styles from "./Overview.module.css";

const NO_GOAL_RESULT = "목적이 없으면 참석자들이 이해한 목적의 차이가 첫 안건이 됩니다.";

export function MeetingInfo({ view, send, editing, onEditingChange }: Pick<TabProps, "view" | "send"> & {
  editing: boolean;
  onEditingChange: (open: boolean) => void;
}) {
  const m = view.meeting;
  const [open, setOpen] = useState(false);
  const summary = [m.nonGoals ? "비목표" : null, m.successCriteria ? "성공 기준" : null].filter(Boolean);
  const isEditing = editing && view.me.isOrganizer;
  return (
    <Collapsible
      id="overview-meeting"
      level={2}
      title="회의 정보"
      summary={isEditing ? "고치는 중" : m.goal ? `목표${summary.length ? ` · ${summary.join(" · ")}` : ""}` : "목적 미정"}
      open={open || isEditing}
      onOpenChange={(next) => { setOpen(next); if (!next && isEditing) onEditingChange(false); }}
    >
      {isEditing ? (
        <MeetingForm view={view} send={send} onDone={() => onEditingChange(false)} />
      ) : (
        <PropertyPanel label="회의 목적">
          <PropertyField name="목표" empty={NO_GOAL_RESULT}>{m.goal ? <span className={styles.prewrap}>{m.goal}</span> : null}</PropertyField>
          <PropertyField name="비목표">{m.nonGoals ? <span className={styles.prewrap}>{m.nonGoals}</span> : null}</PropertyField>
          <PropertyField name="성공 기준">{m.successCriteria ? <span className={styles.prewrap}>{m.successCriteria}</span> : null}</PropertyField>
        </PropertyPanel>
      )}
    </Collapsible>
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
    <form id={INTENT_EDIT_MEETING} className={styles.infoForm} onSubmit={submit} noValidate aria-label="회의 정보 고치기" onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onDone(); }}>
      <TextField id={`${id}-title`} label="제목" required maxLength={200} value={title} autoFocus
        onChange={(e) => { setTitle(e.target.value); setErrors((x) => ({ ...x, title: undefined })); }} error={errors.title} />
      <DateTimeField id={`${id}-when`} label="일시" optional value={when} hint="서울 시각"
        onValueChange={(nextValue) => { setWhen(nextValue); setErrors((x) => ({ ...x, when: undefined })); }} error={errors.when} />
      <TextArea label="목표" optional rows={2} maxLength={2000} value={goal} onChange={(e) => setGoal(e.target.value)}
        hint={goal.trim() ? undefined : NO_GOAL_RESULT} />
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
