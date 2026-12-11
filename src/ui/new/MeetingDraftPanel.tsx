"use client";

import { ArrowRight, Check, Copy, FileArchive, FileText, FolderGit2, LockKeyhole, MessageSquareText, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { MEETING_DRAFT_LIMITS } from "@/domain/meeting-draft";
import type { MeetingDraft, MeetingDraftInput, MeetingDraftEstimate } from "@/domain/meeting-draft";
import type { SettingsView } from "@/domain/view-types";
import { ADMIN_TOKEN_HEADER, ApiError, errorMessage, estimateMeetingDraft, getAdminToken, getSettings, importGithubFolder, isApiError } from "../api";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Collapsible } from "../kit/Collapsible";
import { Dialog } from "../kit/Dialog";
import { DoneNote } from "../kit/DoneNote";
import { FailureNote } from "../kit/FailureNote";
import { TextArea, TextField } from "../kit/Field";
import { UPLOAD_LIMITS } from "@/domain/plan";
import { artifactName, intake, sha256Hex, type IntakeEntry, type IntakeItem } from "../workspace/stance/intake";
import { SAMPLE_AI_CHAT_MEETING, copySampleText, fetchSampleZipFile } from "../samples/sample-kits";
import styles from "./MeetingDraftPanel.module.css";

type Evidence = MeetingDraft["evidence"][number];
type Result = { draft: MeetingDraft; input: MeetingDraftInput; applied: boolean };

const SAMPLE_MEMOS: readonly { label: string; content: string }[] = [
  {
    label: "예시: 부서 합동 예산·행사 조율",
    content: [
      "하반기 지역 문화행사 및 부서 합동 워크숍 운영안 검토.",
      "- 기획·운영팀: 주말 방문객 증가에 대비해 현장 안전 인력 6명 증원과 예비 동선 확보를 요청.",
      "- 재무·회계팀: 올해 행사 총예산 상한(3,500만 원)을 넘기지 않도록 인력 증원 대신 야간 프로그램 축소를 제안.",
      "- 홍보·마케팅팀: 사전 참가 신청 안내 일정을 2주 앞당겨야 목표 모객을 달성할 수 있다는 입장.",
      "- 최종 예산 조정 결정권자와 우천 시 대체 일정 기준은 아직 확정되지 않음.",
    ].join("\n"),
  },
  {
    label: "예시: 고객 환불·운영 정책 개편",
    content: [
      "다음 달부터 적용할 정기 이용권 환불 및 해지 안내 정책 개편 논의.",
      "- 고객지원팀: 해지 신청 후 7일 이내 전액 환불 기준을 유지해야 민원과 이탈을 줄일 수 있다고 봄.",
      "- 재무·법무팀: 이미 혜택을 사용한 건은 일할 공제 기준을 명시해야 손실과 분쟁 소지를 막을 수 있다는 의견.",
      "- 운영·사업팀: 기존 가입자에게는 14일 사전 고지 유예 기간을 둘지, 일괄 적용할지 합의가 필요함.",
    ].join("\n"),
  },
];

