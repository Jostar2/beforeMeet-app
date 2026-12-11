"use client";
// 2단계 후보 확인 (Linear Inbox 행). 왼쪽 종류 글자, 가운데 문장 + 메타(안건 · 근거 파일:줄 · AI 제안), 오른쪽 처리 상태 1개.
// 고른 행(포커스)만 근거와 동작 버튼을 펼친다. 포함(1), 고쳐서 포함(E), 제외(2), 보류(H), 이동(J/K).
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { StanceCandidate, StanceKind } from "@/domain/types";
import type { TabProps } from "../types";
import { formatLineRange, truncatedEvidenceNote } from "../../format";
import { CANDIDATE_STATUS_LABEL, CARD_KIND_LABEL } from "../../labels";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { EmptyState } from "../../kit/EmptyState";
import { Select, TextArea } from "../../kit/Field";
import { KeyHint } from "../../kit/KeyHint";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { OriginTag } from "../../kit/OriginTag";
import { useAction } from "../overview/hooks";
import { agendaShort, groupOpenCandidates } from "./stance";
import styles from "./Stance.module.css";

const STANCE_KINDS: StanceKind[] = ["requirement", "constraint", "priority", "assumption", "question"];
const KIND_OPTIONS = STANCE_KINDS.map((k) => ({ value: k, label: CARD_KIND_LABEL[k] }));
const domId = (c: { id: string }) => `cand-${c.id}`;

type Mode = { id: string; kind: "edit" | "pick-agenda" } | null;

/** 후보 확인 요약: "확인 2/3 · 남은 후보 1개". 단계 줄과 접힌 줄이 같이 쓴다. */
export function candidateSummary(candidates: readonly StanceCandidate[]): string {
  const total = candidates.length;
  if (total === 0) return "";
  const decided = candidates.filter((c) => c.status !== "pending").length;
  const pending = total - decided;
  const included = candidates.filter((c) => c.status === "included").length;
  return pending > 0 ? `확인 ${decided}/${total} · 남은 후보 ${pending}개` : `확인 ${decided}/${total} · 포함 ${included}개`;
}

