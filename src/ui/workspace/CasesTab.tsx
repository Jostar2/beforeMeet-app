"use client";
// 담당: B2. 명세: docs/spec/screens.md "사례" (Example Mapping 보드, FigJam 비공개 투표, Polis 참여 화면)
// 화면 규칙(ui-rules 1·6·11절): 탭 맨 위 탭 머리(StageLead: 큰 문장 + 한 줄 설명 + 다음 행동 1개, 진한 주 버튼은 이것 하나), 아래에 안건별 섹션.
// 다른 안건의 할 일은 그 안건 안에 상자 없는 한 줄과 보조 버튼으로. 참고 자료(입장 카드, 회의 목적 비교)는 접는다.
import { ListPlus, Search, Target } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Alert, LiveRegion } from "../kit/Alert";
import { DoneNote } from "../kit/DoneNote";
import { Button } from "../kit/Button";
import { Collapsible } from "../kit/Collapsible";
import { EmptyState } from "../kit/EmptyState";
import { RunStatus } from "../kit/RunStatus";
import { StageLead } from "../kit/StageLead";
import { demoProgress } from "../demo/model";
import { latestRun } from "../format";
import { dismissRun, useRunDismissed } from "../store";
import { CASES_LEAD_TEXT, LOCK_TEXT } from "../labels";
import { answerFieldId } from "./cases/AnswerPanel";
import { AgendaBoard, isBusy, TriageLink } from "./cases/AgendaBoard";
import { CaseDialogs, type CaseDialog } from "./cases/CaseCard";
import styles from "./cases/cases.module.css";
import { useAction, useFocusTarget } from "./cases/hooks";
import { useFocusSeq } from "./overview/hooks";
import { agendaCompared, agendaStepOf, caseAutoOpen, caseSplits, clip, firstCaseNeedingMe, tabStep, visibleSharedCards } from "./cases/model";
import { noticeStage, useStageNotice } from "./stageNotice";
import { runDismissible, runVisible, useAgendaRuns, type AgendaRuns } from "./cases/runs";
import { SubmitLock } from "./SubmitLock";
import type { TabProps } from "./types";

export function CasesTab(props: TabProps) {
  const { view, navigate, focusId } = props;
  const focusSeq = useFocusSeq();
  // 안내·할 일이 내가 답할 사례로 보내면 그 행이 펼쳐져 답 양식이 보이고 탭 머리 "답하기"가 숨는다. 그때 대상은 그 답 칸이다(다음 행동).
  // 들어온 navigate 요청(focusSeq:focusId)마다 한 번만 정한다: 답한 뒤 대상이 사례 행으로 바뀌어 포커스를 다시 옮기지 않게 하되,
  // 같은 탭 안에서 다른(또는 같은) 대상으로 새로 navigate하면 새 대상을 다시 잡는다.
  const resolveSnap = () => {
    const target = focusId && view.me.submitted && firstCaseNeedingMe(view, view.me.participantId)?.id === focusId
      ? answerFieldId(focusId)
      : focusId;
    // 대상이 탭 머리(다음 행동)가 가리키는 안건이면 스크롤은 탭 머리로 잰다: 안건 위끝을 띠에 맞추면 바로 위 탭 머리의 주 버튼이 띠에 가려진다.
    const anchor = target && view.agenda.some((a) => a.id === target)
      && tabStep(view.agenda.map((a) => ({ agendaId: a.id, step: agendaStepOf(view, a.id) })), focusId).agendaId === target
      ? "cases-lead"
      : null;
    return { key: `${focusSeq}:${focusId ?? ""}`, target, anchor };
  };
  const [snap, setSnap] = useState(resolveSnap);
  const nextKey = `${focusSeq}:${focusId ?? ""}`;
  let currentSnap = snap;
  if (snap.key !== nextKey) {
    currentSnap = resolveSnap();
    setSnap(currentSnap);
  }
  useFocusTarget(currentSnap.target, view.me.submitted, currentSnap.target === focusId ? "start" : "nearest", currentSnap.anchor);
  if (!view.me.submitted) {
    return (
      <div className={styles.tab}>
        <SubmitLock view={view} tab="cases" navigate={navigate} />
      </div>
    );
  }
  if (view.agenda.length === 0) {
    return (
      <EmptyState
        message="안건이 없습니다. 개요 탭에서 안건을 추가하세요."
        action={<Button onClick={() => navigate("overview")}>개요 탭으로 가기</Button>}
      />
    );
  }
  return <Cases {...props} />;
}

