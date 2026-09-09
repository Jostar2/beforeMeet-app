"use client";

import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { ArrowDownToLine, ArrowRight, Check, ChevronLeft, ChevronRight, CircleHelp, FileText, FolderOpen, Link2, LoaderCircle, MessageSquare, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import Link from "next/link";
import { BrandWordmark } from "@/components/BrandWordmark";
import ReviewPackPanel from "@/components/ReviewPackPanel";
import ComparisonPackPanel from "@/components/ComparisonPackPanel";
import ComparisonWorkspace from "@/components/ComparisonWorkspace";
import { addComparison, comparisonState, updateComparison } from "@/core/comparison";
import { addImportedComparisons, prepareComparisonPack } from "@/core/comparison-exchange";
import { addImportedAnswer, prepareReviewPack } from "@/core/exchange";
import LocalAiPanel, { useLocalAiAvailability } from "@/components/LocalAiPanel";
import { addAiDrafts, buildAiRequest, type AiDraftRequest } from "@/core/ai";
import { importSources } from "@/core/import";
import type { FindingProvenance, ComparisonSelection, EvidenceRef, Finding, FindingKind, FindingState, ImportResult, ImportSummary, Project, SourceInput, SourceVersion } from "@/core/model";
import { addFinding, approvalState, approveProject, createEvidence, createProject, exportBrief, findingState, setSourceIncluded, updateFinding, updateProject } from "@/core/review";
import { deleteProject, loadProject, RecoveryRequiredError, resetRecoveredProject, saveProject, loadReviewPack, saveReviewPack, deleteReviewPack, ReviewPackRecoveryRequiredError, resetRecoveredReviewPack, type StoredReviewPack } from "@/core/storage";
import s from "./workspace.module.css";

type View = "sources" | "context" | "comparison" | "brief";
type DialogName = "paste" | "help" | "delete" | "title" | null;
type SourceFocus = { sourceId: string; versionId?: string };
type ErrorKind = "input" | "storage" | "load" | "export";
const kindLabels: Record<FindingKind, string> = { fact: "자료 내용", interpretation: "해석", question: "확인할 질문" };
const reviewLabels = { pending: "확인 전", confirmed: "확인함", dismissed: "검토에서 제외", stale: "다시 검토" };
const PAGE_LINES = 100;

function messageOf(error: unknown) { return error instanceof Error ? error.message : "처리하지 못했습니다. 잠시 후 다시 시도해 주세요."; }
function formatDate(value: string) { return new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value)); }
function fileName(path: string) { return path.split("/").at(-1) || path; }
function currentVersion(source: Project["sources"][number]) { return source.versions.find((version) => version.id === source.currentVersionId); }

