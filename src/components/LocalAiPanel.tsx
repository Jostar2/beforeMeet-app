"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Cpu, LoaderCircle, X } from "lucide-react";
import { AI_LIMITS, LOCAL_AI_MODEL, validateAiResult, type AiDraftRequest, type AiDraftResult } from "@/core/ai";
import { isRecord } from "@/core/provenance";
import type { Project } from "@/core/model";
import s from "./workspace.module.css";

export function useLocalAiAvailability() {
  const [state, setState] = useState({ available: false, reason: "로컬 AI는 이 컴퓨터에서 로컬 실행으로 열었을 때 사용할 수 있습니다." });
  useEffect(() => {
    if (!["localhost", "127.0.0.1"].includes(window.location.hostname)) return;
    const controller = new AbortController();
    void fetch("/api/local-ai", { signal: controller.signal }).then(async (response) => {
      const data: unknown = await response.json();
      if (!controller.signal.aborted) setState({ available: response.ok && isRecord(data) && data.available === true,
        reason: response.ok ? "Qwen 3.5 · 이 컴퓨터에서 실행" : apiMessage(data) });
    }).catch(() => { if (!controller.signal.aborted) setState({ available: false, reason: "로컬 AI에 연결하지 못했습니다. Ollama 실행 후 이 페이지를 다시 열어 주세요." }); });
    return () => controller.abort();
  }, []);
  return state;
}
function apiMessage(value: unknown) {
  return isRecord(value) && isRecord(value.error) && typeof value.error.message === "string"
    ? value.error.message : "로컬 AI 요청을 처리하지 못했습니다.";
}
const labels = { fact: "자료 내용", interpretation: "해석", question: "확인할 질문" };

