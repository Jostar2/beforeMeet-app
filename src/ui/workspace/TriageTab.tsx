"use client";
// 담당: B2. 명세: docs/spec/screens.md "분류함 · 여는 사람만" (Linear Triage, Kiro 분석 카드)
// 화면(E4 2차·3차): 탭 머리(StageLead: 큰 문장 "후보 3개 중 1개 분류함" + 한 줄 설명 자리에 처리 결과 + 오른쪽에 다음 행동과
// 처리됨이 생기면 조용한 전환 "후보 n · 처리됨 n") → 고른 항목 1개의 갈린 지점 카드(위, 문장·근거 인용·수락 양식) → 목록(아래).
// 후보를 다 처리하면 머리가 28/700 "모두 분류했습니다" + 서버 값 요약이 되고 그 아래 처리됨 목록을 바로 보인다.
// 상태 4종: 빈(찾기 전·찾았는데 0개) EmptyState, 찾는 중 Skeleton, 찾기 실패 FailureNote, 완료는 다 분류한 화면(큰 문장 + 요약 + 처리됨 목록).
// 단축키는 이 영역 안에서 A 수락 · D 기각 · M 병합 · S 보류 · J/K 이동.
import { ArrowRight, CircleCheck, Plus } from "lucide-react";
import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import type { Divergence } from "@/domain/types";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { FailureNote } from "../kit/FailureNote";
import { RunStatus } from "../kit/RunStatus";
import { Skeleton } from "../kit/Skeleton";
import { StageLead } from "../kit/StageLead";
import { demoProgress } from "../demo/model";
import { TRIAGE_TEXT } from "../labels";
import { agendaLabel } from "./cases/model";
import { useAction } from "./cases/hooks";
import { CreateDivergence } from "./triage/CreateDivergence";
import { Detail, DoneDetail, type Mode } from "./triage/Detail";
import { DoneList } from "./triage/DoneList";
import { allClassified, briefNextOf, compareRunState, doneSummary, progressText, triageProgress, type TriageProgress } from "./triage/model";
import { buildQueue, Queue, SignalDetail } from "./triage/Queue";
import type { DivergencePrefill } from "./triage/prefill";
import { switchPanelId, switchTabId, ViewSwitch, type TriageView } from "./triage/ViewSwitch";
import styles from "./triage/triage.module.css";
import { noticeStage, useStageNotice } from "./stageNotice";
import { SubmitLock } from "./SubmitLock";
import type { TabProps } from "./types";

const DONE = new Set<Divergence["status"]>(["accepted", "declined", "merged"]);
type View = TriageView;
/** 후보를 다 처리한 뒤의 처리됨 목록 묶음(마지막 처리로 포커스를 잃으면 여기로) */
const QUEUE_DONE_ID = "triage-queue-done";
/** 탭 머리 "직접 추가" 버튼(양식을 취소하면 포커스가 돌아오는 자리) */
const ADD_ID = "triage-add";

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

interface FocusRequest { id: string; onlyIfLost: boolean; reveal: boolean; anchor: string | null; seq: number }

/** 움직임 줄이기를 켰으면 등장 전환을 붙이지 않는다(클래스도 data-enter도 없다). */
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 카드 머리가 화면 위로 나갔거나 화면 아래쪽에 있으면 머리를 맞추고(block: "start") 포커스한다. 머리가 이미 보이면 스크롤하지 않는다
 * (1440에서 화면이 튀지 않게, 390에서 카드 아래 끝이 아니라 갈림 문장부터 보이게).
 * anchor를 주면 그것(예: 탭 머리)을 띠 바로 아래에 맞추고 포커스는 대상으로: 탭 머리 안의 작은 버튼이 화면 맨 위에 홀로 붙지 않게.
 */
function revealAndFocus(el: HTMLElement, reveal = true, anchor: HTMLElement | null = null) {
  if (reveal) {
    // 맨 위에 붙은 띠(체험·테스트 모드, AppShell의 --sticky-top)에 가린 머리도 화면 밖으로 친다. 맞출 때는 .detail의 scroll-margin이 띠 아래로 둔다.
    const inset = Number.parseFloat(getComputedStyle(el).getPropertyValue("--sticky-top")) || 0;
    const top = el.getBoundingClientRect().top;
    if (top < inset || top > window.innerHeight * 0.6) {
      if (anchor) window.scrollBy({ top: anchor.getBoundingClientRect().top - inset });
      else el.scrollIntoView({ block: "start" });
    }
  }
  el.focus({ preventScroll: true });
}

