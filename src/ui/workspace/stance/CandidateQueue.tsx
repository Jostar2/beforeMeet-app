"use client";
// 2칸: 입장 후보 · 나만 보임 (Linear Triage 큐). 포함(1), 고쳐서 포함(E), 제외(2), 보류(H), 이동(J/K).
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { StanceCandidate, StanceKind } from "@/domain/types";
import type { TabProps } from "../types";
import { formatLineRange, truncatedEvidenceNote } from "../../format";
import { CANDIDATE_STATUS_LABEL, CARD_KIND_LABEL } from "../../labels";
import { Alert } from "../../kit/Alert";
import { Badge } from "../../kit/Badge";
import { Button } from "../../kit/Button";
import { EmptyState } from "../../kit/EmptyState";
import { Select, TextArea } from "../../kit/Field";
import { KeyHint } from "../../kit/KeyHint";
import { OriginTag } from "../../kit/OriginTag";
import { PrivateZone } from "../../kit/PrivateZone";
import { useAction } from "../overview/hooks";
import { groupOpenCandidates } from "./stance";
import styles from "./Stance.module.css";

const STANCE_KINDS: StanceKind[] = ["requirement", "constraint", "priority", "assumption", "question"];
const KIND_OPTIONS = STANCE_KINDS.map((k) => ({ value: k, label: CARD_KIND_LABEL[k] }));
const domId = (c: { id: string }) => `cand-${c.id}`;

type Mode = { id: string; kind: "edit" | "pick-agenda" } | null;

