"use client";
// 개요의 안건 목록과 여는 사람 편집(add/update/remove/reorder-agenda).
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { AgendaItem, DivergenceCategory, Reversibility } from "@/domain/types";
import type { TabProps } from "../types";
import { CATEGORY_LABEL, REVERSIBILITY_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Section } from "../../kit/Card";
import { Dialog } from "../../kit/Dialog";
import { EmptyState } from "../../kit/EmptyState";
import { Select, TextArea, TextField } from "../../kit/Field";
import { ApprovalStatus } from "../../kit/StatusLozenge";
import { useAction } from "./hooks";
import styles from "./Overview.module.css";

const REV_OPTIONS = (["one-way", "two-way", "unknown"] as const).map((v) => ({ value: v, label: REVERSIBILITY_LABEL[v] }));
const CATEGORY_ORDER: DivergenceCategory[] = ["term", "constraint", "priority", "goal", "owner"];

export function AgendaSection({ view, send }: Pick<TabProps, "view" | "send">) {
  const isOrganizer = view.me.isOrganizer;
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<AgendaItem | null>(null);
  const reorder = useAction();
  const remove = useAction();

  async function moveAgenda(index: number, delta: number) {
    const ids = view.agenda.map((a) => a.id);
    const to = index + delta;
    [ids[index], ids[to]] = [ids[to], ids[index]];
    const id = view.agenda[index].id;
    const ok = await reorder.run(() => send({ type: "reorder-agenda", agendaIds: ids }));
    if (!ok) return;
    // 옮긴 행의 같은 버튼(끝에 닿았으면 반대 버튼)에 포커스를 둔다.
    const edge = to === 0 || to === ids.length - 1;
    const which = edge ? (delta < 0 ? "down" : "up") : delta < 0 ? "up" : "down";
    requestAnimationFrame(() => document.getElementById(`agenda-${which}-${id}`)?.focus());
  }

  return (
    <Section
      id="overview-agenda"
      title={<>안건 <span className={styles.count}>{view.agenda.length}</span></>}
      actions={isOrganizer && !adding ? <Button size="sm" icon={<Plus size={13} aria-hidden="true" />} onClick={() => setAdding(true)}>안건 추가</Button> : null}
    >
      {reorder.error ? <Alert tone="error" onDismiss={reorder.clear}>{reorder.error}</Alert> : null}
      {view.agenda.length === 0 ? (
        <EmptyState message={isOrganizer ? "안건이 없습니다. 답할 질문으로 안건을 추가하세요." : "아직 안건이 없습니다. 여는 사람이 추가하면 여기에 보입니다."} />
      ) : (
        <ol className={styles.box}>
          {view.agenda.map((a, i) => (
            <AgendaRow
              key={a.id}
              agenda={a}
              index={i}
              view={view}
              send={send}
              onUp={isOrganizer && i > 0 ? () => void moveAgenda(i, -1) : undefined}
              onDown={isOrganizer && i < view.agenda.length - 1 ? () => void moveAgenda(i, 1) : undefined}
              onRemove={isOrganizer ? () => { remove.clear(); setRemoving(a); } : undefined}
              busy={reorder.pending}
            />
          ))}
        </ol>
      )}
      {adding ? (
        <AgendaForm
          view={view}
          title="새 안건"
          submitLabel="안건 추가"
          onCancel={() => setAdding(false)}
          onSubmit={async (v) => { await send({ type: "add-agenda", ...v }); setAdding(false); }}
        />
      ) : null}

      <Dialog
        open={removing !== null}
        tone="danger"
        title="안건 지우기"
        description={<>&ldquo;{removing?.question}&rdquo;을(를) 지웁니다. 이미 입장 카드나 사례가 붙은 안건은 지울 수 없습니다.</>}
        confirmLabel="지우기"
        loading={remove.pending}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const ok = await remove.run(() => send({ type: "remove-agenda", agendaId: removing.id }));
          if (ok) setRemoving(null);
        }}
      >
        {remove.error ? <Alert tone="error">{remove.error}</Alert> : null}
      </Dialog>
    </Section>
  );
}

