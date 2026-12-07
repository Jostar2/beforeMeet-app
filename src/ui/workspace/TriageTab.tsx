"use client";
// 담당: B2. 명세: docs/spec/screens.md "분류함 · 여는 사람만" (Linear Triage, Kiro 분석 카드)
// 화면(ui-rules, reference.md "분류함은 Linear Inbox 행 형식"): 안내 한 줄 + 직접 추가 → 탭(후보 n / 처리됨 n)
// → 왼쪽 목록 | 오른쪽 고른 항목 1개의 상세. 단축키는 이 영역 안에서 A 수락 · D 기각 · M 병합 · S 보류 · J/K 이동.
import { Plus } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import type { Divergence } from "@/domain/types";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { Tabs } from "../kit/Tabs";
import { useAction, useFocusTarget } from "./cases/hooks";
import { CreateDivergence } from "./triage/CreateDivergence";
import { Detail, DoneDetail, type Mode } from "./triage/Detail";
import { DoneList } from "./triage/DoneList";
import { acceptFieldId } from "./triage/forms";
import { buildQueue, Queue, queueButtonId, SignalDetail } from "./triage/Queue";
import type { DivergencePrefill } from "./triage/prefill";
import styles from "./triage/triage.module.css";
import { SubmitLock } from "./SubmitLock";
import type { TabProps } from "./types";

const DONE = new Set<Divergence["status"]>(["accepted", "declined", "merged"]);
type View = "queue" | "done";