export function CandidateQueue({ view, send }: Pick<TabProps, "view" | "send">) {
  const groups = groupOpenCandidates(view.candidates, view.agenda);
  const order = groups.flatMap((g) => g.items);
  const total = view.candidates.length;
  const decided = view.candidates.filter((c) => c.status !== "pending").length;
  const pending = view.candidates.filter((c) => c.status === "pending").length;
  const handled = view.candidates.filter((c) => c.status === "included" || c.status === "excluded");

  const [mode, setMode] = useState<Mode>(null);
  const action = useAction();
  const [errorFor, setErrorFor] = useState<string | null>(null);
  // 처리한 뒤 포커스를 옮길 요소 id. 처리한 후보는 목록에서 빠지므로 다음 렌더 뒤에 옮긴다.
  const focusNext = useRef<string | null>(null);
  const setFocusNext = (id: string | null) => { focusNext.current = id; };
  useEffect(() => {
    if (!focusNext.current) return;
    const el = document.getElementById(focusNext.current);
    if (el) {
      el.focus();
      focusNext.current = null;
    }
  });

  function neighbour(id: string): string | null {
    const i = order.findIndex((c) => c.id === id);
    const next = order[i + 1] ?? order[i - 1];
    return next ? domId(next) : null;
  }

  async function resolve(c: StanceCandidate, act: "include" | "exclude" | "defer", edit?: { text: string; kind: StanceKind; agendaId: string | null }) {
    setErrorFor(c.id);
    const stays = act === "defer";
    const next = stays ? domId(c) : neighbour(c.id) ?? "stance-candidates-title";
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
      setFocusNext(next);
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

  return (
    <PrivateZone title="입장 후보" level={2} id="stance-candidates">
      <div className={styles.queueHead}>
        <p className={styles.progress}>
          <span className={styles.progressNum}>확인 {decided}/{total}</span>
          {pending > 0 ? <span className={styles.help}>남은 후보 {pending}개</span> : null}
        </p>
        {order.length > 0 ? (
          <p className={styles.keys} aria-label="단축키: 1 포함, E 고쳐서 포함, 2 제외, H 보류, J 다음, K 이전">
            <KeyHint keys={["1"]} label="포함" />
            <KeyHint keys={["E"]} label="고쳐서" />
            <KeyHint keys={["2"]} label="제외" />
            <KeyHint keys={["H"]} label="보류" />
            <KeyHint keys={["J", "K"]} label="이동" />
          </p>
        ) : null}
      </div>
      <p className={styles.help}>AI가 뽑은 후보입니다. 포함한 것만 공유될 내 입장 카드가 됩니다. 남은 후보가 없어야 제출할 수 있습니다.</p>

      {order.length === 0 ? (
        <EmptyState message={total === 0 ? "아직 후보가 없습니다. 작업물을 올리고 '입장 후보 뽑기'를 누르세요." : "남은 후보가 없습니다. 직접 카드를 더하거나 제출하세요."} />
      ) : (
        <div className={styles.queue} onKeyDown={onKeyDown}>
          {groups.map((g) => (
            <section key={g.agendaId ?? "none"} className={styles.group} aria-label={`안건: ${g.title}`}>
              <h3 className={styles.groupTitle}>{g.title} <span className={styles.count}>{g.items.length}</span></h3>
              <ul className={styles.candList}>
                {g.items.map((c) => (
                  <CandidateItem
                    key={c.id}
                    c={c}
                    view={view}
                    mode={mode?.id === c.id ? mode.kind : null}
                    busy={action.pending}
                    error={errorFor === c.id ? action.error : null}
                    onInclude={() => include(c)}
                    onEdit={() => setMode({ id: c.id, kind: "edit" })}
                    onExclude={() => void resolve(c, "exclude")}
                    onDefer={() => void resolve(c, "defer")}
                    onCancel={() => { setMode(null); setErrorFor(null); setFocusNext(domId(c)); }}
                    onSubmit={(edit, asIs) => void resolve(c, "include", asIs ? { ...edit, text: c.text, kind: c.kind } : edit)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {handled.length > 0 ? (
        <details className={styles.handled}>
          <summary><ChevronDown size={14} aria-hidden="true" />처리함 {handled.length}</summary>
          <ul className={styles.handledList}>
            {handled.map((c) => (
              <li key={c.id}>
                <Badge tone={c.status === "included" ? "success" : "neutral"}>{CANDIDATE_STATUS_LABEL[c.status]}</Badge>
                <span className={c.status === "excluded" ? styles.excluded : undefined}>{c.text}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </PrivateZone>
  );
}

function CandidateItem({ c, view, mode, busy, error, onInclude, onEdit, onExclude, onDefer, onCancel, onSubmit }: {
  c: StanceCandidate; view: TabProps["view"]; mode: "edit" | "pick-agenda" | null; busy: boolean; error: string | null;
  onInclude: () => void; onEdit: () => void; onExclude: () => void; onDefer: () => void; onCancel: () => void;
  onSubmit: (edit: { text: string; kind: StanceKind; agendaId: string | null }, asIs: boolean) => void;
}) {
  const textId = useId();
  const artifactName = (id: string) => view.artifacts.find((a) => a.id === id)?.name ?? null;
  const noEvidence = c.evidence.length === 0;

  return (
    <li>
      <article
        id={domId(c)}
        data-candidate={c.id}
        tabIndex={0}
        className={styles.cand}
        aria-labelledby={textId}
        aria-keyshortcuts="1 E 2 H J K"
      >
        <div className={styles.cardTags}>
          <Badge tone="info">{CARD_KIND_LABEL[c.kind]}</Badge>
          <OriginTag origin="ai" />
          {c.needsConfirmation ? <Badge tone="warn">{noEvidence ? "확인 필요(근거 없음)" : "확인 필요"}</Badge> : null}
          {c.status === "deferred" ? <Badge tone="neutral" outline>보류함</Badge> : null}
        </div>
        <p id={textId} className={styles.cardText}>{c.text}</p>

        {c.evidence.length > 0 ? (
          <details className={styles.evidence}>
            <summary>원문 근거 {c.evidence.length}곳</summary>
            <ul>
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
          </details>
        ) : null}

        {mode ? (
          <EditForm c={c} view={view} pickOnly={mode === "pick-agenda"} busy={busy} onCancel={onCancel} onSubmit={onSubmit} />
        ) : (
          <div className={styles.candActions}>
            <Button size="sm" variant="primary" onClick={onInclude} disabled={busy} aria-keyshortcuts="1">포함</Button>
            <Button size="sm" onClick={onEdit} disabled={busy} aria-keyshortcuts="E">고쳐서 포함</Button>
            <Button size="sm" variant="ghost" onClick={onExclude} disabled={busy} aria-keyshortcuts="2">제외</Button>
            {c.status === "pending" ? <Button size="sm" variant="ghost" onClick={onDefer} disabled={busy} aria-keyshortcuts="H">보류</Button> : null}
          </div>
        )}
        {error ? <Alert tone="error">{error}</Alert> : null}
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
          <Select label="종류" value={kind} options={KIND_OPTIONS} onChange={(e) => setKind(e.target.value as StanceKind)} />
        </>
      )}
      <Select id={`${id}-agenda`} label="안건" value={agendaId} placeholder="안건 고르기" autoFocus={pickOnly}
        options={view.agenda.map((a, i) => ({ value: a.id, label: `${i + 1}. ${a.question}` }))}
        onChange={(e) => { setAgendaId(e.target.value); setErrors((x) => ({ ...x, agenda: undefined })); }} error={errors.agenda}
        hint={pickOnly ? "AI가 안건을 정하지 못한 후보입니다. 어느 안건의 입장인지 고르세요." : undefined} />
      <div className={styles.candActions}>
        <Button type="submit" size="sm" variant="primary" loading={busy}>포함</Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>취소</Button>
      </div>
    </form>
  );
}