function EvidenceList({ evidence, files }: { evidence: Evidence[]; files: MeetingDraftInput["files"] }) {
  return <details className={styles.evidence}><summary>자료 근거 {evidence.length}개</summary>
    {evidence.map((e, i) => <blockquote key={i}><cite>{files[e.fileIndex]?.name} · {e.startLine}–{e.endLine}행</cite>{e.quote}</blockquote>)}
  </details>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** DOCX·PDF·대화 JSON을 서버에서 텍스트로 바꾼다. 응답이 JSON이 아니어도(프록시 오류 페이지 등) 오류 문장으로 바꾼다. */
async function parseFile(name: string, bytes: Uint8Array): Promise<string> {
  const body = new FormData();
  body.append("file", new File([bytes as BlobPart], name.split("/").pop() ?? name));
  const token = getAdminToken();
  let response: Response;
  try {
    response = await fetch("/api/parse", { method: "POST", body, headers: token ? { [ADMIN_TOKEN_HEADER]: token } : {} });
  } catch {
    throw new ApiError("network", "서버에 연결하지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.", 0);
  }
  const data: unknown = await response.json().catch(() => null);
  const message = isRecord(data) && isRecord(data.error) && typeof data.error.message === "string" && data.error.message ? data.error.message : null;
  if (response.status === 403) throw new ApiError("forbidden", message ?? "관리자만 할 수 있습니다. 관리자 토큰을 확인하세요.", 403);
  if (!response.ok || !isRecord(data) || data.ok !== true || typeof data.text !== "string") {
    throw new Error(message ?? `파일에서 텍스트를 읽지 못했습니다(HTTP ${response.status}).`);
  }
  return data.text;
}

async function postGenerateDraft(input: MeetingDraftInput, estimate: MeetingDraftEstimate, signal: AbortSignal): Promise<MeetingDraft> {
  const token = getAdminToken();
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (token) headers[ADMIN_TOKEN_HEADER] = token;
  let response: Response;
  try {
    response = await fetch("/api/meeting-draft", {
      method: "POST",
      headers,
      cache: "no-store",
      credentials: "same-origin",
      signal,
      body: JSON.stringify({ ...input, action: "generate", expectedInputHash: estimate.inputHash, requestId: estimate.requestId }),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError("network", "서버에 연결하지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.", 0);
  }
  const body = await response.json().catch(() => null) as { ok?: boolean; draft?: MeetingDraft; error?: { code?: string; message?: string } } | null;
  if (!response.ok || body?.ok === false || !body?.draft) {
    const code = (body?.error?.code as ApiError["code"] | undefined) ?? (response.status === 403 ? "forbidden" : "internal");
    throw new ApiError(code, body?.error?.message || `요청을 처리하지 못했습니다(HTTP ${response.status}).`, response.status);
  }
  return body.draft;
}

export function MeetingDraftPanel({ editing, onApply, onManual, onForbidden, onDirtyChange, onGithubSourceChange }: {
  editing: boolean; onApply: (draft: MeetingDraft) => boolean; onManual: () => void; onForbidden: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onGithubSourceChange?: (info: { repo: string; branch: string; path: string }) => void;
}) {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [settingsAttempt, setSettingsAttempt] = useState(0);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [files, setFiles] = useState<IntakeItem[]>([]);
  const [excluded, setExcluded] = useState<{ path: string; reason: string }[]>([]);
  const [paste, setPaste] = useState("");
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<"read" | "github" | "estimate" | "generate" | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const lock = useRef(false);
  const draftAbort = useRef<AbortController | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [ghRepo, setGhRepo] = useState("");
  const ghRepoTouched = useRef(false);
  const ghRepoRef = useRef<HTMLInputElement>(null);
  const [ghPath, setGhPath] = useState("");
  const [ghBranch, setGhBranch] = useState("");
  const [ghRepoError, setGhRepoError] = useState<string | null>(null);
  const [ghNotice, setGhNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ input: MeetingDraftInput; estimate: MeetingDraftEstimate } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const sourceTitle = useRef<HTMLHeadingElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const resultTitle = useRef<HTMLHeadingElement>(null);
  const focusResultPending = useRef(false);
  useEffect(() => {
    if (!focusResultPending.current || !result || confirmation) return;
    focusResultPending.current = false;
    const frame = requestAnimationFrame(() => {
      resultTitle.current?.focus();
      resultTitle.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [result, confirmation]);
  useEffect(() => {
    const ac = new AbortController();
    getSettings(ac.signal).then(s => {
      if (ac.signal.aborted) return;
      setSettings(s);
      if (s.github?.defaultRepo && !ghRepoTouched.current) {
        setGhRepo(prev => prev || s.github?.defaultRepo || "");
      }
      setSettingsLoading(false);
    }, e => {
      if (ac.signal.aborted) return;
      setSettingsError(errorMessage(e)); setSettingsLoading(false);
    });
    return () => ac.abort();
  }, [settingsAttempt]);

  useEffect(() => {
    if (busy !== "generate") return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [busy]);

  useEffect(() => () => draftAbort.current?.abort(), []);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(id);
  }, [copied]);

  const hasWork = files.length > 0 || !!paste.trim() || !!instruction.trim() || !!result || !!busy;
  useEffect(() => { onDirtyChange?.(hasWork); }, [hasWork, onDirtyChange]);

  const input = useMemo<MeetingDraftInput>(() => ({
    files: [...files.map(({ name, content }) => ({ name, content })), ...(paste.trim() ? [{ name: "붙여넣은 메모.txt", content: paste.trim() }] : [])],
    instruction: instruction.trim(),
  }), [files, paste, instruction]);
  const sourceCount = input.files.length;
  const overLimit = sourceCount > MEETING_DRAFT_LIMITS.files;
  const stale = !!result && (result.input.instruction !== input.instruction || result.input.files.length !== sourceCount ||
    result.input.files.some((f, i) => f.name !== input.files[i]?.name || f.content !== input.files[i]?.content));

  /** 고른 파일을 읽는다. ZIP은 안의 문서를 꺼내 같은 길(거르기 → 읽기)로 넣는다. */
  async function readFiles(selected: File[]) {
    if (lock.current || !settings) return;
    lock.current = true; setBusy("read"); setError(null);
    try {
      const available = Math.max(0, MEETING_DRAFT_LIMITS.files - sourceCount);
      const zipExcluded: { path: string; reason: string }[] = [];
      const entries: IntakeEntry[] = [];
      for (const f of selected) {
        if (/\.zip$/i.test(f.name)) {
          if (f.size > UPLOAD_LIMITS.zipMaxBytes) { zipExcluded.push({ path: f.name, reason: `ZIP은 ${UPLOAD_LIMITS.zipMaxBytes / 1024 / 1024}MB까지입니다.` }); continue; }
          try {
            const { extractZipBytes } = await import("../workspace/stance/zip");
            entries.push(...extractZipBytes(new Uint8Array(await f.arrayBuffer()), settings.plan, zipExcluded));
          } catch (e) { zipExcluded.push({ path: f.name, reason: e instanceof Error ? e.message : "ZIP을 풀지 못했습니다." }); }
        } else {
          entries.push({ path: f.name, size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()) });
        }
      }
      const denied: { message: string | null } = { message: null };
      const read = await intake(entries, settings.plan, new Set(files.map(f => f.sha256)), async e => {
        try { return await parseFile(e.path, await e.read()); } catch (err) {
          if (isApiError(err) && err.code === "forbidden") denied.message = err.message;
          throw err;
        }
      }, { maxAccepted: available });
      setFiles(previous => [...previous, ...read.accepted]);
      setExcluded([...zipExcluded, ...read.excluded]);
      if (denied.message) onForbidden(denied.message);
    } catch (e) { setError(e instanceof Error ? e.message : "자료를 읽지 못했습니다."); }
    finally { lock.current = false; setBusy(null); }
  }

  /** 샘플 ZIP(public/samples)을 받아 직접 고른 ZIP과 같은 길로 넣는다. */
  async function addSampleZip() {
    if (lock.current || !settings) return;
    setError(null);
    let file: File;
    try { file = await fetchSampleZipFile("meeting"); }
    catch (e) { setError(e instanceof Error ? e.message : "샘플을 불러오지 못했습니다."); return; }
    await readFiles([file]);
  }

  function fillSampleChat() {
    setPaste(SAMPLE_AI_CHAT_MEETING);
    setPasteOpen(true);
    setError(null);
  }

  async function copySampleChat() {
    const ok = await copySampleText(SAMPLE_AI_CHAT_MEETING);
    setCopied(ok);
    if (!ok) setError("클립보드에 복사하지 못했습니다. 「AI 대화 예시 채우기」를 눌러 칸에서 직접 복사하세요.");
  }

  async function importFromGithub() {
    if (lock.current || !settings) return;
    const repo = ghRepo.trim();
    if (!repo) {
      setGhRepoError("GitHub 저장소(owner/repo)를 입력하세요.");
      ghRepoRef.current?.focus();
      return;
    }
    setGhRepoError(null);
    setGhNotice(null);
    setError(null);
    lock.current = true;
    setBusy("github");
    try {
      const res = await importGithubFolder(
        {
          repo,
          path: ghPath.trim() || undefined,
          branch: ghBranch.trim() || undefined,
        },
        { admin: true },
      );
      const available = Math.max(0, MEETING_DRAFT_LIMITS.files - sourceCount);
      const known = new Set(files.map(f => f.sha256));
      const accepted: IntakeItem[] = [];
      const nextExcluded: { path: string; reason: string }[] = [...res.excluded];
      for (const f of res.files) {
        if (!f.content.trim()) {
          nextExcluded.push({ path: f.name, reason: "내용이 비어 있음" });
          continue;
        }
        const sha = await sha256Hex(f.content);
        if (known.has(sha)) {
          nextExcluded.push({ path: f.name, reason: "이미 추가한 자료와 같은 내용" });
          continue;
        }
        if (accepted.length >= available) {
          nextExcluded.push({ path: f.name, reason: `추가할 수 있는 자료 수(${MEETING_DRAFT_LIMITS.files}개)를 초과했습니다.` });
          continue;
        }
        const name = artifactName(f.name);
        const bytes = new TextEncoder().encode(f.content).length;
        known.add(sha);
        accepted.push({ key: `${name}:${sha.slice(0, 12)}`, name, kind: f.kind, content: f.content, bytes, sha256: sha });
      }
      if (accepted.length > 0) setFiles(prev => [...prev, ...accepted]);
      if (nextExcluded.length > 0) setExcluded(prev => [...prev, ...nextExcluded]);
      onGithubSourceChange?.({ repo: res.repo, branch: res.branch, path: ghPath.trim() });
      setGhNotice({
        tone: "success",
        text: accepted.length > 0
          ? `${res.repo} (${res.branch})에서 자료 ${accepted.length}개를 가져왔습니다.`
          : `${res.repo} (${res.branch})에서 새로 추가할 자료가 없습니다.`,
      });
    } catch (e) {
      const msg = errorMessage(e);
      setGhNotice({ tone: "error", text: msg });
      if (isApiError(e) && e.code === "forbidden") onForbidden(e.message);
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  function fail(e: unknown) {
    setError(errorMessage(e));
    if (isApiError(e) && e.code === "forbidden") onForbidden(e.message);
  }

  async function estimate() {
    if (lock.current || !settings || sourceCount === 0 || overLimit) return;
    lock.current = true; setBusy("estimate"); setError(null);
    try { setConfirmation({ input, estimate: await estimateMeetingDraft(input) }); }
    catch (e) { fail(e); }
    finally { lock.current = false; setBusy(null); }
  }

  async function generate() {
    if (!confirmation || lock.current) return;
    const snapshot = confirmation;
    const ac = new AbortController();
    draftAbort.current = ac;
    lock.current = true;
    setConfirmation(null);
    setElapsedSec(0);
    setBusy("generate");
    setError(null);
    try {
      const draft = await postGenerateDraft(snapshot.input, snapshot.estimate, ac.signal);
      if (ac.signal.aborted) return;
      focusResultPending.current = true;
      setResult({ draft, input: snapshot.input, applied: false });
    } catch (e) {
      if (ac.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
      fail(e);
    } finally {
      if (draftAbort.current === ac) draftAbort.current = null;
      lock.current = false;
      setElapsedSec(0);
      setBusy(null);
    }
  }

  function cancelGenerate() {
    draftAbort.current?.abort();
    draftAbort.current = null;
    lock.current = false;
    setElapsedSec(0);
    setBusy(null);
  }

  const canGenerate = sourceCount > 0 && !overLimit;
  const ghLoading = busy === "github";
  const draftBusy = busy === "read" || busy === "estimate" || busy === "generate";
  if (collapsed && editing) return <section className={`${styles.panel} ${styles.compactPanel}`} aria-label={result?.applied ? "초안에 사용한 자료" : "자료로 회의 초안 준비"}>
    <div className={styles.collapsed} data-applied={result?.applied || false}>{result?.applied ? <Check size={20} aria-hidden="true" /> : <FileText size={20} aria-hidden="true" />}<p className={styles.note}>
      <strong>{stale ? "자료가 바뀌어 이전 초안이 남아 있습니다." : result?.applied ? `자료 ${result.input.files.length}개로 초안을 채웠습니다.` : result ? "검토할 초안이 있습니다." : "자료로 초안 만들기"}</strong>
      <span>{result?.applied ? "아래에서 내용을 확인하고 수정하세요." : "필요하면 자료를 추가해 보세요. 작성한 내용은 유지됩니다."}</span>
    </p>
      <Button ref={expandButton} variant="ghost" size="sm" onClick={() => { setCollapsed(false); requestAnimationFrame(() => sourceTitle.current?.focus()); }}>{result ? "자료·초안 다시 보기" : "자료 추가하기"}</Button></div>
  </section>;

  return <div className={styles.stack}>
    <section className={styles.panel} aria-labelledby="draft-panel-title" data-tour="new-draft">
    {/* 큰 제목은 화면 머리의 "새 회의" 하나(E4 6차 덜어내기). 이 구역은 한 문장 제목 + 자료 칸 + 주 버튼 하나, "자료 없이 직접 작성"은 글자 링크. */}
    <div className={styles.header}>
      <h2 id="draft-panel-title" ref={sourceTitle} tabIndex={-1}>자료를 넣으면 안건 초안을 만듭니다</h2>
      {editing ? <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => { setCollapsed(true); requestAnimationFrame(() => expandButton.current?.focus()); }}>자료 접기</Button> : <Button variant="ghost" size="sm" className={styles.manualStart} onClick={() => { setCollapsed(true); onManual(); }} disabled={!!busy}>자료 없이 직접 작성</Button>}
    </div>
    <div>{/* 오른쪽 안내 열을 뺐으므로 두 열 틀(columns)을 쓰지 않는다 */}
      <div className={styles.input}>
        {settingsLoading ? <p className={styles.note} role="status">자료 설정 확인 중…</p> : null}
        {settingsError ? (
          <FailureNote
            title="자료 설정을 확인하지 못했습니다"
            cause={settingsError}
            detail="입력한 내용은 유지됩니다."
            retryable
            retryLabel="다시 확인"
            onRetry={() => { setSettingsError(null); setSettingsLoading(true); setSettingsAttempt(n => n + 1); }}
          />
        ) : null}
        <div className={styles.drop} data-dragging={dragging} onDragOver={e => { e.preventDefault(); if (!busy) setDragging(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }} onDrop={e => { e.preventDefault(); setDragging(false); void readFiles(Array.from(e.dataTransfer.files)); }}>
          <span className={styles.uploadIcon}><Upload size={24} aria-hidden="true" /></span><p className={styles.dropTitle}>파일을 놓거나 선택하세요.</p>
          <Button onClick={() => fileInput.current?.click()} disabled={!!busy || !settings}>파일 선택</Button>
          <input ref={fileInput} type="file" multiple hidden aria-label="회의 준비 자료" onChange={e => { const selected = Array.from(e.target.files ?? []); e.target.value = ""; void readFiles(selected); }} />
          <p className={styles.fileFormats}>AI 대화(JSON) · 문서(TXT · MD{settings?.plan.formats.includes("pdf") ? " · DOCX · 텍스트 PDF" : ""}) · ZIP · 회의록 · 실무 자료</p>
        </div>
        <div className={styles.sampleBar} role="group" aria-label="샘플로 바로 시험하기">
          <span className={styles.sampleLabel}>샘플로 바로 시험하기</span>
          <Button size="sm" variant="ghost" icon={<FileArchive size={14} aria-hidden="true" />} disabled={!!busy || !settings} onClick={() => void addSampleZip()}>샘플 ZIP 바로 올리기</Button>
          <Button size="sm" variant="ghost" icon={<MessageSquareText size={14} aria-hidden="true" />} disabled={!!busy} onClick={fillSampleChat}>AI 대화 예시 채우기</Button>
          <Button size="sm" variant="ghost" icon={copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} onClick={() => void copySampleChat()}>{copied ? "복사됨" : "AI 대화 복사"}</Button>
          <span className={styles.sampleNote}>체험용 샘플 자료입니다. 실제 AI가 읽고 초안을 만듭니다.</span>
          <span className="sr-only" role="status">{copied ? "AI 대화 예시를 복사했습니다." : ""}</span>
        </div>
        <p id="draft-source-count" className={styles.sourceLimit} role="status" aria-atomic="true">{sourceCount ? `자료 ${sourceCount}/${MEETING_DRAFT_LIMITS.files}개 · 메모 포함` : `메모 포함 자료 ${MEETING_DRAFT_LIMITS.files}개까지`} · 스캔 PDF·이미지는 지원하지 않습니다.</p>
        {overLimit ? <Alert tone="warn" title="자료 수를 줄여 주세요">붙여넣은 메모도 자료 1개로 셉니다. 파일을 {sourceCount - MEETING_DRAFT_LIMITS.files}개 제외하거나 메모를 비우면 다시 초안을 만들 수 있습니다. 입력한 내용은 유지됩니다.</Alert> : null}
        {busy === "read" ? <p role="status" className={styles.note}>파일에서 내용을 읽고 있습니다…</p> : null}
        {files.length ? <ul className={styles.files} aria-label="선택한 자료">{files.map(f => <li key={f.key}>
          <FileText size={18} aria-hidden="true" /><div><p className={styles.fileName}>{f.name}</p><p className={styles.note}>{f.content.length.toLocaleString("ko-KR")}자</p>
          <details className={styles.preview}><summary>전송할 내용 보기</summary><pre>{f.content}</pre></details></div>
          <Button variant="ghost" size="sm" aria-label={`${f.name} 제외`} disabled={!!busy} onClick={() => { setFiles(list => list.filter(x => x.key !== f.key)); setError(null); }}><X size={16} aria-hidden="true" /></Button>
        </li>)}</ul> : null}
        {excluded.length ? <Alert tone="warn" title={`자료 ${excluded.length}개를 가져오지 못했습니다`}><ul>{excluded.map((f, i) => <li key={i}>{f.path}: {f.reason}</li>)}</ul></Alert> : null}
        <Collapsible className={styles.pasteFold} title="텍스트 붙여넣기" open={pasteOpen} onOpenChange={setPasteOpen} summary={paste.trim() ? `${paste.trim().length.toLocaleString("ko-KR")}자` : "AI 대화·회의 메모 내용"}>
          <div className={styles.sampleRow}>
            {SAMPLE_MEMOS.map((sample) => (
              <Button key={sample.label} size="sm" variant="secondary" disabled={!!busy} onClick={() => { setPaste(sample.content); setError(null); }}>
                {sample.label}
              </Button>
            ))}
          </div>
          <TextArea id="draft-paste" label="회의 준비 자료" rows={5} value={paste} maxLength={100000} disabled={!!busy} onChange={e => setPaste(e.target.value)} placeholder="이미 정리한 메모나 논의 중인 대화 내용을 붙여 넣으세요." />
        </Collapsible>
        <div data-tour="new-github">
        <Collapsible
          className={styles.pasteFold}
          title="GitHub 저장소에서 가져오기"
          summary={ghRepo.trim() ? ghRepo.trim() : settings?.github?.configured ? "토큰 연결됨 · 비공개 저장소도 읽기" : "공개 저장소는 토큰 없이 바로 읽기"}
          defaultOpen={false}
        >
          <TextField
            ref={ghRepoRef}
            id="draft-gh-repo"
            label="저장소 (owner/repo)"
            value={ghRepo}
            error={ghRepoError}
            disabled={!!busy}
            placeholder="예: owner/repo 또는 https://github.com/owner/repo"
            hint="owner/repo 또는 https://github.com/owner/repo 형식으로 입력하세요."
            autoComplete="off"
            spellCheck={false}
            onChange={e => { ghRepoTouched.current = true; setGhRepo(e.target.value); setGhRepoError(null); setGhNotice(null); }}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void importFromGithub(); } }}
          />
          <div className={styles.ghGrid2}>
            <TextField
              id="draft-gh-path"
              label="폴더/파일 경로"
              optional
              value={ghPath}
              disabled={!!busy}
              placeholder="예: docs"
              hint="비우면 저장소 루트의 문서·코드를 읽습니다."
              autoComplete="off"
              spellCheck={false}
              onChange={e => { setGhPath(e.target.value); setGhNotice(null); }}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void importFromGithub(); } }}
            />
            <TextField
              id="draft-gh-branch"
              label="브랜치"
              optional
              value={ghBranch}
              disabled={!!busy}
              placeholder="기본 main"
              hint="비우면 저장소 기본 브랜치(main)를 읽습니다."
              autoComplete="off"
              spellCheck={false}
              onChange={e => { setGhBranch(e.target.value); setGhNotice(null); }}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void importFromGithub(); } }}
            />
          </div>
          <div>
            <Button
              size="sm"
              variant="secondary"
              icon={<FolderGit2 size={14} aria-hidden="true" />}
              loading={ghLoading}
              loadingLabel="불러오는 중…"
              disabled={Boolean(busy && !ghLoading) || !settings}
              onClick={() => void importFromGithub()}
            >
              불러오기
            </Button>
          </div>
          {ghNotice?.tone === "success" ? <DoneNote announce>{ghNotice.text}</DoneNote> : null}
          {ghNotice?.tone === "error" ? <Alert tone="error" onDismiss={() => setGhNotice(null)}>{ghNotice.text}</Alert> : null}
        </Collapsible>
        </div>
        <Collapsible title="추가로 알려줄 내용" summary={instruction.trim() ? "입력함" : "선택"}>
          <TextArea id="draft-instruction" label="이번에 논의할 범위" optional rows={2} maxLength={2000} value={instruction} disabled={!!busy} onChange={e => setInstruction(e.target.value)} placeholder="예: 예산 상한, 시행 시기, 부서별 역할 분담에 집중해 주세요." />
        </Collapsible>
        {error ? (
          <FailureNote
            title="초안을 준비하지 못했습니다"
            cause={error}
            detail="자료와 작성 중인 내용은 그대로 있습니다."
            retryable={canGenerate && !!settings && !busy}
            retryLabel="다시 시도"
            onRetry={() => void estimate()}
          />
        ) : null}
        {busy === "generate" ? (
          <div className={styles.generating} role="status" aria-live="polite">
            <div className={styles.generatingText}>
              <strong>자료에서 안건 초안을 정리하고 있어요</strong>
              <span>{elapsedSec > 0 ? `경과 ${elapsedSec}초 · 화면을 벗어나지 않아도 바로 취소할 수 있습니다.` : "잠시만 기다려 주세요. 진행 중에도 바로 취소할 수 있습니다."}</span>
            </div>
            <Button size="sm" variant="ghost" onClick={cancelGenerate}>초안 생성 취소</Button>
          </div>
        ) : null}
        <div className={styles.actions}>
          <Button variant={editing || (result && !result.applied) ? "secondary" : "primary"} disabled={!canGenerate || !settings || ghLoading} aria-describedby="draft-source-count" loading={draftBusy} loadingLabel={busy === "read" ? "자료 읽는 중…" : busy === "generate" ? "초안 작성 중…" : "처리량 확인 중…"} onClick={() => void estimate()}>{result ? "자료로 다시 초안 만들기" : "자료로 초안 만들기"}<ArrowRight size={16} aria-hidden="true" /></Button>
        </div>
        <p className={styles.privacy}><LockKeyhole size={14} aria-hidden="true" /><span>전송할 내용과 처리량을 확인한 뒤 AI가 작성합니다. 원문은 회의에 공유되지 않습니다.</span></p>
      </div>
    </div>
    </section>

    {result ? <section className={styles.result} aria-label="자료에서 만든 회의 초안">
      <div><p className={styles.eyebrow}>AI 초안 · 아직 회의를 만들지 않았습니다</p><h3 tabIndex={-1} ref={resultTitle}>{result.draft.title}</h3></div>
      {stale ? <Alert tone="warn" title="자료가 바뀌어 이전 초안입니다">파일·메모 또는 논의 범위가 바뀌었습니다. 변경한 자료로 새 초안을 만든 뒤 적용해 주세요. 이전 초안과 근거는 그대로 남아 있습니다.<div className={styles.actions}><Button size="sm" disabled={!canGenerate || !settings} aria-describedby="draft-source-count" loading={!!busy} onClick={() => void estimate()}>변경한 자료로 다시 만들기</Button></div></Alert> : null}
      <dl className={styles.facts}>{([
        ["목표", result.draft.goal], ["이번에 다루지 않을 것", result.draft.nonGoals], ["성공 기준", result.draft.successCriteria],
      ] as const).filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <EvidenceList evidence={result.draft.evidence} files={result.input.files} />
      <ol className={styles.agenda}>{result.draft.agenda.map((a, i) => <li key={i}><h4>{a.question}</h4>{a.context ? <p className={styles.note}>{a.context}</p> : null}<EvidenceList evidence={a.evidence} files={result.input.files} /></li>)}</ol>
      {result.draft.uncertainties.length ? <div className={styles.questions}><strong>확인이 필요한 내용</strong><ul>{result.draft.uncertainties.map((q, i) => <li key={i}>{q}</li>)}</ul></div> : null}
      <p className={styles.note}>참석자, 일시와 결정권자는 직접 확인해 주세요.{editing ? " 이미 작성한 값은 유지하고, 빈칸과 새 안건만 채웁니다." : " 초안을 가져온 뒤 모든 내용을 수정할 수 있습니다."}</p>
      <div className={styles.actions}><Button variant="primary" disabled={result.applied || stale || !!busy} onClick={() => { if (!stale && onApply(result.draft)) { setResult({ ...result, applied: true }); setCollapsed(true); } }}>{result.applied ? "양식에 반영함" : editing ? "기존 작성 유지하고 초안 추가" : "이 초안으로 작성"}</Button></div>
    </section> : null}

    <Dialog open={!!confirmation} title="이 자료로 초안을 만들까요?" confirmLabel="확인하고 초안 만들기" loading={false} confirmDisabled={!!confirmation?.estimate.blocked} onCancel={() => setConfirmation(null)} onConfirm={() => void generate()}>
      {confirmation ? <div className={styles.estimate}>
        <p className={styles.note}>{settings?.testMode ? "테스트 모드에서는 외부 AI를 호출하지 않고 고정된 초안을 보여줍니다. " : "아래 자료의 텍스트를 서버에 설정된 AI 서비스(Claude 구독 CLI, Anthropic API 또는 OpenAI API)로 보내 분석합니다. "}원문과 초안은 서버에 저장하지 않으며, 이 화면을 나가면 사라집니다.</p>
        <ul>{confirmation.input.files.map((f, i) => <li key={i}>{f.name} · {f.content.length.toLocaleString("ko-KR")}자</li>)}</ul>
        {confirmation.input.instruction ? <div><p className={styles.note}>이번에 논의할 범위</p><p className={styles.instructionPreview}>{confirmation.input.instruction}</p></div> : null}
        <dl><div><dt>이번 처리량</dt><dd>{confirmation.estimate.runChars.toLocaleString("ko-KR")}자</dd></div><div><dt>실행 후 이번 달 남는 양</dt><dd>{confirmation.estimate.monthRemainingAfter.toLocaleString("ko-KR")}자</dd></div><div><dt>예상 추가 요금</dt><dd>{confirmation.estimate.overageKRW.toLocaleString("ko-KR")}원 · 실제 청구 없음</dd></div></dl>
        {confirmation.estimate.blocked ? <Alert tone="warn">{confirmation.estimate.blocked.message}</Alert> : null}
      </div> : null}
    </Dialog>
  </div>;
}