export function CandidateQueue({ view, send, runStatus, onAllDone }: Pick<TabProps, "view" | "send"> & {
  /** AI 실행 상태 줄(이 단계가 지금 단계일 때) */
  runStatus?: ReactNode;
  /** 마지막 남은 후보를 처리해 포커스를 둘 곳이 없을 때 옮길 요소 id */
  onAllDone?: string;
}) {
  const groups = groupOpenCandidates(view.candidates, view.agenda);
  const order = groups.flatMap((g) => g.items);
  const handled = view.candidates.filter((c) => c.status === "included" || c.status === "excluded");

  const [mode, setMode] = useState<Mode>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const action = useAction();
  const [errorFor, setErrorFor] = useState<string | null>(null);
  // 처리한 뒤 포커스를 옮길 요소 id. 처리한 후보는 목록에서 빠지므로 다음 렌더 뒤에 옮긴다.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    const el = document.getElementById(focusNext.current);
    if (el) {
      // 접는 영역 묶음(div)이면 그 줄의 펼침 버튼으로
      const target = el.hasAttribute("tabindex") || el.matches("button, a[href], input, select, textarea") ? el : el.querySelector<HTMLElement>("button[aria-expanded]") ?? el;
      target.focus();
      focusNext.current = null;
    }
  });

  // 고른 행: 포커스한 행, 없으면 첫 행. 처리해서 빠지면 첫 행으로.
  const selectedId = order.some((c) => c.id === picked) ? picked : order[0]?.id ?? null;

  function neighbour(id: string): StanceCandidate | null {
    const i = order.findIndex((c) => c.id === id);
    return order[i + 1] ?? order[i - 1] ?? null;
  }

  async function resolve(c: StanceCandidate, act: "include" | "exclude" | "defer", edit?: { text: string; kind: StanceKind; agendaId: string | null }) {
    setErrorFor(c.id);
    const stays = act === "defer";
    const next = stays ? c : neighbour(c.id);
    const ok = await action.run(() => send({
      type: "resolve-candidate",
      candidateId: c.id,
      action: act,
      text: edit ? edit.text : null,
      kind: edit ? edit.kind : null,
      agendaId: edit?.agendaId ?? null,
    }));
    if (ok) {
      setMode(null);
      setErrorFor(null);
      if (next) setPicked(next.id);
      focusNext.current = next ? domId(next) : onAllDone ?? "stance-candidates";
    }
  }

  function include(c: StanceCandidate) {
    // 안건 없는 후보는 붙일 안건을 먼저 고른다.
    if (!c.agendaId || !view.agenda.some((a) => a.id === c.agendaId)) setMode({ id: c.id, kind: "pick-agenda" });
    else void resolve(c, "include");
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || action.pending) return;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true'], form")) return;
    const art = target.closest<HTMLElement>("[data-candidate]");
    const id = art?.dataset.candidate;
    const c = id ? order.find((x) => x.id === id) : undefined;
    const code = e.code;
    if (code === "KeyJ" || code === "KeyK") {
      const i = c ? order.indexOf(c) : -1;
      const to = order[code === "KeyJ" ? i + 1 : Math.max(0, i - 1)];
      if (to) { e.preventDefault(); document.getElementById(domId(to))?.focus(); }
      return;
    }
    if (!c || mode?.id === c.id) return;
    if (code === "Digit1" || code === "Numpad1") { e.preventDefault(); include(c); }
    else if (code === "KeyE") { e.preventDefault(); setMode({ id: c.id, kind: "edit" }); }
    else if (code === "Digit2" || code === "Numpad2") { e.preventDefault(); void resolve(c, "exclude"); }
    else if (code === "KeyH" && c.status === "pending") { e.preventDefault(); void resolve(c, "defer"); }
  }

  const artifactName = (id: string) => view.artifacts.find((a) => a.id === id)?.name ?? null;

  return (
    <div className={styles.stepBody}>
      {runStatus}
      {order.length === 0 ? (
        <EmptyState message={view.candidates.length === 0 ? "뽑은 후보가 없습니다. 작업물을 고르고 '입장 후보 뽑기'를 누르세요." : "남은 후보가 없습니다."} />
      ) : (
        <>
          <p className={styles.keys} aria-label="단축키: 1 포함, E 고쳐서 포함, 2 제외, H 보류, J 다음, K 이전">
            <KeyHint keys={["1"]} label="포함" />
            <KeyHint keys={["E"]} label="고쳐서" />
            <KeyHint keys={["2"]} label="제외" />
            <KeyHint keys={["H"]} label="보류" />
            <KeyHint keys={["J", "K"]} label="이동" />
          </p>
          <div onKeyDown={onKeyDown}>
            <ul className={styles.inbox} aria-label="남은 입장 후보">
              {order.map((c) => {
                const first = c.evidence[0];
                const firstName = first ? artifactName(first.artifactId) : null;
                const where = first
                  ? `${firstName ? formatLineRange(firstName, first.startLine, first.endLine) : `지운 작업물:${first.startLine}`}${c.evidence.length > 1 ? ` 외 ${c.evidence.length - 1}곳` : ""}`
                  : null;
                return (
                  <CandidateRow
                    key={c.id}
                    c={c}
                    view={view}
                    selected={c.id === selectedId}
                    where={where}
                    artifactName={artifactName}
                    mode={mode?.id === c.id ? mode.kind : null}
                    busy={action.pending}
                    error={errorFor === c.id ? action.error : null}
                    onFocus={() => setPicked(c.id)}
                    onInclude={() => include(c)}
                    onEdit={() => setMode({ id: c.id, kind: "edit" })}
                    onExclude={() => void resolve(c, "exclude")}
                    onDefer={() => void resolve(c, "defer")}
                    onCancel={() => { setMode(null); setErrorFor(null); focusNext.current = domId(c); }}
                    onSubmit={(edit, asIs) => void resolve(c, "include", asIs ? { ...edit, text: c.text, kind: c.kind } : edit)}
                  />
                );
              })}
            </ul>
          </div>
        </>
      )}

      {handled.length > 0 ? (
        <Collapsible title={`처리함 ${handled.length}`} level={3}>
          <ul className={styles.handledList}>
            {handled.map((c) => (
              <li key={c.id}>
                <span className={styles.handledState}>{CANDIDATE_STATUS_LABEL[c.status]}</span>
                <span className={c.status === "excluded" ? styles.excluded : undefined}>{c.text}</span>
              </li>
            ))}
          </ul>
        </Collapsible>
      ) : null}
    </div>
  );
}

