"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowRight, Check, FileText, Link2, LoaderCircle, Pencil, Plus, RotateCcw } from "lucide-react";
import { buildComparisonBasis, COMPARISON_LIMITS, comparisonState } from "@/core/comparison";
import type { Comparison, ComparisonKind, ComparisonSelection, EvidenceRef, Project, ReviewStatus } from "@/core/model";
import s from "./workspace.module.css";
import c from "./comparison.module.css";

type Props = {
  active: boolean;
  project: Project;
  disabled: boolean;
  questionDraft: string;
  onQuestionDraft: (value: string) => void;
  onSaveQuestion: () => Promise<boolean>;
  onAdd: (input: { kind: ComparisonKind; text: string; evidence: EvidenceRef[] }) => Promise<boolean>;
  onUpdate: (id: string, patch: { text?: string; kind?: ComparisonKind; review?: ReviewStatus }) => Promise<boolean>;
  onPreparePack: (selections: ComparisonSelection[]) => Promise<boolean>;
  onEvidence: (ref: EvidenceRef) => void;
  packAvailable: boolean;
  onDraftChange: (pending: boolean) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};
type SelectionDraft = { sourceId: string; versionId: string; path: string; startLine: string; endLine: string };
type Action = "question" | "comparison" | "pack";
type KindFilter = "all" | ComparisonKind;
const kinds: Record<ComparisonKind, string> = { common: "공통점", difference: "이견", open: "미결정사항" };
const stateLabels = { pending: "확인 전", confirmed: "확인함", dismissed: "비교에서 제외", stale: "다시 검토" };
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : "처리하지 못했습니다. 입력을 보관한 뒤 다시 시도해 주세요.";

