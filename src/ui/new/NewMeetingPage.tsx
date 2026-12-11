"use client";
// "/new" 새 회의. 명세: docs/spec/screens.md "/new". 관리자만 만든다(서버가 BM_ADMIN=1로 떠 있거나 관리자 토큰).
// 만들면 여는 사람 링크를 저장하고, 응답의 참석자별 토큰을 이 탭에 둔 뒤 개요로 간다(개요가 그 링크로 복사 표를 보인다).
import Image from "next/image";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Circle, CircleAlert, Link2, Plus } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { LIMITS, type CreateMeetingInput } from "@/domain/commands";
import type { Reversibility } from "@/domain/types";
import type { MeetingDraft } from "@/domain/meeting-draft";
import { createMeeting, errorMessage, getSettings, isApiError } from "../api";
import { AdminTokenForm } from "../admin/AdminToken";
import { localInputToIso, meetingPath } from "../format";
import { REVERSIBILITY_LABEL } from "../labels";
import { useAllRoleSuggestions } from "../roles-catalog";
import { AppShell } from "../kit/AppShell";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Section } from "../kit/Card";
import { Collapsible } from "../kit/Collapsible";
import { ComboBoxControl } from "../kit/ComboBoxControl";
import { Dialog } from "../kit/Dialog";
import { DateTimeField } from "../kit/DateTimeField";
import { FailureNote } from "../kit/FailureNote";
import { Select, TextArea, TextField } from "../kit/Field";
import fieldStyles from "../kit/Field.module.css";
import { Overflow, type OverflowItem } from "../kit/Overflow";
import { PageHeader } from "../kit/PageHeader";
import { RoleCategoryBar } from "../kit/RoleCategoryBar";
import { saveIssuedLinks, saveLink } from "../store";
import { MEETING_TEAM_TEMPLATES, type MeetingTeamTemplate } from "../universal-presets";
import { MeetingDraftPanel } from "./MeetingDraftPanel";
import styles from "./NewMeeting.module.css";

interface PersonRow { key: string; name: string; roleLabel: string }
interface AgendaRow { key: string; question: string; context: string; ownerKey: string; reversibility: Reversibility }
type Errors = Record<string, string>;

const REVERSIBILITY_OPTIONS = (["one-way", "two-way", "unknown"] as const).map((v) => ({ value: v, label: REVERSIBILITY_LABEL[v] }));
const MAX_OTHERS = LIMITS.participants - 1;
const NEW_MEETING_DRAFT_KEY = "beforemeet.newMeetingDraft.v1";
const BACK_DESTINATION = "__back__";

interface StoredNewMeetingDraft {
  v: 1;
  title: string;
  when: string;
  collectionOpens: string;
  collectionCloses: string;
  githubRepo?: string;
  githubBaseBranch?: string;
  githubDocsPath?: string;
  goal: string;
  nonGoals: string;
  success: string;
  me: PersonRow;
  others: PersonRow[];
  agenda: AgendaRow[];
  nextSeq: number;
}

function readNewMeetingDraft(): StoredNewMeetingDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(NEW_MEETING_DRAFT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const o = parsed as Record<string, unknown>;
    if (o.v !== 1 || typeof o.title !== "string" || typeof o.when !== "string") return null;
    if (typeof o.collectionOpens !== "string" || typeof o.collectionCloses !== "string") return null;
    if (typeof o.goal !== "string" || typeof o.nonGoals !== "string" || typeof o.success !== "string") return null;
    const isPerson = (p: unknown): p is PersonRow =>
      typeof p === "object" && p !== null && typeof (p as PersonRow).key === "string"
      && typeof (p as PersonRow).name === "string" && typeof (p as PersonRow).roleLabel === "string";
    const isRev = (r: unknown): r is Reversibility => r === "one-way" || r === "two-way" || r === "unknown";
    const isAgenda = (a: unknown): a is AgendaRow =>
      typeof a === "object" && a !== null && typeof (a as AgendaRow).key === "string"
      && typeof (a as AgendaRow).question === "string" && typeof (a as AgendaRow).context === "string"
      && typeof (a as AgendaRow).ownerKey === "string" && isRev((a as AgendaRow).reversibility);
    if (!isPerson(o.me) || !Array.isArray(o.others) || !o.others.every(isPerson)) return null;
    if (!Array.isArray(o.agenda) || !o.agenda.every(isAgenda) || o.agenda.length === 0) return null;
    return {
      v: 1,
      title: o.title,
      when: o.when,
      collectionOpens: o.collectionOpens,
      collectionCloses: o.collectionCloses,
      githubRepo: typeof o.githubRepo === "string" ? o.githubRepo : "",
      githubBaseBranch: typeof o.githubBaseBranch === "string" ? o.githubBaseBranch : "main",
      githubDocsPath: typeof o.githubDocsPath === "string" ? o.githubDocsPath : "docs/decisions",
      goal: o.goal,
      nonGoals: o.nonGoals,
      success: o.success,
      me: o.me,
      others: o.others.slice(0, MAX_OTHERS),
      agenda: o.agenda.slice(0, LIMITS.agenda),
      nextSeq: typeof o.nextSeq === "number" && Number.isFinite(o.nextSeq) ? Math.max(1, o.nextSeq) : 20,
    };
  } catch {
    return null;
  }
}

