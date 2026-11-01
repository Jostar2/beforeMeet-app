"use client";
// "/new" 새 회의. 명세: docs/spec/screens.md "/new". 관리자만 만든다(서버가 BM_ADMIN=1로 떠 있거나 관리자 토큰).
// 만들면 여는 사람 링크를 저장하고, 응답의 참석자별 토큰을 이 탭에 둔 뒤 개요로 간다(개요가 그 링크로 복사 표를 보인다).
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { LIMITS, type CreateMeetingInput } from "@/domain/commands";
import type { Reversibility } from "@/domain/types";
import { createMeeting, errorMessage, getSettings, isApiError } from "../api";
import { AdminTokenForm } from "../admin/AdminToken";
import { localInputToIso, meetingPath } from "../format";
import { REVERSIBILITY_LABEL, ROLE_SUGGESTIONS } from "../labels";
import { AppShell } from "../kit/AppShell";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Card } from "../kit/Card";
import { Select, TextArea, TextField } from "../kit/Field";
import { PageHeader } from "../kit/PageHeader";
import { saveIssuedLinks, saveLink } from "../store";
import styles from "./NewMeeting.module.css";

interface PersonRow { key: string; name: string; roleLabel: string }
interface AgendaRow { key: string; question: string; context: string; ownerKey: string; reversibility: Reversibility }
type Errors = Record<string, string>;

const REVERSIBILITY_OPTIONS = (["one-way", "two-way", "unknown"] as const).map((v) => ({ value: v, label: REVERSIBILITY_LABEL[v] }));
const MAX_OTHERS = LIMITS.participants - 1;

