"use client";
// 개요의 참석자 표. 여는 사람: 링크 복사·재발급(rotate-link), 추가·수정·삭제.
import { Check, Copy, Pencil, Plus, RefreshCw, UserMinus } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { ParticipantView } from "@/domain/view-types";
import type { TabProps } from "../types";
import { formatDateTime } from "../../format";
import { ROLE_SUGGESTIONS } from "../../labels";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { Section } from "../../kit/Card";
import { Dialog } from "../../kit/Dialog";
import { TextField } from "../../kit/Field";
import { absoluteUrl, useAction, useCopy } from "./hooks";
import styles from "./Overview.module.css";

/** 새로 받은 링크(추가·재발급 뒤). 이 화면에서만 들고 있다. */
interface FreshLink { participantId: string; name: string; url: string; kind: "added" | "rotated" }

export function ParticipantsSection({ view, send }: Pick<TabProps, "view" | "send">) {
  const isOrganizer = view.me.isOrganizer;
  const { copied, failed, copy } = useCopy();
  const [adding, setAdding] = useState(false);
  const [rotating, setRotating] = useState<ParticipantView | null>(null);
  const [removing, setRemoving] = useState<ParticipantView | null>(null);
  const [fresh, setFresh] = useState<FreshLink | null>(null);
  const rotate = useAction();
  const remove = useAction();
  const submitted = view.participants.filter((p) => p.submittedAt).length;

  return (
    <Section
      id="overview-people"
      title={<>참석자 <span className={styles.count}>입장 제출 {submitted}/{view.participants.length}</span></>}
      actions={isOrganizer && !adding ? <Button size="sm" icon={<Plus size={13} aria-hidden="true" />} onClick={() => setAdding(true)}>참석자 추가</Button> : null}
    >
      {fresh ? (
        <Alert
          tone="success"
          title={fresh.kind === "added" ? `${fresh.name} 님을 추가했습니다` : `${fresh.name} 님의 링크를 재발급했습니다`}
          onDismiss={() => setFresh(null)}
          action={
            <Button size="sm" onClick={() => void copy(`fresh-${fresh.participantId}`, fresh.url)}
              icon={copied === `fresh-${fresh.participantId}` ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}>
              {copied === `fresh-${fresh.participantId}` ? "복사함" : "새 링크 복사"}
            </Button>
          }
        >
          {fresh.kind === "rotated" ? "예전 링크는 더 이상 열리지 않습니다. " : ""}새 링크를 본인에게만 보내세요.
        </Alert>
      ) : null}

      <ul className={styles.box}>
        {view.participants.map((p) => (
          <PersonRow
            key={p.id}
            p={p}
            view={view}
            send={send}
            copied={copied === p.id}
            onCopy={p.link ? () => void copy(p.id, absoluteUrl(p.link!)) : undefined}
            onRotate={isOrganizer && p.id !== view.me.participantId ? () => { rotate.clear(); setRotating(p); } : undefined}
            onRemove={isOrganizer && !p.isOrganizer ? () => { remove.clear(); setRemoving(p); } : undefined}
          />
        ))}
      </ul>
      <LiveRegion>
        {copied ? <span className="sr-only">링크를 복사했습니다.</span> : null}
        {failed ? <Alert tone="warn" announce={false}>링크를 복사하지 못했습니다. 브라우저가 클립보드 쓰기를 막았습니다.</Alert> : null}
      </LiveRegion>

      {adding ? (
        <PersonForm
          title="참석자 추가"
          submitLabel="추가"
          onCancel={() => setAdding(false)}
          onSubmit={async (v) => {
            const result = await send<{ participantId?: string; token?: string }>({ type: "add-participant", ...v });
            setAdding(false);
            if (result?.token && result.participantId) {
              setFresh({ participantId: result.participantId, name: v.name, url: absoluteUrl(`/p/${result.token}`), kind: "added" });
            }
          }}
        />
      ) : null}

      <Dialog
        open={rotating !== null}
        tone="danger"
        title="링크 재발급"
        description={<>{rotating?.name} 님의 지금 링크는 바로 열리지 않게 됩니다. 새 링크를 다시 보내야 합니다. 입장과 답은 그대로 남습니다.</>}
        confirmLabel="재발급"
        loading={rotate.pending}
        onCancel={() => setRotating(null)}
        onConfirm={async () => {
          if (!rotating) return;
          const target = rotating;
          let token: string | undefined;
          const ok = await rotate.run(async () => {
            const result = await send<{ token?: string }>({ type: "rotate-link", participantId: target.id });
            token = result?.token;
          });
          if (!ok) return;
          setRotating(null);
          const link = token ? `/p/${token}` : view.participants.find((x) => x.id === target.id)?.link;
          if (link) setFresh({ participantId: target.id, name: target.name, url: absoluteUrl(link), kind: "rotated" });
        }}
      >
        {rotate.error ? <Alert tone="error">{rotate.error}</Alert> : null}
      </Dialog>

      <Dialog
        open={removing !== null}
        tone="danger"
        title="참석자 빼기"
        description={<>{removing?.name}({removing?.roleLabel}) 님을 참석자에서 뺍니다. 그 링크는 더 이상 열리지 않습니다. 결정권자인 안건이 있으면 먼저 결정권자를 바꿔야 합니다.</>}
        confirmLabel="빼기"
        loading={remove.pending}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const ok = await remove.run(() => send({ type: "remove-participant", participantId: removing.id }));
          if (ok) setRemoving(null);
        }}
      >
        {remove.error ? <Alert tone="error">{remove.error}</Alert> : null}
      </Dialog>
    </Section>
  );
}