function writeNewMeetingDraft(draft: StoredNewMeetingDraft): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(NEW_MEETING_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // sessionStorage 용량 초과·접근 제한 시 현재 화면 상태만 유지한다.
  }
}

function clearNewMeetingDraft(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(NEW_MEETING_DRAFT_KEY);
  } catch {
    // 무시
  }
}

/** 행을 한 칸 옮긴다. */
function move<T>(list: T[], index: number, delta: number): T[] {
  const to = index + delta;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** 다음 렌더 뒤 id로 포커스(행 추가·삭제·이동 뒤 키보드 위치를 잃지 않게). */
function focusLater(id: string, scroll = false) {
  const origin = document.activeElement;
  requestAnimationFrame(() => {
    // 추가/삭제 후 입력을 안내하되, 이미 다른 칸으로 옮긴 사용자의 포커스는 유지한다.
    if (document.activeElement === origin || document.activeElement === document.body) {
      const target = document.getElementById(id);
      target?.focus();
      if (scroll) target?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  });
}

/** formKept: 만들기를 눌렀는데 거부되어 토큰을 묻는 중. 입력한 내용은 그대로 둔다. */
type Access = { state: "checking" } | { state: "admin" } | { state: "need-token"; reason: string; formKept: boolean } | { state: "error"; message: string };

const NOT_ADMIN = "새 회의를 만들려면 관리자 권한이 필요합니다. 전달받은 관리자 토큰을 입력해 주세요.";

export function NewMeetingPage({ testMode }: { testMode?: boolean } = {}) {
  const router = useRouter();
  const [access, setAccess] = useState<Access>({ state: "checking" });
  const [retry, setRetry] = useState(0);
  const [hasChanges, setHasChanges] = useState(false);
  const [destination, setDestination] = useState<string | null>(null);
  const hasChangesRef = useRef(false);
  const guardActiveRef = useRef(false);
  const leavingRef = useRef(false);

  const updateHasChanges = useCallback((dirty: boolean) => {
    hasChangesRef.current = dirty;
    setHasChanges(dirty);
  }, []);

  const allowProgrammaticLeave = useCallback(() => {
    leavingRef.current = true;
    hasChangesRef.current = false;
    setHasChanges(false);
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    getSettings(ac.signal).then(
      (s) => setAccess(s.admin ? { state: "admin" } : { state: "need-token", reason: NOT_ADMIN, formKept: false }),
      (e) => { if (!ac.signal.aborted) setAccess({ state: "error", message: errorMessage(e) }); },
    );
    return () => ac.abort();
  }, [retry]);

  useEffect(() => {
    if (!hasChanges) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasChanges]);

  useEffect(() => {
    if (!hasChanges || guardActiveRef.current || leavingRef.current) return;
    const baseState = typeof window.history.state === "object" && window.history.state !== null ? window.history.state : {};
    window.history.pushState({ ...baseState, bmNewGuard: true }, "", window.location.href);
    guardActiveRef.current = true;
  }, [hasChanges]);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      if (!hasChangesRef.current || leavingRef.current) {
        guardActiveRef.current = false;
        return;
      }
      event.stopImmediatePropagation();
      const baseState = typeof window.history.state === "object" && window.history.state !== null ? window.history.state : {};
      window.history.pushState({ ...baseState, bmNewGuard: true }, "", window.location.href);
      guardActiveRef.current = true;
      setDestination(BACK_DESTINATION);
    };
    window.addEventListener("popstate", onPopState, true);
    return () => window.removeEventListener("popstate", onPopState, true);
  }, []);

  function onNavigate(href: string, event: { preventDefault: () => void }) {
    if (!hasChangesRef.current) return;
    // 같은 작성 화면의 링크로 상태를 새로 시작하지 않는다.
    event.preventDefault();
    if (href !== "/new") setDestination(href);
  }

  return (
    <AppShell testMode={testMode} onNavigate={onNavigate}>
      <div className={styles.band}>
        <div className={styles.bandInner}>
          <Link href="/" className={styles.back} onNavigate={(event) => onNavigate("/", event)}><ArrowLeft size={15} aria-hidden="true" />내 회의</Link>
          <div className={[styles.craftCard, styles.heroCard].join(" ")}>
            <span className={styles.heroBadge} aria-hidden="true">
              <Image src="/images/3d/document.webp" alt="" width={46} height={46} unoptimized />
            </span>
            <PageHeader title="새 회의" divider={false} className={styles.heroHeader}
              meta={<p className={styles.intro}>AI 대화·작업물이나 메모로 안건 초안을 열고 사람 정렬을 시작하세요. 생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다.</p>} />
          </div>
          {access.state === "checking" ? <p className={styles.note} role="status">권한 확인 중…</p> : null}
          {access.state === "error" ? (
            <FailureNote
              title="권한을 확인하지 못했습니다"
              cause={access.message}
              retryable
              retryLabel="다시 확인"
              onRetry={() => { setAccess({ state: "checking" }); setRetry(n => n + 1); }}
            />
          ) : null}
          {access.state === "need-token" ? (
            <AdminTokenForm title="관리자 토큰이 필요합니다" reason={access.reason} autoFocus={access.formKept} onAdmin={() => setAccess({ state: "admin" })} />
          ) : null}
          {access.state === "admin" || (access.state === "need-token" && access.formKept) ? (
            <NewMeetingForm onDirtyChange={updateHasChanges} onBeforeCreated={allowProgrammaticLeave} onForbidden={(message) => setAccess({ state: "need-token", reason: `${message} 입력한 내용은 그대로 있습니다. 토큰을 확인한 뒤 회의 만들기를 다시 누르세요.`, formKept: true })} />
          ) : null}
        </div>
      </div>
      <Dialog open={destination !== null} title="작성 중인 내용을 버리고 이동할까요?"
        description="아직 회의를 만들지 않았습니다. 이동하면 입력한 내용과 자료, AI 초안이 사라집니다."
        tone="danger" cancelLabel="계속 작성" confirmLabel="내용 버리고 이동"
        onCancel={() => setDestination(null)} onConfirm={() => {
          if (!destination) return;
          const target = destination;
          clearNewMeetingDraft();
          allowProgrammaticLeave();
          setDestination(null);
          if (target === BACK_DESTINATION) {
            const steps = guardActiveRef.current ? -2 : -1;
            guardActiveRef.current = false;
            if (window.history.length > Math.abs(steps)) window.history.go(steps);
            else router.push("/");
          } else {
            guardActiveRef.current = false;
            router.push(target);
          }
        }} />
    </AppShell>
  );
}