export default function ComparisonWorkspace({ active, project, disabled, questionDraft, onQuestionDraft, onSaveQuestion, onAdd, onUpdate, onPreparePack, onEvidence, packAvailable, onDraftChange, headingRef }: Props) {
  const id = useId();
  const [selections, setSelections] = useState<SelectionDraft[]>([]);
  const [kind, setKind] = useState<ComparisonKind>("common");
  const [text, setText] = useState("");
  const [entryEdits, setEntryEdits] = useState<Record<string, boolean>>({});
  const reportEntryEdit = useCallback((entryId: string, pending: boolean) => {
    setEntryEdits((current) => !!current[entryId] === pending ? current : { ...current, [entryId]: pending });
  }, []);
  useEffect(() => { onDraftChange(!!text.trim() || Object.values(entryEdits).some(Boolean)); }, [text, entryEdits, onDraftChange]);
  const [filter, setFilter] = useState<KindFilter>("all");
  const [action, setAction] = useState<Action | null>(null);
  const [questionError, setQuestionError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const locked = disabled || action !== null;
  const questionCurrent = !!project.question.trim() && project.question.length <= 240 && questionDraft === project.question;
  const selectedIds = new Set(selections.map((selection) => selection.sourceId));
  const comparisons = project.comparisons ?? [];
  const states = useMemo(() => new Map((project.comparisons ?? []).map((comparison) => [comparison.id, comparisonState(project, comparison)])), [project]);
  const selectionResult = useMemo(() => {
    const ranges = selections.map((selection) => ({ sourceId: selection.sourceId, versionId: selection.versionId, startLine: Number(selection.startLine), endLine: Number(selection.endLine) }));
    try { return { selections: ranges, basis: buildComparisonBasis(project, ranges), error: "" }; }
    catch (cause) { return { selections: ranges, basis: null, error: messageOf(cause) }; }
  }, [project, selections]);
  const canAdd = !locked && questionCurrent && !!selectionResult.basis && !!text.trim() && text.length <= 500;
  const visibleCount = comparisons.filter((comparison) => filter === "all" || comparison.kind === filter).length;
  const confirmedCount = comparisons.filter((comparison) => states.get(comparison.id) === "confirmed").length;

  function chooseSource(sourceId: string, checked: boolean) {
    if (locked) return;
    if (!checked) { setSelections((current) => current.filter((selection) => selection.sourceId !== sourceId)); setError(""); return; }
    const source = project.sources.find((item) => item.id === sourceId);
    const version = source?.versions.find((item) => item.id === source.currentVersionId);
    if (!source?.included || version?.status !== "ready" || selectedIds.has(sourceId) || selections.length >= 4) return;
    setSelections((current) => current.length >= COMPARISON_LIMITS.maxSources || current.some((selection) => selection.sourceId === sourceId) ? current : [...current, { sourceId, versionId: version.id, path: source.path, startLine: "1", endLine: String(Math.min(version.lines.length, 6)) }]);
    setError(""); setNotice("");
  }
  function changeRange(sourceId: string, field: "startLine" | "endLine", value: string) {
    setSelections((current) => current.map((selection) => selection.sourceId === sourceId ? { ...selection, [field]: value } : selection));
    setError(""); setNotice("");
  }
  async function saveQuestion() {
    if (lock.current || disabled || !questionDraft.trim() || questionDraft.length > 240) return;
    lock.current = true; setAction("question"); setQuestionError("");
    try {
      if (!(await onSaveQuestion())) setQuestionError("질문을 저장하지 못했습니다. 입력한 질문은 그대로 남아 있습니다. 저장 오류를 확인해 주세요.");
    } catch (cause) { setQuestionError(`${messageOf(cause)} 입력한 질문은 그대로 남아 있습니다.`); }
    finally { lock.current = false; setAction(null); }
  }
  async function addComparison() {
    if (lock.current || !canAdd || !selectionResult.basis) return;
    lock.current = true; setAction("comparison"); setError(""); setNotice("");
    try {
      if (await onAdd({ kind, text, evidence: selectionResult.basis })) {
        setText(""); setNotice("비교를 확인 전 상태로 저장했습니다. 원문과 비교 내용을 읽고 직접 확인해 주세요.");
        setFilter("all"); requestAnimationFrame(() => listHeading.current?.focus());
      } else setError("비교 내용을 저장하지 못했습니다. 작성한 문장과 선택한 원문은 그대로 남아 있습니다. 저장 오류를 확인한 뒤 다시 시도해 주세요.");
    } catch (cause) { setError(`${messageOf(cause)} 작성한 문장과 선택한 원문은 그대로 남아 있습니다.`); }
    finally { lock.current = false; setAction(null); }
  }
  async function preparePack() {
    if (lock.current || locked || !packAvailable || !questionCurrent || !selectionResult.basis) return;
    lock.current = true; setAction("pack"); setError(""); setNotice("");
    try {
      if (!(await onPreparePack(selectionResult.selections))) setError("비교팩을 준비하지 못했습니다. 선택한 원문과 작성 중인 문장은 그대로 남아 있습니다. 화면의 오류를 확인해 주세요.");
    } catch (cause) { setError(`${messageOf(cause)} 선택한 원문은 그대로 남아 있습니다.`); }
    finally { lock.current = false; setAction(null); }
  }

  return <section hidden={!active} className={c.workspace} aria-labelledby={`${id}-heading`}>
    <div className={s.sectionHeading}><div><h2 id={`${id}-heading`} ref={headingRef} tabIndex={-1}>같은 질문으로, 자료를 비교합니다.</h2><p>원문을 함께 읽고 공통점과 이견, 아직 정하지 않은 점을 남깁니다.</p></div></div>
    <p className={c.meaning}>자료는 사람과 같지 않습니다. 여기서 남긴 공통점이나 이견은 자료를 비교한 기록이며, 사람들의 합의나 동의를 확인한 결과가 아닙니다.</p>

    <form className={c.question} onSubmit={(event) => { event.preventDefault(); void saveQuestion(); }} aria-labelledby={`${id}-question-heading`}>
      <div><span className={s.eyebrow}>비교의 기준</span><h3 id={`${id}-question-heading`}>무엇을 함께 정할까요?</h3><p>모든 선택 자료를 이 질문에 연결합니다. 질문이 바뀌면 이전 비교도 다시 검토해야 합니다.</p></div>
      <div><label htmlFor={`${id}-question`}>비교의 결정 질문<textarea id={`${id}-question`} value={questionDraft} readOnly={locked} rows={3} onChange={(event) => { onQuestionDraft(event.target.value); setQuestionError(""); }} aria-describedby={`${id}-question-help`} /></label>
        <div className={c.questionActions}><p id={`${id}-question-help`} className={s.fieldHelp}>{questionCurrent ? "저장된 질문을 기준으로 비교합니다." : questionDraft.length > 240 ? "질문을 240자 이내로 줄여 주세요." : questionDraft.trim() ? "작성한 질문을 먼저 저장해 주세요." : "비교할 자료가 답해야 할 질문을 남겨 주세요."} <span>{questionDraft.length}/240자</span></p><button type="submit" className={s.secondaryButton} disabled={locked || !questionDraft.trim() || questionDraft.length > 240 || questionDraft === project.question}>{action === "question" && <LoaderCircle size={16} className={s.spinner} aria-hidden="true" />}질문 저장</button></div>
        {questionError && <p role="alert" className={s.warningText}>{questionError}</p>}
      </div>
    </form>

    <section className={c.selection} aria-labelledby={`${id}-selection-heading`}>
      <div className={c.sectionTitle}><div><h3 id={`${id}-selection-heading`}>비교할 원문을 선택하세요.</h3><p>서로 다른 자료 2–4개에서 범위를 지정합니다. 선택한 버전과 줄 구간을 근거로 보관합니다.</p></div><span className={c.selectionCount}>{selections.length}/4개 선택</span></div>
      {project.sources.length ? <fieldset className={c.sourcePicker}><legend className={s.srOnly}>비교할 자료 선택</legend>{project.sources.map((source) => {
        const version = source.versions.find((item) => item.id === source.currentVersionId);
        const chosen = selectedIds.has(source.id);
        const available = source.included && version?.status === "ready";
        const explanation = version?.status === "error" ? "읽기 실패" : version?.status !== "ready" ? "읽기 제외" : !source.included ? "검토에서 제외한 자료" : `${version.readLines}줄 읽음`;
        return <label key={source.id} className={c.sourceChoice}><input type="checkbox" checked={chosen} disabled={locked || (!chosen && (!available || selections.length >= 4))} onChange={(event) => chooseSource(source.id, event.target.checked)} aria-label={`${source.path} 비교에 포함`} /><span><strong>{source.path}</strong><small>{explanation}</small></span></label>;
      })}</fieldset> : <p className={c.empty}>아직 가져온 자료가 없습니다. 자료 화면에서 MD·TXT 파일이나 대화를 가져온 뒤 비교할 수 있습니다.</p>}
      <div className={c.sourceGrid}>{selections.map((selection, index) => {
        const source = project.sources.find((item) => item.id === selection.sourceId);
        const version = source?.versions.find((item) => item.id === selection.versionId);
        const versionIndex = source?.versions.findIndex((item) => item.id === selection.versionId) ?? -1;
        const stale = !source?.included || source.currentVersionId !== selection.versionId || version?.status !== "ready";
        const start = Number(selection.startLine); const end = Number(selection.endLine);
        const validRange = !!version && Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end >= start && end <= version.lines.length;
        const selectedLines = validRange && end - start + 1 <= COMPARISON_LIMITS.maxSourceLines ? version.lines.slice(start - 1, end) : null;
        const previewAvailable = !!selectedLines && new TextEncoder().encode(selectedLines.join("\n")).length <= COMPARISON_LIMITS.maxTotalBytes;
        return <section key={selection.sourceId} className={c.selectedSource} aria-labelledby={`${id}-source-${index}`}>
          <div className={c.sourceTitle}><FileText size={17} aria-hidden="true" /><h4 id={`${id}-source-${index}`}>{source?.path ?? selection.path}</h4><span>{versionIndex >= 0 ? `버전 ${versionIndex + 1}` : "버전 확인 필요"}</span></div>
          <div className={c.rangeFields}><label htmlFor={`${id}-start-${index}`}>시작 줄<input id={`${id}-start-${index}`} type="number" min={1} max={version?.lines.length} value={selection.startLine} readOnly={locked || stale} onChange={(event) => changeRange(selection.sourceId, "startLine", event.target.value)} aria-label={`${selection.path} 시작 줄`} /></label><span aria-hidden="true">—</span><label htmlFor={`${id}-end-${index}`}>끝 줄<input id={`${id}-end-${index}`} type="number" min={1} max={version?.lines.length} value={selection.endLine} readOnly={locked || stale} onChange={(event) => changeRange(selection.sourceId, "endLine", event.target.value)} aria-label={`${selection.path} 끝 줄`} /></label><span className={c.rangeTotal}>전체 {version?.lines.length ?? 0}줄</span></div>
          {stale && <p role="alert" className={s.warningText}>선택한 원문 버전이나 포함 상태가 바뀌었습니다. 이전 원문을 보존했습니다. 이 자료의 선택을 해제한 뒤 현재 자료를 다시 선택해 주세요.</p>}
          {!validRange && <p className={s.warningText}>이 원문에 있는 시작 줄과 끝 줄을 순서대로 입력해 주세요.</p>}
          {validRange && !previewAvailable && <p className={s.warningText}>선택한 구간이 비교 범위를 넘습니다. 자료당 80줄, 합계 8,000바이트 안으로 줄이면 원문 전체를 미리 볼 수 있습니다. 일부만 잘라서 보여주지 않습니다.</p>}
          {previewAvailable && <div className={c.sourceQuote} role="region" aria-label={`${selection.path} 선택한 원문`} tabIndex={0}>{selectedLines.map((line, lineIndex) => <div key={lineIndex}><span className={c.lineNumber} aria-hidden="true">{start + lineIndex}</span><span>{line || " "}</span></div>)}</div>}
        </section>;
      })}</div>
      <p className={s.fieldHelp}>자료당 최대 80줄, 합계 160줄·8,000바이트까지 비교합니다. 선택하지 않은 원문을 읽은 것처럼 처리하지 않습니다.</p>
      {selections.length < 2 ? <p className={c.selectionHint}>{selections.length ? "비교할 자료를 한 개 이상 더 선택해 주세요." : "위 목록에서 같은 질문으로 읽을 자료를 골라 주세요."}</p> : selectionResult.error ? <p role="alert" className={s.warningText}>{selectionResult.error}</p> : <p className={c.selectionHint}>{selectionResult.basis?.length}개 자료의 선택한 원문을 비교할 준비가 되었습니다.</p>}
    </section>

    <section className={c.composer} aria-labelledby={`${id}-composer-heading`}>
      <div className={c.sectionTitle}><div><h3 id={`${id}-composer-heading`}>원문 사이에서 발견한 점을 남기세요.</h3><p>선택한 자료 모두를 근거로 연결합니다. 저장한 뒤 내용을 별도로 확인합니다.</p></div><span className={s.eyebrow}>직접 작성</span></div>
      <form onSubmit={(event) => { event.preventDefault(); void addComparison(); }}>
        <fieldset className={c.kindChoices} disabled={locked}><legend>비교 종류</legend>{Object.entries(kinds).map(([value, label]) => <label key={value}><input type="radio" name={`${id}-kind`} value={value} checked={kind === value} onChange={() => setKind(value as ComparisonKind)} />{label}</label>)}</fieldset>
        <label className={c.textField} htmlFor={`${id}-text`}>비교 내용<textarea id={`${id}-text`} rows={3} value={text} readOnly={locked} onChange={(event) => { setText(event.target.value); setError(""); setNotice(""); }} placeholder="선택한 자료가 같은 점, 다르게 제안한 점, 아직 정하지 않은 점을 적어 주세요." aria-describedby={`${id}-text-help`} /></label>
        <div className={c.composerActions}><p id={`${id}-text-help`} className={s.fieldHelp}>{text.length > 500 ? "비교 내용을 500자 이내로 줄여 주세요." : !questionCurrent ? "저장한 질문과 선택한 원문 2개 이상이 필요합니다." : "줄 인용은 원문에서 그대로 가져옵니다."} <span>{text.length}/500자</span></p><button type="submit" className={s.primaryButton} disabled={!canAdd}>{action === "comparison" ? <LoaderCircle size={17} className={s.spinner} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}비교 남기기</button></div>
      </form>
      <div className={c.packEntry}><div><strong>사용하는 AI와 함께 비교하기</strong><p>선택한 모든 원문과 같은 질문을 검토팩에 담습니다. 전체 내용을 확인한 뒤 직접 복사해 전달합니다.</p>{!packAvailable && <p>보관한 검토팩이 있습니다. 내용을 먼저 확인한 뒤 정리하면 새 비교팩을 준비할 수 있습니다.</p>}</div><button type="button" className={s.secondaryButton} disabled={locked || !questionCurrent || !selectionResult.basis || !packAvailable} onClick={preparePack}>{action === "pack" && <LoaderCircle size={16} className={s.spinner} aria-hidden="true" />}선택 자료로 AI 비교팩 준비<ArrowRight size={16} aria-hidden="true" /></button></div>
      {error && <p role="alert" className={s.warningText}>{error}</p>}
      <p role="status" className={notice ? c.notice : s.srOnly}>{notice}</p>
    </section>

    <section className={c.saved} aria-labelledby={`${id}-saved-heading`}>
      <div className={c.sectionTitle}><div><h3 ref={listHeading} tabIndex={-1} id={`${id}-saved-heading`}>남긴 비교</h3><p>{comparisons.length}개 기록 · {confirmedCount}개 내용 확인. 확인한 현재 비교만 검토본에 담깁니다.</p></div><label className={c.filter}>비교 종류로 보기<select value={filter} onChange={(event) => setFilter(event.target.value as KindFilter)}><option value="all">전체</option>{Object.entries(kinds).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label></div>
      {comparisons.length === 0 ? <p className={c.empty}>아직 남긴 비교가 없습니다. 위에서 서로 다른 자료를 선택하고, 원문에서 발견한 공통점이나 이견을 남겨 보세요.</p> : visibleCount === 0 && <p className={c.empty}>이 종류로 남긴 비교가 없습니다.</p>}
      {comparisons.map((comparison) => <ComparisonEntry key={comparison.id} comparison={comparison} project={project} state={states.get(comparison.id)!} hidden={filter !== "all" && comparison.kind !== filter} disabled={locked} onUpdate={onUpdate} onEvidence={onEvidence} onEditStatus={reportEntryEdit} />)}
    </section>
  </section>;
}

function ComparisonEntry({ comparison, project, state, hidden, disabled, onUpdate, onEvidence, onEditStatus }: { comparison: Comparison; project: Project; state: ReturnType<typeof comparisonState>; hidden: boolean; disabled: boolean; onUpdate: Props["onUpdate"]; onEvidence: Props["onEvidence"]; onEditStatus: (id: string, pending: boolean) => void }) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(comparison.text);
  const [kind, setKind] = useState(comparison.kind);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const working = useRef(false);
  const pendingEdit = editing && (text !== comparison.text || kind !== comparison.kind);
  useEffect(() => { onEditStatus(comparison.id, pendingEdit); }, [comparison.id, pendingEdit, onEditStatus]);
  useEffect(() => () => onEditStatus(comparison.id, false), [comparison.id, onEditStatus]);
  const locked = disabled || saving;
  const provenance = comparison.provenance;
  async function update(patch: Parameters<Props["onUpdate"]>[1]) {
    if (working.current || locked) return false;
    working.current = true; setSaving(true); setError("");
    try {
      const ok = await onUpdate(comparison.id, patch);
      if (!ok) setError("비교의 변경 내용을 저장하지 못했습니다. 입력과 기존 기록은 그대로 남아 있습니다.");
      return ok;
    } catch (cause) { setError(`${messageOf(cause)} 입력과 기존 기록은 그대로 남아 있습니다.`); return false; }
    finally { working.current = false; setSaving(false); }
  }
  return <article className={c.entry} hidden={hidden} data-state={state} aria-labelledby={`${id}-heading`}>
    <div className={c.entryMeta}><span>{kinds[comparison.kind]}</span><span>{state === "confirmed" && <Check size={14} aria-hidden="true" />}{stateLabels[state]}</span></div>
    <p className={c.entryOrigin}>{provenance ? `AI 답변 가져오기 · 외부 실행 출처 미확인${provenance.sourceLabel ? ` · 사용자 입력: ${provenance.sourceLabel}` : ""}${provenance.editedByUser ? " · 사람이 편집함" : ""}` : "직접 작성"}</p>
    {editing ? <form onSubmit={async (event) => { event.preventDefault(); if (await update({ text, kind })) setEditing(false); }}>
      <h4 id={`${id}-heading`} className={s.srOnly}>비교 내용 수정</h4><label className={c.editKind}>비교 종류<select value={kind} disabled={locked || state === "stale"} onChange={(event) => setKind(event.target.value as ComparisonKind)}>{Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className={c.textField} htmlFor={`${id}-edit`}>비교 내용 수정<textarea id={`${id}-edit`} value={text} readOnly={locked || state === "stale"} rows={3} onChange={(event) => setText(event.target.value)} /></label><p className={s.fieldHelp}>{text.length}/500자 · 문장을 바꾸면 내용 확인이 풀립니다.</p>
      <div className={c.entryActions}><button type="submit" className={s.secondaryButton} disabled={locked || state === "stale" || !text.trim() || text.length > 500}>수정 저장</button><button type="button" className={s.textButton} disabled={saving} onClick={() => setEditing(false)}>수정 취소</button></div>
    </form> : <h4 className={c.entryText} id={`${id}-heading`}>{comparison.text}</h4>}
    <p className={c.pinnedQuestion}><span>당시 결정 질문</span>{comparison.question}</p>
    {state === "stale" && <p className={s.warningText}>질문이나 비교에 포함한 원문이 바뀌었습니다. 당시 근거는 그대로 남아 있습니다. 이 항목을 제외하고 현재 질문과 원문으로 새 비교를 남겨 주세요.</p>}
    <div className={c.evidenceGrid}>{comparison.evidence.map((ref, index) => <ComparisonEvidence key={`${ref.sourceId}:${ref.versionId}:${index}`} project={project} reference={ref} onOpen={onEvidence} />)}</div>
    {provenance && <details className={c.basis}><summary>비교팩에 포함한 전체 범위</summary><ul>{comparison.basis.map((ref, index) => <li key={`${ref.sourceId}:${index}`}>{project.sources.find((source) => source.id === ref.sourceId)?.path ?? "보존한 자료"} · {ref.startLine}–{ref.endLine}행</li>)}</ul><p>{new Date(provenance.importedAt).toLocaleString("ko-KR")} 답변 가져옴 · 외부 서비스의 실제 실행은 확인하지 않았습니다.</p></details>}
    {!editing && <div className={c.entryActions}>{state === "dismissed" ? <button type="button" className={s.textButton} disabled={locked} onClick={() => update({ review: "pending" })}><RotateCcw size={16} aria-hidden="true" />다시 검토하기</button> : <>
      <button type="button" className={s.textButton} disabled={locked || state === "stale"} onClick={() => update({ review: state === "confirmed" ? "pending" : "confirmed" })}><Check size={16} aria-hidden="true" />{state === "confirmed" ? "확인 취소" : "비교 내용 확인"}</button>
      <button type="button" className={s.textButton} disabled={locked || state === "stale"} onClick={() => { setText(comparison.text); setKind(comparison.kind); setEditing(true); setError(""); }}><Pencil size={15} aria-hidden="true" />문장 다듬기</button>
      <button type="button" className={s.textButton} disabled={locked} onClick={() => update({ review: "dismissed" })}>비교에서 제외</button>
    </>}</div>}
    {error && <p role="alert" className={s.warningText}>{error}</p>}
  </article>;
}

function ComparisonEvidence({ project, reference: ref, onOpen }: { project: Project; reference: EvidenceRef; onOpen: (reference: EvidenceRef) => void }) {
  const source = project.sources.find((item) => item.id === ref.sourceId);
  const versionIndex = source?.versions.findIndex((item) => item.id === ref.versionId) ?? -1;
  const path = source?.path ?? "보존한 자료";
  return <div className={c.evidence}><button type="button" className={s.evidenceLink} onClick={() => onOpen(ref)}><Link2 size={14} aria-hidden="true" /><span>{path}{versionIndex >= 0 && ` · 버전 ${versionIndex + 1}`} · {ref.startLine}–{ref.endLine}행</span><ArrowRight size={14} aria-hidden="true" /></button><blockquote tabIndex={0} aria-label={`${path} ${ref.startLine}–${ref.endLine}행 원문 인용`}>{ref.quote}</blockquote></div>;
}
