"use client";
// 개요 오른쪽 "목적과 성공 기준": 목적 전문(목적·비목표·성공 기준)을 칸 목록(PropertyPanel)으로. 기본은 접고(머리 "회의 정보"에 목적 한 줄이 있다),
// 펼치면 전문. 일시·여는 사람은 머리에만 둔다(ui-rules 7절).
// 여는 사람 편집(update-meeting)은 머리 ⋯ 메뉴("회의 정보 고치기")로 연다.
import { AlertTriangle, Ban, CheckCircle2, Target } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { TabProps } from "../types";
import { isoToLocalInput, localInputToIso } from "../../format";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { TextArea, TextField } from "../../kit/Field";
import { DateTimeField } from "../../kit/DateTimeField";
import { MEETING_PURPOSE_TEXT as T } from "../../labels";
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
  const isEditing = editing && view.me.isOrganizer;
  const hasSecondaryPair = Boolean(m.nonGoals) && Boolean(m.successCriteria);
  return (
    <Collapsible
      id="overview-meeting"
      level={2}
      title={T.title}
      // 요약은 제목과 겹치는 칸 이름("목표 · 비목표 · 성공 기준")을 쓰지 않는다. 목적이 없으면 머리가 "목적 미정"을 늘 보인다.
      summary={isEditing ? T.editing : undefined}
      open={open || isEditing}
      onOpenChange={(next) => { setOpen(next); if (!next && isEditing) onEditingChange(false); }}
      className={styles.peopleFold}
    >
      {isEditing ? (
        <MeetingForm view={view} send={send} onDone={() => onEditingChange(false)} />
      ) : (
        <dl className={styles.purposeGrid} aria-label="회의 목적">
          <div className={m.goal ? styles.purposePrimary : styles.purposeWarn}>
            <dt className={m.goal ? styles.purposeTerm : styles.purposeWarnTerm}>
              {m.goal ? (
                <Target size={15} className={styles.purposeIconAccent} aria-hidden="true" />
              ) : (
                <AlertTriangle size={15} className={styles.purposeIconWarn} aria-hidden="true" />
              )}
              <span>{T.goal}</span>
            </dt>
            <dd className={m.goal ? styles.purposeValue : styles.purposeWarnValue}>
              {m.goal ? <span className={styles.prewrap}>{m.goal}</span> : NO_GOAL_RESULT}
            </dd>
          </div>
          {m.nonGoals ? (
            <div className={hasSecondaryPair ? styles.purposeCard : styles.purposePrimary}>
              <dt className={styles.purposeTerm}>
                <Ban size={15} className={styles.purposeIconMuted} aria-hidden="true" />
                <span>{T.nonGoals}</span>
              </dt>
              <dd className={styles.purposeValue}>
                <span className={styles.prewrap}>{m.nonGoals}</span>
              </dd>
            </div>
          ) : null}
          {m.successCriteria ? (
            <div className={hasSecondaryPair ? styles.purposeCard : styles.purposePrimary}>
              <dt className={styles.purposeTerm}>
                <CheckCircle2 size={15} className={styles.purposeIconSuccess} aria-hidden="true" />
                <span>{T.success}</span>
              </dt>
              <dd className={styles.purposeValue}>
                <span className={styles.prewrap}>{m.successCriteria}</span>
              </dd>
            </div>
          ) : null}
        </dl>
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
      <TextArea label={T.goal} optional rows={2} maxLength={2000} value={goal} onChange={(e) => setGoal(e.target.value)}
        hint={goal.trim() ? undefined : NO_GOAL_RESULT} />
      <TextArea label={T.nonGoals} optional rows={2} maxLength={2000} value={nonGoals} onChange={(e) => setNonGoals(e.target.value)} />
      <TextArea label={T.success} optional rows={2} maxLength={2000} value={success} onChange={(e) => setSuccess(e.target.value)} />
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div className={styles.formButtons}>
        <Button type="submit" variant="primary" loading={action.pending}>저장</Button>
        <Button variant="ghost" onClick={onDone} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}
