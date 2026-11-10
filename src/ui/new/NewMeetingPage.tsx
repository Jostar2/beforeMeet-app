"use client";
// "/new" 새 회의. 명세: docs/spec/screens.md "/new". 관리자만 만든다(서버가 BM_ADMIN=1로 떠 있거나 관리자 토큰).
// 만들면 여는 사람 링크를 저장하고, 응답의 참석자별 토큰을 이 탭에 둔 뒤 개요로 간다(개요가 그 링크로 복사 표를 보인다).
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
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
import { Section } from "../kit/Card";
import { Collapsible } from "../kit/Collapsible";
import { Select, TextArea, TextField } from "../kit/Field";
import { Overflow, type OverflowItem } from "../kit/Overflow";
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
      <PageHeader title="새 회의" />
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
  const [collectionOpens, setCollectionOpens] = useState("");
  const [collectionCloses, setCollectionCloses] = useState("");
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

  // 행을 옮기면 같은 key의 행이 DOM을 유지해 ⋯ 버튼의 포커스가 그대로 남는다.
  function movePerson(index: number, delta: number) {
    setOthers((list) => move(list, index, delta));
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
    setAgenda((list) => move(list, index, delta));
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
      collectionOpensAt: localInputToIso(collectionOpens),
      collectionClosesAt: localInputToIso(collectionCloses),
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
        <span aria-hidden="true">*</span> 표시는 꼭 적어야 합니다.
      </p>

      <Section title="회의">
        <div className={styles.grid2}>
          <TextField id="title" label="제목" required maxLength={200} value={title}
            onChange={(e) => { setTitle(e.target.value); clearError("title"); }} error={errors.title} />
          <TextField id="when" label="일시 (서울 시각)" type="datetime-local" optional value={when}
            onChange={(e) => { setWhen(e.target.value); clearError("when"); }} error={errors.when} />
        </div>
        <Collapsible
          className={styles.fold}
          title="답변 수집 창"
          summary={[collectionOpens.trim() ? "시작 있음" : "", collectionCloses.trim() ? "마감 있음" : ""].filter(Boolean).join(" · ") || "선택"}
        >
          <div className={styles.grid2}>
            <TextField id="collection-opens" label="수집 시작 (서울 시각)" type="datetime-local" optional value={collectionOpens}
              onChange={(e) => { setCollectionOpens(e.target.value); clearError("collection-opens"); }}
              hint="비우면 즉시 열립니다." />
            <TextField id="collection-closes" label="수집 마감 (서울 시각)" type="datetime-local" optional value={collectionCloses}
              onChange={(e) => { setCollectionCloses(e.target.value); clearError("collection-closes"); }}
              hint="비우면 기한 없음. 마감이 지나면 답변을 고칠 수 없습니다." />
          </div>
        </Collapsible>
      </Section>

      <Section title="목적" className={styles.section} description="모두 비워도 됩니다. 참석자는 입장을 낼 때 목적을 자기 말로 한 줄 적습니다.">
        <TextArea id="goal" label="목표" optional rows={2} maxLength={2000} value={goal} onChange={(e) => setGoal(e.target.value)}
          hint={goal.trim() ? undefined : <span className={styles.consequence}>목적이 없으면 참석자들이 이해한 목적의 차이가 첫 안건이 됩니다.</span>} />
        <Collapsible
          className={styles.fold}
          title="비목표 · 성공 기준"
          summary={[nonGoals.trim() ? "비목표 있음" : "", success.trim() ? "성공 기준 있음" : ""].filter(Boolean).join(" · ") || "선택"}
          defaultOpen={Boolean(nonGoals || success)}
        >
          <TextArea id="non-goals" label="비목표" optional rows={2} maxLength={2000} value={nonGoals} onChange={(e) => setNonGoals(e.target.value)}
            hint={nonGoals.trim() ? undefined : "비우면 무엇을 다루지 않는지 정하지 않고 시작합니다."} />
          <TextArea id="success" label="성공 기준" optional rows={2} maxLength={2000} value={success} onChange={(e) => setSuccess(e.target.value)}
            hint={success.trim() ? undefined : "비우면 참석자마다 적는 \"내 역할에서의 성공 기준\"만으로 비교합니다."} />
        </Collapsible>
      </Section>

      <Section title="참석자" className={styles.section} description="첫 행은 회의를 여는 나입니다. 역할은 자유롭게 적고, 칸을 누르면 제안 목록이 나옵니다.">
        <datalist id="role-suggestions">{ROLE_SUGGESTIONS.map((r) => <option key={r} value={r} />)}</datalist>
        <div className={[styles.person, styles.personHead].join(" ")} aria-hidden="true">
          <span>이름 <span className={styles.req}>*</span></span>
          <span>역할 <span className={styles.req}>*</span></span>
          <span />
        </div>
        <ol className={[styles.rows, styles.people].join(" ")}>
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
        <div className={styles.adder}>
          <Button id="add-person" size="sm" icon={<Plus size={14} aria-hidden="true" />} onClick={addPerson} disabled={others.length >= MAX_OTHERS}>참석자 추가</Button>
          {others.length >= MAX_OTHERS ? <span className={styles.note}>참석자는 {LIMITS.participants}명까지입니다.</span> : null}
        </div>
      </Section>

      <Section title="안건" className={styles.section} description={<>답할 질문으로 적습니다. 예: &ldquo;결제 응답이 10초 넘게 없으면 무엇을 보여 주나?&rdquo;</>}>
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
        <div className={styles.adder}>
          <Button id="add-agenda" size="sm" icon={<Plus size={14} aria-hidden="true" />} onClick={addAgenda} disabled={agenda.length >= LIMITS.agenda}>안건 추가</Button>
          {agenda.length >= LIMITS.agenda ? <span className={styles.note}>안건은 {LIMITS.agenda}개까지입니다.</span> : null}
        </div>
      </Section>

      <div className={styles.submit}>
        {errorCount > 0 ? <Alert tone="error">고칠 곳이 {errorCount}군데 있습니다. 빨간 글자가 붙은 칸을 확인하세요.</Alert> : null}
        {serverError ? <Alert tone="error" title="회의를 만들지 못했습니다">{serverError}</Alert> : null}
        <div className={styles.submitRow}>
          <Button type="submit" variant="primary" loading={pending} loadingLabel="만드는 중…">회의 만들기</Button>
          <span className={styles.note}>만들면 참석자마다 개인 링크가 생깁니다. 개요에서 복사해 보내세요.</span>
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

/** 행 조작(위로·아래로·지우기)은 ⋯ 메뉴 하나에(ui-rules 6절). */
function rowMenu({ onUp, onDown, onRemove }: RowControls): OverflowItem[] {
  return [
    { label: "위로", onSelect: () => onUp?.(), disabled: !onUp },
    { label: "아래로", onSelect: () => onDown?.(), disabled: !onDown },
    { label: "지우기", tone: "danger", onSelect: () => onRemove?.(), disabled: !onRemove },
  ];
}

function PersonFields({ row, index, label, errors, clearError, onChange, ...controls }: RowControls & {
  row: PersonRow; index: number; label: string; errors: Errors; clearError: (id: string) => void; onChange: (patch: Partial<PersonRow>) => void;
}) {
  const id = row.key;
  const isMe = index === 0;
  const nameId = isMe ? "me-name" : `${id}-name`;
  const roleId = isMe ? "me-role" : `${id}-role`;
  return (
    <li className={[styles.row, styles.person].join(" ")} aria-label={label}>
      <TextField id={nameId} label={isMe ? "내 이름" : "이름"} className={styles.bare} required maxLength={60} value={row.name} autoComplete={isMe ? "name" : "off"}
        onChange={(e) => { onChange({ name: e.target.value }); clearError(nameId); }} error={errors[nameId]} />
      <TextField id={roleId} label={isMe ? "내 역할" : "역할"} className={styles.bare} required maxLength={40} value={row.roleLabel} autoComplete="off" list="role-suggestions"
        onChange={(e) => { onChange({ roleLabel: e.target.value }); clearError(roleId); }} error={errors[roleId]} />
      <span className={styles.personMenu}>
        {isMe ? <span className={styles.meTag}>나</span> : <Overflow label={`${label} 동작`} items={rowMenu(controls)} size="md" />}
      </span>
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
        <span className={styles.rowLabel} aria-hidden="true">{label}</span>
        <Overflow label={`${label} 동작`} items={rowMenu(controls)} />
      </div>
      <TextField id={`${id}-question`} label="질문" required maxLength={500} value={row.question}
        onChange={(e) => { onChange({ question: e.target.value }); clearError(`${id}-question`); }}
        error={errors[`${id}-question`]}
        hint={q && !/[?？]$/.test(q) ? "물음표로 끝나는 질문으로 적으면 답이 갈리는 지점이 잘 보입니다." : undefined} />
      <div className={styles.grid2}>
        <Select id={`${id}-owner`} label="결정권자" value={row.ownerKey} options={ownerOptions} placeholder="결정권자 없음"
          onChange={(e) => onChange({ ownerKey: e.target.value })}
          hint={row.ownerKey ? undefined : <span className={styles.consequence}>결정권자가 없으면 &lsquo;누가 정하나&rsquo;가 안건이 됩니다.</span>} />
        <Select id={`${id}-rev`} label="되돌림 가능성" value={row.reversibility} options={REVERSIBILITY_OPTIONS}
          onChange={(e) => onChange({ reversibility: e.target.value as Reversibility })} />
      </div>
      <Collapsible title="배경" summary={row.context.trim() ? "적음" : "선택"} defaultOpen={Boolean(row.context)}>
        <TextArea id={`${id}-context`} label="배경" optional rows={2} maxLength={2000} value={row.context} onChange={(e) => onChange({ context: e.target.value })} />
      </Collapsible>
    </li>
  );
}
