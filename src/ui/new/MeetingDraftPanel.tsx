"use client";

import { ArrowRight, Check, FileText, LockKeyhole, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { MEETING_DRAFT_LIMITS } from "@/domain/meeting-draft";
import type { MeetingDraft, MeetingDraftInput, MeetingDraftEstimate } from "@/domain/meeting-draft";
import type { SettingsView } from "@/domain/view-types";
import { ADMIN_TOKEN_HEADER, errorMessage, estimateMeetingDraft, generateMeetingDraft, getAdminToken, getSettings, isApiError } from "../api";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Collapsible } from "../kit/Collapsible";
import { Dialog } from "../kit/Dialog";
import { TextArea } from "../kit/Field";
import { intake, type IntakeItem } from "../workspace/stance/intake";
import styles from "./MeetingDraftPanel.module.css";

type Evidence = MeetingDraft["evidence"][number];
type Result = { draft: MeetingDraft; input: MeetingDraftInput; applied: boolean };

function EvidenceList({ evidence, files }: { evidence: Evidence[]; files: MeetingDraftInput["files"] }) {
  return <details className={styles.evidence}><summary>자료 근거 {evidence.length}개</summary>
    {evidence.map((e, i) => <blockquote key={i}><cite>{files[e.fileIndex]?.name} · {e.startLine}–{e.endLine}행</cite>{e.quote}</blockquote>)}
  </details>;
}

async function parseFile(name: string, bytes: Uint8Array): Promise<string> {
  const body = new FormData();
  body.append("file", new File([bytes as BlobPart], name));
  const token = getAdminToken();
  const response = await fetch("/api/parse", { method: "POST", body, headers: token ? { [ADMIN_TOKEN_HEADER]: token } : {} });
  const data = await response.json();
  if (!response.ok || !data.ok || typeof data.text !== "string") throw new Error(data.error?.message || "파일에서 텍스트를 읽지 못했습니다.");
  return data.text;
}