/**
 * 카드(section, tabIndex -1)나 입력칸으로 포커스를 옮긴다. 요청한 상태 변경이 그려진 커밋의 효과에서 한 번 옮긴다(다음 프레임·지연에 기대지 않는다).
 * - onlyIfLost: 처리 뒤처럼 누른 버튼이 사라져 포커스가 body로 떨어졌을 때만 옮긴다(이미 다른 곳에 있는 포커스를 빼앗지 않는다).
 * - reveal: revealAndFocus(기본 켬).
 */
function useFocusAfterCommit(): (id: string, opts?: { onlyIfLost?: boolean; reveal?: boolean; anchor?: string }) => void {
  const [target, setTarget] = useState<FocusRequest | null>(null);
  useEffect(() => {
    if (!target) return;
    const active = document.activeElement;
    if (target.onlyIfLost && active && active !== document.body) return;
    const el = document.getElementById(target.id);
    if (el) revealAndFocus(el, target.reveal, target.anchor ? document.getElementById(target.anchor) : null);
  }, [target]);
  return useCallback((id, opts = {}) => setTarget((t) => ({ id, onlyIfLost: !!opts.onlyIfLost, reveal: opts.reveal ?? true, anchor: opts.anchor ?? null, seq: (t?.seq ?? 0) + 1 })), []);
}

/** 탭 머리 한 줄 설명(처리 결과 문장이 없을 때, 아직 분류할 것이 남은 화면). */
function leadDescription(progress: TriageProgress, hasSignals: boolean): string {
  if (progress.total === 0) return hasSignals ? TRIAGE_TEXT.leadSignals : TRIAGE_TEXT.leadCreating;
  // 받침(E4 6차): 후보가 남은 보통 때는 "AI가 찾은 후보입니다. 수락한 것만 브리프에 들어갑니다."(처리 결과 문장이 오면 그 자리에 바뀌어 든다)
  return progress.left === progress.snoozed ? TRIAGE_TEXT.leadOnlySnoozed : TRIAGE_TEXT.leadDefault;
}

/**
 * 다 분류한 화면의 한 줄 요약: 서버 값으로 센 처리 결과("회의에서 정함 1 · 정보 공유 2") + 브리프 상태(게시본에 반영됨 / 다시 게시 필요).
 * 게시 전이면 브리프 상태를 붙이지 않는다(다음 행동 버튼이나 체험 안내가 말한다).
 */