function Modal({ title, children, onClose, error }: { title: string; children: ReactNode; onClose: () => void; error?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={s.dialog} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className={s.dialogHeading}><h2 id={id}>{title}</h2><button type="button" className={s.iconButton} onClick={onClose} aria-label="닫기"><X size={20} /></button></div>
    <div className={s.dialogBody}>{error && <p className={s.modalError} role="alert">{error}</p>}{children}</div>
  </dialog>;
}

function originLabel(provenance: FindingProvenance | undefined, approved = false) {
  if (!provenance) return approved ? "직접 작성·확인" : "직접 작성";
  const action = provenance.editedByUser ? approved ? "사람이 편집 후 확인" : "사람이 편집함" : approved ? "사람이 내용 확인" : provenance.provider === "ollama-local" ? "AI 초안에서 시작" : "가져온 답변에서 시작";
  return provenance.provider === "ollama-local" ? `로컬 AI · ${provenance.model} · ${action}`
    : `AI 답변 가져오기 · 외부 실행 출처 미확인${provenance.sourceLabel ? ` · 사용자 입력: ${provenance.sourceLabel}` : ""} · ${action}`;
}

function GenerationScope({ project, provenance }: { project: Project; provenance: FindingProvenance }) {
  const input = provenance.input;
  const source = project.sources.find((item) => item.id === input.sourceId);
  const version = (source?.versions.findIndex((item) => item.id === input.versionId) ?? -1) + 1;
  return <details className={s.generationScope}><summary>{provenance.provider === "ollama-local" ? "생성에 사용한 범위" : "검토팩에 담은 범위"}</summary>
    <p>{source?.path ?? "원문"} · 버전 {version} · {input.startLine}–{input.endLine}행</p>
    <p>당시 질문: {input.question || "질문 없이 원문만 검토"}</p>
    <p>{provenance.provider === "ollama-local" ? `${formatDate(provenance.generatedAt)} 생성` : `${formatDate(provenance.importedAt)} 답변 가져옴 · 외부 실행은 확인하지 않았습니다.`} · 각 문장 아래 인용은 이 범위에서 선택한 근거입니다.</p>
  </details>;
}

function FindingEntry({ project, finding, state, busy, onChange, onEvidence }: {
  project: Project; finding: Finding; state: FindingState; busy: boolean;
  onChange: (id: string, patch: { text?: string; kind?: FindingKind; review?: "pending" | "confirmed" | "dismissed" }) => Promise<boolean>;
  onEvidence: (ref: EvidenceRef) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(finding.text);
  const [kind, setKind] = useState(finding.kind);
  return <article className={s.finding} data-state={state}>
    <div className={s.findingMeta}><span>{kindLabels[finding.kind]}</span><span className={s.reviewStatus} data-state={state}>{state === "confirmed" && <Check size={15} />}{reviewLabels[state]}</span></div>
    <p className={s.findingOrigin}>{originLabel(finding.provenance)}</p>
    {finding.provenance && <GenerationScope project={project} provenance={finding.provenance} />}
    {editing ? <form onSubmit={async (event) => { event.preventDefault(); if (await onChange(finding.id, { text, kind })) setEditing(false); }}>
      <fieldset disabled={busy} className={s.editFields}><label>맥락 종류<select value={kind} onChange={(event) => setKind(event.target.value as FindingKind)}>{Object.entries(kindLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>맥락 내용<textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} required /></label>
        <div className={s.inlineActions}><button className={s.primaryButton} disabled={!text.trim()}>수정 저장</button><button type="button" className={s.textButton} onClick={() => setEditing(false)}>취소</button></div>
      </fieldset>
    </form> : <p className={s.findingText}>{finding.text}</p>}
    <div className={s.evidenceGroup}>{finding.evidence.map((ref, index) => {
      const source = project.sources.find((item) => item.id === ref.sourceId);
      const versionIndex = source?.versions.findIndex((version) => version.id === ref.versionId) ?? -1;
      return <div key={`${ref.sourceId}:${ref.versionId}:${index}`} className={s.evidenceQuote}>
        <button type="button" className={s.evidenceLink} onClick={() => onEvidence(ref)}><Link2 size={14} /><span>{source ? fileName(source.path) : "원본 자료"} · 버전 {versionIndex + 1} · {ref.startLine}–{ref.endLine}행</span><ArrowRight size={14} /></button>
        <blockquote tabIndex={0} aria-label="인용한 원문">{ref.quote}</blockquote>
      </div>;
    })}</div>
    {state === "stale" && <p className={s.warningText}>원문 버전이나 포함 범위가 달라졌습니다. 이전 인용을 확인한 뒤 이 항목을 제외하고, 현재 원문으로 맥락을 새로 남겨 주세요.</p>}
    {!editing && <div className={s.findingActions}>
      {state === "dismissed" ? <button type="button" className={s.textButton} disabled={busy} onClick={() => onChange(finding.id, { review: "pending" })}><RotateCcw size={16} />다시 검토하기</button> : <>
        <button type="button" className={s.textButton} disabled={busy || state === "stale"} onClick={() => onChange(finding.id, { review: state === "confirmed" ? "pending" : "confirmed" })}><Check size={17} />{state === "confirmed" ? "확인 취소" : "내용 확인"}</button>
        <button type="button" className={s.textButton} disabled={busy} onClick={() => { setText(finding.text); setKind(finding.kind); setEditing(true); }}><Pencil size={15} />문장 다듬기</button>
        <button type="button" className={s.textButton} disabled={busy} onClick={() => onChange(finding.id, { review: "dismissed" })}>검토에서 제외</button>
      </>}
    </div>}
  </article>;
}

export default function Workspace() {
  const localAi = useLocalAiAvailability();
  const [reviewPack, setReviewPack] = useState<StoredReviewPack | null>(null);
  const [packInitialOpen, setPackInitialOpen] = useState(false);
  const [packLoadedId, setPackLoadedId] = useState<string | null>(null);
  const [packNeedsReload, setPackNeedsReload] = useState(false);
  const [packError, setPackError] = useState("");
  const [packRecovery, setPackRecovery] = useState<ReviewPackRecoveryRequiredError["recovery"] | null>(null);
  const [packBackupStarted, setPackBackupStarted] = useState(false);
  const [packBackupConfirmed, setPackBackupConfirmed] = useState(false);
  const [aiRequest, setAiRequest] = useState<{ request: AiDraftRequest; path: string } | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [errorKind, setErrorKind] = useState<ErrorKind>("input");
  const [recovery, setRecovery] = useState<RecoveryRequiredError["recovery"] | null>(null);
  const [recoveryDownloaded, setRecoveryDownloaded] = useState(false);
  const [recoveryConfirmed, setRecoveryConfirmed] = useState(false);
  const [notice, setNotice] = useState("");
  const [view, setView] = useState<View>("sources");
  const [dialog, setDialog] = useState<DialogName>(null);
  const [focus, setFocus] = useState<SourceFocus | null>(null);
  const [query, setQuery] = useState("");
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [questionDraft, setQuestionDraft] = useState("");
  const [comparisonDraftPending, setComparisonDraftPending] = useState(false);
  const [pasteName, setPasteName] = useState("붙여넣은 대화.txt");
  const [pasteText, setPasteText] = useState("");
  const [startLine, setStartLine] = useState("1");
  const [endLine, setEndLine] = useState("1");
  const [lineAnchor, setLineAnchor] = useState<number | null>(null);
  const [linePage, setLinePage] = useState(0);
  const [noteText, setNoteText] = useState("");
  const [noteKind, setNoteKind] = useState<FindingKind>("fact");
  const savedRevision = useRef<number | null>(null);
  const working = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const contentHeading = useRef<HTMLHeadingElement>(null);
  const comparisonHeading = useRef<HTMLHeadingElement>(null);
  const inspector = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    loadProject().then((stored) => {
      if (!active) return;
      const next = stored ?? createProject("새 작업");
      savedRevision.current = stored?.revision ?? null; setHasSaved(stored !== null);
      setProject(next); setQuestionDraft(next.question); setTitleDraft(next.title); setReady(true);
    }).catch((cause: unknown) => { if (active) { setError(messageOf(cause)); setErrorKind("load"); setRecovery(cause instanceof RecoveryRequiredError ? cause.recovery : null); setReady(false); } });
    return () => { active = false; };
  }, []);

  const projectId = project?.id;
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    loadReviewPack(projectId).then((pack) => {
      if (!active) return;
      setReviewPack(pack); setPackInitialOpen(false); setPackError(""); setPackRecovery(null);
      setPackBackupStarted(false); setPackBackupConfirmed(false); setPackLoadedId(projectId); setPackNeedsReload(false);
    }).catch((cause) => {
      if (!active) return;
      setReviewPack(null); setPackInitialOpen(false); setPackError(messageOf(cause));
      setPackRecovery(cause instanceof ReviewPackRecoveryRequiredError ? cause.recovery : null);
      setPackBackupStarted(false); setPackBackupConfirmed(false); setPackLoadedId(projectId); setPackNeedsReload(false);
    });
    return () => { active = false; };
  }, [projectId]);

  async function reload() {
    if (working.current) return;
    working.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const stored = await loadProject(); const next = stored ?? createProject("새 작업");
      savedRevision.current = stored?.revision ?? null; setHasSaved(stored !== null); setProject(next); setQuestionDraft(next.question); setTitleDraft(next.title);
      setReady(true); setConflict(false); setRecovery(null); setRecoveryDownloaded(false); setRecoveryConfirmed(false); setFocus(null); setView("sources"); setNoteText(""); setNotice(stored ? "저장된 작업을 다시 불러왔습니다." : "새 작업을 시작할 수 있습니다.");
    } catch (cause) { setError(messageOf(cause)); setErrorKind("load"); setReady(false); setRecovery(cause instanceof RecoveryRequiredError ? cause.recovery : null); setRecoveryDownloaded(false); setRecoveryConfirmed(false); setConflict(false); }
    finally { working.current = false; setBusy(false); }
  }

  async function change(operation: (current: Project) => Project | Promise<Project>, success: string, options?: { onSuccess?: (next: Project) => void; unchanged?: string; requiredPackId?: string }): Promise<boolean> {
    if (!project || working.current || conflict || !ready) return false;
    working.current = true; setBusy(true); setError(""); setNotice("");
    let stage: ErrorKind = "input";
    try {
      const next = await operation(project);
      if (next !== project) {
        stage = "storage"; setSaving(true);
        await saveProject(next, savedRevision.current, options?.requiredPackId); savedRevision.current = next.revision; setHasSaved(true); setProject(next);
      }
      options?.onSuccess?.(next);
      setNotice(next === project ? options?.unchanged ?? "변경된 내용이 없습니다. 기존 기록을 유지합니다." : success); return true;
    } catch (cause) {
      setError(messageOf(cause)); setErrorKind(stage);
      if (cause instanceof Error && cause.name === "StorageConflictError") { setConflict(true); setDialog(null); if (reviewPack || options?.requiredPackId) setPackNeedsReload(true); }
      if (options?.requiredPackId && cause instanceof ReviewPackRecoveryRequiredError) {
        setPackRecovery(cause.recovery); setPackError(messageOf(cause)); setPackBackupStarted(false); setPackBackupConfirmed(false);
      }
      return false;
    }
    finally { working.current = false; setBusy(false); setSaving(false); }
  }

  async function packChange(operation: (storageStage: () => void) => Promise<void>, success: string, initialStage: ErrorKind = "storage"): Promise<boolean> {
    if (!project || working.current || conflict || !ready) return false;
    working.current = true; setBusy(true); setError(""); setNotice("");
    let stage = initialStage;
    try { await operation(() => { stage = "storage"; }); setNotice(success); return true; }
    catch (cause) {
      setError(messageOf(cause)); setErrorKind(stage);
      if (cause instanceof Error && cause.name === "StorageConflictError") { setConflict(true); setPackNeedsReload(true); }
      if (cause instanceof ReviewPackRecoveryRequiredError) {
        setPackRecovery(cause.recovery); setPackError(messageOf(cause)); setPackBackupStarted(false); setPackBackupConfirmed(false);
      }
      return false;
    } finally { working.current = false; setBusy(false); }
  }
  async function preparePack() {
    if (!project || !activeSource || reviewPack || packError || packLoadedId !== project.id || !rangeValid || questionDraft !== project.question) return;
    await packChange(async (storageStage) => {
      const pack = await prepareReviewPack(project, activeSource.id, Number(startLine), Number(endLine));
      storageStage();
      await saveReviewPack(pack, null, project.revision);
      setPackInitialOpen(true); setReviewPack(pack);
    }, "선택한 원문과 질문을 담은 검토팩을 보관했습니다.", "input");
  }

  async function prepareMultiPack(selections: ComparisonSelection[]): Promise<boolean> {
    if (!project || reviewPack || packError || packLoadedId !== project.id || questionDraft !== project.question) return false;
    return packChange(async (storageStage) => {
      const pack = await prepareComparisonPack(project, selections);
      storageStage();
      await saveReviewPack(pack, null, project.revision);
      setPackInitialOpen(true); setReviewPack(pack);
    }, "같은 질문 아래 비교할 자료를 비교팩으로 보관했습니다.", "input");
  }
  function downloadPackBackup() {
    if (!packRecovery) return;
    try {
      const url = URL.createObjectURL(new Blob([packRecovery.download], { type: "application/json;charset=utf-8" }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = packRecovery.fileName; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); setPackBackupStarted(true);
      setNotice("검토팩 원본 다운로드를 시작했습니다. 파일이 보관됐는지 확인해 주세요.");
    } catch (cause) { setError(messageOf(cause)); setErrorKind("export"); }
  }
  async function resetPack() {
    if (!project || !packRecovery || !packBackupStarted || !packBackupConfirmed) return;
    if (await packChange(() => resetRecoveredReviewPack(project.id, packRecovery.token, project.revision), "읽지 못한 검토팩만 정리했습니다. 자료와 검토 기록은 유지됩니다.")) {
      setPackRecovery(null); setPackError(""); setReviewPack(null); setPackBackupStarted(false); setPackBackupConfirmed(false);
    }
  }
  async function refreshPack() {
    if (!project || working.current || !ready) return;
    working.current = true; setBusy(true);
    try {
      const pack = await loadReviewPack(project.id);
      setReviewPack(pack); setPackInitialOpen(false); setPackError(""); setPackRecovery(null);
      setPackBackupStarted(false); setPackBackupConfirmed(false); setPackLoadedId(project.id); setPackNeedsReload(false);
    } catch (cause) {
      setPackError(messageOf(cause)); setPackRecovery(cause instanceof ReviewPackRecoveryRequiredError ? cause.recovery : null);
      setPackBackupStarted(false); setPackBackupConfirmed(false);
    } finally { working.current = false; setBusy(false); }
  }

  function downloadRecovery() {
    if (!recovery) return;
    try {
      const url = URL.createObjectURL(new Blob([recovery.download], { type: "application/json;charset=utf-8" }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = recovery.fileName; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); setRecoveryDownloaded(true);
      setNotice("원본 기록 다운로드를 시작했습니다. 파일이 보관됐는지 확인해 주세요.");
    } catch (cause) { setError(messageOf(cause)); setErrorKind("export"); }
  }

  async function startAfterRecovery() {
    if (!recovery || !recoveryDownloaded || !recoveryConfirmed || working.current || conflict) return;
    working.current = true; setBusy(true); setError(""); setNotice("");
    try {
      await resetRecoveredProject(recovery.token);
      savedRevision.current = null; setHasSaved(false); const next = createProject("새 작업");
      setProject(next); setQuestionDraft(""); setTitleDraft(next.title); setNoteText(""); setFocus(null); setSummary(null); setView("sources");
      setRecovery(null); setRecoveryDownloaded(false); setRecoveryConfirmed(false); setReady(true);
      setNotice("보관한 원본은 다운로드 파일에 남아 있습니다. 이 브라우저에서 새 작업을 시작합니다.");
    } catch (cause) {
      setError(messageOf(cause)); setErrorKind("storage");
      if (cause instanceof Error && cause.name === "StorageConflictError") setConflict(true);
    } finally { working.current = false; setBusy(false); }
  }

  function go(next: View) { setView(next); requestAnimationFrame(() => (next === "comparison" ? comparisonHeading : contentHeading).current?.focus()); }
  function selectSource(sourceId: string, versionId?: string, range?: EvidenceRef) {
    setFocus({ sourceId, versionId }); setStartLine(String(range?.startLine ?? 1)); setEndLine(String(range?.endLine ?? 1));
    setLinePage(Math.floor(((range?.startLine ?? 1) - 1) / PAGE_LINES)); setLineAnchor(null);
  }
  function openEvidence(ref: EvidenceRef) {
    selectSource(ref.sourceId, ref.versionId, ref); setView("sources");
    requestAnimationFrame(() => { inspector.current?.scrollIntoView({ block: "start", behavior: "smooth" }); inspector.current?.focus(); });
  }

  async function importInputs(inputs: SourceInput[]) {
    let result: ImportResult | undefined;
    const ok = await change(async (current) => { result = await importSources(current, inputs); return result.project; }, "가져온 자료의 읽기 결과를 저장했습니다.", { unchanged: "가져온 자료가 기존 기록과 같습니다. 새 버전을 만들지 않았습니다." });
    if (ok && result) {
      setSummary(result.summary); setView("sources");
      const source = result.project.sources.find((item) => item.included && currentVersion(item)?.status === "ready");
      if (source) selectSource(source.id);
    }
    return ok;
  }
  async function importFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []); event.target.value = "";
    if (!files.length) return;
    await importInputs(files.map((file) => ({ path: file.webkitRelativePath || file.name, size: file.size, read: () => file.arrayBuffer() })));
  }
  async function addNote() {
    if (!activeSource || !version) return;
    const ok = await change((current) => addFinding(current, { kind: noteKind, text: noteText, evidence: [createEvidence(current, activeSource.id, Number(startLine), Number(endLine))] }), "근거에 연결된 맥락을 저장했습니다. 맥락 검토에서 내용을 확인해 주세요.");
    if (ok) setNoteText("");
  }
  function pickLine(line: number) {
    if (lineAnchor === null) { setStartLine(String(line)); setEndLine(String(line)); setLineAnchor(line); }
    else { setStartLine(String(Math.min(lineAnchor, line))); setEndLine(String(Math.max(lineAnchor, line))); setLineAnchor(null); }
  }
  function download() {
    if (!project) return;
    try {
      const text = exportBrief(project); const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${project.title.replace(/[\\/:*?"<>|]/g, "-")}-검토본.md`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); setNotice("현재 검토본의 Markdown 다운로드를 시작했습니다.");
    } catch (cause) { setError(messageOf(cause)); setErrorKind("export"); }
  }

  const disabled = busy || conflict || !ready;
  const activeSource = project?.sources.find((source) => source.id === focus?.sourceId);
  const version: SourceVersion | undefined = activeSource?.versions.find((item) => item.id === (focus?.versionId ?? activeSource.currentVersionId));
  const oldVersion = !!activeSource && !!version && version.id !== activeSource.currentVersionId;
  const rangeBoundsValid = !!version && Number.isInteger(Number(startLine)) && Number.isInteger(Number(endLine)) && Number(startLine) >= 1 && Number(endLine) >= Number(startLine) && Number(endLine) <= version.lines.length;
  const rangeHasContent = rangeBoundsValid && version.lines.slice(Number(startLine) - 1, Number(endLine)).some((line) => !!line.trim());
  const rangeValid = rangeBoundsValid && rangeHasContent;
  const { includedCount, confirmedCount, pendingCount, approved, findingStates, findingConfirmedCount, comparisonPendingCount } = useMemo(() => {
    const states = new Map<string, FindingState>();
    let confirmed = 0; let pending = 0;
    for (const finding of project?.findings ?? []) {
      const state = findingState(project!, finding); states.set(finding.id, state);
      if (state === "confirmed") confirmed++;
      if (state === "pending" || state === "stale") pending++;
    }
    const findingConfirmed = confirmed;
    let comparisonPending = 0;
    for (const comparison of project?.comparisons ?? []) {
      const state = comparisonState(project!, comparison);
      if (state === "confirmed") confirmed++;
      if (state === "pending" || state === "stale") { pending++; comparisonPending++; }
    }
    return {
      findingConfirmedCount: findingConfirmed, comparisonPendingCount: comparisonPending,
      includedCount: project?.sources.filter((source) => source.included && currentVersion(source)?.status === "ready").length ?? 0,
      confirmedCount: confirmed, pendingCount: pending, findingStates: states,
      approved: project ? approvalState(project) : "none",
    };
  }, [project]);
  const canApprove = !!project && !comparisonDraftPending && confirmedCount > 0 && pendingCount === 0 && !!project.question.trim() && questionDraft === project.question;
  const visibleSources = project?.sources.filter((source) => source.path.toLowerCase().includes(query.toLowerCase())) ?? [];
  const importButtons = <div className={s.importActions}>
    <button type="button" className={s.primaryButton} disabled={disabled} onClick={() => fileInput.current?.click()}><Plus size={18} />파일 가져오기</button>
    <button type="button" className={s.secondaryButton} disabled={disabled} onClick={() => folderInput.current?.click()}><FolderOpen size={18} />폴더 가져오기</button>
    <button type="button" className={s.textButton} disabled={disabled} onClick={() => setDialog("paste")}><MessageSquare size={17} />대화 붙여넣기</button>
  </div>;

  const approvalActions = project && <div className={s.approveFoot}><div><strong>{canApprove ? "현재 맥락을 검토본으로 남길 수 있습니다." : "확인한 맥락과 저장된 질문이 필요합니다."}</strong><p>{comparisonDraftPending ? "작성 중인 비교 내용을 먼저 저장하거나 지워 주세요. 수정 중인 문장은 저장 또는 취소할 수 있습니다." : pendingCount ? `${pendingCount}개 항목을 확인하거나 제외해 주세요.` : confirmedCount === 0 ? "원문 근거가 있는 맥락을 하나 이상 확인해 주세요." : questionDraft !== project.question ? "작성한 질문을 먼저 저장해 주세요." : !project.question.trim() ? "결정할 질문을 입력하고 저장해 주세요." : "원문 버전과 인용을 함께 기록합니다."}</p></div><button type="button" className={s.primaryButton} disabled={disabled || !canApprove || approved === "current"} onClick={async () => { if (await change(approveProject, "현재 자료와 맥락으로 검토본을 확정했습니다.")) go("brief"); }}>{approved === "current" ? "현재 검토본 확정됨" : "현재 검토본 확정"}<Check size={18} /></button></div>;

  return <div className={s.app} aria-busy={busy}>
    <a className={s.skip} href="#workspace-main">본문으로 건너뛰기</a>
    <header className={s.header}><Link href="/" aria-label="beforeMeet 작업 공간" className={s.brand}><BrandWordmark /></Link><span className={s.headerCaption}>맥락을 함께 보는 준비</span><button type="button" className={s.helpButton} aria-label="이용 안내" onClick={() => setDialog("help")}><CircleHelp size={18} /><span>이용 안내</span></button></header>
    <input ref={fileInput} data-testid="file-input" className={s.hiddenInput} type="file" multiple aria-label="자료 파일 선택" onChange={importFiles} disabled={disabled} />
    <input ref={(node) => { folderInput.current = node; node?.setAttribute("webkitdirectory", ""); }} data-testid="folder-input" className={s.hiddenInput} type="file" multiple aria-label="작업 폴더 선택" onChange={importFiles} disabled={disabled} />
    <main id="workspace-main" className={s.main}>
      {project && <>
        <div className={s.projectHeading}><div className={s.projectTitle}><h1>{project.title}</h1><button type="button" className={s.iconButton} disabled={disabled} aria-label="작업 이름 바꾸기" onClick={() => { setTitleDraft(project.title); setDialog("title"); }}><Pencil size={16} /></button></div>
          <div className={s.projectTools}><span className={s.saveState}>{busy ? <><LoaderCircle size={15} className={s.spinner} />{saving ? "저장 중" : "처리 중"}</> : conflict ? "저장된 내용 다시 확인 필요" : error && errorKind === "storage" ? "변경 내용을 저장하지 못함" : error && errorKind === "load" ? "저장된 작업을 불러오지 못함" : !hasSaved ? "아직 저장한 자료가 없습니다" : <>이 브라우저에 저장</>}</span><button type="button" className={s.iconButton} disabled={disabled || !hasSaved} onClick={() => setDialog("delete")} aria-label="이 작업 삭제"><Trash2 size={17} /></button></div>
        </div>
        <nav className={s.nav} aria-label="작업 단계">{([{ id: "sources", label: "자료", count: project.sources.length }, { id: "context", label: "맥락 검토", count: project.findings.length }, { id: "comparison", label: "비교", count: project.comparisons?.length ?? 0 }, { id: "brief", label: "검토본", count: null }] as const).map((item) => <button type="button" key={item.id} aria-current={view === item.id ? "page" : undefined} onClick={() => go(item.id)}>{item.label}{item.count !== null && <span>{item.count}</span>}{item.id === "brief" && approved === "current" && <Check size={16} />}</button>)}</nav>
      </>}
      <div className={s.feedback}>
        {error && <div className={s.error} role="alert"><div><strong>{conflict ? "다른 탭에서 작업이 변경되었습니다." : errorKind === "load" ? "저장된 작업을 불러오지 못했습니다." : errorKind === "storage" ? "저장하지 못했습니다." : errorKind === "export" ? "다운로드하지 못했습니다." : "입력 내용을 확인해 주세요."}</strong><p>{error}</p>{conflict && <p>저장된 내용을 불러온 뒤 다시 작업해 주세요. 현재 화면의 저장되지 않은 입력은 반영하지 않습니다.</p>}</div>{(conflict || !ready) && <button type="button" className={s.secondaryButton} disabled={busy} onClick={reload}><RotateCcw size={16} />저장된 내용 불러오기</button>}</div>}
        <p role="status" className={notice ? s.notice : s.srOnly}>{notice}</p>
      </div>
      {!ready && !error && <div className={s.loading}><LoaderCircle size={24} className={s.spinner} /><p>이 브라우저의 작업을 불러옵니다.</p></div>}
      {!ready && recovery && <section className={s.recovery} aria-labelledby="recovery-heading">
        <span className={s.eyebrow}>기존 기록 보관</span><h2 id="recovery-heading">원본을 보관한 뒤, 새로 시작할 수 있습니다.</h2>
        <p>현재 기록은 앱에서 열 수 있는 형식이 아닙니다. 내용은 그대로 남아 있습니다. 먼저 원본 기록을 JSON 파일로 내려받아 보관해 주세요.</p>
        <button type="button" className={s.secondaryButton} disabled={busy} onClick={downloadRecovery}><ArrowDownToLine size={18} />원본 기록 다운로드</button>
        <p className={s.fieldHelp}>이 파일은 복구를 위한 원본 보관용입니다. 현재 앱은 이 파일을 다시 가져오는 기능을 제공하지 않습니다.</p>
        <label className={s.recoveryConfirmation}><input type="checkbox" checked={recoveryConfirmed} disabled={busy || !recoveryDownloaded || conflict} onChange={(event) => setRecoveryConfirmed(event.target.checked)} /><span>원본 파일을 보관했으며, 이 브라우저의 기존 기록을 지우고 새 작업을 시작하는 데 동의합니다.</span></label>
        <button type="button" className={s.dangerButton} disabled={busy || !recoveryDownloaded || !recoveryConfirmed || conflict} onClick={startAfterRecovery}>기존 기록 지우고 새 작업 시작</button>
        <p className={s.fieldHelp}>확인한 뒤 다른 탭이 기록을 바꿨다면 삭제하지 않고 다시 불러오도록 안내합니다.</p>
      </section>}

      {ready && project && view === "sources" && <section aria-labelledby="sources-heading">
        {project.sources.length === 0 ? <div className={s.empty}>
          <div className={s.emptyLead}><span className={s.eyebrow}>하던 일에서 시작하세요</span><h2 id="sources-heading" ref={contentHeading} tabIndex={-1}>흩어진 작업을,<br />함께 볼 맥락으로.</h2><p>자료를 가져오고 원문을 읽으며,<br className={s.desktopBreak} />함께 확인할 맥락을 남겨 보세요.</p>{importButtons}<p className={s.supported}>UTF-8 MD·TXT 파일을 읽습니다. 자료는 이 기기에 머뭅니다.</p></div>
          <ol className={s.emptySteps}><li><FileText size={23} /><div><h3>무엇을 읽었는지</h3><p>자료별 줄 수와 제외된 이유를 확인합니다.</p></div></li><li><Link2 size={23} /><div><h3>어디에서 나온 생각인지</h3><p>원문을 선택해 내 해석과 질문을 연결합니다.</p></div></li><li><Check size={23} /><div><h3>무엇을 함께 볼 것인지</h3><p>직접 확인한 맥락을 검토본으로 남깁니다.</p></div></li></ol>
        </div> : <>
          <div className={s.sectionHeading}><div><h2 id="sources-heading" ref={contentHeading} tabIndex={-1}>자료에서 맥락으로.</h2><p>원문을 선택하고, 함께 확인할 내용을 남겨 주세요.</p></div>{importButtons}</div>
          {summary && <div className={s.importSummary}><span>이번 가져오기</span><p>새 자료 {summary.added} · 새 버전 {summary.updated} · 동일한 자료 {summary.unchanged} · 제외·실패 {summary.excluded}</p><button type="button" className={s.iconButton} onClick={() => setSummary(null)} aria-label="가져오기 결과 닫기"><X size={16} /></button></div>}
          <div className={s.sourceWorkspace}>
            <section className={s.library} aria-label="가져온 자료 목록"><div className={s.libraryHeading}><h3>작업 자료 <span>{project.sources.length}</span></h3><span>{includedCount}개 검토에 포함</span></div><label className={s.search}><span className={s.srOnly}>자료 경로로 찾기</span><input type="search" placeholder="자료 찾기" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
              <div className={s.sourceList}>{visibleSources.map((source) => {
                const latest = currentVersion(source); if (!latest) return null;
                return <div className={s.sourceRow} data-active={focus?.sourceId === source.id} key={source.id}>
                  <input type="checkbox" aria-label={`${source.path} 검토에 포함`} checked={source.included} disabled={disabled || latest.status !== "ready"} onChange={(event) => change((current) => setSourceIncluded(current, source.id, event.target.checked), "자료의 포함 범위를 저장했습니다.")} />
                  <button type="button" className={s.sourceButton} aria-pressed={focus?.sourceId === source.id} onClick={() => { selectSource(source.id); if (window.matchMedia("(max-width: 900px)").matches) requestAnimationFrame(() => inspector.current?.scrollIntoView({ block: "start" })); }}><span className={s.sourceName}><FileText size={17} /><strong>{fileName(source.path)}</strong></span><span className={s.sourcePath}>{source.path}</span><span className={s.sourceStatus} data-status={latest.status}>{latest.status === "ready" ? `${latest.readLines}/${latest.totalLines}줄 읽음${source.included ? "" : " · 검토 제외"}` : latest.status === "error" ? "읽기 실패" : "읽기 제외"}{source.versions.length > 1 && ` · 버전 ${source.versions.length}`}</span>{latest.reason && <span className={s.sourceReason}>{latest.reason}</span>}</button>
                </div>;
              })}{visibleSources.length === 0 && <p className={s.smallEmpty}>이름이 일치하는 자료가 없습니다.</p>}</div>
              <p className={s.libraryFoot}>같은 경로의 파일을 다시 가져오면 원문 버전을 비교합니다. 이전 인용은 보존됩니다.</p>
            </section>
            <section className={s.inspector} ref={inspector} tabIndex={-1} aria-label="원문과 근거 작성">
              {activeSource && version ? <>
                <div className={s.documentHeading}><div><span className={s.eyebrow}>원문</span><h3>{fileName(activeSource.path)}</h3><p>{activeSource.path}</p></div><label className={s.versionPicker}><span>원문 버전</span><select value={version.id} onChange={(event) => selectSource(activeSource.id, event.target.value)}>{activeSource.versions.map((item, index) => <option value={item.id} key={item.id}>버전 {index + 1}{item.id === activeSource.currentVersionId ? " · 현재" : " · 이전"}</option>)}</select></label></div>
                {oldVersion && <div className={s.inlineWarning}><p>이전 버전의 원문입니다. 인용한 당시의 내용을 보여드립니다.</p><button type="button" className={s.textButton} onClick={() => selectSource(activeSource.id)}>현재 원문 보기<ArrowRight size={15} /></button></div>}
                {version.status === "ready" ? <>
                  <div className={s.coverage}><span><Check size={15} />전체 {version.totalLines}줄 중 {version.readLines}줄 읽음</span><span>{Math.max(1, Math.ceil(version.bytes / 1024))} KB · UTF-8</span></div>
                  <div className={s.reader} tabIndex={0} role="region" aria-label={`${activeSource.path} 줄 번호 원문`}>
                    {version.lines.slice(linePage * PAGE_LINES, (linePage + 1) * PAGE_LINES).map((line, index) => { const number = linePage * PAGE_LINES + index + 1; return <button type="button" key={number} className={s.line} data-selected={rangeValid && number >= Number(startLine) && number <= Number(endLine)} disabled={busy} onClick={() => pickLine(number)} aria-label={`${number}행 선택`} aria-describedby={`line-${version.id}-${number}`} aria-pressed={rangeValid && number >= Number(startLine) && number <= Number(endLine)}><span className={s.lineNumber}>{number}</span><span id={`line-${version.id}-${number}`} className={s.lineText}>{line || " "}</span></button>; })}
                  </div>
                  <div className={s.readerFoot}><span>{linePage * PAGE_LINES + 1}–{Math.min((linePage + 1) * PAGE_LINES, version.lines.length)}행 / {version.lines.length}행</span><div><button type="button" className={s.iconButton} disabled={linePage === 0} aria-label="이전 원문 100줄" onClick={() => setLinePage((page) => page - 1)}><ChevronLeft size={17} /></button><button type="button" className={s.iconButton} disabled={(linePage + 1) * PAGE_LINES >= version.lines.length} aria-label="다음 원문 100줄" onClick={() => setLinePage((page) => page + 1)}><ChevronRight size={17} /></button></div></div>
                  <form className={s.composer} onSubmit={(event) => { event.preventDefault(); void addNote(); }}><fieldset disabled={disabled || oldVersion || !activeSource.included}>
                    <div className={s.composerHeading}><h3>이 원문에서 남길 맥락</h3><span>직접 작성</span></div><p className={s.fieldHelp}>원문의 시작 줄과 끝 줄을 차례로 누르거나 숫자로 지정해 주세요.</p>
                    <div className={s.rangeFields}><label>시작 줄<input type="number" min="1" max={version.lines.length} value={startLine} onChange={(event) => { setStartLine(event.target.value); setLineAnchor(null); const line = Number(event.target.value); if (line >= 1 && line <= version.lines.length) setLinePage(Math.floor((line - 1) / PAGE_LINES)); }} required /></label><span>—</span><label>끝 줄<input type="number" min="1" max={version.lines.length} value={endLine} onChange={(event) => { setEndLine(event.target.value); setLineAnchor(null); const line = Number(event.target.value); if (line >= 1 && line <= version.lines.length) setLinePage(Math.floor((line - 1) / PAGE_LINES)); }} required /></label><label className={s.kindSelect}>맥락 종류<select value={noteKind} onChange={(event) => setNoteKind(event.target.value as FindingKind)}>{Object.entries(kindLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
                    {!rangeValid && <p className={s.warningText}>{rangeBoundsValid ? "선택한 구간에는 공백만 있습니다. 내용이 있는 원문 구간을 선택해 주세요." : "이 원문에 있는 시작 줄과 끝 줄을 순서대로 입력해 주세요."}</p>}
                    <label className={s.noteLabel}>맥락 내용<textarea rows={3} value={noteText} placeholder="이 자료에서 확인한 내용이나 내 해석을 적어 주세요." onChange={(event) => setNoteText(event.target.value)} required /></label>
                    <div className={s.composerFoot}><span>{rangeValid ? `${startLine}–${endLine}행을 근거로 연결합니다.` : "줄 범위를 먼저 선택해 주세요."}</span><button className={s.primaryButton} disabled={!rangeValid || !noteText.trim()}><Plus size={17} />맥락 남기기</button></div>
                    <div className={s.aiEntry}><div><strong>사용하는 AI와 함께 검토하기</strong><p>{reviewPack ? "보관한 검토팩을 아래에서 열 수 있습니다." : "원문과 질문을 복사하고, 받은 답변을 근거와 함께 가져옵니다."}</p></div><button type="button" className={s.secondaryButton} disabled={!rangeValid || !!reviewPack || !!packError || packLoadedId !== project.id || questionDraft !== project.question} onClick={preparePack}>선택 구간으로 검토팩 준비</button></div>
                    <div className={s.aiEntry}><div><strong>이 컴퓨터에서 바로 생성하기</strong><p>{localAi.reason}</p></div><button type="button" className={s.secondaryButton} disabled={!localAi.available || !rangeValid || !!aiRequest || questionDraft !== project.question} onClick={() => {
                      try { setAiRequest({ request: buildAiRequest(project, activeSource.id, Number(startLine), Number(endLine)), path: activeSource.path }); setError(""); }
                      catch (cause) { setError(messageOf(cause)); setErrorKind("input"); }
                    }}>선택 구간으로 AI 초안 준비</button></div>
                    {questionDraft !== project.question && <p className={s.fieldHelp}>작성 중인 결정 질문을 먼저 저장하면 AI 초안이나 검토팩을 준비할 수 있습니다.</p>}
                  </fieldset>{!activeSource.included && <p className={s.warningText}>검토에서 제외한 자료입니다. 목록에서 다시 포함하면 맥락을 작성할 수 있습니다.</p>}</form>
                </> : <div className={s.unread}><FileText size={30} /><h3>{version.status === "error" ? "이 자료를 읽지 못했습니다." : "이번 읽기에서 제외했습니다."}</h3><p>{version.reason}</p><p>원문을 읽은 것처럼 처리하지 않습니다. UTF-8 MD·TXT 파일로 다시 가져와 주세요.</p></div>}
              </> : <div className={s.inspectorEmpty}><FileText size={32} /><h3>자료 옆에서 원문을 읽습니다.</h3><p>왼쪽 목록의 파일을 열면 읽힌 내용과 줄 번호가 나타납니다. 인용할 부분을 선택해 맥락을 남겨 주세요.</p></div>}
            </section>
          </div><div className={s.sectionFoot}><span>자료 읽기와 AI 초안 생성은 별개입니다. 모든 맥락은 근거를 보고 직접 확인해 주세요.</span><button type="button" className={s.textButton} onClick={() => go("context")}>맥락 검토하기<ArrowRight size={18} /></button></div>
        </>}
      </section>}

      {ready && project && view === "context" && <section aria-labelledby="context-heading">
        <div className={s.sectionHeading}><div><h2 id="context-heading" ref={contentHeading} tabIndex={-1}>근거를 곁에 두고, 맥락을 검토합니다.</h2><p>자료 내용과 내 해석을 구분하고, 함께 볼 문장을 직접 확인해 주세요.</p></div><div className={s.reviewCount}><strong>{findingConfirmedCount}<span> / {project.findings.length}</span></strong><span>내용 확인</span></div></div>
        <div className={s.reviewLayout}><div className={s.findings}>{project.findings.length ? project.findings.map((finding) => <FindingEntry key={finding.id} project={project} finding={finding} state={findingStates.get(finding.id)!} busy={disabled} onChange={(id, patch) => change((current) => updateFinding(current, id, patch), "맥락의 검토 상태를 저장했습니다.")} onEvidence={openEvidence} />) : <div className={s.contextEmpty}><Link2 size={28} /><h3>아직 남긴 맥락이 없습니다.</h3><p>자료의 원문에서 줄을 선택하고, 확인한 내용이나 질문을 남겨 보세요.</p><button type="button" className={s.secondaryButton} onClick={() => go("sources")}>자료에서 시작하기<ArrowRight size={16} /></button></div>}</div>
          <aside className={s.reviewAside}><span className={s.eyebrow}>검토의 기준</span><h3>근거는 그대로,<br />생각은 더 선명하게.</h3><p>문장을 바꾸면 확인이 풀립니다. 원문이 달라진 항목은 다시 살펴본 뒤 현재 자료로 작성해 주세요.</p><p>확인하지 않을 항목은 검토에서 제외할 수 있습니다. 제외한 항목은 검토본에 담기지 않습니다.</p></aside>
        </div>
        <form className={s.questionSection} onSubmit={(event) => { event.preventDefault(); void change((current) => updateProject(current, { question: questionDraft }), "결정할 질문을 저장했습니다.", { onSuccess: (next) => setQuestionDraft(next.question) }); }}><div><h3>이 맥락으로, 무엇을 함께 정할까요?</h3><p>검토본의 중심이 될 질문 하나를 남겨 주세요.</p></div><fieldset disabled={disabled}><label>결정할 질문<textarea rows={3} value={questionDraft} onChange={(event) => setQuestionDraft(event.target.value)} placeholder="함께 판단하거나 결정해야 할 것은 무엇인가요?" /></label><div className={s.questionActions}><span>{questionDraft === project.question ? project.question ? "저장된 질문입니다." : "아직 질문을 남기지 않았습니다." : "질문을 저장해 주세요."}</span><button className={s.secondaryButton} disabled={questionDraft === project.question}>질문 저장</button></div></fieldset></form>
        {comparisonPendingCount > 0 && <p className={s.warningText}>{comparisonPendingCount}개 비교 항목도 확인이 필요합니다. <button type="button" className={s.textButton} onClick={() => go("comparison")}>비교에서 확인하기</button></p>}
        {approvalActions}
      </section>}

      {ready && project && <ComparisonWorkspace key={project.id} active={view === "comparison"} onDraftChange={setComparisonDraftPending} project={project} disabled={disabled}
        headingRef={comparisonHeading} questionDraft={questionDraft} onQuestionDraft={setQuestionDraft}
        onSaveQuestion={() => change((current) => updateProject(current, { question: questionDraft }), "결정할 질문을 저장했습니다.", { onSuccess: (next) => setQuestionDraft(next.question) })}
        onAdd={(input) => change((current) => addComparison(current, input), "근거에 연결한 비교를 저장했습니다. 내용을 별도로 확인해 주세요.")}
        onUpdate={(id, patch) => change((current) => updateComparison(current, id, patch), "비교의 검토 상태를 저장했습니다.")}
        onPreparePack={prepareMultiPack} onEvidence={openEvidence}
        packAvailable={!reviewPack && !packError && packLoadedId === project.id} />}
      {ready && project && view === "comparison" && approvalActions}

      {ready && project && view === "brief" && <section className={s.briefSection} aria-labelledby="brief-heading"><div className={s.sectionHeading}><div><span className={s.eyebrow}>{approved === "current" ? "현재 버전의 검토를 마쳤습니다" : approved === "stale" ? "이전 검토 기록" : "확인한 맥락을 한곳에"}</span><h2 id="brief-heading" ref={contentHeading} tabIndex={-1}>{approved === "current" ? "함께 볼 맥락이 준비되었습니다." : approved === "stale" ? "자료가 달라져, 다시 검토가 필요합니다." : "검토한 내용을 기록합니다."}</h2></div>{approved === "current" && <button type="button" className={s.primaryButton} disabled={disabled} onClick={download}><ArrowDownToLine size={18} />Markdown 다운로드</button>}</div>
        {approved === "stale" && <div className={s.inlineWarning}><p>아래는 이전에 확정한 기록입니다. 변경된 자료·맥락·질문을 검토하고 다시 확정해 주세요.</p><button type="button" className={s.secondaryButton} onClick={() => go("context")}>다시 검토하기<ArrowRight size={16} /></button></div>}
        {project.approval ? <article className={s.briefPaper}><div className={s.briefTop}><BrandWordmark /><span>{approved === "current" ? "확정한 검토본" : "이전 검토본"}<br />{formatDate(project.approval.createdAt)}</span></div><p className={s.briefProject}>{project.approval.title}</p><h3>{project.approval.question}</h3><p className={s.briefIntro}>직접 확인한 맥락 {project.approval.findings.length}개{(project.approval.comparisons?.length ?? 0) > 0 && ` · 자료 비교 ${project.approval.comparisons!.length}개`} · 원문 버전과 인용을 함께 기록했습니다.</p>
          <div className={s.briefFindings}>{project.approval.findings.map((finding) => <section key={finding.id}><span className={s.eyebrow}>{kindLabels[finding.kind]}</span><h4>{finding.text}</h4><p className={s.findingOrigin}>{originLabel(finding.provenance, true)}</p>{finding.provenance && <GenerationScope project={project} provenance={finding.provenance} />}{finding.evidence.map((ref, index) => <div className={s.evidenceQuote} key={index}><button type="button" className={s.evidenceLink} onClick={() => openEvidence(ref)}><Link2 size={14} /><span>{project.sources.find((source) => source.id === ref.sourceId)?.path ?? "원문"} · {ref.startLine}–{ref.endLine}행</span></button><blockquote tabIndex={0} aria-label="인용한 원문">{ref.quote}</blockquote></div>)}</section>)}</div>
          {(project.approval.comparisons?.length ?? 0) > 0 && <div className={s.briefFindings} aria-label="확정한 자료 비교">
            {project.approval.comparisons!.map((comparison) => <section key={comparison.id}>
              <span className={s.eyebrow}>{{ common: "공통점", difference: "이견", open: "미결정 사항" }[comparison.kind]}</span><h4>{comparison.text}</h4>
              <p className={s.findingOrigin}>{comparison.provenance ? `AI 비교 답변 가져오기 · 외부 실행 출처 미확인 · 사용자 입력: ${comparison.provenance.sourceLabel || "기록하지 않음"} · ${comparison.provenance.editedByUser ? "사람이 편집 후 확인" : "가져온 뒤 내용 확인"}` : "직접 비교·확인"}</p>
              <div className={s.comparisonPreviewEvidence}>{comparison.evidence.map((ref) => <div className={s.evidenceQuote} key={ref.sourceId}>
                <button type="button" className={s.evidenceLink} onClick={() => openEvidence(ref)}><Link2 size={14} /><span>{project.sources.find((source) => source.id === ref.sourceId)?.path ?? "원문"} · {ref.startLine}–{ref.endLine}행</span></button>
                <blockquote tabIndex={0} aria-label="비교에 인용한 원문">{ref.quote}</blockquote>
              </div>)}</div>
              <details className={s.generationScope}><summary>비교에 사용한 전체 범위</summary><p>당시 질문: {comparison.question}</p>{comparison.basis.map((ref) => <p key={ref.sourceId}>{project.sources.find((source) => source.id === ref.sourceId)?.path ?? "원문"} · {ref.startLine}–{ref.endLine}행 · 버전 {ref.versionId}</p>)}</details>
            </section>)}
          </div>}
          <footer className={s.briefFoot}>이 브라우저에서 직접 검토한 기록입니다. 다른 사람의 확인이나 동의를 뜻하지 않습니다.</footer></article> : <div className={s.contextEmpty}><Check size={28} /><h3>아직 확정한 검토본이 없습니다.</h3><p>근거가 있는 맥락을 확인하고, 결정할 질문을 저장한 뒤 현재 검토본을 확정해 주세요.</p><button type="button" className={s.secondaryButton} onClick={() => go("context")}>맥락 검토하기<ArrowRight size={16} /></button></div>}
      </section>}
      {ready && project && packLoadedId === project.id && reviewPack?.contractVersion === 1 && <ReviewPackPanel pack={reviewPack} project={project} initialOpen={packInitialOpen} disabled={disabled} onApply={async (pack, raw, label) => {
        const ok = await change((current) => addImportedAnswer(current, pack, raw, label), "가져온 답변을 미확인 초안으로 저장했습니다. 근거와 내용을 직접 확인해 주세요.", { requiredPackId: pack.request.requestId, unchanged: "이미 담은 답변입니다. 기존 문장과 사람의 편집·확인 기록을 유지합니다." });
        if (ok) go("context"); return ok;
      }} onDiscard={async () => {
        const ok = await packChange(() => deleteReviewPack(project.id, reviewPack.request.requestId, project.revision), "보관한 검토팩만 삭제했습니다. 검토에 담은 문장은 그대로 남습니다.");
        if (ok) setReviewPack(null); return ok;
      }} />}
      {ready && project && packLoadedId === project.id && reviewPack?.contractVersion === 2 && <ComparisonPackPanel pack={reviewPack} project={project} initialOpen={packInitialOpen} disabled={disabled} onApply={async (pack, raw, label) => {
        const ok = await change((current) => addImportedComparisons(current, pack, raw, label), "가져온 비교 초안을 확인 전 상태로 저장했습니다.", { requiredPackId: pack.request.requestId, unchanged: "이미 담은 비교 답변입니다. 기존 편집·확인 기록을 유지합니다." });
        if (ok) go("comparison"); return ok;
      }} onDiscard={async () => {
        const ok = await packChange(() => deleteReviewPack(project.id, reviewPack.request.requestId, project.revision), "보관한 비교팩만 삭제했습니다. 저장한 비교 문장은 그대로 남습니다.");
        if (ok) setReviewPack(null); return ok;
      }} />}
      {ready && project && (packError || packNeedsReload) && <section className={s.recovery} aria-label="검토팩 보관 상태">
        <h3>보관한 검토팩 확인</h3><p role="alert">{packError || "다른 탭의 변경을 확인해 주세요. 작성 중인 답변을 먼저 복사해 보관한 뒤 저장된 작업과 검토팩을 다시 불러올 수 있습니다."}</p>
        {packRecovery && <>
          <button type="button" className={s.secondaryButton} disabled={busy} onClick={downloadPackBackup}>검토팩 원본 다운로드</button>
          <label className={s.recoveryConfirmation}><input type="checkbox" checked={packBackupConfirmed} disabled={!packBackupStarted || disabled} onChange={(event) => setPackBackupConfirmed(event.target.checked)} />원본 파일을 보관했으며, 읽지 못한 검토팩만 지우는 데 동의합니다.</label>
          <button type="button" className={s.secondaryButton} disabled={disabled || !packBackupStarted || !packBackupConfirmed} onClick={resetPack}>읽지 못한 검토팩 정리</button>
        </>}
        <p className={s.fieldHelp}>자료와 검토 기록은 따로 보관합니다. 다른 검토팩을 불러오면 현재 창의 미저장 답변은 사라지므로 필요한 내용은 먼저 복사해 주세요.</p>
        <button type="button" className={s.textButton} disabled={busy} onClick={refreshPack}>보관된 검토팩 다시 불러오기</button>
      </section>}
      {ready && project && aiRequest && <LocalAiPanel key={aiRequest.request.requestId} request={aiRequest.request} sourcePath={aiRequest.path} project={project} disabled={disabled} onDiscard={() => setAiRequest(null)} onApply={async (request, result) => {
        const ok = await change((current) => addAiDrafts(current, request, result), "로컬 AI 초안을 저장했습니다. 근거와 문장을 직접 확인해 주세요.", { unchanged: "이미 담은 AI 초안입니다. 같은 초안을 다시 만들지 않았습니다." });
        if (ok) go("context"); return ok;
      }} />}
      <footer className={s.footer}><p>자료와 검토 기록은 이 브라우저에 저장됩니다. 다른 기기로 동기화되지 않습니다.</p><button type="button" className={s.textButton} onClick={() => setDialog("help")}>현재 지원 범위<CircleHelp size={15} /></button></footer>
    </main>

    {dialog === "help" && <Modal title="이 작업 공간에 대해" onClose={() => setDialog(null)}><div className={s.helpContent}><p>beforeMeet은 흩어진 작업 자료를 근거와 함께 검토하는 공간입니다. 원문을 읽고 직접 맥락을 작성하거나 검토팩을 복사해 받은 AI 답변을 가져올 수 있습니다. 로컬 실행에서는 이 컴퓨터의 AI로 초안을 만들 수 있습니다.</p><h3>지금 할 수 있는 것</h3><p>UTF-8 MD·TXT 파일과 폴더 가져오기, 대화 붙여넣기, 줄 인용, 맥락 확인과 검토본 다운로드를 지원합니다. 같은 결정 질문 아래 2–4개 자료의 구간을 선택해 공통점·이견·미결정 사항을 직접 비교하거나 AI 비교팩으로 답변을 가져올 수 있습니다. 파일당 1 MiB, 한 번에 200개·총 5 MiB까지 읽습니다.</p><h3>자료를 어디에 전달할지 직접 선택합니다</h3><p>원문과 검토 기록, 보관한 검토팩은 이 브라우저의 저장 공간에 남습니다. 검토팩을 복사해 다른 AI 서비스에 직접 붙여넣으면 그 서비스로 자료가 전달되며 해당 서비스의 이용 한도와 데이터 처리 조건이 적용됩니다. 앱은 이를 자동 전송하지 않습니다. 로컬 AI를 요청하면 선택한 구간과 저장된 질문만 이 컴퓨터의 실행 프로그램과 모델에 전달합니다. 외부 AI 서버로 전송하지 않습니다. 저장 전 생성 결과는 로컬 실행 프로세스에 최대 10분 남습니다. 사이트 데이터를 지우면 작업도 사라지므로 필요한 검토본은 다운로드해 주세요.</p><h3>다음으로 준비하는 기능</h3><p>다른 문서 형식, 계정과 GitHub 연결은 아직 제공하지 않습니다. 공개 웹에서는 로컬 AI를 실행하지 않습니다. 로컬 AI 초안도 사람이 별도로 확인해야 검토본에 담깁니다.</p></div><button type="button" className={s.primaryButton} onClick={() => setDialog(null)}>확인했습니다</button></Modal>}
    {dialog === "paste" && <Modal title="대화 붙여넣기" error={error} onClose={() => { if (!busy) setDialog(null); }}><form onSubmit={async (event) => { event.preventDefault(); const bytes = new TextEncoder().encode(pasteText); const name = /\.(md|txt)$/i.test(pasteName.trim()) ? pasteName.trim() : `${pasteName.trim()}.txt`; if (await importInputs([{ path: `대화/${name}`, size: bytes.byteLength, read: async () => bytes.buffer }])) { setPasteText(""); setDialog(null); } }}><fieldset disabled={disabled} className={s.dialogFields}><p>필요한 대화만 붙여넣어 주세요. 사람이 한 말과 AI의 답변을 함께 남기면 원문에서 흐름을 읽기 좋습니다.</p><label>자료 이름<input value={pasteName} onChange={(event) => setPasteName(event.target.value)} required /></label><label>대화 원문<textarea value={pasteText} onChange={(event) => setPasteText(event.target.value)} rows={9} required placeholder="실제 대화 내용을 붙여넣어 주세요." /></label><p className={s.fieldHelp}>같은 이름으로 가져오면 내용이 바뀐 경우 새 원문 버전을 남깁니다.</p><button className={s.primaryButton} disabled={!pasteText.trim() || !pasteName.trim()}>텍스트 자료로 가져오기<ArrowRight size={17} /></button></fieldset></form></Modal>}
    {dialog === "title" && project && <Modal title="작업 이름 바꾸기" error={error} onClose={() => { if (!busy) setDialog(null); }}><form onSubmit={async (event) => { event.preventDefault(); if (await change((current) => updateProject(current, { title: titleDraft }), "작업 이름을 저장했습니다.")) setDialog(null); }}><fieldset disabled={disabled} className={s.dialogFields}><label>작업 이름<input value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} required maxLength={120} /></label><button className={s.primaryButton} disabled={!titleDraft.trim()}>이름 저장</button></fieldset></form></Modal>}
    {dialog === "delete" && project && <Modal title="이 브라우저의 작업을 삭제할까요?" onClose={() => { if (!busy) setDialog(null); }}><div className={s.dialogFields}><p>이 작업의 원문 버전, 맥락, 자료 비교, 보관한 팩과 검토본이 함께 삭제됩니다. 필요한 기록은 먼저 다운로드해 주세요.</p><div className={s.inlineActions}><button type="button" className={s.dangerButton} disabled={disabled} onClick={async () => { if (savedRevision.current === null || working.current) return; working.current = true; setBusy(true); setError(""); try { await deleteProject(project.id, savedRevision.current); savedRevision.current = null; setHasSaved(false); const next = createProject("새 작업"); setProject(next); setQuestionDraft(""); setNoteText(""); setFocus(null); setSummary(null); setView("sources"); setDialog(null); setNotice("이 브라우저에서 작업을 삭제했습니다."); } catch (cause) { setError(messageOf(cause)); setErrorKind("storage"); if (cause instanceof Error && cause.name === "StorageConflictError") setConflict(true); setDialog(null); if (reviewPack) setPackNeedsReload(true); } finally { working.current = false; setBusy(false); } }}>작업 삭제</button><button type="button" className={s.secondaryButton} disabled={busy} onClick={() => setDialog(null)}>계속 보관</button></div></div></Modal>}
  </div>;
}