function CandidateRow({ c, view, selected, where, artifactName, mode, busy, error, onFocus, onInclude, onEdit, onExclude, onDefer, onCancel, onSubmit }: {
  c: StanceCandidate; view: TabProps["view"]; selected: boolean; where: string | null; artifactName: (id: string) => string | null;
  mode: "edit" | "pick-agenda" | null; busy: boolean; error: string | null;
  onFocus: () => void; onInclude: () => void; onEdit: () => void; onExclude: () => void; onDefer: () => void; onCancel: () => void;
  onSubmit: (edit: { text: string; kind: StanceKind; agendaId: string | null }, asIs: boolean) => void;
}) {
  const textId = useId();
  const noEvidence = c.evidence.length === 0;
  const state = c.needsConfirmation
    ? <Label tone="attention">{noEvidence ? "확인 필요(근거 없음)" : "확인 필요"}</Label>
    : c.status === "deferred" ? <span className={styles.quietState}>보류함</span> : null;

  return (
    <li className={styles.inboxItem}>
      <article
        id={domId(c)}
        data-candidate={c.id}
        tabIndex={0}
        className={[styles.cand, selected ? styles.candSelected : ""].filter(Boolean).join(" ")}
        aria-labelledby={textId}
        aria-current={selected ? "true" : undefined}
        aria-keyshortcuts="1 E 2 H J K"
        onClick={() => onFocus()}
        onFocus={(e) => { if (e.target === e.currentTarget) onFocus(); }}
      >
        <span className={styles.kind}>{CARD_KIND_LABEL[c.kind]}</span>
        <div className={styles.candMain}>
          <p id={textId} className={styles.candText}>{c.text}</p>
          <Meta as="p" className={styles.candMeta} items={[agendaShort(c.agendaId, view.agenda), where, <OriginTag key="o" origin="ai" />]} />
        </div>
        {state ? <span className={styles.candState}>{state}</span> : null}

        {selected ? (
          <div className={styles.candDetail}>
            {c.evidence.length > 0 ? (
              <ul className={styles.evidence} aria-label="원문 근거">
                {c.evidence.map((ev, i) => {
                  const name = artifactName(ev.artifactId);
                  const cut = truncatedEvidenceNote(ev);
                  return (
                    <li key={`${ev.artifactId}:${ev.startLine}:${i}`}>
                      <span className={styles.evWhere}>{name ? formatLineRange(name, ev.startLine, ev.endLine) : `지운 작업물:${ev.startLine}${ev.endLine !== ev.startLine ? `–${ev.endLine}` : ""}`}</span>
                      {cut ? <span className={styles.evCut}>{cut}</span> : null}
                      <pre className={styles.evQuote}>{ev.quote}</pre>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {mode ? (
              <EditForm c={c} view={view} pickOnly={mode === "pick-agenda"} busy={busy} onCancel={onCancel} onSubmit={onSubmit} />
            ) : (
              <div className={styles.actionsRow}>
                <Button size="sm" variant="primary" onClick={onInclude} disabled={busy} aria-keyshortcuts="1">포함</Button>
                <Button size="sm" onClick={onEdit} disabled={busy} aria-keyshortcuts="E">고쳐서 포함</Button>
                <Button size="sm" variant="ghost" onClick={onExclude} disabled={busy} aria-keyshortcuts="2">제외</Button>
                {c.status === "pending" ? <Button size="sm" variant="ghost" onClick={onDefer} disabled={busy} aria-keyshortcuts="H">보류</Button> : null}
              </div>
            )}
            {error ? <p className={styles.errorText} role="alert">{error}</p> : null}
          </div>
        ) : null}
      </article>
    </li>
  );
}

function EditForm({ c, view, pickOnly, busy, onCancel, onSubmit }: {
  c: StanceCandidate; view: TabProps["view"]; pickOnly: boolean; busy: boolean; onCancel: () => void;
  onSubmit: (edit: { text: string; kind: StanceKind; agendaId: string | null }, asIs: boolean) => void;
}) {
  const id = useId();
  const validAgenda = c.agendaId && view.agenda.some((a) => a.id === c.agendaId) ? c.agendaId : "";
  const [text, setText] = useState(c.text);
  const [kind, setKind] = useState<StanceKind>(c.kind);
  const [agendaId, setAgendaId] = useState(validAgenda);
  const [errors, setErrors] = useState<{ text?: string; agenda?: string }>({});

  function submit(e: FormEvent) {
    e.preventDefault();
    const next = {
      text: !pickOnly && !text.trim() ? "문장을 적으세요." : undefined,
      agenda: agendaId ? undefined : "이 후보를 붙일 안건을 고르세요.",
    };
    setErrors(next);
    if (next.text || next.agenda) {
      document.getElementById(next.text ? `${id}-text` : `${id}-agenda`)?.focus();
      return;
    }
    onSubmit({ text: text.trim(), kind, agendaId: agendaId || null }, pickOnly);
  }

  return (
    <form className={styles.inlineForm} onSubmit={submit} noValidate aria-label={pickOnly ? "붙일 안건 고르기" : "고쳐서 포함"}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      {pickOnly ? null : (
        <>
          <TextArea id={`${id}-text`} label="문장" rows={3} maxLength={1000} value={text} autoFocus
            onChange={(e) => { setText(e.target.value); setErrors((x) => ({ ...x, text: undefined })); }} error={errors.text} />
          <Select label="종류" value={kind} options={KIND_OPTIONS} onValueChange={(nextValue) => setKind(nextValue as StanceKind)} />
        </>
      )}
      <Select id={`${id}-agenda`} label="안건" value={agendaId} placeholder="안건 고르기" autoFocus={pickOnly}
        options={view.agenda.map((a, i) => ({ value: a.id, label: `${i + 1}. ${a.question}` }))}
        onValueChange={(nextValue) => { setAgendaId(nextValue); setErrors((x) => ({ ...x, agenda: undefined })); }} error={errors.agenda}
        hint={pickOnly ? "AI가 안건을 정하지 못한 후보입니다. 어느 안건의 입장인지 고르세요." : undefined} />
      <div className={styles.actionsRow}>
        <Button type="submit" size="sm" variant="primary" loading={busy}>포함</Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>취소</Button>
      </div>
    </form>
  );
}