/** 단축키를 받지 않을 곳: 입력칸, 양식 안, 대화상자 안, 열린 ⋯ 메뉴. */
function ignoreKey(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return true;
  const t = e.target as HTMLElement;
  return !!t.closest("input, textarea, select, [contenteditable='true'], form, dialog, [role='menu']");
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
  const queue = buildQueue(view);
  const done = view.divergences.filter((d) => DONE.has(d.status))
    .sort((a, b) => (b.triagedAt ?? "").localeCompare(a.triagedAt ?? ""));
  const candidates = view.divergences.filter((d) => d.status === "candidate").length;
  const snoozedCount = view.divergences.filter((d) => d.status === "snoozed").length;

  const initialTab = (): View => {
    if (focusId && done.some((d) => d.id === focusId)) return "done";
    if (queue.length > 0 || done.length === 0) return "queue";
    return "done";
  };
  const [tab, setTab] = useState<View>(initialTab);
  const [picked, setPicked] = useState<Record<View, string | null>>(() => ({
    queue: focusId && queue.some((q) => q.id === focusId) ? focusId : null,
    done: focusId && done.some((d) => d.id === focusId) ? focusId : null,
  }));
  const [mode, setMode] = useState<Mode>(null);
  // 좁은 화면: 목록과 상세를 번갈아 보인다. 고르면 상세, "목록으로"면 목록.
  const [detailOpen, setDetailOpen] = useState(!!focusId);
  const [creating, setCreating] = useState(false);
  const [prefill, setPrefill] = useState<DivergencePrefill | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [seenFocus, setSeenFocus] = useState(focusId);
  const snooze = useAction();

  // navigate로 다른 항목이 들어오면 그 항목의 탭으로 가서 고른다(렌더 중 상태 조정).
  if (focusId !== seenFocus) {
    setSeenFocus(focusId);
    const where: View | null = focusId && queue.some((q) => q.id === focusId) ? "queue" : focusId && done.some((d) => d.id === focusId) ? "done" : null;
    if (where && focusId) { setTab(where); setPicked((p) => ({ ...p, [where]: focusId })); setMode(null); setCreating(false); setDetailOpen(true); }
  }
  useFocusTarget(focusId);

  const ids = tab === "queue" ? queue.map((q) => q.id) : done.map((d) => d.id);
  const index = Math.max(0, ids.indexOf(picked[tab] ?? ""));
  const selectedId = ids[index] ?? null;
  const selectedQueue = tab === "queue" ? queue.find((q) => q.id === selectedId) ?? null : null;
  const selectedDone = tab === "done" ? done.find((d) => d.id === selectedId) ?? null : null;
  const selectedDivergence = selectedQueue?.kind === "divergence" ? selectedQueue.d : null;

  function select(id: string, focus = false) {
    if (id !== selectedId) { setMode(null); snooze.clearError(); }
    setCreating(false);
    setPicked((p) => ({ ...p, [tab]: id }));
    if (!focus) setDetailOpen(true);
    if (focus) requestAnimationFrame(() => document.getElementById(queueButtonId(id))?.focus());
  }

  /** 처리한 항목이 큐를 떠나면 다음(없으면 앞) 항목으로. */
  function advance(message: string) {
    setNotice(message);
    setMode(null);
    const next = queue[index + 1] ?? queue[index - 1] ?? null;
    setPicked((p) => ({ ...p, queue: next?.id ?? null }));
  }

  async function toggleSnooze() {
    const d = selectedDivergence;
    if (!d) return;
    const action = d.status === "snoozed" ? "reopen" : "snooze";
    const ok = await snooze.run(() => send({ type: "triage-divergence", divergenceId: d.id, action, category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null }));
    if (ok) {
      if (action === "snooze") advance("보류했습니다. 큐 아래쪽에 남습니다.");
      else setNotice("보류를 풀었습니다. 다시 후보입니다.");
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (ignoreKey(e) || ids.length === 0) return;
    const key = e.code;
    if (key === "KeyJ" || key === "KeyK") {
      e.preventDefault();
      const next = ids[Math.min(ids.length - 1, Math.max(0, index + (key === "KeyJ" ? 1 : -1)))];
      if (next) select(next, true);
      return;
    }
    if (!selectedDivergence || creating) return;
    if (key === "KeyA") {
      e.preventDefault();
      setMode(null);
      setDetailOpen(true);
      requestAnimationFrame(() => document.getElementById(acceptFieldId(selectedDivergence.id))?.focus());
    } else if (key === "KeyD" || key === "KeyM") {
      e.preventDefault();
      setDetailOpen(true);
      setMode(key === "KeyD" ? "decline" : "merge");
    } else if (key === "KeyS") {
      e.preventDefault();
      void toggleSnooze();
    }
  }

  const nothing = queue.length === 0 && done.length === 0;
  const back = () => { setDetailOpen(false); if (selectedId) requestAnimationFrame(() => document.getElementById(queueButtonId(selectedId))?.focus()); };
  const startCreate = () => { setNotice(null); setPrefill(null); setCreating(true); setDetailOpen(true); };
  // 체험 회의에서는 갈린 지점을 직접 만들 수 없다(서버가 거부한다). 버튼을 두지 않는다.
  const addButton = view.demo ? null : (
    <Button size="sm" variant="ghost" icon={<Plus size={14} aria-hidden="true" />} aria-expanded={creating && !prefill} onClick={() => (creating && !prefill ? setCreating(false) : startCreate())}>직접 추가</Button>
  );

  let detail = null;
  if (creating) {
    detail = (
      <CreateDivergence key={prefill?.key ?? "blank"} view={view} send={send} initial={prefill} onCancel={() => { setCreating(false); setPrefill(null); setDetailOpen(false); }}
        onDone={(message, id) => {
          setCreating(false); setPrefill(null); setNotice(message);
          if (id) { setTab("done"); setPicked((p) => ({ ...p, done: id })); requestAnimationFrame(() => document.getElementById(id)?.focus()); }
        }} />
    );
  } else if (selectedQueue?.kind === "signal") {
    detail = <SignalDetail view={view} item={selectedQueue} onBack={back} onPrefill={(draft) => { setNotice(null); setPrefill(draft); setCreating(true); }} />;
  } else if (selectedDivergence) {
    detail = (
      <Detail key={selectedDivergence.id} view={view} token={token} send={send} navigate={navigate} d={selectedDivergence} mode={mode} setMode={setMode}
        onSnooze={() => void toggleSnooze()} snoozing={snooze.pending} onDone={advance} onBack={back} />
    );
  } else if (selectedDone) {
    detail = <DoneDetail key={selectedDone.id} view={view} token={token} send={send} navigate={navigate} d={selectedDone} onDone={setNotice} onBack={back} />;
  }

  return (
    <div className={styles.tab} onKeyDown={onKeyDown}>
      <LiveRegion>{notice ? <Alert tone="success" announce={false} onDismiss={() => setNotice(null)}>{notice}</Alert> : null}</LiveRegion>
      {snooze.error ? <Alert tone="error" onDismiss={snooze.clearError}>{snooze.error}</Alert> : null}
      <p className="sr-only" aria-live="polite">남은 후보 {candidates}{snoozedCount > 0 ? ` · 보류 ${snoozedCount}` : ""}</p>

      {nothing && !creating ? (
        <EmptyState message="갈린 지점 후보가 없습니다. 사례 탭에서 공개된 사례로 'AI로 갈린 지점 찾기'를 돌리면 여기에 들어옵니다."
          action={<span className={styles.actions}><Button variant="primary" size="sm" onClick={() => navigate("cases")}>사례 탭으로 가기</Button>{addButton}</span>} />
      ) : (
        <Tabs label="분류함 목록" idPrefix="triage" value={tab} onChange={(v) => { setTab(v); setMode(null); setCreating(false); setDetailOpen(false); }}
          items={[
            { value: "queue", label: "후보", count: queue.length, countLabel: `${queue.length}개` },
            { value: "done", label: "처리됨", count: done.length, countLabel: `${done.length}개` },
          ]}>
          <div className={[styles.layout, detailOpen ? styles.detailOpen : ""].filter(Boolean).join(" ")}>
            <div className={styles.listCol}>
              {tab === "queue"
                ? <Queue view={view} items={queue} selectedId={selectedId} onSelect={(id) => select(id)} />
                : <DoneList view={view} items={done} selectedId={selectedId} onSelect={(id) => select(id)} />}
              {tab === "queue" && queue.length === 0 ? <p className={styles.muted}>남은 후보가 없습니다. 공개된 사례가 늘면 사례 탭에서 갈린 지점 찾기를 다시 돌리세요.</p> : null}
              {addButton ? <div>{addButton}</div> : null}
            </div>
            <div className={styles.pane}>{detail}</div>
          </div>
        </Tabs>
      )}
    </div>
  );
}