function Cases({ view, token, send, navigate, focusId }: TabProps) {
  const org = view.me.isOrganizer;
  const me = view.me.participantId;
  const runs = useAgendaRuns(send);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [dialog, setDialog] = useState<{ kind: CaseDialog; c: CaseView } | null>(null);
  // 성공 알림: 상자 없는 한 줄(DoneNote), 둘 때의 회의 단계(체험이면 n/5)가 바뀌면 그리지 않는다(E4 3차 지시 7.1의 4).
  const [notice, setNotice] = useStageNotice(noticeStage(view));
  // 대화상자로 사례를 열거나 공개한 뒤의 포커스. 대화상자는 닫히며 연 버튼으로 포커스를 돌려준다(Dialog).
  // 그 버튼이 사라졌으면(행의 "열기" 등) 포커스가 body로 떨어지므로 그 사례 행으로 옮긴다. 대화상자가 닫힌 커밋의 효과에서 보므로
  // (자식 Dialog의 효과가 먼저 돈다) 프레임 시각에 기대지 않고, 이미 다른 곳(다음 행동 버튼 등)에 있는 포커스를 늦게 빼앗지 않는다.
  // 연 사례가 탭 머리 "답하기"가 가리키는 사례면(답 양식이 펼쳐져 머리 버튼이 숨음) 연 버튼 자리가 없어지므로 그 답 칸으로 간다(다음 행동).
  // 칸이 이미 화면에 다 보이면 스크롤하지 않는다. 요청(seq)마다 한 번만 본다.
  const answerCaseId = firstCaseNeedingMe(view, me)?.id ?? null;
  const [rowFocus, setRowFocus] = useState<{ caseId: string; seq: number } | null>(null);
  const rowFocusDone = useRef(0);
  useEffect(() => {
    if (!rowFocus || rowFocusDone.current === rowFocus.seq) return;
    rowFocusDone.current = rowFocus.seq;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const field = rowFocus.caseId === answerCaseId ? document.getElementById(answerFieldId(rowFocus.caseId)) : null;
    if (field && !field.closest("[hidden]")) { focusAnswer(field, document.getElementById(rowFocus.caseId)); return; }
    document.getElementById(rowFocus.caseId)?.focus();
  }, [rowFocus, answerCaseId]);
  // "답하기" → 그 사례의 답 칸. 행을 펼친 커밋의 효과에서 옮긴다(답 칸이 실제로 붙고 펼쳐진 뒤, 프레임 시각에 기대지 않는다).
  // 누를 때마다 한 번만 본다: 그 커밋에 답 칸이 없으면(그 사이 공개되는 등) 나중에 포커스를 빼앗지 않는다.
  const [answerFocus, setAnswerFocus] = useState<{ caseId: string; seq: number } | null>(null);
  useEffect(() => {
    if (!answerFocus) return;
    const el = document.getElementById(answerFieldId(answerFocus.caseId));
    if (!el || el.closest("[hidden]")) return;
    focusAnswer(el, document.getElementById(answerFocus.caseId));
  }, [answerFocus]);

  const steps = view.agenda.map((a) => ({ agendaId: a.id, step: agendaStepOf(view, a.id) }));
  const top = tabStep(steps, focusId);
  const stepOf = (agendaId: string) => steps.find((s) => s.agendaId === agendaId)!.step;

  // 행 펼침: 사람이 누르기 전에는 상태를 따른다(caseAutoOpen: 할 일에서 온 사례, 내가 답할 첫 사례와 이미 답한 잠긴 사례,
  // 답할 사례가 남지 않았을 때 갈린 지점을 찾기 전인 공개 사례는 여는 사람·참석자 모두).
  const autoOpen = (c: CaseView) => caseAutoOpen(c, { focusId, me, firstAnswerId: answerCaseId, compared: agendaCompared(view, c.agendaId) });
  // 한 번 펼쳐 보인 행은 이 탭에 있는 동안 사람이 접기 전까지 펼친 채 둔다(#47 검토 H1): 공개된 답을 읽는 중에 다른 사람이
  // 갈린 지점 찾기를 돌리거나 다른 사례가 열려도 보던 행이 접히고 화면이 맨 위로 튀지 않는다. 렌더 중 상태 조정(새로 펼친 것만 더한다).
  const [kept, setKept] = useState<Record<string, true>>({});
  const newlyOpen = view.cases.filter((c) => !kept[c.id] && toggled[c.id] === undefined && autoOpen(c)).map((c) => c.id);
  if (newlyOpen.length > 0) setKept((k) => ({ ...k, ...Object.fromEntries(newlyOpen.map((id) => [id, true] as const)) }));
  const isOpen = (c: CaseView) => toggled[c.id] ?? (!!kept[c.id] || autoOpen(c));
  const setOpen = (id: string, v: boolean) => setToggled((t) => ({ ...t, [id]: v }));
  const openDialog = (kind: CaseDialog, c: CaseView) => { setNotice(null); setDialog({ kind, c }); };

  // 답 양식이 펼쳐져 있는 동안은 탭 머리 "답하기"를 숨기고 양식의 "답 제출"이 주 버튼이다(같은 행동 두 번 금지, 주 버튼 하나).
  const answerCase = answerCaseId ? view.cases.find((c) => c.id === answerCaseId) : undefined;
  const answering = !!answerCase && isOpen(answerCase);
  const guide = view.demo ? demoProgress(view) : null;
  const guideTab = guide && !guide.done && guide.tab !== "cases" ? guide.tab : null;
  const next = topAction({ view, top, runs, token, navigate, answering,
    onAnswer: () => {
      const c = firstCaseNeedingMe(view, me);
      if (!c) return;
      setOpen(c.id, true);
      setAnswerFocus((f) => ({ caseId: c.id, seq: (f?.seq ?? 0) + 1 }));
    },
    onOpenDraft: (caseId) => { const c = view.cases.find((x) => x.id === caseId); if (c) openDialog("open", c); },
    onRun: () => setNotice(null) });

  return (
    // data-cases-tab: 공개 순간 카드 줄을 같은 자리에 두려고 문서가 모자라면 사례 행이 여기 끝에 빈 자리를 둔다(CaseCard).
    <div className={styles.tab} data-cases-tab="">
      <div className={styles.top}>
        {/* 체험 안내(n/5)가 같은 탭으로 보내는 버튼을 들고 있으면(분류함으로) 탭 머리에는 두지 않는다(같은 행동 두 번 금지). */}
        <StageLead id="cases-lead" title={next.status} description={next.detail} action={guideTab && guideTab === next.goes ? undefined : next.action} />
        <LiveRegion>{notice ? <DoneNote>{notice}</DoneNote> : null}</LiveRegion>
      </div>
      {view.agenda.map((a, i) => (
        <AgendaBoard key={a.id} view={view} token={token} send={send} navigate={navigate} agenda={a} index={i} step={stepOf(a.id)}
          isTop={top.agendaId === a.id} actionInHead={top.also?.agendaId === a.id && !!next.action} headText={next.status} runs={runs}
          isOpen={isOpen} setOpen={setOpen} onDialog={openDialog} onNotice={setNotice} />
      ))}
      {/* 체험 회의에는 목적 이해 비교에 재생할 결과가 없다(만든 0개). 그리지 않는다. */}
      {org && !view.demo ? <GoalComparison view={view} token={token} send={send} navigate={navigate} /> : null}
      {org ? (
        <CaseDialogs view={view} send={send} target={dialog} onClose={() => setDialog(null)}
          onDone={(message, caseId) => {
            setNotice(message);
            if (caseId) { setOpen(caseId, true); setRowFocus((f) => ({ caseId, seq: (f?.seq ?? 0) + 1 })); }
          }} />
      ) : null}
    </div>
  );
}