function completedSummary(view: TabProps["view"], done: Divergence[]): string {
  const next = briefNextOf(view);
  const brief = next === "current" ? TRIAGE_TEXT.doneBriefCurrent(view.brief.published?.version ?? 1) : next === "republish" ? TRIAGE_TEXT.doneRepublish : null;
  return [doneSummary(done), brief].filter(Boolean).join(" · ");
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
  // 수락·기각 뒤 들어온 다음 카드(한 번 떠오른다). 목록 선택·J/K·탭 전환에서는 비운다.
  const [entering, setEntering] = useState<string | null>(null);
  const [seenFocus, setSeenFocus] = useState(focusId);
  const snooze = useAction();
  const focusAfter = useFocusAfterCommit();
  // 체험 안내(n/5)가 지금 보내는 탭(진행 중일 때만). 처리 결과 문장은 둔 때의 단계(체험 n/5, 아니면 회의 단계)가 지금과 같을 때만 그린다.
  const guide = view.demo ? demoProgress(view) : null;
  const [shownNotice, setNotice] = useStageNotice(noticeStage(view));

  // navigate로 다른 항목이 들어오면 그 항목의 탭으로 가서 고른다(렌더 중 상태 조정).
  if (focusId !== seenFocus) {
    setSeenFocus(focusId);
    const where: View | null = focusId && queue.some((q) => q.id === focusId) ? "queue" : focusId && done.some((d) => d.id === focusId) ? "done" : null;
    if (where && focusId) { setTab(where); setPicked((p) => ({ ...p, [where]: focusId })); setMode(null); setCreating(false); setEntering(null); }
  }
  // 다른 탭·안내에서 항목을 들고 오면(navigate) 그 카드에 포커스. 그린 커밋의 효과에서 한 번, 머리가 이미 보이면 스크롤하지 않는다.
  useEffect(() => {
    const el = focusId ? document.getElementById(focusId) : null;
    if (el) revealAndFocus(el);
  }, [focusId]);

  // 후보와 처리됨이 둘 다 있을 때만 전환이 있다. 후보가 0개면(다 분류함) 처리됨 목록, 처리됨이 0개면 후보뿐이다.
  const showSwitch = queue.length > 0 && done.length > 0;
  const allDone = queue.length === 0 && done.length > 0;
  // 머리(28/700 + 요약)는 갈린 지점이 모두 분류됐는지로: 큐에 바꿔 말하기 거절 신호가 남아 있어도 분류는 끝났다.
  const finished = allClassified(progress);
  const current: View = allDone ? "done" : showSwitch ? tab : "queue";
  const ids = current === "queue" ? queue.map((q) => q.id) : done.map((d) => d.id);
  const pickedIndex = ids.indexOf(picked[current] ?? "");
  const index = Math.max(0, pickedIndex);
  // 다 분류한 화면은 처리됨 목록부터 보인다: 고른 항목(목록·J/K·다른 탭에서 들고 온 항목)이 있을 때만 그 카드를 목록 위에 둔다.
  const selectedId = allDone && pickedIndex < 0 ? null : ids[index] ?? null;
  const selectedQueue = current === "queue" ? queue.find((q) => q.id === selectedId) ?? null : null;
  const onlyCardShown = current === "queue" && queue.length === 1 && queue[0].kind === "divergence" && selectedQueue?.id === queue[0].id && !creating;
  const selectedDone = current === "done" ? done.find((d) => d.id === selectedId) ?? null : null;
  const selectedDivergence = selectedQueue?.kind === "divergence" ? selectedQueue.d : null;

  /** 목록에서 누르거나(마우스·Enter) J/K로 고르면 위 카드로 포커스를 옮긴다(카드 머리가 화면 밖이면 머리부터 보이게). */
  function select(id: string) {
    if (id !== selectedId) { setMode(null); snooze.clearError(); }
    setCreating(false);
    setEntering(null);
    setPicked((p) => ({ ...p, [current]: id }));
    focusAfter(id);
  }

  /**
   * 처리한 항목이 큐를 떠나면 다음(없으면 앞) 항목으로. 결과 문장은 탭 머리 설명 자리(높이가 늘지 않는다).
   * 누른 버튼이 사라져 포커스를 잃으면 다음 카드로, 다음이 없으면 처리됨 목록 묶음으로 옮긴다. stays: 큐에 남는 항목(보류)이면 그 id.
   * 마지막 후보를 처리하면 결과 문장 대신 다 분류한 화면(큰 문장 + 요약)이 결과를 말한다(같은 뜻을 두 번 쓰지 않는다).
   * enter: 수락·기각이면 들어오는 다음 카드가 한 번 떠오른다.
   */
  function advance(message: string, stays?: string, enter = false) {
    const next = queue[index + 1] ?? queue[index - 1] ?? null;
    const emptied = !next && !stays;
    setNotice(emptied ? null : message);
    setMode(null);
    setEntering(enter && next && !reducedMotion() ? next.id : null);
    setPicked((p) => ({ ...p, queue: next?.id ?? null, ...(emptied ? { done: null } : {}) }));
    focusAfter(next?.id ?? stays ?? QUEUE_DONE_ID, { onlyIfLost: true });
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
      // 고른 항목이 없으면(다 분류한 화면의 처리됨 목록) J·K 모두 첫 행부터
      const next = pickedIndex < 0 ? ids[0] : ids[Math.min(ids.length - 1, Math.max(0, index + (key === "KeyJ" ? 1 : -1)))];
      if (next) select(next);
      return;
    }
    if (!selectedDivergence || creating) return;
    if (key === "KeyA") {
      e.preventDefault();
      setMode(null);
      // 분류·경로 선택칸은 "자세히" 안에 접혀 있다(E4 6차): A는 수락 버튼으로(Enter로 AI 제안값 그대로 수락)
      focusAfter("triage-accept-submit", { reveal: false });
    } else if (key === "KeyD" || key === "KeyM") {
      e.preventDefault();
      setMode(key === "KeyD" ? "decline" : "merge");
    } else if (key === "KeyS") {
      e.preventDefault();
      void toggleSnooze();
    }
  }

  const nothing = queue.length === 0 && done.length === 0;
  // 안내가 같은 이동 버튼을 들고 있으면 탭 머리·빈 상태에는 두지 않는다(ui-rules 11절, 사례 탭과 같은 규칙).
  // 안내가 이 탭을 가리키면(되돌리기·경로 고치기) 다음 행동은 이 탭 안에 있다.
  const guideTab = guide && !guide.done ? guide.tab : null;
  const startCreate = () => { setNotice(null); setPrefill(null); setEntering(null); setCreating(true); };
  // 체험 회의에서는 갈린 지점을 직접 만들 수 없다(서버가 거부한다). 버튼을 두지 않는다.
  const addButton = view.demo ? null : (
    <Button id={ADD_ID} size="sm" variant="ghost" icon={<Plus size={14} aria-hidden="true" />} aria-expanded={creating && !prefill} onClick={() => (creating && !prefill ? setCreating(false) : startCreate())}>직접 추가</Button>
  );

  let detail = null;
  if (creating) {
    detail = (
      <div className={styles.plain}>
        <CreateDivergence key={prefill?.key ?? "blank"} view={view} send={send} initial={prefill}
          // 취소하면 양식이 사라진다: 연 자리로 돌아간다(신호 카드에서 열었으면 그 카드, 아니면 "직접 추가").
          // "직접 추가"는 탭 머리 안의 작은 버튼이라 스크롤은 탭 머리로 잰다(390에서 버튼만 화면 맨 위에 붙지 않게).
          onCancel={() => {
            const back = prefill ? selectedQueue?.id ?? null : null; setCreating(false); setPrefill(null);
            focusAfter(back ?? ADD_ID, { onlyIfLost: true, anchor: back ? undefined : "triage-lead" });
          }}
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
        onSnooze={() => void toggleSnooze()} snoozing={snooze.pending} onDone={(message, enter) => advance(message, undefined, enter)}
        enter={entering === selectedDivergence.id} onEntered={() => setEntering(null)} />
    );
  } else if (selectedDone) {
    const doneId = selectedDone.id;
    detail = (
      <DoneDetail key={doneId} view={view} token={token} send={send} navigate={navigate} d={selectedDone}
        // 고친 뒤 양식이 닫히면 같은 카드로
        onDone={(message) => { setNotice(message); focusAfter(doneId, { onlyIfLost: true }); }}
        // 되돌리면 처리됨 카드가 사라지고 그 항목이 후보로 돌아온다: 후보 목록에서 그 항목을 골라 카드로(다시 수락할 수 있게)
        onUndone={(message) => {
          setNotice(message); setMode(null); setTab("queue"); setPicked((p) => ({ ...p, queue: doneId }));
          focusAfter(doneId, { onlyIfLost: true });
        }} />
    );
  }

  const srProgress = (
    <p className="sr-only" aria-live="polite">남은 후보 {progress.left - progress.snoozed}{progress.snoozed > 0 ? ` · 보류 ${progress.snoozed}` : ""}</p>
  );

  // 분류할 것이 하나도 없을 때: 찾는 중(Skeleton) / 찾기 실패(FailureNote, 다시 찾기는 사례 탭의 그 안건에서) / 빈 상태(EmptyState)
  if (nothing && !creating) {
    return (
      <div className={styles.tab}>
        {srProgress}
        {runs.failed.map((run, i) => (
          <FailureNote key={run.id} title={TRIAGE_TEXT.failedTitle} cause={run.error ?? TRIAGE_TEXT.failedNoMessage} detail={`대상: ${agendaLabel(view, run.targetId)}`}
            action={(
              <>
                {run.retryable !== false
                  ? <Button variant="primary" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => navigate("cases", run.targetId)}>{TRIAGE_TEXT.retryInCases}</Button>
                  : <Button onClick={() => navigate("cases")}>{TRIAGE_TEXT.goCases}</Button>}
                {/* "직접 추가"(id 하나)는 첫 실패 알림에만 */}
                {i === 0 ? addButton : null}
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

  const switcher = showSwitch ? (
    <ViewSwitch value={current} counts={{ queue: queue.length, done: done.length }}
      onChange={(v) => { setTab(v); setMode(null); setCreating(false); setEntering(null); }} />
  ) : null;
  // 전환이 있을 때만 아래 묶음이 탭 패널이다(같은 div라 전환이 생기고 없어져도 카드가 다시 그려지지 않는다).
  const panel = showSwitch ? { role: "tabpanel", id: switchPanelId(current), "aria-labelledby": switchTabId(current), tabIndex: 0 } : {};

  return (
    <div className={styles.tab} onKeyDown={onKeyDown}>
      {srProgress}
      {/* E4 6차: 개요·사례와 같은 탭 머리(StageLead 기본 크기 큰 문장 + 받침 한 줄). 받침은 처리 결과·다 분류한 요약, 보통 때는 TRIAGE_TEXT.leadDefault. */}
      {/* 머리 설명은 갈린 지점이 모두 분류됐는지로 가른다(바꿔 말하기 거절 신호가 큐에 남아 있어도 다 분류한 화면). 아래 목록은 큐로 가른다. */}
      {/* 받침 줄이 방금 한 일의 결과(role="status")라 체험 안내를 받침 줄로 받지 않는다(slot={false}, 안내는 틀이 위에 따로. C #51) */}
      <StageLead id="triage-lead" title={progressText(progress)} slot={false}
        // 처리 결과 문장은 이 한 줄 설명 자리에 바뀌어 든다(한 줄이라 높이가 늘지 않아 카드·수락 버튼이 밀리지 않는다).
        // 결과 문장은 성공색·600, 낭독은 role="status"(ui-rules 11절 성공 알림). 둔 때의 단계가 지나면 그리지 않는다.
        description={(<>
          <span role="status" className={styles.leadStatus}>
            {shownNotice ? <><CircleCheck size={14} className={styles.noticeIcon} aria-hidden="true" /><span className={styles.noticeText}>{shownNotice}</span></>
              : finished ? completedSummary(view, done) : leadDescription(progress, queue.length > 0)}
          </span>
          {/* 결과 문장이 받침을 대신하는 동안에도 다음 카드가 열려 있다: 같은 사실을 이어 붙인다(E4 6차 검토 L1. 낭독 자리 밖, 회색) */}
          {shownNotice && !finished && progress.total > 0 ? <span> {TRIAGE_TEXT.leadAfterNotice}</span> : null}
        </>)}
        action={switcher || goBrief || addButton ? <>{switcher}{goBrief}{addButton}</> : undefined}>
        {snooze.error ? <Alert tone="error" onDismiss={snooze.clearError}>{snooze.error}</Alert> : null}
        {runLines}
      </StageLead>
      <div className={styles.body} {...panel}>
        <div className={styles.layout}>
          {detail ? <div className={styles.pane}>{detail}</div> : null}
          <div className={styles.listCol}>
            {allDone ? (
              // 다 분류한 화면: 빈 패널 대신 처리됨 목록을 바로(마지막 처리로 포커스를 잃으면 이 묶음으로)
              <div id={QUEUE_DONE_ID} tabIndex={-1} className={styles.queueDone} role="group" aria-labelledby={`${QUEUE_DONE_ID}-title`}>
                <h3 id={`${QUEUE_DONE_ID}-title`} className={styles.listTitle}>{TRIAGE_TEXT.doneListTitle(done.length)}</h3>
                <DoneList view={view} items={done} selectedId={selectedId} onSelect={select} />
              </div>
            ) : current === "done" ? <DoneList view={view} items={done} selectedId={selectedId} onSelect={select} />
              // 후보가 하나 남아 그 카드가 위에 열려 있으면 아래 목록 행은 같은 항목이라 그리지 않는다(같은 사실 한 곳)
              : onlyCardShown ? null : <Queue view={view} items={queue} selectedId={selectedId} onSelect={select} />}
          </div>
        </div>
      </div>
    </div>
  );
}
