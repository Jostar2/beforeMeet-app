"use client";
// 담당: B2. 명세: docs/spec/screens.md "분류함 · 여는 사람만" (Linear Triage, Kiro 분석 카드)
import { Plus } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import type { Divergence } from "@/domain/types";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { useAction, useFocusTarget } from "./cases/hooks";
import { CreateDivergence } from "./triage/CreateDivergence";
import { Detail, type Mode } from "./triage/Detail";
import { DoneList } from "./triage/DoneList";
import { Queue, queueButtonId } from "./triage/Queue";
import type { DivergencePrefill } from "./triage/prefill";
import styles from "./triage/triage.module.css";
import { SubmitLock } from "./SubmitLock";
import type { TabProps } from "./types";

const DONE = new Set<Divergence["status"]>(["accepted", "declined", "merged"]);

/** 단축키를 받지 않을 곳: 입력칸, 양식 안, 대화상자 안. */
function ignoreKey(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return true;
  const t = e.target as HTMLElement;
  return !!t.closest("input, textarea, select, [contenteditable='true'], form, dialog");
}

export function TriageTab(props: TabProps) {
  const { view, navigate } = props;
  if (!view.me.isOrganizer) {
    return <EmptyState message="분류함은 회의를 여는 사람만 봅니다. 수락된 갈린 지점은 브리프에서 볼 수 있습니다." />;
  }
  if (!view.me.submitted) return <SubmitLock navigate={navigate} />;
  return <Triage {...props} />;
}

function Triage({ view, token, send, navigate, focusId }: TabProps) {
  const queue = [...view.divergences.filter((d) => d.status === "candidate"), ...view.divergences.filter((d) => d.status === "snoozed")];
  const done = view.divergences.filter((d) => DONE.has(d.status))
    .sort((a, b) => (b.triagedAt ?? "").localeCompare(a.triagedAt ?? ""));

  const [selectedId, setSelectedId] = useState<string | null>(() => (focusId && queue.some((d) => d.id === focusId) ? focusId : null));
  const [mode, setMode] = useState<Mode>(null);
  const [creating, setCreating] = useState(false);
  const [prefill, setPrefill] = useState<DivergencePrefill | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [seenFocus, setSeenFocus] = useState(focusId);
  const snooze = useAction();

  // navigate로 다른 항목이 들어오면 그 항목을 고른다(렌더 중 상태 조정).
  if (focusId !== seenFocus) {
    setSeenFocus(focusId);
    if (focusId && queue.some((d) => d.id === focusId)) { setSelectedId(focusId); setMode(null); }
  }
  useFocusTarget(focusId);

  const index = Math.max(0, queue.findIndex((d) => d.id === selectedId));
  const selected = queue[index] ?? null;

  function select(id: string, focus = false) {
    if (id !== selected?.id) { setMode(null); snooze.clearError(); }
    setSelectedId(id);
    if (focus) requestAnimationFrame(() => document.getElementById(queueButtonId(id))?.focus());
  }

  /** 처리한 항목이 큐를 떠나면 다음(없으면 앞) 항목으로. */
  function advance(message: string) {
    setNotice(message);
    setMode(null);
    const next = queue[index + 1] ?? queue[index - 1] ?? null;
    setSelectedId(next?.id ?? null);
  }

  async function toggleSnooze() {
    if (!selected) return;
    const d = selected;
    const action = d.status === "snoozed" ? "reopen" : "snooze";
    const ok = await snooze.run(() => send({ type: "triage-divergence", divergenceId: d.id, action, category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null }));
    if (ok) {
      if (action === "snooze") advance("보류했습니다. 큐 아래쪽에 남습니다.");
      else setNotice("보류를 풀었습니다. 다시 후보입니다.");
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (ignoreKey(e) || queue.length === 0) return;
    const key = e.code;
    if (key === "KeyJ" || key === "KeyK") {
      e.preventDefault();
      const next = queue[Math.min(queue.length - 1, Math.max(0, index + (key === "KeyJ" ? 1 : -1)))];
      if (next) select(next.id, true);
    } else if (key === "KeyA" || key === "KeyD" || key === "KeyM") {
      e.preventDefault();
      setMode(key === "KeyA" ? "accept" : key === "KeyD" ? "decline" : "merge");
    } else if (key === "KeyS") {
      e.preventDefault();
      void toggleSnooze();
    }
  }

  return (
    <div className={styles.tab} onKeyDown={onKeyDown}>
      <div className={styles.toolbar}>
        <p className={styles.lead}>AI 후보는 수락하기 전까지 브리프에 들어가지 않습니다. 이 영역 안에서 A 수락 · D 기각 · M 병합 · S 보류 · J/K 이동.</p>
        <Button size="sm" icon={<Plus size={14} aria-hidden="true" />} aria-expanded={creating} onClick={() => { setNotice(null); setPrefill(null); setCreating((v) => !v); }}>직접 추가</Button>
      </div>
      {creating ? (
        <CreateDivergence key={prefill?.key ?? "blank"} view={view} send={send} initial={prefill} onCancel={() => { setCreating(false); setPrefill(null); }}
          onDone={(message, id) => { setCreating(false); setPrefill(null); setNotice(message); if (id) requestAnimationFrame(() => document.getElementById(id)?.focus()); }} />
      ) : null}
      <LiveRegion>{notice ? <Alert tone="success" announce={false} onDismiss={() => setNotice(null)}>{notice}</Alert> : null}</LiveRegion>

      <div className={styles.layout}>
        <Queue view={view} items={queue} selectedId={selected?.id ?? null} onSelect={(id) => select(id)}
          onPrefill={(draft) => { setNotice(null); setPrefill(draft); setCreating(true); }} />
        <div className={styles.queue}>
          {snooze.error ? <Alert tone="error" onDismiss={snooze.clearError}>{snooze.error}</Alert> : null}
          {selected ? (
            <Detail key={selected.id} view={view} token={token} send={send} navigate={navigate} d={selected} mode={mode} setMode={setMode}
              onSnooze={() => void toggleSnooze()} snoozing={snooze.pending} onDone={advance} />
          ) : (
            <EmptyState message="분류할 항목이 없습니다. 처리한 항목은 아래 '처리됨'에 있습니다." />
          )}
        </div>
      </div>

      <DoneList view={view} items={done} send={send} onDone={setNotice} />
    </div>
  );
}
