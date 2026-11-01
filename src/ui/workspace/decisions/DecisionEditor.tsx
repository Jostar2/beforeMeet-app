"use client";
// 결정권자의 결정문 양식, 상태 바꾸기(미루기·반려), 승인. 담당: B3. 명세: docs/spec/screens.md "결정"
import { Save, Sparkles, Stamp } from "lucide-react";
import { useState } from "react";
import { refKey } from "@/domain/ids";
import type { AgendaItem, AiRun, Decision, Divergence } from "@/domain/types";
import type { MeetingView, PrecedentListItem } from "@/domain/view-types";
import { errorMessage, isApiError } from "../../api";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { CitationChip, CitationList } from "../../kit/CitationChip";
import { Dialog } from "../../kit/Dialog";
import { Select, TextArea, TextField } from "../../kit/Field";
import { DecisionOriginTag } from "../../kit/OriginTag";
import { RunStatus } from "../../kit/RunStatus";
import { CATEGORY_LABEL, DECISION_STATUS_LABEL } from "../../labels";
import type { TabProps } from "../types";
import { blockingConcerns, isLive } from "./model";
import styles from "./decisions.module.css";

interface Form {
  statement: string;
  rationale: string;
  dissent: string;
  consequences: string;
  confirmation: string;
  reviewAt: string;
  appliesWhen: string;
  supersedes: string;
  divergenceIds: string[];
}

function formOf(d: Decision | null, divergences: Divergence[]): Form {
  return {
    statement: d?.statement ?? "",
    rationale: d?.rationale ?? "",
    dissent: d?.dissent ?? "",
    consequences: d?.consequences ?? "",
    confirmation: d?.confirmation ?? "",
    reviewAt: d?.reviewAt ?? "",
    appliesWhen: d?.appliesWhen ?? "",
    supersedes: d?.supersedes ?? "",
    divergenceIds: d ? [...d.divergenceIds] : divergences.map((x) => x.id),
  };
}

const sameForm = (a: Form, b: Form) =>
  (Object.keys(a) as (keyof Form)[]).every((k) => (k === "divergenceIds" ? [...a[k]].sort().join() === [...b[k]].sort().join() : a[k].trim() === (b[k] as string).trim()));

const orNull = (v: string) => (v.trim() ? v.trim() : null);

export interface DecisionEditorProps {
  agenda: AgendaItem;
  decision: Decision | null;
  divergences: Divergence[];
  view: MeetingView;
  send: TabProps["send"];
  precedents: PrecedentListItem[] | null;
  precedentsError: string | null;
  run: AiRun | null;
  onApproved: (result: { code?: string; precedentId?: string }) => void;
}

