"use client";
// 개요의 안건 목록(List: 행 = 질문, 메타 = 결정권자·되돌림, 오른쪽 상태 1개)과 여는 사람 편집(add/update/remove/reorder-agenda).
// 행을 고르면(질문 누르기) 배경·진행 수가 펼쳐지고, 여는 사람에게는 그 행의 ⋯ 메뉴(고치기·위로·아래로·지우기)가 보인다(ui-rules 6절).
// 안건 추가는 머리 ⋯ 메뉴("회의 동작")에서 연다.
import { useId, useState, type FormEvent } from "react";
import type { AgendaItem, DivergenceCategory, Reversibility } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import type { TabProps } from "../types";
import { personShort } from "../../format";
import { CATEGORY_LABEL, REVERSIBILITY_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Section } from "../../kit/Card";
import { Dialog } from "../../kit/Dialog";
import { Select, TextArea, TextField } from "../../kit/Field";
import { Label } from "../../kit/Label";
import { List, ListEmpty, ListRow } from "../../kit/List";
import { Overflow, type OverflowItem } from "../../kit/Overflow";
import { useAction } from "./hooks";
import { INTENT_ADD_AGENDA } from "./intents";
import styles from "./Overview.module.css";

const REV_OPTIONS = (["one-way", "two-way", "unknown"] as const).map((v) => ({ value: v, label: REVERSIBILITY_LABEL[v] }));
const CATEGORY_ORDER: DivergenceCategory[] = ["term", "constraint", "priority", "goal", "owner"];

/** 고른 안건의 상세: 배경과 진행 수(0은 빼고). 분류 내용은 제출한 사람에게만 내려오므로 없으면 readiness의 개수만. */
function AgendaDetail({ view, agenda }: { view: MeetingView; agenda: AgendaItem }) {
  const r = view.readiness.agendas.find((x) => x.agendaId === agenda.id);
  const accepted = view.divergences.filter((d) => d.agendaId === agenda.id && d.status === "accepted");
  const byCategory = CATEGORY_ORDER.map((c) => [c, accepted.filter((d) => d.category === c).length] as const).filter(([, n]) => n > 0);
  const isOrganizer = view.me.isOrganizer;
  const counts = [
    r && r.sharedCards > 0 ? `공유된 입장 ${r.sharedCards}` : null,
    r && isOrganizer && r.casesDraft > 0 ? `사례 초안 ${r.casesDraft}` : null,
    r && r.casesOpen > 0 ? `사례 열림 ${r.casesOpen}` : null,
    r && r.casesRevealed > 0 ? `사례 공개 ${r.casesRevealed}` : null,
    byCategory.length > 0 ? `갈린 지점 ${byCategory.map(([c, n]) => `${CATEGORY_LABEL[c]} ${n}`).join(", ")}` : r && r.accepted > 0 ? `갈린 지점 ${r.accepted}` : null,
    r && isOrganizer && r.candidates > 0 ? `분류 전 후보 ${r.candidates}` : null,
  ].filter(Boolean);
  if (!agenda.context && counts.length === 0) return <span className={styles.rowDetail}>아직 진행된 것이 없습니다.</span>;
  return (
    <span className={styles.rowDetail}>
      {agenda.context ? <span className={styles.prewrap}>{agenda.context}</span> : null}
      {counts.length > 0 ? <span className={styles.rowCounts}>{counts.join(" · ")}</span> : null}
    </span>
  );
}

/** 안건 행 오른쪽 상태 1개: 이 안건이 어느 단계까지 왔는지(같은 자리, 같은 종류의 값). 수는 행을 골랐을 때 상세에 둔다. */
function agendaStage(view: MeetingView, agenda: AgendaItem): { text: string; done: boolean } {
  const r = view.readiness.agendas.find((x) => x.agendaId === agenda.id);
  if (!r) return { text: "입장 전", done: false };
  if (r.decision === "approved") return { text: "결정 승인됨", done: true };
  if (r.decision === "draft") return { text: "결정 초안", done: false };
  if (r.accepted > 0) return { text: "결정 전", done: false };
  if (r.casesRevealed > 0) return { text: "사례 공개됨", done: false };
  if (r.casesOpen > 0) return { text: "사례 답 받는 중", done: false };
  if (r.sharedCards > 0) return { text: "사례 전", done: false };
  return { text: "입장 전", done: false };
}

function AgendaStage({ view, agenda }: { view: MeetingView; agenda: AgendaItem }) {
  const st = agendaStage(view, agenda);
  return st.done ? <Label tone="success">{st.text}</Label> : <span>{st.text}</span>;
}

const focusRowAction = (agendaId: string) => requestAnimationFrame(() => {
  document.getElementById(agendaId)?.querySelector<HTMLButtonElement>("button[aria-haspopup='menu']")?.focus();
});

