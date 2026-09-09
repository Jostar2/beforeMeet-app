"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDownToLine, ArrowRight, Check, Copy, FileText, LoaderCircle, X } from "lucide-react";
import { MAX_REPLY_BYTES, validateSourceLabel } from "@/core/exchange";
import s from "./workspace.module.css";

export type ExchangePreview = { count: number; body: ReactNode };
type Props = {
  requestId: string; sourceCaption: string; scope: ReactNode; formattedText: string;
  current: boolean; alreadyApplied: boolean; disabled: boolean; initialOpen?: boolean;
  packName?: "검토팩" | "비교팩"; itemName?: string; titleText?: string; regionName?: string;
  onValidate: (raw: string) => Promise<ExchangePreview>;
  onApply: (raw: string, sourceLabel: string) => Promise<boolean>;
  onDiscard: () => Promise<boolean>;
};
type Preview = ExchangePreview & { replyText: string; sourceLabel: string };
type Action = "validate" | "apply" | "discard";

export default function ExchangePanel({ requestId, sourceCaption, scope, formattedText, current, alreadyApplied, disabled, initialOpen = false, packName = "검토팩", itemName = "초안", titleText = "원문은 함께, 답변은 검토하며.", regionName = "AI 답변 가져오기", onValidate, onApply, onDiscard }: Props) {
  const [open, setOpen] = useState(initialOpen);
  const [replyText, setReplyText] = useState("");
  const [sourceLabel, setSourceLabel] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [copying, setCopying] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const packContent = useRef<HTMLTextAreaElement>(null);
  const lock = useRef<Action | null>(null);
  const copyLock = useRef(false);
  const inputVersion = useRef(0);
  const mounted = useRef(true);
  const id = useId();

  const formatted = { text: formattedText };
  const replyBytes = useMemo(() => new TextEncoder().encode(replyText).length, [replyText]);
  const replyTooLarge = replyBytes > MAX_REPLY_BYTES;
  const applied = accepted || alreadyApplied;
  const busy = action !== null;
  const inputsReadOnly = disabled || !current || applied || action === "apply" || action === "discard";
  const previewMatches = !!preview && preview.replyText === replyText && preview.sourceLabel === sourceLabel;
  const canApply = previewMatches && preview.count > 0 && !disabled && !busy && current && !applied;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      title.current?.focus();
    }
  }, [open]);

  function fold() {
    dialog.current?.close();
    setOpen(false);
    openButton.current?.focus();
  }
  function invalidatePreview() {
    inputVersion.current++;
    setPreview(null); setError(""); setNotice("");
  }
  function selectPack() {
    packContent.current?.focus();
    packContent.current?.select();
  }
  async function copyPack() {
    if (!formatted.text || disabled || !current || copyLock.current || lock.current) return;
    copyLock.current = true; setCopying(true); setCopyFailed(false); setNotice("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([navigator.clipboard.writeText(formatted.text), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("clipboard timeout")), 5000); })]);
      } finally { if (timer) clearTimeout(timer); }
      if (mounted.current) setNotice(`${packName}을 복사했습니다. 사용할 AI 서비스에 직접 붙여넣은 뒤, 받은 답변을 아래로 가져와 주세요.`);
    } catch {
      if (mounted.current) {
        setCopyFailed(true);
        selectPack();
      }
    } finally {
      copyLock.current = false;
      if (mounted.current) setCopying(false);
    }
  }
  function downloadPack() {
    if (!formatted.text || disabled || !current || busy) return;
    try {
      const url = URL.createObjectURL(new Blob([formatted.text], { type: "text/plain;charset=utf-8" }));
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `beforeMeet-${packName === "검토팩" ? "review" : "comparison"}-pack-${requestId}.txt`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`${packName} 파일 다운로드를 시작했습니다. 파일 안의 전체 내용을 사용할 AI에 직접 전달해 주세요.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "검토팩 파일을 다운로드하지 못했습니다. 전체 내용을 직접 선택해 복사해 주세요.");
    }
  }
  async function validateReply() {
    if (lock.current || disabled || !current || applied || !replyText.trim() || replyTooLarge) return;
    const snapshot = { replyText, sourceLabel, version: inputVersion.current };
    lock.current = "validate"; setAction("validate"); setPreview(null); setError(""); setNotice("");
    try {
      validateSourceLabel(snapshot.sourceLabel);
      const reply = await onValidate(snapshot.replyText);
      if (mounted.current && inputVersion.current === snapshot.version) {
        setPreview({ ...reply, replyText: snapshot.replyText, sourceLabel: snapshot.sourceLabel });
        setNotice(reply.count ? `답변 형식과 근거 줄을 확인했습니다. ${reply.count}개 초안을 원문과 함께 검토해 주세요.` : "답변 형식은 올바릅니다. 이 답변에는 가져올 초안이 없습니다.");
      }
    } catch (cause) {
      if (mounted.current && inputVersion.current === snapshot.version) setError(cause instanceof Error ? cause.message : "답변의 형식과 원문 근거를 확인하지 못했습니다. 붙여넣은 답변을 확인해 주세요.");
    } finally {
      lock.current = null;
      if (mounted.current) setAction(null);
    }
  }
  async function apply() {
    if (lock.current || !canApply || !preview) return;
    lock.current = "apply"; setAction("apply"); setError(""); setNotice("");
    try {
      if (await onApply(preview.replyText, preview.sourceLabel.trim())) {
        if (mounted.current) { setAccepted(true); setNotice(`가져온 초안을 ${packName === "비교팩" ? "비교" : "맥락 검토"}에 담았습니다. 원문을 읽고 내용을 직접 확인해 주세요.`); fold(); }
      } else if (mounted.current) setError("초안을 저장하지 못했습니다. 붙여넣은 답변과 미리보기는 그대로 남아 있습니다. 화면의 저장 오류를 확인한 뒤 다시 시도해 주세요.");
    } catch (cause) {
      if (mounted.current) setError(`${cause instanceof Error ? cause.message : "초안을 저장하지 못했습니다."} 붙여넣은 답변과 미리보기는 그대로 남아 있습니다.`);
    } finally {
      lock.current = null;
      if (mounted.current) setAction(null);
    }
  }
  async function discard() {
    if (lock.current || disabled || !confirmDiscard) return;
    lock.current = "discard"; setAction("discard"); setError("");
    try {
      if (await onDiscard()) {
        if (mounted.current) fold();
      } else if (mounted.current) setError("검토팩을 삭제하지 못했습니다. 보관한 검토팩과 붙여넣은 답변은 그대로 남아 있습니다.");
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "검토팩을 삭제하지 못했습니다. 저장 상태를 확인해 주세요.");
    } finally {
      lock.current = null;
      if (mounted.current) setAction(null);
    }
  }

  return <section className={s.aiSession} aria-label={regionName}>
    <div><FileText size={18} aria-hidden="true" /><p><strong>{applied ? "가져온 초안을 검토에 담았습니다" : !current ? `보관한 ${packName}의 원문을 다시 확인해 주세요` : previewMatches ? `가져올 초안 ${preview.count}개` : `${packName}을 이 브라우저에 보관했습니다`}</strong><span>{sourceCaption}</span></p></div>
    <button ref={openButton} type="button" className={s.textButton} onClick={() => setOpen(true)}>{packName} 열기<ArrowRight size={15} aria-hidden="true" /></button>
    {!open && notice && <p className={s.packSessionNotice} role="status">{notice}</p>}
    {open && <dialog ref={dialog} className={`${s.dialog} ${s.aiDialog} ${s.packDialog}`} aria-labelledby={`${id}-title`} onCancel={(event) => { event.preventDefault(); fold(); }}>
      <div className={s.dialogHeading}><div><span className={s.eyebrow}>{regionName}</span><h2 ref={title} id={`${id}-title`} tabIndex={-1}>{titleText}</h2></div><button type="button" className={s.iconButton} onClick={fold} aria-label={`${packName} 접어두기`}><X size={20} aria-hidden="true" /></button></div>
      <div className={s.dialogBody}>
        <p className={s.aiIntro}>선택한 원문과 질문을 복사해 사용하는 AI에 직접 전달하고, 받은 답변을 가져옵니다. 이 화면에서는 AI를 실행하거나 외부 서비스로 자료를 전송하지 않습니다.</p>
        {scope}
        {!current && <p role="alert" className={s.warningText}>검토팩을 준비한 뒤 작업·원문 버전·포함 범위 또는 결정 질문이 바뀌었습니다. 이 팩의 답변은 현재 검토에 담을 수 없습니다. 현재 자료로 검토팩을 새로 준비해 주세요.</p>}
        {applied && <p className={s.packApplied}><Check size={17} aria-hidden="true" /><span>이미 이 {packName}의 답변을 담았습니다. 기존 문장과 사람이 편집·확인한 기록을 보존하기 위해 다시 반영하지 않습니다.</span></p>}

        <section className={s.packStep} aria-labelledby={`${id}-contents-heading`}>
          <div className={s.packStepHeading}><span aria-hidden="true">01</span><h3 id={`${id}-contents-heading`}>보낼 내용을 확인해 주세요.</h3></div>
          <p className={s.fieldHelp}>아래 전체 내용에 원문, 질문, 답변 형식이 함께 들어 있습니다. 복사할 내용을 확인한 뒤 사용할 서비스로 직접 옮겨 주세요.</p>
          <label className={s.packField} htmlFor={`${id}-content`}>{packName} 전체 내용<textarea ref={packContent} id={`${id}-content`} readOnly value={formatted.text} rows={9} spellCheck={false} className={s.packContent} /></label>
          <div className={s.packCopyActions}>
            <button type="button" className={s.secondaryButton} disabled={disabled || !current || copying || busy || !formatted.text} onClick={copyPack}>{copying ? <LoaderCircle size={17} className={s.spinner} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}{packName} 복사</button>
            <button type="button" className={s.textButton} disabled={!formatted.text} onClick={selectPack}>전체 선택</button>
            <button type="button" className={s.textButton} disabled={disabled || !current || busy || !formatted.text} onClick={downloadPack}><ArrowDownToLine size={16} aria-hidden="true" />{packName} 파일 다운로드</button>
          </div>
          {copyFailed && <p role="alert" className={s.warningText}>자동 복사를 사용할 수 없습니다. 위 전체 내용을 선택해 직접 복사하거나 검토팩 파일을 다운로드해 주세요. 붙여넣은 답변은 그대로 남아 있습니다.</p>}
        </section>

        <section className={s.packStep} aria-labelledby={`${id}-reply-heading`}>
          <div className={s.packStepHeading}><span aria-hidden="true">02</span><h3 id={`${id}-reply-heading`}>받은 답변을 가져오세요.</h3></div>
          <p className={s.fieldHelp}>AI가 반환한 JSON 답변 전체를 붙여넣어 주세요. 답변의 형식과 근거 줄을 확인한 뒤, 원문 인용과 함께 미리 보여드립니다.</p>
          <form onSubmit={(event) => { event.preventDefault(); void validateReply(); }}>
            <label className={s.packField} htmlFor={`${id}-source`}>사용한 서비스·모델 이름 <span className={s.packOptional}>선택</span><input id={`${id}-source`} value={sourceLabel} readOnly={inputsReadOnly} maxLength={100} onChange={(event) => { setSourceLabel(event.target.value); invalidatePreview(); }} placeholder="사용한 서비스나 모델 이름을 남겨 주세요" aria-describedby={`${id}-source-help`} /></label>
            <p id={`${id}-source-help`} className={s.fieldHelp}>사용자가 입력한 정보로 보관합니다. 실제 사용한 서비스·모델이나 실행 여부는 beforeMeet이 확인하지 않습니다. {sourceLabel.length}/100자</p>
            <label className={s.packField} htmlFor={`${id}-reply`}>AI 답변<textarea id={`${id}-reply`} value={replyText} readOnly={inputsReadOnly} rows={8} spellCheck={false} onChange={(event) => { setReplyText(event.target.value); invalidatePreview(); }} placeholder="받은 JSON 답변 전체를 붙여넣어 주세요" aria-describedby={`${id}-reply-help`} /></label>
            <p id={`${id}-reply-help`} className={s.fieldHelp}>답변은 최대 {MAX_REPLY_BYTES / 1024} KiB입니다. 검토팩은 새로고침해도 복원되지만, 아직 맥락 검토에 담지 않은 답변·서비스 이름·미리보기는 사라집니다.</p>
            {replyTooLarge && <p role="alert" className={s.warningText}>답변이 {MAX_REPLY_BYTES / 1024} KiB를 넘습니다. 요청한 JSON 답변만 남겨 주세요. 입력한 내용은 자르지 않고 그대로 보존했습니다.</p>}
            <div className={s.packCopyActions}><button type="submit" className={s.secondaryButton} disabled={inputsReadOnly || busy || !replyText.trim() || replyTooLarge}>{action === "validate" && <LoaderCircle size={17} className={s.spinner} aria-hidden="true" />}{action === "validate" ? "답변 확인 중" : packName === "비교팩" ? "비교 답변 검증하기" : "답변 검증하기"}</button></div>
          </form>
        </section>

        {error && <p role="alert" className={s.warningText}>{error}</p>}
        <p role="status" className={notice ? s.packNotice : s.srOnly}>{notice}</p>
        {previewMatches && <section className={s.packStep} aria-labelledby={`${id}-preview-heading`}>
          <div className={s.packStepHeading}><span aria-hidden="true">03</span><h3 id={`${id}-preview-heading`}>{preview.count ? `검토할 ${itemName} ${preview.count}개` : `가져올 ${itemName}이 없습니다.`}</h3></div>
          {preview.count > 0 ? <>
            <p className={s.fieldHelp}>아직 내용 확인 전입니다. 원문 줄이 존재한다는 확인은 문장의 의미가 정확하다는 보증이 아닙니다.</p>
            <div className={s.aiDrafts}>{preview.body}</div>
            <p className={s.fieldHelp}>인용은 보관한 원문에서 그대로 가져왔습니다. 맥락 검토에 담은 뒤 문장을 다듬고 직접 확인하거나 제외할 수 있습니다.</p>
          </> : <p className={s.fieldHelp}>답변 형식은 올바르지만 제안한 문장이 0개입니다. 저장할 초안이나 반영 이력은 만들지 않습니다. 다른 답변을 가져오거나 현재 원문에 직접 맥락을 남길 수 있습니다.</p>}
          <div className={s.aiActions}><button type="button" className={s.primaryButton} disabled={!canApply} onClick={apply}>{action === "apply" && <LoaderCircle size={17} className={s.spinner} aria-hidden="true" />}{applied ? "맥락 검토에 담음" : action === "apply" ? "초안 저장 중" : packName === "비교팩" ? "비교 초안을 검토에 담기" : "초안을 맥락 검토에 담기"}<ArrowRight size={17} aria-hidden="true" /></button></div>
        </section>}

        <div className={s.packDiscard}>
          {confirmDiscard ? <>
            <p>보관한 {packName}을 삭제할까요? 이미 맥락 검토에 담은 문장과 사람의 편집·확인 기록은 그대로 남습니다.{replyText && !applied && " 아직 담지 않은 답변과 미리보기는 함께 사라집니다."}</p>
            <div className={s.packCopyActions}><button type="button" className={s.dangerButton} disabled={disabled || busy} onClick={discard}>{action === "discard" ? `${packName} 삭제 중` : `${packName} 삭제 확인`}</button><button type="button" className={s.textButton} disabled={busy} onClick={() => setConfirmDiscard(false)}>계속 보관</button></div>
          </> : <button type="button" className={s.textButton} disabled={disabled || busy} onClick={() => setConfirmDiscard(true)}>보관한 {packName} 삭제</button>}
        </div>
      </div>
    </dialog>}
  </section>;
}
