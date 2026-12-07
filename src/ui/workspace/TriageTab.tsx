"use client";
// 담당: B2. 명세: docs/spec/screens.md "분류함 · 여는 사람만" (Linear Triage, Kiro 분석 카드)
// 화면(E4 2차): 탭 머리(StageLead: 큰 문장 "후보 3개 중 1개 분류함"/"모두 분류했습니다" + 한 줄 설명 자리에 처리 결과 + 다음 행동)
// → 탭(후보 n / 처리됨 n) → 고른 항목 1개의 갈린 지점 카드(위, 문장·근거 인용·수락 양식) → 목록(아래). 후보를 다 처리하면 완료 한 줄.
// 상태 4종: 빈(찾기 전·찾았는데 0개) EmptyState, 찾는 중 Skeleton, 찾기 실패 FailureNote, 완료 DoneNote(ui-rules 11절).
// 단축키는 이 영역 안에서 A 수락 · D 기각 · M 병합 · S 보류 · J/K 이동.
import { ArrowRight, CircleCheck, Plus } from "lucide-react";
import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import type { Divergence } from "@/domain/types";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { DoneNote } from "../kit/DoneNote";
import { EmptyState } from "../kit/EmptyState";
import { FailureNote } from "../kit/FailureNote";
import { RunStatus } from "../kit/RunStatus";
import { Skeleton } from "../kit/Skeleton";
import { StageLead } from "../kit/StageLead";
import { Tabs } from "../kit/Tabs";
import { demoProgress } from "../demo/model";
import { TRIAGE_TEXT } from "../labels";
import { agendaLabel } from "./cases/model";
import { useAction } from "./cases/hooks";
import { CreateDivergence } from "./triage/CreateDivergence";
import { Detail, DoneDetail, type Mode } from "./triage/Detail";
import { DoneList } from "./triage/DoneList";
import { acceptFieldId } from "./triage/forms";
import { allClassified, briefNextOf, compareRunState, progressText, triageProgress, type TriageProgress } from "./triage/model";
import { buildQueue, Queue, SignalDetail } from "./triage/Queue";
import type { DivergencePrefill } from "./triage/prefill";
import styles from "./triage/triage.module.css";
import { SubmitLock } from "./SubmitLock";
import type { TabProps } from "./types";

const DONE = new Set<Divergence["status"]>(["accepted", "declined", "merged"]);
type View = "queue" | "done";
/** 후보를 다 처리한 뒤 후보 탭의 완료 한 줄(포커스를 잃으면 여기로) */
const QUEUE_DONE_ID = "triage-queue-done";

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
  if (!view.me.submitted) return <SubmitLock view={view} tab="triage" navigate={navigate} />;
  return <Triage {...props} />;
}

interface FocusRequest { id: string; onlyIfLost: boolean; reveal: boolean; seq: number }

/**
 * 카드 머리가 화면 위로 나갔거나 화면 아래쪽에 있으면 머리를 맞추고(block: "start") 포커스한다. 머리가 이미 보이면 스크롤하지 않는다
 * (1440에서 화면이 튀지 않게, 390에서 카드 아래 끝이 아니라 갈림 문장부터 보이게).
 */
function revealAndFocus(el: HTMLElement, reveal = true) {
  if (reveal) {
    // 맨 위에 붙은 띠(체험·테스트 모드, AppShell의 --sticky-top)에 가린 머리도 화면 밖으로 친다. 맞출 때는 .detail의 scroll-margin이 띠 아래로 둔다.
    const inset = Number.parseFloat(getComputedStyle(el).getPropertyValue("--sticky-top")) || 0;
    const top = el.getBoundingClientRect().top;
    if (top < inset || top > window.innerHeight * 0.6) el.scrollIntoView({ block: "start" });
  }
  el.focus({ preventScroll: true });
}