function PersonRow({ p, view, send, copied, onCopy, onRotate, onRemove }: {
  p: ParticipantView; view: TabProps["view"]; send: TabProps["send"]; copied: boolean;
  onCopy?: () => void; onRotate?: () => void; onRemove?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const isMe = p.id === view.me.participantId;
  const isOrganizer = view.me.isOrganizer;
  return (
    <li id={p.id} tabIndex={-1}>
      <div className={styles.person}>
        <div className={styles.personMain}>
          <p>
            <span className={styles.personName}>{p.name}</span>
            <span className={styles.personRole}> · {p.roleLabel}</span>
            {p.isOrganizer ? <> <Badge>여는 사람</Badge></> : null}
            {isMe ? <> <Badge outline>나</Badge></> : null}
          </p>
          <p className={styles.personFacts}>
            {p.submittedAt
              ? <Badge tone="success" title={formatDateTime(p.submittedAt)}>입장 제출함</Badge>
              : <Badge tone="neutral">입장 제출 전</Badge>}
            <span className="num">공유 카드 {p.sharedCardCount}</span>
            <span className="num">답한 사례 {p.answeredCaseCount}</span>
          </p>
        </div>
        {isOrganizer && !editing ? (
          <div className={styles.actions}>
            {onCopy ? (
              <Button size="sm" onClick={onCopy} aria-label={`${p.name} 링크 복사`}
                icon={copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}>
                {copied ? "복사함" : "링크 복사"}
              </Button>
            ) : null}
            {onRotate ? <Button variant="ghost" size="sm" icon={<RefreshCw size={13} aria-hidden="true" />} onClick={onRotate} aria-label={`${p.name} 링크 재발급`}>재발급</Button> : null}
            <Button variant="ghost" size="sm" icon={<Pencil size={13} aria-hidden="true" />} onClick={() => setEditing(true)} aria-label={`${p.name} 고치기`}>고치기</Button>
            {onRemove ? <Button variant="ghost" size="sm" icon={<UserMinus size={13} aria-hidden="true" />} onClick={onRemove} aria-label={`${p.name} 빼기`}>빼기</Button> : null}
          </div>
        ) : null}
      </div>
      {editing ? (
        <PersonForm
          title={`${p.name} 고치기`}
          submitLabel="저장"
          initial={p}
          onCancel={() => setEditing(false)}
          onSubmit={async (v) => { await send({ type: "update-participant", participantId: p.id, ...v }); setEditing(false); }}
        />
      ) : null}
    </li>
  );
}

function PersonForm({ title, submitLabel, initial, onCancel, onSubmit }: {
  title: string; submitLabel: string; initial?: ParticipantView;
  onCancel: () => void; onSubmit: (v: { name: string; roleLabel: string }) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [role, setRole] = useState(initial?.roleLabel ?? "");
  const [errors, setErrors] = useState<{ name?: string; role?: string }>({});
  const action = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = { name: name.trim() ? undefined : "이름을 적으세요.", role: role.trim() ? undefined : "역할을 적으세요." };
    setErrors(next);
    if (next.name || next.role) {
      document.getElementById(next.name ? `${id}-name` : `${id}-role`)?.focus();
      return;
    }
    await action.run(() => onSubmit({ name: name.trim(), roleLabel: role.trim() }));
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-label={title} onKeyDown={(e) => { if (e.key === "Escape" && !action.pending) onCancel(); }}>
      <div className={styles.form2}>
        <TextField id={`${id}-name`} label="이름" required maxLength={60} value={name} autoFocus autoComplete="off"
          onChange={(e) => { setName(e.target.value); setErrors((x) => ({ ...x, name: undefined })); }} error={errors.name} />
        <TextField id={`${id}-role`} label="역할" required maxLength={40} value={role} list={`${id}-roles`} autoComplete="off"
          onChange={(e) => { setRole(e.target.value); setErrors((x) => ({ ...x, role: undefined })); }} error={errors.role}
          hint="자유 입력. 목록에서 골라도 됩니다." />
        <datalist id={`${id}-roles`}>{ROLE_SUGGESTIONS.map((r) => <option key={r} value={r} />)}</datalist>
      </div>
      {action.error ? <Alert tone="error">{action.error}</Alert> : null}
      <div className={styles.formButtons}>
        <Button type="submit" variant="primary" loading={action.pending}>{submitLabel}</Button>
        <Button variant="ghost" onClick={onCancel} disabled={action.pending}>취소</Button>
      </div>
    </form>
  );
}