function topAction({ view, top, runs, token, navigate, answering, onAnswer, onOpenDraft, onRun }: {
  view: MeetingView; top: ReturnType<typeof tabStep>; runs: AgendaRuns;
  token: string; navigate: TabProps["navigate"]; answering: boolean;
  onAnswer: () => void; onOpenDraft: (caseId: string) => void; onRun: () => void;
}): { status: string; detail?: string; action?: ReactNode; tone: "default" | "human" | "done"; goes?: "triage" } {
  const { step, agendaId } = top;
  const i = agendaId ? view.agenda.findIndex((a) => a.id === agendaId) : -1;
  const agenda = i >= 0 ? view.agenda[i] : null;
  const where = agenda && view.agenda.length > 1 ? `안건 ${i + 1} · ` : "";
  // 가리키는 안건이 바로 아래 첫 섹션이면 그 제목이 곧 질문이라 보조 문장에서 질문을 뺀다(같은 문장을 연달아 두 번 보이지 않는다).
  const question = agenda && i > 0 ? clip(agenda.question, 60) : undefined;
  const withQuestion = (text?: string) => [question, text].filter(Boolean).join(" · ") || undefined;
  const busyFor = (stage: "cases" | "compare", id: string | null) => !!id && (runs.pending(stage, id) || isBusy(latestRun(view.runs, stage, id)));
  const startFor = (stage: "cases" | "compare", id: string | null) => { if (id) { onRun(); runs.start(stage, id); } };
  const busy = (stage: "cases" | "compare") => busyFor(stage, agendaId);
  const start = (stage: "cases" | "compare") => startFor(stage, agendaId);
  switch (step.kind) {
    case "answer":
      return { status: `답할 사례 ${step.count}개`, detail: LOCK_TEXT.peerNote, tone: "human",
        action: answering ? undefined : <Button variant="primary" onClick={onAnswer}>답하기</Button> };
    case "generate":
      // 큰 문장은 상태만, 행동은 옆 주 버튼이 말한다(같은 말을 두 번 하지 않는다). 아래 단계들도 같다.
      return { status: CASES_LEAD_TEXT.noCases(where), detail: withQuestion("이 안건의 공유된 입장 카드만 씁니다."), tone: "default",
        action: <Button variant="primary" icon={<ListPlus size={16} aria-hidden="true" />} onClick={() => start("cases")} loading={busy("cases")} loadingLabel="사례 만드는 중">AI로 사례 만들기</Button> };
    case "open":
      return { status: CASES_LEAD_TEXT.drafts(where, step.drafts), detail: withQuestion("열기 전에는 참석자에게 보이지 않고, 연 뒤에는 고칠 수 없습니다."), tone: "default",
        // 머리 버튼은 무엇을 여는지 쓴다(행 안 "열기", 확인 창 "열기"와 구분. E4 4차)
        action: <Button variant="primary" onClick={() => onOpenDraft(step.firstDraftId)}>사례 열기</Button> };
    case "compare":
      return { status: CASES_LEAD_TEXT.revealed(where, step.revealed), detail: withQuestion("공개된 답과 입장 카드를 비교해 분류함에 후보를 넣습니다."), tone: "default",
        action: <Button variant="primary" icon={<Search size={16} aria-hidden="true" />} onClick={() => start("compare")} loading={busy("compare")} loadingLabel="찾는 중">AI로 갈린 지점 찾기</Button> };
    case "triage":
      return { status: CASES_LEAD_TEXT.candidates(where, step.candidates), detail: withQuestion(), tone: "default", action: <TriageLink token={token} navigate={navigate} />, goes: "triage" };
    case "wait": {
      // 기다리는 동안 사례 탭에 공개 조건 한 문장을 둔다(E4 4차 검토 M2: 공개 조건 문단을 뺀 뒤 이 상태에 조건이 하나도 없었다).
      // 같은 큰 문장을 안건 줄에서 다시 쓰지 않는다(AgendaBoard headText).
      // 다른 안건에 사례가 없으면 그 사례 만들기를 머리 옆 보조 버튼으로 둔다(#47 검토 M2: 여는 사람이 할 수 있는 일이 첫 화면에 남게).
      // 주 버튼이 아니다(지금 상태는 기다림). 그 안건 구역에는 같은 버튼을 다시 두지 않는다(AgendaBoard actionInHead).
      const also = top.also?.step.kind === "generate" ? top.also.agendaId : null;
      const no = also ? view.agenda.findIndex((a) => a.id === also) + 1 : 0;
      return { status: LOCK_TEXT.waiting(step.open), detail: LOCK_TEXT.waitCondition, tone: "done",
        action: also && no > 0 ? <Button icon={<ListPlus size={16} aria-hidden="true" />} onClick={() => startFor("cases", also)} loading={busyFor("cases", also)}
          loadingLabel="사례 만드는 중">{CASES_LEAD_TEXT.generateFor(no)}</Button> : undefined };
    }
    case "done": {
      // 갈린 사례 수(서버·AI가 준 갈린 지점이 걸린 사례)
      const diverged = view.cases.filter((c) => c.status === "revealed" && caseSplits(view, c.id).length > 0).length;
      // 머리 문장은 결과 문장: 찾은 갈린 지점 수(기각·병합 제외, 서버 값). 비교를 한 번도 하지 않았으면 할 일이 없다는 문장.
      // 참석자 뷰에는 수락된 갈린 지점만 오고 분류 전 후보는 오지 않는다. 비교 실행 기록은 참석자에게도 오므로, 여는 사람이 아니면
      // 실행 기록으로 "갈린 지점 없이 마쳤다"고 말하지 않는다(분류를 기다리는 후보가 있을 수 있다).
      const agendaIds = new Set(view.agenda.map((a) => a.id));
      const found = view.divergences.filter((d) => d.status !== "declined" && d.status !== "merged" && (d.agendaId === null || agendaIds.has(d.agendaId))).length;
      const compared = view.runs.some((r) => r.stage === "compare" && r.status === "succeeded");
      // 찾은 갈린 지점이 없고, 갈린 지점을 찾기 전인 공개 사례가 있으면 결과 대신 공개 사실을 말한다(E4 4차, 일반 회의 비평 3번).
      // 그 사례들은 펼쳐져 있다(caseAutoOpen). 여는 사람에게는 이 단계가 "갈린 지점 찾기"라 여기 오지 않는다. 참석자에게 비교 결과를 단정하지 않는다.
      const justRevealed = view.cases.filter((c) => c.status === "revealed" && agendaIds.has(c.agendaId) && !agendaCompared(view, c.agendaId)).length;
      if (found === 0 && justRevealed > 0) return { status: CASES_LEAD_TEXT.doneRevealed(justRevealed), detail: CASES_LEAD_TEXT.doneRevealedDetail, tone: "done" };
      const status = found > 0 ? CASES_LEAD_TEXT.doneFound(found) : view.me.isOrganizer && compared ? CASES_LEAD_TEXT.doneNone : CASES_LEAD_TEXT.doneIdle;
      return { status, detail: diverged > 0 ? `갈린 사례 ${diverged}개 · 사례를 펼치면 역할별 답을 나란히 봅니다.` : "사례를 펼치면 역할별 답을 나란히 봅니다.", tone: "done" };
    }
    case "empty":
      return { status: "열린 사례 없음", detail: view.me.isOrganizer ? "안건 ⋯ 메뉴에서 사례를 만들거나 직접 추가하세요." : "여는 사람이 사례를 열면 안건 아래에 보입니다.", tone: "done" };
  }
}