/**
 * 카드(section, tabIndex -1)나 입력칸으로 포커스를 옮긴다. 요청한 상태 변경이 그려진 커밋의 효과에서 한 번 옮긴다(다음 프레임·지연에 기대지 않는다).
 * - onlyIfLost: 처리 뒤처럼 누른 버튼이 사라져 포커스가 body로 떨어졌을 때만 옮긴다(이미 다른 곳에 있는 포커스를 빼앗지 않는다).
 * - reveal: revealAndFocus(기본 켬).
 */
function useFocusAfterCommit(): (id: string, opts?: { onlyIfLost?: boolean; reveal?: boolean }) => void {
  const [target, setTarget] = useState<FocusRequest | null>(null);
  useEffect(() => {
    if (!target) return;
    const active = document.activeElement;
    if (target.onlyIfLost && active && active !== document.body) return;
    const el = document.getElementById(target.id);
    if (el) revealAndFocus(el, target.reveal);
  }, [target]);
  return useCallback((id, opts = {}) => setTarget((t) => ({ id, onlyIfLost: !!opts.onlyIfLost, reveal: opts.reveal ?? true, seq: (t?.seq ?? 0) + 1 })), []);
}

/** 탭 머리 한 줄 설명(처리 결과 문장이 없을 때). 같은 말을 체험 안내와 두 번 하지 않는다. */
function leadDescription(view: TabProps["view"], progress: TriageProgress, hasSignals: boolean, guideActive: boolean): string {
  if (progress.total === 0) return hasSignals ? TRIAGE_TEXT.leadSignals : TRIAGE_TEXT.leadCreating;
  if (allClassified(progress)) {
    const next = briefNextOf(view);
    if (next === "current") return TRIAGE_TEXT.leadBriefCurrent(view.brief.published?.version ?? 1);
    if (guideActive) return TRIAGE_TEXT.leadBriefNextDemo; // 체험 안내가 "'게시'를 누르세요"·"다시 게시하세요"를 말한다
    return next === "publish" ? TRIAGE_TEXT.leadBriefNext : TRIAGE_TEXT.leadRepublish;
  }
  return progress.left === progress.snoozed ? TRIAGE_TEXT.leadOnlySnoozed : TRIAGE_TEXT.leadNext;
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
  const focusAfter = useFocusAfterCommit();

  // navigate로 다른 항목이 들어오면 그 항목의 탭으로 가서 고른다(렌더 중 상태 조정).
  if (focusId !== seenFocus) {
    setSeenFocus(focusId);
    const where: View | null = focusId && queue.some((q) => q.id === focusId) ? "queue" : focusId && done.some((d) => d.id === focusId) ? "done" : null;
    if (where && focusId) { setTab(where); setPicked((p) => ({ ...p, [where]: focusId })); setMode(null); setCreating(false); }
  }
  // 다른 탭·안내에서 항목을 들고 오면(navigate) 그 카드에 포커스. 그린 커밋의 효과에서 한 번, 머리가 이미 보이면 스크롤하지 않는다.
  useEffect(() => {
    const el = focusId ? document.getElementById(focusId) : null;
    if (el) revealAndFocus(el);
  }, [focusId]);

  const ids = tab === "queue" ? queue.map((q) => q.id) : done.map((d) => d.id);
  const index = Math.max(0, ids.indexOf(picked[tab] ?? ""));
  const selectedId = ids[index] ?? null;
  const selectedQueue = tab === "queue" ? queue.find((q) => q.id === selectedId) ?? null : null;
  const selectedDone = tab === "done" ? done.find((d) => d.id === selectedId) ?? null : null;
  const selectedDivergence = selectedQueue?.kind === "divergence" ? selectedQueue.d : null;

  /** 목록에서 누르거나(마우스·Enter) J/K로 고르면 위 카드로 포커스를 옮긴다(카드 머리가 화면 밖이면 머리부터 보이게). */
  function select(id: string) {
    if (id !== selectedId) { setMode(null); snooze.clearError(); }
    setCreating(false);
    setPicked((p) => ({ ...p, [tab]: id }));
    focusAfter(id);
  }

  /**
   * 처리한 항목이 큐를 떠나면 다음(없으면 앞) 항목으로. 결과 문장은 탭 머리 설명 자리(높이가 늘지 않는다).
   * 누른 버튼이 사라져 포커스를 잃으면 다음 카드로, 다음이 없으면 완료 한 줄로 옮긴다. stays: 큐에 남는 항목(보류)이면 그 id.
   */
  function advance(message: string, stays?: string) {
    setNotice(message);
    setMode(null);
    const next = queue[index + 1] ?? queue[index - 1] ?? null;
    setPicked((p) => ({ ...p, queue: next?.id ?? null }));
    focusAfter(next?.id ?? stays ?? QUEUE_DONE_ID, { onlyIfLost: true });
  }

  function showDone() {
    const first = done[0]?.id ?? null;
    setTab("done");
    setPicked((p) => ({ ...p, done: first }));
    if (first) focusAfter(first, { onlyIfLost: true });
  }

  async function toggleSnooze() {
    const d = selectedDivergence;
    if (!d) return;
    const action = d.status === "snoozed" ? "reopen" : "snooze";
    const ok = await snooze.run(() => send({ type: "triage-divergence", divergenceId: d.id, action, category: null, route: null, summary: null, inform: null, reason: null, mergeInto: null }));
    if (ok) {
      if (action === "snooze") advance("보류했습니다. 큐 아래쪽에 남습니다.", d.id);
      else setNotice("보류를 풀었습니다. 다시 후보입니다.");
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (ignoreKey(e) || ids.length === 0) return;
    const key = e.code;
    if (key === "KeyJ" || key === "KeyK") {
      e.preventDefault();
      const next = ids[Math.min(ids.length - 1, Math.max(0, index + (key === "KeyJ" ? 1 : -1)))];
      if (next) select(next);
      return;
    }
    if (!selectedDivergence || creating) return;
    if (key === "KeyA") {
      e.preventDefault();
      setMode(null);
      focusAfter(acceptFieldId(selectedDivergence.id), { reveal: false });
    } else if (key === "KeyD" || key === "KeyM") {
      e.preventDefault();
      setMode(key === "KeyD" ? "decline" : "merge");
    } else if (key === "KeyS") {
      e.preventDefault();
      void toggleSnooze();
    }
  }

  const nothing = queue.length === 0 && done.length === 0;
  // 체험 안내(n/5)가 지금 보내는 탭(진행 중일 때만). 안내가 같은 이동 버튼을 들고 있으면 탭 머리·빈 상태에는 두지 않는다
  // (ui-rules 11절, 사례 탭과 같은 규칙). 안내가 이 탭을 가리키면(되돌리기·경로 고치기) 다음 행동은 이 탭 안에 있다.
  const guide = view.demo ? demoProgress(view) : null;
  const guideTab = guide && !guide.done ? guide.tab : null;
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
            if (id) { setTab("done"); setPicked((p) => ({ ...p, done: id })); focusAfter(id, { onlyIfLost: true }); }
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

  const srProgress = (
    <p className="sr-only" aria-live="polite">남은 후보 {progress.left - progress.snoozed}{progress.snoozed > 0 ? ` · 보류 ${progress.snoozed}` : ""}</p>
  );

  // 분류할 것이 하나도 없을 때: 찾는 중(Skeleton) / 찾기 실패(FailureNote, 다시 찾기는 사례 탭의 그 안건에서) / 빈 상태(EmptyState)
  if (nothing && !creating) {
    return (
      <div className={styles.tab}>
        {srProgress}
        {runs.failed.map((run) => (
          <FailureNote key={run.id} title={TRIAGE_TEXT.failedTitle} cause={run.error ?? TRIAGE_TEXT.failedNoMessage} detail={`대상: ${agendaLabel(view, run.targetId)}`}
            action={(
              <>
                {run.retryable !== false
                  ? <Button variant="primary" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => navigate("cases", run.targetId)}>{TRIAGE_TEXT.retryInCases}</Button>
                  : <Button onClick={() => navigate("cases")}>{TRIAGE_TEXT.goCases}</Button>}
                {addButton}
              </>
            )} />
        ))}
        {runs.active.map((run) => <RunStatus key={run.id} run={run} />)}
        {runs.active.length > 0 ? <Skeleton shape="doc" label={TRIAGE_TEXT.waiting} /> : runs.failed.length > 0 ? null : (
          <EmptyState title={runs.compared ? TRIAGE_TEXT.emptyAfterTitle : TRIAGE_TEXT.emptyBeforeTitle}
            message={runs.compared ? TRIAGE_TEXT.emptyAfterCompare : TRIAGE_TEXT.emptyBeforeCompare}
            action={guideTab === "cases" ? undefined : <span className={styles.actions}><Button variant="primary" size="sm" onClick={() => navigate("cases")}>{TRIAGE_TEXT.goCases}</Button>{addButton}</span>} />
        )}
      </div>
    );
  }

  // 실행 중·실패(갈린 지점 찾기, 이미 분류할 것이 있는 때)는 탭 머리 아래 한 줄. 다시 찾기는 사례 탭의 그 안건에서 한다(AI 실행 확인 창이 거기 있다).
  const runLines = [...runs.active, ...runs.failed].map((run) => (
    <div key={run.id} className={styles.runLine}>
      <RunStatus run={run} />
      {run.status === "failed" && run.retryable !== false ? (
        <Button size="sm" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => navigate("cases", run.targetId)}>{TRIAGE_TEXT.retryInCases}</Button>
      ) : null}
    </div>
  ));
  const briefNext = allClassified(progress) ? briefNextOf(view) : null;
  // 끝난 단계(게시본 그대로)는 안내하지 않는다. 체험 안내가 브리프로 보내거나 이 탭의 할 일을 가리키면 두지 않는다.
  const goBrief = briefNext && briefNext !== "current" && guideTab !== "brief" && guideTab !== "triage"
    ? <Button size="sm" variant="primary" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => navigate("brief")}>{TRIAGE_TEXT.goBrief}</Button>
    : null;

  return (
    <div className={styles.tab} onKeyDown={onKeyDown}>
      {srProgress}
      <StageLead id="triage-lead" size="section" title={progressText(progress)}
        // 처리 결과 문장은 이 한 줄 설명 자리에 바뀌어 든다(한 줄이라 높이가 늘지 않아 카드·수락 버튼이 밀리지 않는다).
        description={(
          <span role="status" className={styles.leadStatus}>
            {notice ? <><CircleCheck size={14} className={styles.noticeIcon} aria-hidden="true" />{notice}</> : leadDescription(view, progress, queue.length > 0, !!guideTab)}
          </span>
        )}
        action={goBrief || addButton ? <>{goBrief}{addButton}</> : undefined}>
        {snooze.error ? <Alert tone="error" onDismiss={snooze.clearError}>{snooze.error}</Alert> : null}
        {runLines}
      </StageLead>
      <Tabs label="분류함 목록" idPrefix="triage" value={tab} onChange={(v) => { setTab(v); setMode(null); setCreating(false); }}
        items={[
          { value: "queue", label: "후보", count: queue.length, countLabel: `${queue.length}개` },
          { value: "done", label: "처리됨", count: done.length, countLabel: `${done.length}개` },
        ]}>
        <div className={styles.layout}>
          {detail ? <div className={styles.pane}>{detail}</div> : null}
          <div className={styles.listCol}>
            {tab === "done" ? <DoneList view={view} items={done} selectedId={selectedId} onSelect={select} />
              : queue.length === 0 && !creating ? (
                // 후보를 다 처리한 직후: 빈 패널 대신 완료 한 줄과 처리됨 목록으로 옮기는 버튼
                <div id={QUEUE_DONE_ID} tabIndex={-1} className={styles.queueDone}>
                  <DoneNote action={done.length > 0 ? <Button size="sm" onClick={showDone}>{TRIAGE_TEXT.showDone(done.length)}</Button> : undefined}>{TRIAGE_TEXT.queueEmpty}</DoneNote>
                </div>
              ) : <Queue view={view} items={queue} selectedId={selectedId} onSelect={select} />}
          </div>
        </div>
      </Tabs>
    </div>
  );
}