function NewMeetingForm({ onForbidden, onDirtyChange, onBeforeCreated }: { onForbidden: (message: string) => void; onDirtyChange: (dirty: boolean) => void; onBeforeCreated: () => void }) {
  const router = useRouter();
  const [initialDraft] = useState(() => readNewMeetingDraft());
  const seq = useRef(Math.max(1, initialDraft?.nextSeq ?? 1));
  const submittingRef = useRef(false);
  const newKey = (p: string) => `${p}${seq.current++}`;

  const [title, setTitle] = useState(() => initialDraft?.title ?? "");
  const [when, setWhen] = useState(() => initialDraft?.when ?? "");
  const [collectionOpens, setCollectionOpens] = useState(() => initialDraft?.collectionOpens ?? "");
  const [collectionCloses, setCollectionCloses] = useState(() => initialDraft?.collectionCloses ?? "");
  const [collectionWindowOpen, setCollectionWindowOpen] = useState(() => Boolean(initialDraft?.collectionOpens || initialDraft?.collectionCloses));
  const [githubOpen, setGithubOpen] = useState(() => Boolean(initialDraft?.githubRepo));
  const [githubRepo, setGithubRepo] = useState(() => initialDraft?.githubRepo ?? "");
  const [githubBaseBranch, setGithubBaseBranch] = useState(() => initialDraft?.githubBaseBranch ?? "main");
  const [githubDocsPath, setGithubDocsPath] = useState(() => initialDraft?.githubDocsPath ?? "docs/decisions");
  // 목표·비목표·성공 기준 접힘(제어): AI 초안을 적용해 값이 채워지면 펼친다(#50 검토 중간 3, 처음 한 번만 보는 defaultOpen이 아니라).
  const [goalsOpen, setGoalsOpen] = useState(() => Boolean(initialDraft?.goal || initialDraft?.nonGoals || initialDraft?.success));
  const [goal, setGoal] = useState(() => initialDraft?.goal ?? "");
  const [nonGoals, setNonGoals] = useState(() => initialDraft?.nonGoals ?? "");
  const [success, setSuccess] = useState(() => initialDraft?.success ?? "");
  const [me, setMe] = useState<PersonRow>(() => initialDraft?.me ?? { key: "me", name: "", roleLabel: "" });
  const [others, setOthers] = useState<PersonRow[]>(() => initialDraft?.others ?? [{ key: "p0", name: "", roleLabel: "" }]);
  const [agenda, setAgenda] = useState<AgendaRow[]>(() => initialDraft?.agenda ?? [{ key: "a0", question: "", context: "", ownerKey: "", reversibility: "unknown" }]);
  const roleSuggestions = useAllRoleSuggestions();
  const [focusedRoleTarget, setFocusedRoleTarget] = useState<"me" | number | null>(null);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const presetBaseId = useId();
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftApplied, setDraftApplied] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [sourceDirty, setSourceDirty] = useState(false);
  const manualDirty = [title, when, collectionOpens, collectionCloses, githubRepo, goal, nonGoals, success, me.name, me.roleLabel].some(Boolean)
    || others.length !== 1 || others.some(p => p.name || p.roleLabel)
    || agenda.length !== 1 || agenda.some(a => a.question || a.context || a.ownerKey || a.reversibility !== "unknown");
  useEffect(() => { onDirtyChange(manualDirty || sourceDirty || pending); }, [manualDirty, sourceDirty, pending, onDirtyChange]);

  useEffect(() => {
    if (!manualDirty) {
      clearNewMeetingDraft();
      return;
    }
    writeNewMeetingDraft({
      v: 1,
      title,
      when,
      collectionOpens,
      collectionCloses,
      githubRepo,
      githubBaseBranch,
      githubDocsPath,
      goal,
      nonGoals,
      success,
      me,
      others,
      agenda,
      nextSeq: seq.current,
    });
  }, [manualDirty, title, when, collectionOpens, collectionCloses, githubRepo, githubBaseBranch, githubDocsPath, goal, nonGoals, success, me, others, agenda]);

  function openForm() {
    setEditing(true);
    focusLater("title", true);
  }

  function applyDraft(draft: MeetingDraft): boolean {
    // AI 결과는 별도 후보로 두다가 사람이 적용할 때만 빈칸을 채운다. 기존 입력·사람·권한은 보존한다.
    const existing = agenda.filter(a => a.question.trim() || a.context.trim() || a.ownerKey || a.reversibility !== "unknown");
    const questions = new Set(existing.map(a => a.question.trim()));
    const additions = draft.agenda.filter(a => !questions.has(a.question.trim()));
    if (existing.length + additions.length > LIMITS.agenda) {
      setApplyError(`안건은 ${LIMITS.agenda}개까지입니다. 기존 안건을 정리한 뒤 초안을 추가하세요.`);
      return false;
    }
    setTitle(value => value.trim() ? value : draft.title);
    setGoal(value => value.trim() ? value : draft.goal ?? "");
    setNonGoals(value => value.trim() ? value : draft.nonGoals ?? "");
    setSuccess(value => value.trim() ? value : draft.successCriteria ?? "");
    setAgenda([...existing, ...additions.map(a => ({ key: newKey("a"), question: a.question, context: a.context ?? "", ownerKey: "", reversibility: "unknown" as const }))]);
    if (draft.goal || draft.nonGoals || draft.successCriteria) setGoalsOpen(true);
    setErrors({}); setApplyError(null); setDraftApplied(true); openForm();
    return true;
  }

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
    setFocusedRoleTarget((prev) => (typeof prev === "number" ? (prev === index ? null : prev > index ? prev - 1 : prev) : prev));
    // 지운 사람을 결정권자로 고른 안건은 "결정권자 없음"으로 돌린다.
    setAgenda((list) => list.map((a) => (a.ownerKey === removed.key ? { ...a, ownerKey: "" } : a)));
    const next = others[index + 1] ?? others[index - 1];
    focusLater(next ? `${next.key}-name` : "add-person");
  }

  function applyPickedRole(pickedRole: string) {
    if (focusedRoleTarget === "me") {
      updatePerson("me", { roleLabel: pickedRole });
      clearError("me-role");
      return;
    }
    if (typeof focusedRoleTarget === "number" && others[focusedRoleTarget]) {
      const target = others[focusedRoleTarget];
      updatePerson(target.key, { roleLabel: pickedRole });
      clearError(`${target.key}-role`);
      return;
    }
    if (!me.roleLabel.trim()) {
      updatePerson("me", { roleLabel: pickedRole });
      clearError("me-role");
      return;
    }
    const emptyIndex = others.findIndex((p) => !p.roleLabel.trim());
    if (emptyIndex >= 0) {
      const target = others[emptyIndex];
      updatePerson(target.key, { roleLabel: pickedRole });
      clearError(`${target.key}-role`);
      return;
    }
    if (others.length < MAX_OTHERS) {
      const key = newKey("p");
      setOthers((list) => [...list, { key, name: "", roleLabel: pickedRole }]);
    }
  }

  function applyTeamPreset(preset: MeetingTeamTemplate) {
    setActivePreset(preset.id);
    setMe((m) => ({ ...m, roleLabel: preset.organizerRole }));
    clearError("me-role");
    setOthers((prev) => {
      const next: PersonRow[] = preset.participantRoles.map((roleLabel, idx) => ({
        key: prev[idx]?.key ?? newKey("p"),
        name: prev[idx]?.name ?? "",
        roleLabel,
      }));
      const extras = prev.slice(preset.participantRoles.length).filter((p) => p.name.trim() || p.roleLabel.trim());
      return [...next, ...extras].slice(0, MAX_OTHERS);
    });
    setErrors((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next)) {
        if (key.endsWith("-role")) delete next[key];
      }
      return next;
    });
  }

  function onPresetKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = -1;
    if (event.key === "ArrowRight") next = (index + 1) % MEETING_TEAM_TEMPLATES.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + MEETING_TEAM_TEMPLATES.length) % MEETING_TEAM_TEMPLATES.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = MEETING_TEAM_TEMPLATES.length - 1;
    if (next < 0) return;
    event.preventDefault();
    const target = MEETING_TEAM_TEMPLATES[next];
    applyTeamPreset(target);
    document.getElementById(`${presetBaseId}-${target.id}`)?.focus();
  }

  const selectedRole = focusedRoleTarget === "me"
    ? me.roleLabel
    : typeof focusedRoleTarget === "number"
      ? (others[focusedRoleTarget]?.roleLabel ?? "")
      : (!me.roleLabel.trim() ? me.roleLabel : (others.find((p) => !p.roleLabel.trim())?.roleLabel ?? ""));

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
    if (collectionOpens.trim() && !localInputToIso(collectionOpens)) e["collection-opens"] = "실제 날짜와 시각을 입력하세요.";
    if (collectionCloses.trim() && !localInputToIso(collectionCloses)) e["collection-closes"] = "실제 날짜와 시각을 입력하세요.";
    if (localInputToIso(collectionOpens) && localInputToIso(collectionCloses) && collectionCloses.trim() <= collectionOpens.trim()) e["collection-closes"] = "수집 마감은 시작보다 뒤여야 합니다.";
    const trimmedRepo = githubRepo.trim();
    if (trimmedRepo) {
      const validDirect = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(trimmedRepo.replace(/\.git$/i, "")) && !trimmedRepo.includes("..");
      const validUrl = /^https:\/\/(www\.)?github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\.git)?\/?$/i.test(trimmedRepo) && !trimmedRepo.includes("..");
      if (!validDirect && !validUrl) e["github-repo"] = "owner/repo 또는 https://github.com/owner/repo 형식으로 입력하세요.";
      const branch = githubBaseBranch.trim();
      if (branch && (branch.includes("..") || branch.includes("\\") || /\s/.test(branch) || branch.startsWith("/") || branch.endsWith("/"))) {
        e["github-base-branch"] = "기본 브랜치 이름이 올바르지 않습니다.";
      }
      const docsPath = githubDocsPath.trim();
      if (docsPath && (docsPath.includes("..") || docsPath.includes("\\") || docsPath.startsWith("/"))) {
        e["github-docs-path"] = "문서 저장 폴더에 '..' 또는 선행 '/'를 쓸 수 없습니다.";
      }
    }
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

  async function submitMeeting() {
    if (submittingRef.current || pending) return;
    setServerError(null);
    const found = validate();
    setErrors(found);
    if (found["collection-opens"] || found["collection-closes"]) setCollectionWindowOpen(true);
    if (found["github-repo"] || found["github-base-branch"] || found["github-docs-path"]) setGithubOpen(true);
    const order = ["title", "when", "collection-opens", "collection-closes", "github-repo", "github-base-branch", "github-docs-path", "me-name", "me-role", ...others.flatMap((p) => [`${p.key}-name`, `${p.key}-role`]), ...agenda.map((a) => `${a.key}-question`)];
    const first = order.find((id) => found[id]);
    if (first) {
      focusLater(first);
      return;
    }

    const indexOfKey = new Map(people.map((p, i) => [p.key, i]));
    const trimmedRepo = githubRepo.trim();
    const input: CreateMeetingInput = {
      title: title.trim(),
      scheduledAt: localInputToIso(when),
      collectionOpensAt: localInputToIso(collectionOpens),
      collectionClosesAt: localInputToIso(collectionCloses),
      githubRepo: trimmedRepo || null,
      githubBaseBranch: trimmedRepo ? (githubBaseBranch.trim() || "main") : null,
      githubDocsPath: trimmedRepo ? (githubDocsPath.trim() || "docs/decisions") : null,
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

    submittingRef.current = true;
    setPending(true);
    try {
      const created = await createMeeting(input);
      const token = created.organizerToken ?? created.participants.find((p) => p.isOrganizer)?.token ?? null;
      if (!token) throw new Error("여는 사람 링크를 받지 못했습니다.");
      saveLink({ token, meetingId: created.meetingId, title: input.title, roleLabel: input.organizer.roleLabel });
      // 링크는 이 응답에서 한 번만 온다. 개요의 링크 복사 표가 읽도록 이 탭에 둔다.
      saveIssuedLinks(created.meetingId, Object.fromEntries(created.participants.map((p) => [p.participantId, p.token])));
      clearNewMeetingDraft();
      onBeforeCreated();
      router.push(`${meetingPath(token)}?tab=overview`);
    } catch (e) {
      submittingRef.current = false;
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

  function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    void submitMeeting();
  }

  const errorCount = Object.keys(errors).length;

  return (<>
    <MeetingDraftPanel
      editing={editing}
      onApply={applyDraft}
      onManual={openForm}
      onForbidden={onForbidden}
      onDirtyChange={setSourceDirty}
      onGithubSourceChange={(info) => {
        setGithubRepo(info.repo);
        if (info.branch) setGithubBaseBranch(info.branch);
        setGithubOpen(true);
        clearError("github-repo");
      }}
    />
    {applyError ? <Alert tone="error">{applyError}</Alert> : null}
    {editing ? (
    <form className={styles.form} onSubmit={onSubmit} noValidate aria-describedby="new-required-note">
      <div className={styles.mainFields}>
      <Section title={<span className={styles.sectionTitle}><span className={styles.sectionNumber} aria-hidden="true">01</span>어떤 회의인가요?</span>} className={styles.section}>
        <p id="new-required-note" className={styles.requiredNote}>
          {draftApplied ? "자료에서 만든 초안입니다. 제목·목표·안건은 참석자에게 보이므로 내용을 확인해 주세요. " : null}
          <span className={styles.req} aria-hidden="true">*</span> 표시는 필수입니다. 선택 항목은 나중에 정해도 됩니다.
        </p>
        <div className={styles.grid2}>
          <TextField id="title" label="제목" required maxLength={200} value={title}
            onChange={(e) => { setTitle(e.target.value); clearError("title"); }} error={errors.title} placeholder="예: 하반기 운영 기준 및 부서별 역할 조율" />
          <DateTimeField id="when" label="일시 (서울 시각)" optional value={when}
            onValueChange={(nextValue) => { setWhen(nextValue); clearError("when"); }} error={errors.when} />
        </div>
        <Collapsible
          className={styles.fold}
          title="답변 수집 창"
          open={collectionWindowOpen} onOpenChange={setCollectionWindowOpen}
          summary={[collectionOpens.trim() ? "시작 있음" : "", collectionCloses.trim() ? "마감 있음" : ""].filter(Boolean).join(" · ") || "선택"}
        >
          <div className={styles.grid2}>
            <DateTimeField id="collection-opens" label="수집 시작 (서울 시각)" optional value={collectionOpens}
              onValueChange={(nextValue) => { setCollectionOpens(nextValue); clearError("collection-opens"); }}
              error={errors["collection-opens"]} hint="비우면 즉시 열립니다." />
            <DateTimeField id="collection-closes" label="수집 마감 (서울 시각)" optional value={collectionCloses}
              onValueChange={(nextValue) => { setCollectionCloses(nextValue); clearError("collection-closes"); }}
              error={errors["collection-closes"]} hint="비우면 기한 없음. 마감이 지나면 답변을 고칠 수 없습니다." />
          </div>
        </Collapsible>
        <Collapsible
          className={styles.fold}
          title="GitHub 저장소 연결"
          open={githubOpen}
          onOpenChange={setGithubOpen}
          summary={githubRepo.trim() ? `${githubRepo.trim()} · ${githubBaseBranch.trim() || "main"}` : "선택 · 결정 노트 PR 생성"}
        >
          <TextField
            id="github-repo"
            label="GitHub 저장소"
            optional
            maxLength={200}
            value={githubRepo}
            onChange={(e) => { setGithubRepo(e.target.value); clearError("github-repo"); }}
            error={errors["github-repo"]}
            placeholder="예: owner/repo 또는 https://github.com/owner/repo"
            hint="연결하면 입장에서 저장소 폴더를 불러오고, 승인된 결정 노트로 PR을 바로 열 수 있습니다."
            autoComplete="off"
            spellCheck={false}
          />
          <div className={styles.grid2}>
            <TextField
              id="github-base-branch"
              label="기본 브랜치"
              optional
              maxLength={100}
              value={githubBaseBranch}
              onChange={(e) => { setGithubBaseBranch(e.target.value); clearError("github-base-branch"); }}
              error={errors["github-base-branch"]}
              placeholder="main"
              autoComplete="off"
              spellCheck={false}
            />
            <TextField
              id="github-docs-path"
              label="결정 노트 저장 폴더"
              optional
              maxLength={200}
              value={githubDocsPath}
              onChange={(e) => { setGithubDocsPath(e.target.value); clearError("github-docs-path"); }}
              error={errors["github-docs-path"]}
              placeholder="docs/decisions"
              hint="승인된 결정 노트가 PR로 저장될 경로입니다."
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </Collapsible>
      </Section>

      {/* 목표·비목표·성공 기준은 선택이라 한 접힘 줄로(E4 6차 덜어내기: 먼저 보이는 입력은 제목·안건·참석자). 값이 있으면 펼쳐 둔다.
          목적이 비었을 때의 결과("참석자들이 이해한 목적의 차이가 첫 안건이 됩니다")는 접힘 요약에 둔다(접혀 있어도 보인다). */}
      <div className={styles.craftCard}>
      <Collapsible
        className={styles.goalsFold}
        title="목표 · 비목표 · 성공 기준"
        summary={[goal.trim() ? "목표 있음" : "선택 · 목적이 없으면 참석자들이 이해한 목적의 차이가 첫 안건이 됩니다", nonGoals.trim() ? "비목표 있음" : "", success.trim() ? "성공 기준 있음" : ""].filter(Boolean).join(" · ")}
        open={goalsOpen} onOpenChange={setGoalsOpen}
      >
        <TextArea id="goal" label="목표" optional rows={2} maxLength={2000} value={goal} onChange={(e) => setGoal(e.target.value)}
          placeholder="예: 각 부서·역할의 제약을 미리 확인하고 실행 기준을 하나로 맞춘다." />
        <TextArea id="non-goals" label="비목표" optional rows={2} maxLength={2000} value={nonGoals} onChange={(e) => setNonGoals(e.target.value)}
          placeholder="예: 내년 예산 총액 재조정은 이번 회의에서 다루지 않는다." />
        <TextArea id="success" label="성공 기준" optional rows={2} maxLength={2000} value={success} onChange={(e) => setSuccess(e.target.value)}
          placeholder="예: 시행 시기와 부서별 담당 기준이 한 장으로 합의된다." />
      </Collapsible>
      </div>


      <Section title={<span className={styles.sectionTitle}><span className={styles.sectionNumber} aria-hidden="true">02</span>함께 답할 질문은 무엇인가요?</span>} className={styles.section}>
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
          <Button id="add-agenda" icon={<Plus size={16} aria-hidden="true" />} onClick={addAgenda} disabled={agenda.length >= LIMITS.agenda}>안건 추가</Button>
          {agenda.length >= LIMITS.agenda ? <span className={styles.note}>안건은 {LIMITS.agenda}개까지입니다.</span> : null}
        </div>
      </Section>

      <Section title={<span className={styles.sectionTitle}><span className={styles.sectionNumber} aria-hidden="true">03</span>누가 함께하나요?</span>} className={styles.section}>
        <div className={styles.rolePickerTray} data-tour="new-people">
          <div className={styles.presetBlock}>
            <p className={styles.presetLabel}>빠른 참석 구성</p>
            <div className={styles.presets} role="tablist" aria-label="빠른 참석 구성">
              {MEETING_TEAM_TEMPLATES.map((preset, index) => {
                const selected = activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    id={`${presetBaseId}-${preset.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    tabIndex={selected || (activePreset === null && index === 0) ? 0 : -1}
                    className={styles.presetTab}
                    onClick={() => applyTeamPreset(preset)}
                    onKeyDown={(event) => onPresetKeyDown(event, index)}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className={styles.trayDivider} aria-hidden="true" />
          <div className={styles.rolePicker}>
            <p className={styles.rolePickerHelp}>직군별 역할 · 직접 추가 — 눌러서 채우거나 &lsquo;+ 새 역할 추가&rsquo;로 저장할 수 있습니다.</p>
            <RoleCategoryBar compact onSelectRole={applyPickedRole} selectedRole={selectedRole} />
          </div>
        </div>
        <ol className={[styles.rows, styles.people].join(" ")}>
          <PersonFields row={me} index={0} label="나 (여는 사람)" suggestions={roleSuggestions} errors={errors} clearError={clearError}
            onRoleFocus={() => setFocusedRoleTarget("me")} onChange={(patch) => updatePerson("me", patch)} />
          {others.map((p, i) => (
            <PersonFields
              key={p.key}
              row={p}
              index={i + 1}
              label={`참석자 ${i + 1}`}
              suggestions={roleSuggestions}
              errors={errors}
              clearError={clearError}
              onRoleFocus={() => setFocusedRoleTarget(i)}
              onChange={(patch) => updatePerson(p.key, patch)}
              onUp={i > 0 ? () => movePerson(i, -1) : undefined}
              onDown={i < others.length - 1 ? () => movePerson(i, 1) : undefined}
              onRemove={() => removePerson(i)}
            />
          ))}
        </ol>
        <div className={styles.adder}>
          <Button id="add-person" icon={<Plus size={16} aria-hidden="true" />} onClick={addPerson} disabled={others.length >= MAX_OTHERS}>참석자 추가</Button>
          {others.length >= MAX_OTHERS ? <span className={styles.note}>참석자는 {LIMITS.participants}명까지입니다.</span> : null}
        </div>
      </Section>

      <div className={styles.submit}>
        {errorCount > 0 ? <Alert tone="error">고칠 곳이 {errorCount}군데 있습니다. 빨간 글자가 붙은 칸을 확인하세요.</Alert> : null}
        {serverError ? (
          <FailureNote
            title="회의를 만들지 못했습니다"
            cause={serverError}
            retryable={!pending}
            retryLabel="다시 시도"
            onRetry={() => void submitMeeting()}
          />
        ) : null}
        <div className={styles.submitRow}>
          <Button type="submit" variant="primary" loading={pending} loadingLabel="만드는 중…">{draftApplied ? "확인하고 회의 만들기" : "회의 만들기"}<ArrowRight size={17} aria-hidden="true" /></Button>
          <span className={styles.note}>만든 뒤 초대코드(BM-XXXXXX)와 참석자별 개인 링크가 자동 발급됩니다.</span>
        </div>
      </div>
      </div>
      <aside className={styles.summary} aria-label="작성 중인 회의 요약">
        <div className={styles.summaryTop}>
          <p className={styles.summaryEyebrow}>작성 중인 회의</p>
          <h2>{title.trim() || "새 회의 준비"}</h2>
          <dl className={styles.summaryFacts}>
            <div><dt>일시</dt><dd>{when ? when.replace("T", " · ") : "나중에 정하기"}</dd></div>
            <div><dt>참석자</dt><dd>{people.filter((p) => p.name.trim()).length}명 입력</dd></div>
            <div><dt>안건</dt><dd>{agenda.filter((a) => a.question.trim()).length}개 입력</dd></div>
          </dl>
        </div>
        <div className={styles.summaryBody}>
          <p className={styles.checklistTitle}>시작하는 데 필요한 것</p>
          <ul className={styles.checklist}>
            {[
              { label: "회의 제목", done: !!title.trim() },
              { label: "참석자 이름과 역할", done: people.every((p) => !!p.name.trim() && !!p.roleLabel.trim()) },
              { label: "안건별 질문", done: agenda.every((a) => !!a.question.trim()) },
            ].map(({ label, done }) => <li key={label} className={done ? styles.complete : ""}>
              {done ? <Check size={16} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}
              <span>{label}<span className="sr-only">{done ? " 입력함" : " 입력 필요"}</span></span>
            </li>)}
          </ul>
          <div className={styles.inviteNote}>
            <Link2 size={19} aria-hidden="true" />
            <p><strong>초대코드·링크는 만든 다음에</strong>회의를 만들면 초대코드(BM-XXXXXX)와 참석자별 개인 링크가 자동 발급됩니다. 개요에서 바로 복사해 전달하면 각자 비공개로 의도를 준비합니다.</p>
          </div>
        </div>
      </aside>
    </form>
    ) : null}
  </>);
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

function PersonFields({ row, index, label, suggestions, errors, clearError, onRoleFocus, onChange, ...controls }: RowControls & {
  row: PersonRow; index: number; label: string; suggestions: readonly string[]; errors: Errors; clearError: (id: string) => void;
  onRoleFocus: () => void; onChange: (patch: Partial<PersonRow>) => void;
}) {
  const id = row.key;
  const isMe = index === 0;
  const nameId = isMe ? "me-name" : `${id}-name`;
  const roleId = isMe ? "me-role" : `${id}-role`;
  const roleError = errors[roleId];
  const roleErrorId = roleError ? `${roleId}-error` : undefined;
  return (
    <li className={[styles.row, styles.person].join(" ")} aria-label={label}>
      <TextField id={nameId} label={isMe ? "내 이름" : "이름"} className={styles.bare} required maxLength={60} value={row.name} autoComplete={isMe ? "name" : "off"}
        onFocus={onRoleFocus}
        onChange={(e) => { onChange({ name: e.target.value }); clearError(nameId); }} error={errors[nameId]} />
      <div className={[fieldStyles.field, styles.bare].join(" ")}>
        <label id={`${roleId}-label`} htmlFor={roleId} className={fieldStyles.label}>
          {isMe ? "내 역할" : "역할"}
          <span className={fieldStyles.required} aria-hidden="true">*</span>
        </label>
        <ComboBoxControl
          id={roleId}
          className={fieldStyles.control}
          required
          maxLength={40}
          value={row.roleLabel}
          suggestions={suggestions}
          allowCustomRole
          placeholder="예: 기획, 운영, 재무, 마케팅, 연구, 디자인"
          aria-labelledby={`${roleId}-label`}
          aria-invalid={roleError ? true : undefined}
          aria-describedby={roleErrorId}
          onFocus={onRoleFocus}
          onValueChange={(roleLabel) => { onChange({ roleLabel }); clearError(roleId); }}
        />
        {roleError ? <p id={roleErrorId} className={fieldStyles.error}><CircleAlert size={13} aria-hidden="true" />{roleError}</p> : null}
      </div>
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
        placeholder="예: 새 기준을 다음 달부터 바로 적용할까요, 2주 안내 기간을 둘까요?"
        onChange={(e) => { onChange({ question: e.target.value }); clearError(`${id}-question`); }}
        error={errors[`${id}-question`]}
        hint={q && !/[?？]$/.test(q) ? "물음표로 끝나는 질문으로 적으면 답이 갈리는 지점이 잘 보입니다." : undefined} />
      <Collapsible title="결정 방식" summary="선택 · 나중에 정해도 됩니다">
      <div className={styles.grid2}>
        <Select id={`${id}-owner`} label="최종 결정할 사람" optional value={row.ownerKey} options={ownerOptions} placeholder="아직 정하지 않음"
          onValueChange={(nextValue) => onChange({ ownerKey: nextValue })}
          hint="논의 후 최종 선택을 맡을 사람입니다." />
        <Select id={`${id}-rev`} label="결정 후 되돌릴 수 있나요?" optional value={row.reversibility} options={REVERSIBILITY_OPTIONS}
          onValueChange={(nextValue) => onChange({ reversibility: nextValue as Reversibility })} hint="일정·비용을 감안해 판단하세요. 아직 몰라도 됩니다." />
      </div>
      </Collapsible>
      <Collapsible title="배경" summary={row.context.trim() ? "적음" : "선택"} defaultOpen={Boolean(row.context)}>
        <TextArea id={`${id}-context`} label="배경" optional rows={2} maxLength={2000} value={row.context} onChange={(e) => onChange({ context: e.target.value })}
          placeholder="예: 부서별 준비 기간과 예산·운영 제약을 함께 적으면 판단이 쉬워집니다." />
      </Collapsible>
    </li>
  );
}