export function MeetingDraftPanel({ editing, onApply, onManual, onForbidden, onDirtyChange }: {
  editing: boolean; onApply: (draft: MeetingDraft) => boolean; onManual: () => void; onForbidden: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [settingsAttempt, setSettingsAttempt] = useState(0);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [files, setFiles] = useState<IntakeItem[]>([]);
  const [excluded, setExcluded] = useState<{ path: string; reason: string }[]>([]);
  const [paste, setPaste] = useState("");
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<"read" | "estimate" | "generate" | null>(null);
  const lock = useRef(false);
  const [dragging, setDragging] = useState(false);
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
      setSettings(s); setSettingsLoading(false);
    }, e => {
      if (ac.signal.aborted) return;
      setSettingsError(errorMessage(e)); setSettingsLoading(false);
    });
    return () => ac.abort();
  }, [settingsAttempt]);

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

  async function readFiles(selected: File[]) {
    if (lock.current || !settings) return;
    lock.current = true; setBusy("read"); setError(null);
    try {
      const available = Math.max(0, MEETING_DRAFT_LIMITS.files - sourceCount);
      const read = await intake(selected.map(f => ({ path: f.name, size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()) })), settings.plan,
        new Set(files.map(f => f.sha256)), async e => parseFile(e.path, await e.read()), { maxAccepted: available });
      setFiles(previous => [...previous, ...read.accepted]);
      setExcluded(read.excluded);
    } catch (e) { setError(e instanceof Error ? e.message : "자료를 읽지 못했습니다."); }
    finally { lock.current = false; setBusy(null); }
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
    lock.current = true; setBusy("generate"); setError(null);
    try {
      const draft = await generateMeetingDraft(snapshot.input, snapshot.estimate);
      focusResultPending.current = true;
      setResult({ draft, input: snapshot.input, applied: false });
      setConfirmation(null);
    } catch (e) { setConfirmation(null); fail(e); }
    finally { lock.current = false; setBusy(null); }
  }

  const canGenerate = sourceCount > 0 && !overLimit;
  if (collapsed && editing) return <section className={`${styles.panel} ${styles.compactPanel}`} aria-label={result?.applied ? "초안에 사용한 자료" : "자료로 회의 초안 준비"}>
    <div className={styles.collapsed} data-applied={result?.applied || false}>{result?.applied ? <Check size={20} aria-hidden="true" /> : <FileText size={20} aria-hidden="true" />}<p className={styles.note}>
      <strong>{stale ? "자료가 바뀌어 이전 초안이 남아 있습니다." : result?.applied ? `자료 ${result.input.files.length}개로 초안을 채웠습니다.` : result ? "검토할 초안이 있습니다." : "자료로 초안 만들기"}</strong>
      <span>{result?.applied ? "아래에서 내용을 확인하고 수정하세요." : "필요하면 자료를 추가해 보세요. 작성한 내용은 유지됩니다."}</span>
    </p>
      <Button ref={expandButton} variant="ghost" size="sm" onClick={() => { setCollapsed(false); requestAnimationFrame(() => sourceTitle.current?.focus()); }}>{result ? "자료·초안 다시 보기" : "자료 추가하기"}</Button></div>
  </section>;

  return <section className={styles.panel} aria-labelledby="draft-panel-title">
    <div className={styles.header}><div className={styles.headerLine}><p className={styles.eyebrow}><span className={styles.stepMark} aria-hidden="true">01</span>자료에서 시작하기</p>
      {editing ? <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => { setCollapsed(true); requestAnimationFrame(() => expandButton.current?.focus()); }}>자료 접기</Button> : <Button variant="ghost" size="sm" className={styles.manualStart} onClick={() => { setCollapsed(true); onManual(); }} disabled={!!busy}>자료 없이 직접 작성</Button>}</div><h2 id="draft-panel-title" ref={sourceTitle} tabIndex={-1}>회의의 시작은, 이미 가진 자료에서.</h2>
      <p className={styles.note}>기획서나 논의 내용을 넣으면 제목, 목표, 안건과 배경을 초안으로 정리합니다.</p></div>
    <div className={styles.columns}>
      <div className={styles.input}>
        {settingsLoading ? <p className={styles.note} role="status">자료 설정 확인 중…</p> : null}
        {settingsError ? <Alert tone="error" title="자료 설정을 확인하지 못했습니다">{settingsError} 입력한 내용은 유지됩니다.<div className={styles.actions}><Button size="sm" onClick={() => { setSettingsError(null); setSettingsLoading(true); setSettingsAttempt(n => n + 1); }}>다시 확인</Button></div></Alert> : null}
        <div className={styles.drop} data-dragging={dragging} onDragOver={e => { e.preventDefault(); if (!busy) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); void readFiles(Array.from(e.dataTransfer.files)); }}>
          <span className={styles.uploadIcon}><Upload size={24} aria-hidden="true" /></span><p className={styles.dropTitle}>파일을 놓거나 선택하세요.</p>
          <Button onClick={() => fileInput.current?.click()} disabled={!!busy || !settings}>파일 선택</Button>
          <input ref={fileInput} type="file" multiple hidden aria-label="회의 준비 자료" onChange={e => { const selected = Array.from(e.target.files ?? []); e.target.value = ""; void readFiles(selected); }} />
          <p className={styles.fileFormats}>TXT · MD · 코드 · JSON{settings?.plan.formats.includes("pdf") ? " · DOCX · 텍스트 PDF" : ""}</p>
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
        <Collapsible title="텍스트 붙여넣기" summary={paste.trim() ? `${paste.trim().length.toLocaleString("ko-KR")}자` : "회의 메모·대화 내용"}>
          <TextArea id="draft-paste" label="회의 준비 자료" rows={5} value={paste} maxLength={100000} disabled={!!busy} onChange={e => setPaste(e.target.value)} placeholder="이미 정리한 내용이나 논의 중인 대화를 붙여 넣으세요." />
        </Collapsible>
        <Collapsible title="추가로 알려줄 내용" summary={instruction.trim() ? "입력함" : "선택"}>
          <TextArea id="draft-instruction" label="이번에 논의할 범위" optional rows={2} maxLength={2000} value={instruction} disabled={!!busy} onChange={e => setInstruction(e.target.value)} placeholder="예: 일정과 출시 범위에 집중해 주세요." />
        </Collapsible>
        {error ? <Alert tone="error" title="초안을 준비하지 못했습니다">{error} 자료와 작성 중인 내용은 그대로 있습니다.</Alert> : null}
        <div className={styles.actions}>
          <Button variant={editing || (result && !result.applied) ? "secondary" : "primary"} disabled={!canGenerate || !settings} aria-describedby="draft-source-count" loading={!!busy} loadingLabel={busy === "read" ? "자료 읽는 중…" : busy === "generate" ? "초안 작성 중…" : "처리량 확인 중…"} onClick={() => void estimate()}>{result ? "자료로 다시 초안 만들기" : "자료로 초안 만들기"}<ArrowRight size={16} aria-hidden="true" /></Button>
        </div>
        <p className={styles.privacy}><LockKeyhole size={14} aria-hidden="true" /><span>전송할 내용과 처리량을 확인한 뒤 AI가 작성합니다. 원문은 회의에 공유되지 않습니다.</span></p>
      </div>
      <aside className={styles.guide} aria-label="자료로 준비하는 순서"><p className={styles.guideEyebrow}>회의를 만들기까지</p><h3>맥락을 모으고,<br />함께 답할 질문으로.</h3><ol>
        <li><strong>자료 넣기</strong>이미 있는 문서나 메모를 가져옵니다.</li>
        <li><strong>맥락과 질문 확인</strong>AI 초안을 근거와 함께 검토합니다.</li>
        <li><strong>함께할 사람 정하기</strong>내용을 다듬고 회의를 만듭니다.</li>
      </ol><p className={styles.guideFoot}>AI는 초안까지만.<br />무엇을 논의할지는 직접 정합니다.</p></aside>
    </div>

    {result ? <div className={styles.result} aria-label="자료에서 만든 회의 초안">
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
    </div> : null}

    <Dialog open={!!confirmation} title="이 자료로 초안을 만들까요?" confirmLabel="확인하고 초안 만들기" loading={busy === "generate"} confirmDisabled={!!confirmation?.estimate.blocked} onCancel={() => setConfirmation(null)} onConfirm={() => void generate()}>
      {confirmation ? <div className={styles.estimate}>
        <p className={styles.note}>{settings?.testMode ? "테스트 모드에서는 외부 AI를 호출하지 않고 고정된 초안을 보여줍니다. " : "아래 자료의 텍스트를 서버에 설정된 AI 서비스(Claude 구독 CLI, Anthropic API 또는 OpenAI API)로 보내 분석합니다. "}원문과 초안은 서버에 저장하지 않으며, 이 화면을 나가면 사라집니다.</p>
        <ul>{confirmation.input.files.map((f, i) => <li key={i}>{f.name} · {f.content.length.toLocaleString("ko-KR")}자</li>)}</ul>
        {confirmation.input.instruction ? <div><p className={styles.note}>이번에 논의할 범위</p><p className={styles.instructionPreview}>{confirmation.input.instruction}</p></div> : null}
        <dl><div><dt>이번 처리량</dt><dd>{confirmation.estimate.runChars.toLocaleString("ko-KR")}자</dd></div><div><dt>실행 후 이번 달 남는 양</dt><dd>{confirmation.estimate.monthRemainingAfter.toLocaleString("ko-KR")}자</dd></div><div><dt>예상 추가 요금</dt><dd>{confirmation.estimate.overageKRW.toLocaleString("ko-KR")}원 · 실제 청구 없음</dd></div></dl>
        {confirmation.estimate.blocked ? <Alert tone="warn">{confirmation.estimate.blocked.message}</Alert> : null}
        {busy === "generate" ? <p role="status" className={styles.note}>자료의 맥락과 함께 답할 질문을 정리하고 있습니다…</p> : null}
      </div> : null}
    </Dialog>
  </section>;
}