export function AgendaSection({ view, send, adding, onAddingChange }: Pick<TabProps, "view" | "send"> & {
  /** 추가 양식 열림(머리 ⋯ 메뉴 "안건 추가"로 연다) */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const isOrganizer = view.me.isOrganizer;
  const [editing, setEditing] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AgendaItem | null>(null);
  const reorder = useAction();
  const remove = useAction();
  const editingItem = view.agenda.find((a) => a.id === editing) ?? null;
  const editingIndex = editingItem ? view.agenda.indexOf(editingItem) : -1;

  async function moveAgenda(index: number, delta: number) {
    const ids = view.agenda.map((a) => a.id);
    const to = index + delta;
    [ids[index], ids[to]] = [ids[to], ids[index]];
    const id = view.agenda[index].id;
    const ok = await reorder.run(() => send({ type: "reorder-agenda", agendaIds: ids }));
    if (ok) focusRowAction(id);
  }

  return (
    <Section id="overview-agenda" title="안건">
      {reorder.error ? <Alert tone="error" onDismiss={reorder.clear}>{reorder.error}</Alert> : null}
      <List labelledBy="overview-agenda-title">
        {view.agenda.length === 0 ? (
          <ListEmpty>{isOrganizer ? "안건이 없습니다. 회의 동작(⋯)의 안건 추가로 답할 질문을 적으세요." : "아직 안건이 없습니다. 여는 사람이 추가하면 여기에 보입니다."}</ListEmpty>
        ) : view.agenda.map((a, i) => {
          const owner = a.ownerId ? view.participants.find((p) => p.id === a.ownerId) : undefined;
          const label = `안건 ${i + 1}`;
          const items: OverflowItem[] = [
            { label: "고치기", onSelect: () => { onAddingChange(false); setEditing(a.id); setPicked(a.id); } },
            { label: "위로", onSelect: () => void moveAgenda(i, -1), disabled: i === 0 || reorder.pending },
            { label: "아래로", onSelect: () => void moveAgenda(i, 1), disabled: i === view.agenda.length - 1 || reorder.pending },
            { label: "지우기", tone: "danger", onSelect: () => { remove.clear(); setRemoving(a); } },
          ];
          return (
            <ListRow
              key={a.id}
              id={a.id}
              title={<><span className="sr-only">{label}: </span>{a.question}</>}
              meta={[
                // 결정권자는 다른 탭과 같은 "이름(역할)" 한 꼴. 없음은 경고라 주의색(코랄은 주 버튼·갈림 등에만, ui-rules 13절)
                owner ? `결정권자 ${personShort(owner.name, owner.roleLabel)}` : <Label key="no-owner" tone="attention">결정권자 없음</Label>,
                // 되돌림을 모르면 메타에 쓰지 않는다(미정은 표시하지 않는다, ui-rules 5절)
                a.reversibility === "unknown" ? null : REVERSIBILITY_LABEL[a.reversibility],
              ]}
              status={<AgendaStage view={view} agenda={a} />}
              onSelect={() => setPicked((x) => (x === a.id ? null : a.id))}
              selected={picked === a.id}
              className={styles.pickRow}
              // 체험 회의에서는 안건을 고치거나 지우거나 순서를 바꿀 수 없다(서버가 거부한다).
              actions={isOrganizer && !view.demo ? <Overflow label={`${label} 동작`} items={items} /> : undefined}
            >
              {picked === a.id ? <AgendaDetail view={view} agenda={a} /> : null}
            </ListRow>
          );
        })}
      </List>

      {editingItem ? (
        <AgendaForm
          key={editingItem.id}
          view={view}
          title={`안건 ${editingIndex + 1} 고치기`}
          submitLabel="저장"
          initial={editingItem}
          onCancel={() => { setEditing(null); focusRowAction(editingItem.id); }}
          onSubmit={async (v) => { await send({ type: "update-agenda", agendaId: editingItem.id, ...v }); setEditing(null); focusRowAction(editingItem.id); }}
        />
      ) : null}
      {adding && isOrganizer && !view.demo ? (
        <AgendaForm
          id={INTENT_ADD_AGENDA}
          view={view}
          title="새 안건"
          submitLabel="안건 추가"
          onCancel={() => onAddingChange(false)}
          onSubmit={async (v) => { await send({ type: "add-agenda", ...v }); onAddingChange(false); }}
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

interface AgendaValues { question: string; context: string | null; ownerId: string | null; reversibility: Reversibility }

function AgendaForm({ id: formId, view, title, submitLabel, initial, onCancel, onSubmit }: {
  id?: string; view: TabProps["view"]; title: string; submitLabel: string; initial?: AgendaItem;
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
    <form id={formId} className={styles.form} onSubmit={submit} noValidate aria-labelledby={`${id}-title`} onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onCancel(); }}>
      <h3 id={`${id}-title`}>{title}</h3>
      <TextField id={`${id}-q`} label="질문" required maxLength={500} value={question} autoFocus
        onChange={(e) => { setQuestion(e.target.value); setQError(null); }} error={qError} />
      <TextArea label="배경" optional rows={2} maxLength={2000} value={context} onChange={(e) => setContext(e.target.value)} />
      <div className={styles.form2}>
        <Select label="결정권자" value={ownerId} placeholder="결정권자 없음" onValueChange={(nextValue) => setOwnerId(nextValue)}
          options={view.participants.map((p) => ({ value: p.id, label: `${p.name} · ${p.roleLabel}` }))}
          hint={ownerId ? undefined : "결정권자가 없으면 '누가 정하나'가 안건이 됩니다."} />
        <Select label="되돌림 가능성" value={rev} options={REV_OPTIONS} onValueChange={(nextValue) => setRev(nextValue as Reversibility)} />
      </div>
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div className={styles.formButtons}>
        <Button type="submit" variant="primary" loading={action.pending}>{submitLabel}</Button>
        <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}
