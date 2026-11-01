"use client";
// 사례 직접 추가(create-case)와 초안 편집(update-case). 여는 사람만 그린다.
import { useId, useState, type FormEvent } from "react";
import type { CaseView } from "@/domain/view-types";
import { Button } from "../../kit/Button";
import { TextArea } from "../../kit/Field";
import type { TabProps } from "../types";
import styles from "./cases.module.css";
import { useAction } from "./hooks";
import { Note } from "./Note";

export interface CaseEditorProps {
  send: TabProps["send"];
  agendaId: string;
  /** 있으면 편집, 없으면 새로 추가 */
  existing?: CaseView;
  onDone: (caseId: string | null) => void;
  onCancel: () => void;
  /** 저장 버튼을 진한 주 버튼으로(화면에 주 버튼이 따로 없을 때) */
  primary?: boolean;
}

export function CaseEditor({ send, agendaId, existing, onDone, onCancel, primary = true }: CaseEditorProps) {
  const [scenario, setScenario] = useState(existing?.scenario ?? "");
  const [question, setQuestion] = useState(existing?.question ?? "");
  const [rationale, setRationale] = useState(existing?.rationale ?? "");
  const [tried, setTried] = useState(false);
  const action = useAction();
  const id = useId();

  const scenarioError = tried && !scenario.trim() ? "상황을 적으세요." : null;
  const questionError = tried && !question.trim() ? "질문을 적으세요." : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!scenario.trim() || !question.trim()) return;
    const fields = { scenario: scenario.trim(), question: question.trim(), rationale: rationale.trim() || null };
    let newId: string | null = existing?.id ?? null;
    const ok = await action.run(async () => {
      if (existing) {
        await send({ type: "update-case", caseId: existing.id, ...fields, expectedRevision: existing.revision });
      } else {
        const r = await send<{ caseId?: string }>({ type: "create-case", agendaId, ...fields });
        newId = r?.caseId ?? null;
      }
    });
    if (ok) onDone(newId);
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label={existing ? "사례 초안 고치기" : "사례 직접 추가"}>
      {existing ? null : <p className={styles.formTitle}>사례 직접 추가</p>}
      <TextArea id={`${id}-scenario`} label="상황" required rows={3} value={scenario} onChange={(e) => setScenario(e.target.value)} maxLength={2000} error={scenarioError}
        hint="역할마다 답이 갈릴 만한 구체 상황을 적습니다." />
      <TextArea id={`${id}-question`} label="질문" required rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={500} error={questionError} />
      <TextArea id={`${id}-rationale`} label="판별 이유" optional rows={2} value={rationale} onChange={(e) => setRationale(e.target.value)} maxLength={1000}
        hint="이 사례로 무엇이 갈리는지 알 수 있는 이유" />
      {action.error ? <Note tone="error" onDismiss={action.clearError}>{action.error}</Note> : null}
      <div className={styles.actions}>
        <Button type="submit" variant={primary ? "primary" : "secondary"} loading={action.pending}>{existing ? "고친 내용 저장" : "초안 추가"}</Button>
        <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}