function AgendaRow({ agenda, index, view, send, onUp, onDown, onRemove, busy }: {
  agenda: AgendaItem; index: number; view: TabProps["view"]; send: TabProps["send"];
  onUp?: () => void; onDown?: () => void; onRemove?: () => void; busy: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const r = view.readiness.agendas.find((x) => x.agendaId === agenda.id);
  const owner = agenda.ownerId ? view.participants.find((p) => p.id === agenda.ownerId) : undefined;
  const isOrganizer = view.me.isOrganizer;
  const label = `안건 ${index + 1}`;

  // 갈린 지점: 수락된 것을 분류별로. 분류 내용은 제출한 사람에게만 내려오므로, 없으면 readiness의 개수만.
  const accepted = view.divergences.filter((d) => d.agendaId === agenda.id && d.status === "accepted");
  const byCategory = CATEGORY_ORDER.map((c) => [c, accepted.filter((d) => d.category === c).length] as const).filter(([, n]) => n > 0);
  const acceptedTotal = r?.accepted ?? accepted.length;
  const decision = r?.decision ?? "none";

  return (
    <li id={agenda.id} tabIndex={-1} aria-label={`${label}: ${agenda.question}`}>
      <div className={styles.agendaHead}>
        <span className={styles.agendaNo} aria-hidden="true">{index + 1}</span>
        <div className={styles.agendaBody}>
          <p className={styles.agendaQ}>{agenda.question}</p>
          {agenda.context ? <p className={styles.agendaCtx}>{agenda.context}</p> : null}
          <dl className={styles.facts}>
            <div>
              <dt>결정권자</dt>
              <dd>{owner ? `${owner.name} · ${owner.roleLabel}` : <Badge tone="coral">결정권자 없음</Badge>}</dd>
            </div>
            <div><dt>되돌림</dt><dd>{REVERSIBILITY_LABEL[agenda.reversibility]}</dd></div>
            <div><dt>공유된 입장</dt><dd className="num">{r?.sharedCards ?? 0}개</dd></div>
            <div>
              <dt>사례</dt>
              <dd className="num">
                {isOrganizer ? `초안 ${r?.casesDraft ?? 0} · ` : ""}열림 {r?.casesOpen ?? 0} · 공개 {r?.casesRevealed ?? 0}
              </dd>
            </div>
            <div>
              <dt>갈린 지점</dt>
              <dd>
                {byCategory.length > 0
                  ? byCategory.map(([c, n]) => `${CATEGORY_LABEL[c]} ${n}`).join(" · ")
                  : `${acceptedTotal}개`}
                {isOrganizer && (r?.candidates ?? 0) > 0 ? ` · 분류 전 후보 ${r?.candidates}` : ""}
              </dd>
            </div>
            <div><dt>결정</dt><dd><ApprovalStatus status={decision} /></dd></div>
          </dl>
        </div>
      </div>
      {isOrganizer && !editing ? (
        <div className={styles.rowFoot}>
          <Button id={`agenda-up-${agenda.id}`} variant="ghost" size="sm" className={styles.iconBtn} onClick={onUp} disabled={!onUp || busy} aria-label={`${label} 위로`} icon={<ArrowUp size={14} aria-hidden="true" />} />
          <Button id={`agenda-down-${agenda.id}`} variant="ghost" size="sm" className={styles.iconBtn} onClick={onDown} disabled={!onDown || busy} aria-label={`${label} 아래로`} icon={<ArrowDown size={14} aria-hidden="true" />} />
          <Button variant="ghost" size="sm" icon={<Pencil size={13} aria-hidden="true" />} onClick={() => setEditing(true)} aria-label={`${label} 고치기`}>고치기</Button>
          <Button variant="ghost" size="sm" icon={<Trash2 size={13} aria-hidden="true" />} onClick={onRemove} aria-label={`${label} 지우기`}>지우기</Button>
        </div>
      ) : null}
      {editing ? (
        <AgendaForm
          view={view}
          title={`${label} 고치기`}
          submitLabel="저장"
          initial={agenda}
          onCancel={() => setEditing(false)}
          onSubmit={async (v) => { await send({ type: "update-agenda", agendaId: agenda.id, ...v }); setEditing(false); }}
        />
      ) : null}
    </li>
  );
}

interface AgendaValues { question: string; context: string | null; ownerId: string | null; reversibility: Reversibility }

function AgendaForm({ view, title, submitLabel, initial, onCancel, onSubmit }: {
  view: TabProps["view"]; title: string; submitLabel: string; initial?: AgendaItem;
  onCancel: () => void; onSubmit: (v: AgendaValues) => Promise<void>;
}) {
  const id = useId();
  const [question, setQuestion] = useState(initial?.question ?? "");
  const [context, setContext] = useState(initial?.context ?? "");
  const activeOwner = initial?.ownerId && view.participants.some((p) => p.id === initial.ownerId) ? initial.ownerId : "";
  const [ownerId, setOwnerId] = useState(activeOwner);
  const [rev, setRev] = useState<Reversibility>(initial?.reversibility ?? "unknown");
  const [qError, setQError] = useState<string | null>(null);
  const action = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!question.trim()) {
      setQError("답할 질문을 적으세요.");
      document.getElementById(`${id}-q`)?.focus();
      return;
    }
    await action.run(() => onSubmit({ question: question.trim(), context: context.trim() || null, ownerId: ownerId || null, reversibility: rev }));
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label={title} onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onCancel(); }}>
      <TextField id={`${id}-q`} label="질문" required maxLength={500} value={question} autoFocus
        onChange={(e) => { setQuestion(e.target.value); setQError(null); }} error={qError} />
      <TextArea label="배경" optional rows={2} maxLength={2000} value={context} onChange={(e) => setContext(e.target.value)} />
      <div className={styles.form2}>
        <Select label="결정권자" value={ownerId} placeholder="결정권자 없음" onChange={(e) => setOwnerId(e.target.value)}
          options={view.participants.map((p) => ({ value: p.id, label: `${p.name} · ${p.roleLabel}` }))}
          hint={ownerId ? undefined : "결정권자가 없으면 '누가 정하나'가 안건이 됩니다."} />
        <Select label="되돌림 가능성" value={rev} options={REV_OPTIONS} onChange={(e) => setRev(e.target.value as Reversibility)} />
      </div>
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div className={styles.formButtons}>
        <Button type="submit" variant="primary" loading={action.pending}>{submitLabel}</Button>
        <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}