/**
 * 답 칸으로 포커스. 칸이 화면 안에 다 보이면 스크롤하지 않는다. 아니면 사례 행 위끝(질문)을 맨 위 띠(--sticky-top) 아래에 두어
 * 질문·잠긴 카드·답 칸이 함께 보이게 하고, 그러면 칸이 화면 아래로 나가는 높이(좁은 화면)면 칸이 화면 끝에 닿을 만큼만 옮긴다.
 */
function focusAnswer(field: HTMLElement, row: HTMLElement | null) {
  const inset = Number.parseFloat(getComputedStyle(field).getPropertyValue("--sticky-top")) || 0;
  const vh = window.innerHeight;
  const f = field.getBoundingClientRect();
  if (f.top < inset || f.bottom > vh) {
    const rowTop = row?.getBoundingClientRect().top;
    const delta = rowTop !== undefined && f.bottom - (rowTop - inset) <= vh ? rowTop - inset : f.top < inset ? f.top - inset : f.bottom - vh;
    window.scrollBy({ top: delta });
  }
  field.focus({ preventScroll: true });
}

/** 회의 단위 "목적 이해 비교"(run-comparison agendaId null). 여는 사람만. 사례와 다른 작업이라 맨 아래 따로 접어 둔다. */
function GoalComparison({ view, token, send, navigate }: Pick<TabProps, "view" | "token" | "send" | "navigate">) {
  const action = useAction();
  const [watch, setWatch] = useState(false);
  const run = latestRun(view.runs, "compare", null);
  const busy = isBusy(run);
  const goalOwners = new Set(visibleSharedCards(view, null).filter((c) => c.kind === "goal").map((c) => c.participantId)).size;
  const start = () => { setWatch(true); void action.run(() => send({ type: "run-comparison", agendaId: null })); };
  // 목적 이해 비교가 한 번이라도 끝났으면 다음 할 일이 아니다. 그 뒤의 옛 실패는 이 화면에서 돌렸을 때만 보인다.
  const compared = view.runs.some((r) => r.stage === "compare" && r.targetId === null && r.status === "succeeded");
  const dismissed = useRunDismissed(run?.id);
  const showRun = runVisible(run, { isNext: !compared, watched: watch, dismissed });
  return (
    <section className={styles.agenda} aria-labelledby="cases-meeting-title">
      <h2 id="cases-meeting-title" className={styles.agendaQuestion}>회의 전체</h2>
      {/* 0은 쓰지 않는다(ui-rules 5절. E4 4차): 카드가 없으면 수 대신 "아직 없음"(요약이 비면 접힌 줄이 무엇을 담는지 모른다. #47 검토 낮음 8). */}
      <Collapsible level={3} className={styles.stanceFold} title="회의 목적 이해 비교" summary={[goalOwners > 0 ? `목적 이해 카드 ${goalOwners}명` : CASES_LEAD_TEXT.goalNone, compared ? "비교함" : null].filter(Boolean).join(" · ")}
        defaultOpen={busy || (run?.status === "failed" && showRun)}>
        <p id="cases-goal-note" className={styles.muted}>참석자들이 쓴 목적 이해 카드끼리 비교합니다. 차이가 있으면 분류함에 후보로 들어갑니다.</p>
        <div className={styles.actions}>
          <Button size="sm" icon={<Target size={14} aria-hidden="true" />} onClick={start} loading={action.pending || busy} loadingLabel="비교하는 중"
            aria-describedby="cases-goal-note">AI로 목적 이해 비교</Button>
          {run?.status === "succeeded" ? <TriageLink token={token} navigate={navigate} /> : null}
        </div>
        {action.error ? <Alert tone="error" onDismiss={action.clearError}>{action.error}</Alert> : null}
        {showRun && run ? <RunStatus run={run} onRetry={start} retrying={action.pending} onDismiss={runDismissible(run, !compared) ? () => dismissRun(run.id) : undefined} /> : null}
      </Collapsible>
    </section>
  );
}