export default function LocalAiPanel({ request, sourcePath, project, disabled, onApply, onDiscard }: {
  request: AiDraftRequest; sourcePath: string; project: Project; disabled: boolean;
  onApply: (request: AiDraftRequest, result: AiDraftResult) => Promise<boolean>;
  onDiscard: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [started, setStarted] = useState(false);
  const [result, setResult] = useState<AiDraftResult | null>(null);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState(false);
  const [applying, setApplying] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const source = project.sources.find((item) => item.id === request.sourceId);
  const stale = project.id !== request.projectId || project.question !== request.question || !source?.included || source.currentVersionId !== request.versionId;
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);
  useEffect(() => () => controller.current?.abort(), []);

  async function generate() {
    if (controller.current || stale || disabled) return;
    const abort = new AbortController(); controller.current = abort;
    setStarted(true); setWaiting(true); setError("");
    const timer = setTimeout(() => abort.abort(), 200_000);
    try {
      const response = await fetch("/api/local-ai", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request), signal: abort.signal });
      const data: unknown = await response.json();
      if (!response.ok) throw new Error(apiMessage(data));
      const verified = await validateAiResult(request, data);
      if (!abort.signal.aborted) setResult(verified);
    } catch (cause) {
      setError(abort.signal.aborted ? "응답 기다림을 중단했습니다. 로컬 생성은 계속될 수 있습니다. 같은 요청의 결과를 다시 확인할 수 있습니다."
        : cause instanceof Error ? cause.message : "결과를 받지 못했습니다. 같은 요청으로 다시 확인해 주세요.");
    } finally { clearTimeout(timer); controller.current = null; setWaiting(false); }
  }
  async function apply() {
    if (!result || stale || disabled || applying) return;
    setApplying(true); setError("");
    try {
      if (await onApply(request, result)) { setApplied(true); setOpen(false); }
      else setError("초안을 저장하지 못했습니다. 화면 상단의 저장 오류를 확인해 주세요. 이 창의 결과는 남아 있어 다시 저장할 수 있습니다.");
    } finally { setApplying(false); }
  }
  return <section className={s.aiSession} aria-label="로컬 AI 요청">
    <div><Cpu size={18} /><p><strong>{applied ? "AI 초안을 검토에 담았습니다" : waiting ? "이 컴퓨터에서 초안을 만들고 있습니다" : result ? "AI 초안이 도착했습니다" : "로컬 AI 요청"}</strong><span>{sourcePath} · {request.startLine}–{request.endLine}행</span></p></div>
    <button type="button" className={s.textButton} onClick={() => setOpen(true)}>{applied ? "생성 기록 보기" : "요청 열기"}<ArrowRight size={15} /></button>
    {open && <dialog ref={dialog} className={`${s.dialog} ${s.aiDialog}`} aria-labelledby="local-ai-title" onCancel={(event) => { event.preventDefault(); setOpen(false); }}>
      <div className={s.dialogHeading}><div><span className={s.eyebrow}>이 컴퓨터에서 · {LOCAL_AI_MODEL}</span><h2 id="local-ai-title">원문에서, 검토할 초안으로.</h2></div><button type="button" className={s.iconButton} onClick={() => setOpen(false)} aria-label="AI 요청 접어두기"><X size={20} /></button></div>
      <div className={s.dialogBody}>
        <p className={s.aiIntro}>선택한 원문과 저장된 질문을 이 컴퓨터의 AI로 전달합니다. 외부 AI 서비스로 보내지 않습니다. 생성한 문장은 근거를 읽고 직접 확인해 주세요.</p>
        <dl className={s.aiScope}><div><dt>선택한 자료</dt><dd>{sourcePath} · 버전 {(source?.versions.findIndex((v) => v.id === request.versionId) ?? -1) + 1}</dd></div><div><dt>읽을 범위</dt><dd>{request.startLine}–{request.endLine}행 · {new TextEncoder().encode(request.text).length.toLocaleString()}바이트</dd></div><div><dt>저장된 질문</dt><dd>{request.question || "질문 없이 원문만 검토합니다."}</dd></div></dl>
        <details className={s.aiSource}><summary>전달할 원문 전체 보기</summary><pre tabIndex={0}>{request.text}</pre></details>
        {stale && <p role="alert" className={s.warningText}>요청을 준비한 뒤 작업·자료·결정 질문이 바뀌었습니다. 이 결과는 현재 검토에 담을 수 없습니다. 현재 원문으로 새 요청을 준비해 주세요.</p>}
        {error && <p role="alert" className={s.warningText}>{error}</p>}
        {result ? <>
          <div className={s.aiResultHeading}><h3>{result.findings.length ? `검토할 초안 ${result.findings.length}개` : "이 구간에서 초안을 만들지 못했습니다"}</h3><span>생성 {Math.round(result.elapsedMs / 1000)}초 · 아직 내용 확인 전</span></div>
          <div className={s.aiDrafts}>{result.findings.map((finding, index) => <article key={index}><span className={s.eyebrow}>{labels[finding.kind]}</span><p>{finding.text}</p><blockquote><span>근거 · {finding.sourceLine}행</span>{request.text.split("\n")[finding.sourceLine - request.startLine]}</blockquote></article>)}</div>
          {!result.findings.length && <p className={s.fieldHelp}>추가로 검토할 내용이 있는 구간을 선택하거나 직접 맥락을 남겨 주세요.</p>}
          <p className={s.fieldHelp}>인용문은 원문에서 그대로 가져왔습니다. 해석과 질문의 정확성을 보증하지는 않습니다. 검토에 담은 뒤 문장을 다듬거나 제외할 수 있습니다.</p>
          <div className={s.aiActions}><button type="button" className={s.primaryButton} disabled={disabled || applying || stale || applied || !result.findings.length} onClick={apply}>{applied ? "검토에 담음" : applying ? "초안 저장 중" : "초안을 맥락 검토에 담기"}<ArrowRight size={17} /></button></div>
        </> : <div className={s.aiActions}><button type="button" className={s.primaryButton} disabled={waiting || stale || disabled} onClick={generate}>{waiting && <LoaderCircle size={17} className={s.spinner} />}{waiting ? "로컬 AI 생성 중" : started ? "같은 요청의 결과 다시 확인" : "이 구간으로 AI 초안 만들기"}</button>{waiting && <button type="button" className={s.textButton} onClick={() => controller.current?.abort()}>기다림 중단</button>}</div>}
        <p role="status" className={s.fieldHelp}>{waiting ? "첫 실행은 모델을 준비하느라 시간이 걸릴 수 있습니다. 접어두고 다른 자료를 볼 수 있습니다." : `한 번에 최대 ${AI_LIMITS.maxSelectionLines}줄·${AI_LIMITS.maxSelectionBytes.toLocaleString()}바이트를 선택할 수 있습니다.`}</p>
        <p className={s.fieldHelp}>저장 전 결과는 이 페이지를 새로고침하면 사라집니다. 로컬 실행 프로세스에는 결과를 최대 10분 보관하며, 같은 요청을 다시 확인할 때 사용합니다.</p>
        <div className={s.aiDiscard}><button type="button" className={s.textButton} disabled={waiting || applying} onClick={onDiscard}>{applied ? "생성 창 닫기" : "이 요청 닫고 새로 준비하기"}</button></div>
      </div>
    </dialog>}
  </section>;
}
