"use client";
// 담당: B2. 명세: docs/spec/screens.md "분류함 · 여는 사람만" (Linear Triage, Kiro 분석 카드)
// 화면(E4 2차): 맨 위 진행 한 줄("갈린 지점 3개 중 1개 분류함", 갈린 지점 찾기 실행·실패, 모두 분류하면 다음 행동) + 직접 추가
// → 탭(후보 n / 처리됨 n) → 고른 항목 1개의 갈린 지점 카드(위, 문장·근거 인용·수락 양식) → 목록(아래).
// 단축키는 이 영역 안에서 A 수락 · D 기각 · M 병합 · S 보류 · J/K 이동.
import { ArrowRight, Plus } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import type { Divergence } from "@/domain/types";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { RunStatus } from "../kit/RunStatus";
import { Tabs } from "../kit/Tabs";
import { TRIAGE_TEXT } from "../labels";
import { useAction, useFocusTarget } from "./cases/hooks";
import { CreateDivergence } from "./triage/CreateDivergence";
import { Detail, DoneDetail, type Mode } from "./triage/Detail";
import { DoneList } from "./triage/DoneList";
import { acceptFieldId } from "./triage/forms";
import { compareRunState, progressText, triageProgress } from "./triage/model";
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

/**
 * 목록에서 고른 항목의 카드로 포커스를 옮긴다(카드가 목록 위에 있어 고른 결과가 화면 밖일 수 있다).
 * 누른 직후 그 선택이 그려진 커밋의 효과에서 한 번 옮긴다. 다음 프레임·지연에 기대지 않는다.
 */
function useFocusPicked(): (id: string) => void {
  const [target, setTarget] = useState<{ id: string; seq: number } | null>(null);
  useEffect(() => {
    if (!target) return;
    const el = document.getElementById(target.id);
    if (!el) return;
    el.scrollIntoView({ block: "nearest" });
    el.focus({ preventScroll: true });
  }, [target]);
  return (id: string) => setTarget((t) => ({ id, seq: (t?.seq ?? 0) + 1 }));
}