/** 행을 한 칸 옮긴다. */
function move<T>(list: T[], index: number, delta: number): T[] {
  const to = index + delta;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** 다음 렌더 뒤 id로 포커스(행 추가·삭제·이동 뒤 키보드 위치를 잃지 않게). */
function focusLater(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

/** formKept: 만들기를 눌렀는데 거부되어 토큰을 묻는 중. 입력한 내용은 그대로 둔다. */
type Access = { state: "checking" } | { state: "admin" } | { state: "need-token"; reason: string; formKept: boolean } | { state: "error"; message: string };

const NOT_ADMIN = "회의는 관리자만 만들 수 있습니다. 이 서버는 관리자 모드(npm run start)로 떠 있지 않습니다. 관리자 토큰을 넣으면 만들 수 있습니다.";

export function NewMeetingPage() {
  const [access, setAccess] = useState<Access>({ state: "checking" });
  useEffect(() => {
    const ac = new AbortController();
    getSettings(ac.signal).then(
      (s) => setAccess(s.admin ? { state: "admin" } : { state: "need-token", reason: NOT_ADMIN, formKept: false }),
      (e) => { if (!ac.signal.aborted) setAccess({ state: "error", message: errorMessage(e) }); },
    );
    return () => ac.abort();
  }, []);

  return (
    <AppShell>
      <PageHeader eyebrow="내 회의" title="새 회의" />
      {access.state === "checking" ? <p className={styles.note} role="status">권한 확인 중…</p> : null}
      {access.state === "error" ? <Alert tone="error" title="권한을 확인하지 못했습니다">{access.message}</Alert> : null}
      {access.state === "need-token" ? (
        <AdminTokenForm title="관리자 토큰이 필요합니다" reason={access.reason} autoFocus={access.formKept} onAdmin={() => setAccess({ state: "admin" })} />
      ) : null}
      {access.state === "admin" || (access.state === "need-token" && access.formKept) ? (
        <NewMeetingForm onForbidden={(message) => setAccess({ state: "need-token", reason: `${message} 입력한 내용은 그대로 있습니다. 토큰을 확인한 뒤 회의 만들기를 다시 누르세요.`, formKept: true })} />
      ) : null}
    </AppShell>
  );
}

function NewMeetingForm({ onForbidden }: { onForbidden: (message: string) => void }) {
  const router = useRouter();
  const seq = useRef(1);
  const newKey = (p: string) => `${p}${seq.current++}`;

  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [goal, setGoal] = useState("");
  const [nonGoals, setNonGoals] = useState("");
  const [success, setSuccess] = useState("");
  const [me, setMe] = useState<PersonRow>({ key: "me", name: "", roleLabel: "" });
  const [others, setOthers] = useState<PersonRow[]>([{ key: "p0", name: "", roleLabel: "" }]);
  const [agenda, setAgenda] = useState<AgendaRow[]>([{ key: "a0", question: "", context: "", ownerKey: "", reversibility: "unknown" }]);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const people = [me, ...others];
  const personLabel = (p: PersonRow, i: number) => {
    const name = p.name.trim() || (i === 0 ? "나" : `참석자 ${i}`);
    const role = p.roleLabel.trim();
    return `${name}${role ? ` · ${role}` : ""}${i === 0 ? " (나)" : ""}`;
  };
  const ownerOptions = people.map((p, i) => ({ value: p.key, label: personLabel(p, i) }));

  const clearError = (id: string) => setErrors((e) => {
    if (!(id in e)) return e;
    const next = { ...e };
    delete next[id];
    return next;
  });

  function updatePerson(key: string, patch: Partial<PersonRow>) {
    if (key === "me") setMe((m) => ({ ...m, ...patch }));
    else setOthers((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  }

  function addPerson() {
    const key = newKey("p");
    setOthers((list) => [...list, { key, name: "", roleLabel: "" }]);
    focusLater(`${key}-name`);
  }

  function removePerson(index: number) {
    const removed = others[index];
    setOthers((list) => list.filter((_, i) => i !== index));
    // 지운 사람을 결정권자로 고른 안건은 "결정권자 없음"으로 돌린다.
    setAgenda((list) => list.map((a) => (a.ownerKey === removed.key ? { ...a, ownerKey: "" } : a)));
    const next = others[index + 1] ?? others[index - 1];
    focusLater(next ? `${next.key}-name` : "add-person");
  }

  function movePerson(index: number, delta: number) {
    const key = others[index].key;
    setOthers((list) => move(list, index, delta));
    const to = index + delta;
    const edge = delta < 0 ? to === 0 : to === others.length - 1;
    focusLater(`${key}-${edge ? (delta < 0 ? "down" : "up") : delta < 0 ? "up" : "down"}`);
  }

  function updateAgenda(key: string, patch: Partial<AgendaRow>) {
    setAgenda((list) => list.map((a) => (a.key === key ? { ...a, ...patch } : a)));
  }

  function addAgenda() {
    const key = newKey("a");
    setAgenda((list) => [...list, { key, question: "", context: "", ownerKey: "", reversibility: "unknown" }]);
    focusLater(`${key}-question`);
  }

  function removeAgenda(index: number) {
    setAgenda((list) => list.filter((_, i) => i !== index));
    const next = agenda[index + 1] ?? agenda[index - 1];
    focusLater(next ? `${next.key}-question` : "add-agenda");
  }

  function moveAgenda(index: number, delta: number) {
    const key = agenda[index].key;
    setAgenda((list) => move(list, index, delta));
    const to = index + delta;
    const edge = delta < 0 ? to === 0 : to === agenda.length - 1;
    focusLater(`${key}-${edge ? (delta < 0 ? "down" : "up") : delta < 0 ? "up" : "down"}`);
  }

  function validate(): Errors {
    const e: Errors = {};
    if (!title.trim()) e.title = "회의 제목을 적으세요.";
    if (when.trim() && !localInputToIso(when)) e.when = "날짜와 시각을 모두 고르세요.";
    if (!me.name.trim()) e["me-name"] = "내 이름을 적으세요.";
    if (!me.roleLabel.trim()) e["me-role"] = "내 역할을 적으세요.";
    others.forEach((p, i) => {
      const empty = !p.name.trim() && !p.roleLabel.trim();
      if (!p.name.trim()) e[`${p.key}-name`] = empty ? `참석자 ${i + 1}의 이름을 적거나 이 행을 지우세요.` : "이름을 적으세요.";
      if (!p.roleLabel.trim()) e[`${p.key}-role`] = "역할을 적으세요.";
    });
    agenda.forEach((a) => {
      if (!a.question.trim()) e[`${a.key}-question`] = "답할 질문을 적으세요.";
    });
    return e;
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    setServerError(null);
    const found = validate();
    setErrors(found);
    const order = ["title", "when", "me-name", "me-role", ...others.flatMap((p) => [`${p.key}-name`, `${p.key}-role`]), ...agenda.map((a) => `${a.key}-question`)];
    const first = order.find((id) => found[id]);
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }

    const indexOfKey = new Map(people.map((p, i) => [p.key, i]));
    const input: CreateMeetingInput = {
      title: title.trim(),
      scheduledAt: localInputToIso(when),
      goal: goal.trim() || null,
      nonGoals: nonGoals.trim() || null,
      successCriteria: success.trim() || null,
      organizer: { name: me.name.trim(), roleLabel: me.roleLabel.trim() },
      participants: others.map((p) => ({ name: p.name.trim(), roleLabel: p.roleLabel.trim() })),
      agenda: agenda.map((a) => ({
        question: a.question.trim(),
        context: a.context.trim() || null,
        ownerIndex: a.ownerKey ? indexOfKey.get(a.ownerKey) ?? null : null,
        reversibility: a.reversibility,
      })),
    };

    setPending(true);
    try {
      const created = await createMeeting(input);
      const token = created.organizerToken ?? created.participants.find((p) => p.isOrganizer)?.token ?? null;
      if (!token) throw new Error("여는 사람 링크를 받지 못했습니다.");
      saveLink({ token, meetingId: created.meetingId, title: input.title, roleLabel: input.organizer.roleLabel });
      // 링크는 이 응답에서 한 번만 온다. 개요의 링크 복사 표가 읽도록 이 탭에 둔다.
      saveIssuedLinks(created.meetingId, Object.fromEntries(created.participants.map((p) => [p.participantId, p.token])));
      router.push(`${meetingPath(token)}?tab=overview`);
    } catch (e) {
      if (isApiError(e) && e.code === "forbidden") {
        // 양식은 그대로 두고 위에 관리자 토큰 입력을 연다.
        setPending(false);
        onForbidden(e.message);
        return;
      }
      setServerError(e instanceof Error && !("code" in e) ? e.message : errorMessage(e));
      setPending(false);
    }
  }

  const errorCount = Object.keys(errors).length;

  return (
    <form className={styles.form} onSubmit={onSubmit} noValidate aria-describedby="new-required-note">
        <p id="new-required-note" className={styles.note}>
          <span aria-hidden="true">*</span> 표시는 꼭 적어야 합니다. 만들면 참석자마다 개인 링크가 생깁니다.
        </p>

        <Card as="section" aria-labelledby="sec-meeting" className={styles.section}>
          <h2 id="sec-meeting" className={styles.sectionTitle}>회의</h2>
          <div className={styles.grid2}>
            <TextField id="title" label="제목" required maxLength={200} value={title}
              onChange={(e) => { setTitle(e.target.value); clearError("title"); }} error={errors.title} />
            <TextField id="when" label="일시" type="datetime-local" optional value={when}
              onChange={(e) => { setWhen(e.target.value); clearError("when"); }} error={errors.when} hint="서울 시각" />
          </div>
        </Card>

        <Card as="section" aria-labelledby="sec-goal" className={styles.section}>
          <h2 id="sec-goal" className={styles.sectionTitle}>목적</h2>
          <p className={styles.sectionDesc}>모두 비워도 됩니다. 참석자는 입장을 낼 때 목적을 자기 말로 한 줄 적습니다.</p>
          <TextArea id="goal" label="목표" optional rows={2} maxLength={2000} value={goal} onChange={(e) => setGoal(e.target.value)}
            hint={goal.trim() ? undefined : <span className={styles.consequence}>목적이 없으면 참석자들이 이해한 목적의 차이가 첫 안건이 됩니다.</span>} />
          <div className={styles.grid2}>
            <TextArea id="non-goals" label="비목표" optional rows={2} maxLength={2000} value={nonGoals} onChange={(e) => setNonGoals(e.target.value)}
              hint={nonGoals.trim() ? undefined : "비우면 무엇을 다루지 않는지 정하지 않고 시작합니다."} />
            <TextArea id="success" label="성공 기준" optional rows={2} maxLength={2000} value={success} onChange={(e) => setSuccess(e.target.value)}
              hint={success.trim() ? undefined : "비우면 참석자마다 적는 \"내 역할에서의 성공 기준\"만으로 비교합니다."} />
          </div>
        </Card>

        <Card as="section" aria-labelledby="sec-people" className={styles.section}>
          <h2 id="sec-people" className={styles.sectionTitle}>참석자</h2>
          <p className={styles.sectionDesc}>역할 이름은 자유롭게 적습니다. 첫 행은 회의를 여는 나입니다.</p>
          <ol className={styles.rows}>
            <PersonFields row={me} index={0} label="나 (여는 사람)" errors={errors} clearError={clearError} onChange={(patch) => updatePerson("me", patch)} />
            {others.map((p, i) => (
              <PersonFields
                key={p.key}
                row={p}
                index={i + 1}
                label={`참석자 ${i + 1}`}
                errors={errors}
                clearError={clearError}
                onChange={(patch) => updatePerson(p.key, patch)}
                onUp={i > 0 ? () => movePerson(i, -1) : undefined}
                onDown={i < others.length - 1 ? () => movePerson(i, 1) : undefined}
                onRemove={() => removePerson(i)}
              />
            ))}
          </ol>
          <div>
            <Button id="add-person" icon={<Plus size={14} aria-hidden="true" />} onClick={addPerson} disabled={others.length >= MAX_OTHERS}>참석자 추가</Button>
            {others.length >= MAX_OTHERS ? <p className={styles.sectionDesc}>참석자는 {LIMITS.participants}명까지입니다.</p> : null}
          </div>
        </Card>

        <Card as="section" aria-labelledby="sec-agenda" className={styles.section}>
          <h2 id="sec-agenda" className={styles.sectionTitle}>안건</h2>
          <p className={styles.sectionDesc}>안건은 답할 질문으로 적습니다. 예: &ldquo;결제 응답이 10초 넘게 없으면 무엇을 보여 주나?&rdquo;</p>
          <ol className={styles.rows}>
            {agenda.map((a, i) => (
              <AgendaFields
                key={a.key}
                row={a}
                index={i}
                ownerOptions={ownerOptions}
                errors={errors}
                clearError={clearError}
                onChange={(patch) => updateAgenda(a.key, patch)}
                onUp={i > 0 ? () => moveAgenda(i, -1) : undefined}
                onDown={i < agenda.length - 1 ? () => moveAgenda(i, 1) : undefined}
                onRemove={agenda.length > 1 ? () => removeAgenda(i) : undefined}
              />
            ))}
          </ol>
          <div>
            <Button id="add-agenda" icon={<Plus size={14} aria-hidden="true" />} onClick={addAgenda} disabled={agenda.length >= LIMITS.agenda}>안건 추가</Button>
            {agenda.length >= LIMITS.agenda ? <p className={styles.sectionDesc}>안건은 {LIMITS.agenda}개까지입니다.</p> : null}
          </div>
        </Card>

        <div className={styles.submit}>
          {errorCount > 0 ? <Alert tone="error">고칠 곳이 {errorCount}군데 있습니다. 빨간 글자가 붙은 칸을 확인하세요.</Alert> : null}
          {serverError ? <Alert tone="error" title="회의를 만들지 못했습니다">{serverError}</Alert> : null}
          <div className={styles.submitRow}>
            <Button type="submit" variant="primary" loading={pending} loadingLabel="만드는 중…">회의 만들기</Button>
            <span className={styles.note}>만든 뒤 개요에서 참석자 링크를 복사해 보내세요.</span>
          </div>
        </div>
    </form>
  );
}

interface RowControls {
  onUp?: () => void;
  onDown?: () => void;
  onRemove?: () => void;
}

function RowButtons({ id, label, onUp, onDown, onRemove }: RowControls & { id: string; label: string }) {
  return (
    <div className={styles.rowButtons}>
      <Button id={`${id}-up`} variant="ghost" size="sm" onClick={onUp} disabled={!onUp} aria-label={`${label} 위로`} icon={<ArrowUp size={14} aria-hidden="true" />} />
      <Button id={`${id}-down`} variant="ghost" size="sm" onClick={onDown} disabled={!onDown} aria-label={`${label} 아래로`} icon={<ArrowDown size={14} aria-hidden="true" />} />
      <Button id={`${id}-remove`} variant="ghost" size="sm" onClick={onRemove} disabled={!onRemove} aria-label={`${label} 지우기`} icon={<Trash2 size={14} aria-hidden="true" />} />
    </div>
  );
}

function PersonFields({ row, index, label, errors, clearError, onChange, ...controls }: RowControls & {
  row: PersonRow; index: number; label: string; errors: Errors; clearError: (id: string) => void; onChange: (patch: Partial<PersonRow>) => void;
}) {
  const id = row.key;
  const isMe = index === 0;
  const nameId = isMe ? "me-name" : `${id}-name`;
  const roleId = isMe ? "me-role" : `${id}-role`;
  return (
    <li className={styles.row} aria-label={label}>
      <div className={styles.rowHead}>
        <span className={styles.rowLabel}>{label}</span>
        {isMe ? null : <RowButtons id={id} label={label} {...controls} />}
      </div>
      <div className={styles.grid2}>
        <TextField id={nameId} label="이름" required maxLength={60} value={row.name} autoComplete={isMe ? "name" : "off"}
          onChange={(e) => { onChange({ name: e.target.value }); clearError(nameId); }} error={errors[nameId]} />
        <TextField id={roleId} label="역할" required maxLength={40} value={row.roleLabel} autoComplete="off"
          onChange={(e) => { onChange({ roleLabel: e.target.value }); clearError(roleId); }} error={errors[roleId]} />
      </div>
      {row.roleLabel.trim() ? null : (
        <div className={styles.chips} role="group" aria-label={`${label} 역할 제안`}>
          {ROLE_SUGGESTIONS.map((r) => (
            <button key={r} type="button" className={styles.chip} onClick={() => { onChange({ roleLabel: r }); clearError(roleId); focusLater(roleId); }}>{r}</button>
          ))}
        </div>
      )}
    </li>
  );
}

function AgendaFields({ row, index, ownerOptions, errors, clearError, onChange, ...controls }: RowControls & {
  row: AgendaRow; index: number; ownerOptions: { value: string; label: string }[]; errors: Errors;
  clearError: (id: string) => void; onChange: (patch: Partial<AgendaRow>) => void;
}) {
  const id = row.key;
  const label = `안건 ${index + 1}`;
  const q = row.question.trim();
  return (
    <li className={styles.row} aria-label={label}>
      <div className={styles.rowHead}>
        <span className={styles.rowLabel}>{label}</span>
        <RowButtons id={id} label={label} {...controls} />
      </div>
      <TextField id={`${id}-question`} label="질문" required maxLength={500} value={row.question}
        onChange={(e) => { onChange({ question: e.target.value }); clearError(`${id}-question`); }}
        error={errors[`${id}-question`]}
        hint={q && !/[?？]$/.test(q) ? "물음표로 끝나는 질문으로 적으면 답이 갈리는 지점이 잘 보입니다." : undefined} />
      <TextArea id={`${id}-context`} label="배경" optional rows={2} maxLength={2000} value={row.context} onChange={(e) => onChange({ context: e.target.value })} />
      <div className={styles.grid2}>
        <Select id={`${id}-owner`} label="결정권자" value={row.ownerKey} options={ownerOptions} placeholder="결정권자 없음"
          onChange={(e) => onChange({ ownerKey: e.target.value })}
          hint={row.ownerKey ? undefined : <span className={styles.consequence}>결정권자가 없으면 &lsquo;누가 정하나&rsquo;가 안건이 됩니다.</span>} />
        <Select id={`${id}-rev`} label="되돌림 가능성" value={row.reversibility} options={REVERSIBILITY_OPTIONS}
          onChange={(e) => onChange({ reversibility: e.target.value as Reversibility })} />
      </div>
    </li>
  );
}