export function DecisionEditor({ agenda, decision, divergences, view, send, precedents, precedentsError, run, onApproved }: DecisionEditorProps) {
  const baseKey = decision ? `${decision.id}:${decision.revision}:${decision.status}` : "new";
  const base = formOf(decision, divergences);
  const [form, setForm] = useState<Form>(base);
  const [synced, setSynced] = useState<{ key: string; base: Form }>({ key: baseKey, base });
  const [remoteChanged, setRemoteChanged] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error" | "warn"; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);

  // 서버 쪽 결정이 바뀌면(저장, AI 초안 도착, 다른 탭) 고치던 것이 없을 때만 양식을 새 값으로 맞춘다.
  if (synced.key !== baseKey) {
    const dirtyBefore = !sameForm(form, synced.base);
    setSynced({ key: baseKey, base });
    if (!dirtyBefore || sameForm(form, base)) {
      setForm(base);
      setRemoteChanged(false);
    } else {
      setRemoteChanged(true);
    }
  }

  const dirty = !sameForm(form, base);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const activeRun = !!run && (run.status === "queued" || run.status === "running");
  const meId = view.me.participantId;

  async function act(key: string, fn: () => Promise<unknown>, done: string | null) {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
      if (done) setMessage({ tone: "success", text: done });
      return true;
    } catch (e) {
      const conflict = isApiError(e) && e.code === "conflict";
      setMessage({ tone: conflict ? "warn" : "error", text: conflict ? `${errorMessage(e)} 최신 결정을 불러왔습니다. 확인한 뒤 다시 하세요.` : errorMessage(e) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  const save = () => act("save", () => send({
    type: "save-decision",
    agendaId: agenda.id,
    decisionId: decision?.id ?? null,
    expectedRevision: decision?.revision ?? null,
    divergenceIds: form.divergenceIds.filter((id) => divergences.some((d) => d.id === id)),
    statement: form.statement.trim(),
    rationale: form.rationale.trim(),
    dissent: orNull(form.dissent),
    consequences: orNull(form.consequences),
    confirmation: orNull(form.confirmation),
    reviewAt: orNull(form.reviewAt),
    appliesWhen: orNull(form.appliesWhen),
    supersedes: orNull(form.supersedes),
  }), "저장했습니다.");

  const requestDraft = () => act("draft", () => send({ type: "draft-decision", agendaId: agenda.id }), null);
  const setStatus = (status: "rejected" | "postponed" | "draft") => decision && act(`status:${status}`, () => send({ type: "set-decision-status", decisionId: decision.id, status, expectedRevision: decision.revision }), `${status === "draft" ? "초안으로 되돌렸습니다" : `${DECISION_STATUS_LABEL[status]}으로 바꿨습니다`}.`);

  // AI 초안: 진행 중이거나 승인된 결정이 없고, 수락된 갈린 지점이 있을 때만(서버 조건)
  const draftBlocked = isLive(decision) ? null
    : divergences.length === 0 ? "이 안건에 수락된 갈린 지점이 없어 AI 초안을 받을 수 없습니다."
    : dirty ? "적던 내용을 저장하거나 지운 뒤 AI 초안을 받을 수 있습니다."
    : null;
  const canAskDraft = !isLive(decision) && divergences.length > 0;

  const superOptions = (precedents ?? []).filter((p) => p.status === "active" && p.id !== decision?.precedentId);
  const pickedSuper = form.supersedes && !superOptions.some((p) => p.id === form.supersedes) ? form.supersedes : null;

  return (
    <Card tone={decision?.origin === "ai-draft" ? "ai" : "default"} className={styles.editor}>
      <div className={styles.editorHead}>
        <h4 className={styles.editorTitle}>결정문 · 결정권자</h4>
        {decision ? (
          <span className={styles.inline}>
            <DecisionOriginTag origin={decision.origin} />
            <Badge outline>{`판 ${decision.revision}`}</Badge>
            <Badge tone={decision.status === "draft" ? "info" : "warn"}>{DECISION_STATUS_LABEL[decision.status]}</Badge>
          </span>
        ) : <Badge>아직 저장 전</Badge>}
      </div>

      {decision?.origin === "ai-draft" ? (
        <p className={styles.muted}>AI가 만든 초안입니다. 고쳐 저장하면 &quot;AI 초안 → 본인 수정&quot;으로 바뀝니다. 승인 전에 반드시 읽고 고치세요.</p>
      ) : null}
      {decision && decision.status !== "draft" ? (
        <Alert tone="info" announce={false}>이 결정은 {DECISION_STATUS_LABEL[decision.status]} 상태입니다. 고쳐 저장하거나 초안으로 되돌리면 다시 작성 중이 됩니다.</Alert>
      ) : null}
      {decision?.evidenceChanged ? (
        <Alert tone="warn" announce={false} title="근거가 바뀌었습니다">다시 확인하고 저장하세요. 저장하기 전에는 승인할 수 없습니다.</Alert>
      ) : null}
      {remoteChanged ? (
        <Alert tone="warn" announce={false} action={<Button size="sm" onClick={() => { setForm(base); setRemoteChanged(false); }}>최신 내용으로 바꾸기</Button>}>
          적는 동안 저장된 결정이 바뀌었습니다. 지금 저장하면 고친 내용으로 덮어씁니다.
        </Alert>
      ) : null}

      {canAskDraft || run ? (
        <div className={styles.aiRow}>
          {canAskDraft ? (
            <Button icon={<Sparkles size={14} aria-hidden="true" />} onClick={() => void requestDraft()} loading={busy === "draft" || activeRun} loadingLabel="AI 초안 만드는 중" disabled={!!draftBlocked}>
              AI 초안 받기
            </Button>
          ) : null}
          {canAskDraft ? <span className={styles.muted}>{draftBlocked ?? "이 안건의 수락된 갈린 지점과 인용만 보냅니다. 초안은 점선으로 들어오고, 승인은 직접 합니다."}</span> : null}
          {run ? <RunStatus run={run} onRetry={canAskDraft ? () => void requestDraft() : undefined} retrying={busy === "draft"} /> : null}
        </div>
      ) : null}

      <form className={styles.form} onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <TextArea label="결정" hint="무엇을 고르는지 한 문장으로. 승인하려면 필요합니다." rows={2} maxLength={4000} value={form.statement} onChange={(e) => set("statement", e.target.value)} />
        <TextArea label="이유" hint="회의 목적에 비춰 왜 이것인지. 승인하려면 필요합니다." rows={3} maxLength={4000} value={form.rationale} onChange={(e) => set("rationale", e.target.value)} />
        <div className={styles.grid2}>
          <TextArea label="반대 의견" optional rows={2} maxLength={4000} value={form.dissent} onChange={(e) => set("dissent", e.target.value)} />
          <TextArea label="손해 보는 역할과 내용" optional hint="예: 디자인 · 애니메이션을 줄인다" rows={2} maxLength={4000} value={form.consequences} onChange={(e) => set("consequences", e.target.value)} />
          <TextArea label="확인 방법" optional hint="결정대로 됐는지 무엇으로 확인하나" rows={2} maxLength={4000} value={form.confirmation} onChange={(e) => set("confirmation", e.target.value)} />
          <TextArea label="적용 조건" optional hint="이 결정이 적용되는 상황" rows={2} maxLength={2000} value={form.appliesWhen} onChange={(e) => set("appliesWhen", e.target.value)} />
          <TextField label="재검토일" optional type="date" value={form.reviewAt} onChange={(e) => set("reviewAt", e.target.value)} />
          <Select
            label="대체할 판례"
            optional
            value={form.supersedes}
            placeholder="대체하지 않음"
            hint={precedentsError ? `판례 목록을 불러오지 못했습니다: ${precedentsError}` : precedents === null ? "판례 목록을 불러오는 중입니다." : "승인하면 고른 판례가 대체됨이 됩니다."}
            options={[
              ...superOptions.map((p) => ({ value: p.id, label: `${p.code} · ${p.statement.slice(0, 50)}${p.statement.length > 50 ? "…" : ""}` })),
              ...(pickedSuper ? [{ value: pickedSuper, label: "저장된 판례(유효하지 않음)" }] : []),
            ]}
            onChange={(e) => set("supersedes", e.target.value)}
          />
        </div>

        <fieldset className={styles.divs}>
          <legend className={styles.legend}>연결할 갈린 지점</legend>
          {divergences.length === 0 ? <p className={styles.muted}>이 안건에 수락된 갈린 지점이 없습니다.</p> : (
            <ul className={styles.divList}>
              {divergences.map((d) => {
                const id = `pick-${d.id}`;
                return (
                  <li key={d.id} className={styles.divPick}>
                    <input
                      type="checkbox"
                      id={id}
                      checked={form.divergenceIds.includes(d.id)}
                      onChange={(e) => set("divergenceIds", e.target.checked ? [...form.divergenceIds, d.id] : form.divergenceIds.filter((x) => x !== d.id))}
                    />
                    <div className={styles.divPickBody}>
                      <label htmlFor={id}><Badge tone={d.category === "goal" || d.category === "owner" ? "coral" : "neutral"}>{CATEGORY_LABEL[d.category]}</Badge> {d.summary}</label>
                      {d.evidenceChanged ? <Badge tone="warn">근거 변경됨</Badge> : null}
                      {d.citations.length > 0 ? (
                        <CitationList label={`${d.summary} 근거`}>
                          {d.citations.map((r) => <CitationChip key={refKey(r)} citation={view.refIndex[refKey(r)]} />)}
                        </CitationList>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>

        <div className={styles.actionsRow}>
          <Button type="submit" variant="primary" icon={<Save size={14} aria-hidden="true" />} loading={busy === "save"} loadingLabel="저장 중" disabled={!!decision && !dirty && !decision.evidenceChanged && decision.status === "draft"}>
            저장
          </Button>
          {decision?.status === "draft" ? (
            <>
              <Button variant="ghost" onClick={() => void setStatus("postponed")} loading={busy === "status:postponed"}>미루기</Button>
              <Button variant="ghost" onClick={() => void setStatus("rejected")} loading={busy === "status:rejected"}>반려</Button>
            </>
          ) : null}
          {decision && decision.status !== "draft" ? (
            <Button variant="ghost" onClick={() => void setStatus("draft")} loading={busy === "status:draft"}>초안으로 되돌리기</Button>
          ) : null}
          <span className={styles.muted}>{dirty ? "저장하지 않은 내용이 있습니다." : decision ? "저장됨" : ""}</span>
        </div>
      </form>

      <LiveRegion>
        {message ? <Alert tone={message.tone} announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert> : null}
      </LiveRegion>

      {decision?.status === "draft" ? (
        <ApprovePanel
          decision={decision}
          agenda={agenda}
          view={view}
          dirty={dirty}
          meId={meId}
          busy={busy === "approve"}
          confirming={confirming}
          setConfirming={setConfirming}
          onApprove={async () => {
            setBusy("approve");
            setMessage(null);
            try {
              const result = await send<{ code?: string; precedentId?: string }>({ type: "approve-decision", decisionId: decision.id, expectedRevision: decision.revision });
              setConfirming(false);
              onApproved(result ?? {});
            } catch (e) {
              setConfirming(false);
              setMessage({ tone: "error", text: errorMessage(e) });
            } finally {
              setBusy(null);
            }
          }}
        />
      ) : null}
    </Card>
  );
}

function ApprovePanel({ decision, agenda, view, dirty, meId, busy, confirming, setConfirming, onApprove }: {
  decision: Decision; agenda: AgendaItem; view: MeetingView; dirty: boolean; meId: string; busy: boolean;
  confirming: boolean; setConfirming: (v: boolean) => void; onApprove: () => void;
}) {
  const blocking = blockingConcerns(view.concerns, decision);
  const reasons: string[] = [];
  if (dirty) reasons.push("저장하지 않은 내용이 있습니다. 승인은 저장된 판에만 할 수 있습니다.");
  if (decision.ownerId !== meId || agenda.ownerId !== meId) reasons.push("결정권자가 바뀌었습니다. 결정을 다시 저장한 뒤 승인하세요.");
  if (!decision.statement.trim() || !decision.rationale.trim()) reasons.push("결정과 이유를 모두 적어 저장해야 승인할 수 있습니다.");
  if (decision.evidenceChanged) reasons.push("근거가 바뀌었습니다. 다시 확인하고 저장하세요.");
  if (blocking.total > 0) {
    const parts = [
      blocking.decision.length ? `이 결정 ${blocking.decision.length}` : null,
      blocking.divergence.length ? `연결한 갈린 지점 ${blocking.divergence.length}` : null,
      blocking.briefItem.length ? `브리프 "회의에서 정할 것" 항목 ${blocking.briefItem.length}` : null,
    ].filter(Boolean).join(", ");
    reasons.push(`열린 이의가 ${blocking.total}개 있습니다(${parts}). 건 사람이 해결하거나 사유를 남겨 기각해야 승인할 수 있습니다.`);
  }
  const reasonId = `approve-reasons-${decision.id}`;
  const locked = reasons.length > 0;

  return (
    <div className={styles.approve}>
      <div className={styles.actionsRow}>
        <Button variant="primary" icon={<Stamp size={14} aria-hidden="true" />} disabled={locked} aria-describedby={locked ? reasonId : undefined} onClick={() => setConfirming(true)}>
          {`판 ${decision.revision} 승인`}
        </Button>
        {!locked ? <span className={styles.muted}>승인하면 판례가 되어 판례집에 쌓입니다. 승인 뒤에는 고칠 수 없습니다.</span> : null}
      </div>
      {locked ? (
        <ul id={reasonId} className={styles.reasons} aria-label="승인할 수 없는 이유">
          {reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
      ) : null}
      <Dialog
        open={confirming}
        title={`판 ${decision.revision}을 승인할까요?`}
        description="승인하면 지금 내용으로 판례가 만들어집니다. 판례는 고칠 수 없고, 바꾸려면 새 결정으로 대체해야 합니다."
        confirmLabel="승인"
        loading={busy}
        onConfirm={onApprove}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