function Triage({ view, token, send, navigate, focusId }: TabProps) {
  const queue = buildQueue(view);
  const done = view.divergences.filter((d) => DONE.has(d.status))
    .sort((a, b) => (b.triagedAt ?? "").localeCompare(a.triagedAt ?? ""));
  const progress = triageProgress(view.divergences);
  const runs = compareRunState(view);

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
  const [creating, setCreating] = useState(false);
  const [prefill, setPrefill] = useState<DivergencePrefill | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [seenFocus, setSeenFocus] = useState(focusId);
  const snooze = useAction();
  const focusPicked = useFocusPicked();

  // navigate로 다른 항목이 들어오면 그 항목의 탭으로 가서 고른다(렌더 중 상태 조정).
  if (focusId !== seenFocus) {
    setSeenFocus(focusId);
    const where: View | null = focusId && queue.some((q) => q.id === focusId) ? "queue" : focusId && done.some((d) => d.id === focusId) ? "done" : null;
    if (where && focusId) { setTab(where); setPicked((p) => ({ ...p, [where]: focusId })); setMode(null); setCreating(false); }
  }
  useFocusTarget(focusId);

  const ids = tab === "queue" ? queue.map((q) => q.id) : done.map((d) => d.id);
  const index = Math.max(0, ids.indexOf(picked[tab] ?? ""));
  const selectedId = ids[index] ?? null;
  const selectedQueue = tab === "queue" ? queue.find((q) => q.id === selectedId) ?? null : null;
  const selectedDone = tab === "done" ? done.find((d) => d.id === selectedId) ?? null : null;
  const selectedDivergence = selectedQueue?.kind === "divergence" ? selectedQueue.d : null;

  /** focus: J/K는 목록 행에 포커스를 둔다. 누른 행(마우스·Enter)은 위 카드로 옮긴다. */
  function select(id: string, focus: "row" | "card") {
    if (id !== selectedId) { setMode(null); snooze.clearError(); }
    setCreating(false);
    setPicked((p) => ({ ...p, [tab]: id }));
    if (focus === "row") requestAnimationFrame(() => document.getElementById(queueButtonId(id))?.focus());
    else focusPicked(id);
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
      if (next) select(next, "row");
      return;
    }
    if (!selectedDivergence || creating) return;
    if (key === "KeyA") {
      e.preventDefault();
      setMode(null);
      requestAnimationFrame(() => document.getElementById(acceptFieldId(selectedDivergence.id))?.focus());
    } else if (key === "KeyD" || key === "KeyM") {
      e.preventDefault();
      setMode(key === "KeyD" ? "decline" : "merge");
    } else if (key === "KeyS") {
      e.preventDefault();
      void toggleSnooze();
    }
  }

  const nothing = queue.length === 0 && done.length === 0;
  const startCreate = () => { setNotice(null); setPrefill(null); setCreating(true); };
  // 체험 회의에서는 갈린 지점을 직접 만들 수 없다(서버가 거부한다). 버튼을 두지 않는다.
  const addButton = view.demo ? null : (
    <Button size="sm" variant="ghost" icon={<Plus size={14} aria-hidden="true" />} aria-expanded={creating && !prefill} onClick={() => (creating && !prefill ? setCreating(false) : startCreate())}>직접 추가</Button>
  );

  let detail = null;
  if (creating) {
    detail = (
      <div className={styles.plain}>
        <CreateDivergence key={prefill?.key ?? "blank"} view={view} send={send} initial={prefill} onCancel={() => { setCreating(false); setPrefill(null); }}
          onDone={(message, id) => {
            setCreating(false); setPrefill(null); setNotice(message);
            if (id) { setTab("done"); setPicked((p) => ({ ...p, done: id })); requestAnimationFrame(() => document.getElementById(id)?.focus()); }
          }} />
      </div>
    );
  } else if (selectedQueue?.kind === "signal") {
    detail = <SignalDetail view={view} item={selectedQueue} onPrefill={(draft) => { setNotice(null); setPrefill(draft); setCreating(true); }} />;
  } else if (selectedDivergence) {
    detail = (
      <Detail key={selectedDivergence.id} view={view} token={token} send={send} navigate={navigate} d={selectedDivergence} mode={mode} setMode={setMode}
        onSnooze={() => void toggleSnooze()} snoozing={snooze.pending} onDone={advance} />
    );
  } else if (selectedDone) {
    detail = <DoneDetail key={selectedDone.id} view={view} token={token} send={send} navigate={navigate} d={selectedDone} onDone={setNotice} />;
  }

  // 실행 중·실패(갈린 지점 찾기)는 맨 위 한 줄. 다시 찾기는 사례 탭의 그 안건에서 한다(AI 실행 확인 창이 거기 있다).
  const runLines = [...runs.active, ...runs.failed].map((run) => (
    <div key={run.id} className={styles.runLine}>
      <RunStatus run={run} />
      {run.status === "failed" && run.retryable !== false ? (
        <Button size="sm" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => navigate("cases", run.targetId)}>{TRIAGE_TEXT.retryInCases}</Button>
      ) : null}
    </div>
  ));
  const allDone = !nothing && progress.left === 0;

  return (
    <div className={styles.tab} onKeyDown={onKeyDown}>
      <LiveRegion>{notice ? <Alert tone="success" announce={false} onDismiss={() => setNotice(null)}>{notice}</Alert> : null}</LiveRegion>
      {snooze.error ? <Alert tone="error" onDismiss={snooze.clearError}>{snooze.error}</Alert> : null}
      <p className="sr-only" aria-live="polite">남은 후보 {progress.left - progress.snoozed}{progress.snoozed > 0 ? ` · 보류 ${progress.snoozed}` : ""}</p>
      {runLines}

      {nothing && !creating ? (
        runs.active.length > 0 ? <p className={styles.muted}>{TRIAGE_TEXT.waiting}</p> : runs.failed.length > 0 ? (addButton ? <div>{addButton}</div> : null) : (
          <EmptyState message={runs.compared ? TRIAGE_TEXT.emptyAfterCompare : TRIAGE_TEXT.emptyBeforeCompare}
            action={<span className={styles.actions}><Button variant="primary" size="sm" onClick={() => navigate("cases")}>사례 탭으로 가기</Button>{addButton}</span>} />
        )
      ) : (
        <>
          <div className={styles.progress}>
            <p className={styles.progressText}>
              {/* 갈린 지점이 아직 없는데 직접 추가를 연 때는 진행 수를 쓰지 않는다("0개 모두 분류함"이 되지 않게). */}
              {progress.total > 0 ? <span className={styles.progressCount}>{progressText(progress)}</span> : null}
              {allDone ? <span className={styles.muted}>{TRIAGE_TEXT.allDone}</span> : null}
            </p>
            <span className={styles.actions}>
              {/* 체험에서는 안내가 같은 버튼("브리프 탭으로 가기")을 이미 둔다(같은 이동을 두 번 두지 않는다). */}
              {allDone && !view.demo ? <Button size="sm" variant="primary" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => navigate("brief")}>브리프 탭으로 가기</Button> : null}
              {addButton}
            </span>
          </div>
          <Tabs label="분류함 목록" idPrefix="triage" value={tab} onChange={(v) => { setTab(v); setMode(null); setCreating(false); }}
            items={[
              { value: "queue", label: "후보", count: queue.length, countLabel: `${queue.length}개` },
              { value: "done", label: "처리됨", count: done.length, countLabel: `${done.length}개` },
            ]}>
            <div className={styles.layout}>
              {detail ? <div className={styles.pane}>{detail}</div> : null}
              <div className={styles.listCol}>
                {tab === "queue"
                  ? <Queue view={view} items={queue} selectedId={selectedId} onSelect={(id) => select(id, "card")} />
                  : <DoneList view={view} items={done} selectedId={selectedId} onSelect={(id) => select(id, "card")} />}
              </div>
            </div>
          </Tabs>
        </>
      )}
    </div>
  );
}
