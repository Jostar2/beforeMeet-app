"use client";
// 사례 한 행(목록 안): 접힌 줄은 질문 + 메타 한 줄(상황 앞부분) + 오른쪽 상태 1개. 펼치면 질문 바로 아래 역할 카드 줄(공개 전: 잠김·아직·내 답 칸,
// 공개 뒤: 역할별 답)이 먼저 오고, 상황 전문·판별 이유는 그 아래 한 덩어리(펼친 줄의 메타에서는 상황 앞부분을 빼서 겹치지 않게).
// 여는 사람 도구(편집·삭제·강제 공개·이미 맞음)는 펼친 행의 ⋯ 메뉴. 대화상자(열기·강제 공개·삭제)는 안건이 하나씩 그린다.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, Compass, Scale, Sparkles } from "lucide-react";
import type { CaseView, MeetingView } from "@/domain/view-types";
import { Alert } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { DoneNote } from "../../kit/DoneNote";
import { Collapsible } from "../../kit/Collapsible";
import { Dialog } from "../../kit/Dialog";
import { Checkbox } from "../../kit/Field";
import { Label } from "../../kit/Label";
import { Meta } from "../../kit/Meta";
import { Overflow, type OverflowItem } from "../../kit/Overflow";
import { OriginTag } from "../../kit/OriginTag";
import { RoleToken } from "../../kit/RoleToken";
import { SyntheticMark } from "../../demo/SyntheticMark";
import { formatRatio } from "../../format";
import { CASE_CARD_TEXT, CASE_OUTCOME_LABEL, CASE_STATUS_LABEL, CASES_LEAD_TEXT, LOCK_TEXT } from "../../labels";
import { roleAvatarSrc, rolePerson } from "../../role";
import type { TabProps } from "../types";
import { CaseEditor } from "./CaseEditor";
import { clearCaseAnswerDraft, readCaseAnswerDraft, type StoredAnswerDraft } from "./AnswerPanel";
import { caseCardsId, OpenRoles } from "./CaseRoles";
import styles from "./cases.module.css";
import { useAction } from "./hooks";
import { useCopy } from "../overview/hooks";
import { answerColumns, caseLockEntries, caseSplits, clip, firstCaseNeedingMe, needsMyAnswer, personLabel, personOf, splitSummaryParts, submittedCount } from "./model";
import { settleUnveil, startUnveil, type Unveil } from "./unveil";
import { isEditableTarget, watchScrollInput, type ScrollInput, type ScrollWatch } from "../navFocus";
import { Note } from "./Note";
import { noticeStage, useStageNotice } from "../stageNotice";
import { RevealedAnswers } from "./RevealedAnswers";
import { LockDots } from "./LockBoard";
import { notTargetReason, unsubmittedParticipants } from "../lock";

/** 움직임 줄이기(브라우저 설정). 서버 렌더에서는 false. */
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 공개 순간 카드 줄 자리를 맞추려고 사례 탭 끝에 두는 빈 자리(탭 요소의 아래 여백). 요소가 아니라 여백이라 면·테두리·글자가 없고
 * 보조기기에 읽히거나 포커스를 받지 않는다. 사용자가 위로 스크롤해 빈 자리가 화면 아래로 완전히 벗어난 첫 순간에 없앤다
 * (화면 아래 밖이라 없애도 화면이 움직이지 않는다). 스크롤 이벤트 하나를 듣다가 없애면 떼고, 탭을 다시 그려 요소가 사라져도 뗀다.
 */
const roomed = new WeakSet<HTMLElement>();
function addRoom(tab: HTMLElement, px: number) {
  // 움직임 줄이기의 전역 규칙(모든 요소 transition-duration .01ms)에서도 여백이 바로 잡히게 이 요소는 전환하지 않는다.
  tab.style.transitionProperty = "none";
  tab.style.paddingBottom = `${px + (Number.parseFloat(tab.style.paddingBottom) || 0)}px`;
  if (roomed.has(tab)) return;
  roomed.add(tab);
  const done = () => {
    window.removeEventListener("scroll", onScroll);
    roomed.delete(tab);
    tab.style.paddingBottom = "";
    tab.style.transitionProperty = "";
  };
  const onScroll = () => {
    if (!tab.isConnected) { done(); return; }
    const room = Number.parseFloat(tab.style.paddingBottom) || 0;
    // 문서가 창보다 짧은 회의(공개 뒤 내용 < 창 높이)에서는 빈 자리가 화면 아래로 벗어날 수 없다. 그때는 맨 위까지 올린 순간
    // (없애도 창 높이 최소값 안이라 화면이 움직이지 않는 때) 없앤다.
    if (tab.getBoundingClientRect().bottom - room >= window.innerHeight || window.scrollY <= 0) done();
  };
  window.addEventListener("scroll", onScroll, { passive: true });
}

/**
 * "답 제출"을 누른 뒤 응답을 기다리는 동안 사람이 스크롤했는지. 스크롤 이벤트가 아니라 사람의 스크롤 입력(휠·터치 끌기·스크롤 키·
 * 누른 채 움직인 스크롤바)을 듣다가, 공개가 그려진 커밋(또는 공개되지 않고 끝남)에서 뗀다.
 * 스크롤 이벤트로 재면 기다리는 동안 버튼의 처리 중 모양 등으로 문서 길이가 바뀌어 브라우저가 옮긴 몇 px(맨 아래에서 멈춤·스크롤 고정)도
 * 사람이 옮긴 것으로 잘못 세어 공개 자리 보정을 빼먹었다(느린 기기·CI에서 가끔, E4 3차).
 */
function useScrollMoved() {
  const state = useRef<{ watch: ScrollWatch; off: () => void } | null>(null);
  const stopWatchingScroll = useCallback((): boolean => {
    const s = state.current;
    state.current = null;
    if (!s) return false;
    s.off();
    return s.watch.moved;
  }, []);
  const watchScroll = useCallback(() => {
    stopWatchingScroll();
    const s = { watch: { moved: false, pressed: false } as ScrollWatch, off: () => {} };
    const feed = (e: ScrollInput) => { s.watch = watchScrollInput(s.watch, e); };
    const onWheel = () => feed({ kind: "wheel" });
    const onTouch = () => feed({ kind: "touchmove" });
    const onKey = (e: KeyboardEvent) => feed({ kind: "key", key: e.key, editable: isEditableTarget(e.target) });
    const onDown = () => feed({ kind: "pointerdown" });
    const onUp = () => feed({ kind: "pointerup" });
    const onScroll = () => feed({ kind: "scroll" });
    const passive = { passive: true, capture: true } as const;
    window.addEventListener("wheel", onWheel, passive);
    window.addEventListener("touchmove", onTouch, passive);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    window.addEventListener("scroll", onScroll, { passive: true });
    s.off = () => {
      window.removeEventListener("wheel", onWheel, passive);
      window.removeEventListener("touchmove", onTouch, passive);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("scroll", onScroll);
    };
    state.current = s;
  }, [stopWatchingScroll]);
  useEffect(() => () => { stopWatchingScroll(); }, [stopWatchingScroll]);
  return { watchScroll, stopWatchingScroll };
}

export type CaseDialog = "open" | "reveal" | "delete";

/** 사례 상태 Label 1개(초안 / 잠김 / 공개됨). 제출 수는 메타 줄에 글자로 쓴다. */
export function CaseStatusBadge({ c }: { c: CaseView }) {
  if (c.status === "draft") return <Label>{CASE_STATUS_LABEL.draft}</Label>;
  // 잠김은 중립(E4 4차): 코랄은 주 버튼·갈림 표시에만. 공개 전 상태와 의견 갈림이 같은 색이면 뜻이 섞인다.
  if (c.status === "open") return <Label title={LOCK_TEXT.stateTitle}>{CASE_STATUS_LABEL.open}</Label>;
  return <Label tone="success">{CASE_STATUS_LABEL.revealed}</Label>;
}

export interface CaseRowProps {
  view: MeetingView;
  send: TabProps["send"];
  c: CaseView;
  index: number;
  /** 안건 번호(⋯ 메뉴 이름을 화면 안에서 겹치지 않게) */
  agendaNo: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 여는 사람: 대화상자 열기(안건이 그린다) */
  onDialog: (kind: CaseDialog) => void;
  /** 오른쪽에 상태 Label을 붙일지(목록의 사례 상태가 모두 같으면 머리에 한 번만 쓰고 행에는 결과만) */
  showStatus: boolean;
}

function CaseFacts({ c }: { c: CaseView }) {
  return (
    <dl className={styles.factsCard}>
      <div className={styles.factItem}>
        <dt className={styles.factTerm}>
          <Compass size={14} aria-hidden="true" className={styles.factIcon} />
          <span>상황</span>
        </dt>
        <dd className={styles.factDesc} data-case-scenario="">{c.scenario}</dd>
      </div>
      {c.rationale ? (
        <div className={styles.factItem}>
          <dt className={styles.factTerm}>
            <Scale size={14} aria-hidden="true" className={styles.factIcon} />
            <span>판별 이유</span>
          </dt>
          <dd className={styles.rationale}>{c.rationale}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/** 공개 전환 시점에 아직 제출되지 않았던 로컬 작성 초안이 있으면 복사 가능한 문자열로 꺼낸다. */
function orphanedDraftText(saved: StoredAnswerDraft | null, myAnswer: CaseView["myAnswer"]): string | null {
  if (!saved) return null;
  const savedAnswer = saved.stance === "answer" ? saved.answer.trim() : "";
  const savedReason = saved.reason.trim();
  const sameAsSubmitted = !!myAnswer
    && myAnswer.stance === saved.stance
    && (myAnswer.answer ?? "").trim() === savedAnswer
    && (myAnswer.reason ?? "").trim() === savedReason;
  if (sameAsSubmitted) return null;
  const text = [savedAnswer, savedReason ? `이유: ${savedReason}` : ""].filter(Boolean).join("\n");
  return text || null;
}

export function CaseRow({ view, send, c, index, agendaNo, open, onOpenChange, onDialog, showStatus }: CaseRowProps) {
  const org = view.me.isOrganizer;
  const me = view.me.participantId;
  const [editing, setEditing] = useState(false);
  // 성공 알림: 결과 자리(이 행)에 DoneNote 한 줄, 둘 때의 회의 단계가 바뀌면 그리지 않는다(E4 3차 지시 7.1의 4)
  const [notice, setNotice] = useStageNotice(noticeStage(view));
  const action = useAction();
  const headingId = useId();
  const isTarget = c.answerTargets.includes(me);
  // 탭 머리 "답하기"가 가리키는 사례이고 행이 펼쳐져 답 양식이 보이면 머리 버튼은 숨고(CasesTab) 이 양식의 "답 제출"이 주 버튼이다.
  const primaryForm = open && firstCaseNeedingMe(view, me)?.id === c.id;
  const progress = submittedCount(c);
  // 공개 순간 전환: 이전 렌더가 잠김(open)이고 이번 렌더가 공개(revealed)이며 그때 행이 펼쳐져 있을 때 그 한 번만(렌더 중 상태 조정).
  // 새로고침·탭 이동·직접 주소로 이미 공개된 것을 처음 그릴 때, 접힌 행이 공개될 때, 움직임 줄이기에서는 재생하지 않는다.
  const [seenStatus, setSeenStatus] = useState(c.status);
  const [unveil, setUnveil] = useState<Unveil>(null);
  const [revealSeq, setRevealSeq] = useState(0);
  const [orphanedDraft, setOrphanedDraft] = useState<string | null>(() =>
    c.status === "revealed" ? orphanedDraftText(readCaseAnswerDraft(me, c.id), c.myAnswer) : null,
  );
  const { copied: copiedOrphan, copy: copyOrphan } = useCopy();
  if (seenStatus !== c.status) {
    setSeenStatus(c.status);
    if (seenStatus === "open" && c.status === "revealed") {
      setRevealSeq((n) => n + 1);
      const orphan = orphanedDraftText(readCaseAnswerDraft(me, c.id), c.myAnswer);
      if (orphan) setOrphanedDraft(orphan);
      if (open) {
        // 가릴 카드는 남의 답 카드(내 카드는 이미 보이던 것). 0장이면 시작하지 않는다(끝을 알릴 animationend가 없다).
        setUnveil(startUnveil(answerColumns(c).filter((x) => x.answer && x.participantId !== me).length, prefersReducedMotion()));
      }
    }
  }
  useEffect(() => {
    if (c.status === "revealed") clearCaseAnswerDraft(me, c.id);
  }, [c.status, c.id, me]);
  // 도는 중에 행을 접으면 끝난 것으로 정리한다(접힌 패널에서는 animationend가 오지 않는다. 다시 펴도 돌지 않게).
  const settled = settleUnveil(unveil, open);
  if (settled !== unveil) setUnveil(settled);
  // 내 답으로 공개될 때 카드 줄을 제출 직전과 같은 화면 y에 둔다(전환은 카드가 같은 자리에 있을 때만 보인다).
  // "답 제출"을 누른 순간 잠긴 줄 위끝을 기억하고(공개되지 않았거나 실패하면 버린다), 공개된 줄이 그려진 커밋의 layout effect에서
  // 차이만큼 한 번 스크롤한다(그려지기 전이라 튐이 보이지 않는다). 포커스는 공개된 답 묶음으로, 스크롤 없이, 포커스를 잃었을 때만.
  const cardsId = caseCardsId(c.id);
  const answersId = `${c.id}-answers`;
  const anchorTop = useRef<number | null>(null);
  const { watchScroll, stopWatchingScroll } = useScrollMoved();
  useLayoutEffect(() => {
    if (revealSeq === 0) return;
    const before = anchorTop.current;
    anchorTop.current = null;
    const moved = stopWatchingScroll();
    if (before !== null) {
      const row = document.getElementById(cardsId);
      // 누른 뒤 응답을 기다리는 동안 사용자가 스크롤했으면 그 자리를 빼앗지 않는다(보정하지 않는다).
      if (row && !moved) {
        // 잠긴 줄 위끝이 화면 안이었으면 그 y 그대로(전환이 제자리에서 보인다). 답 양식이 길어 줄 위끝이 화면 위(또는 맨 위 띠 아래)로
        // 나가 있었으면 이어 볼 자리가 없으므로 다음 행동이 보이게 둔다: 탭 머리(다음 행동)부터 카드 줄까지가 화면 위 절반 안에 들면
        // 탭 머리를 띠 바로 아래에, 아니면(좁은 화면) 카드 줄을 띠 바로 아래에.
        const inset = Number.parseFloat(getComputedStyle(row).getPropertyValue("--sticky-top")) || 0;
        const top = row.getBoundingClientRect().top;
        const lead = document.getElementById("cases-lead");
        const leadGap = lead ? top - lead.getBoundingClientRect().top : Infinity;
        const goal = before >= inset ? before : leadGap >= 0 && leadGap <= (window.innerHeight - inset) / 2 ? inset + leadGap : inset;
        // 답 양식이 빠져 문서가 짧아지면 그 자리까지 스크롤할 수 없다(맨 아래에서 멈춰 줄이 내려간다). 모자란 만큼 탭 끝에 빈 자리를 둔다(addRoom).
        // addRoom으로 문서 높이가 늘 때 브라우저 스크롤 고정이 scrollY를 일부 옮길 수 있으므로 매번 현재 row.top - goal을 다시 잰다.
        const need = () => row.getBoundingClientRect().top - goal;
        const short = () => window.scrollY + need() - (document.documentElement.scrollHeight - window.innerHeight);
        const tab = row.closest<HTMLElement>("[data-cases-tab]");
        for (let i = 0; i < 4 && tab && short() > 0; i++) addRoom(tab, Math.ceil(short()));
        const finalDelta = need();
        if (Math.abs(finalDelta) >= 1) window.scrollBy({ top: finalDelta, behavior: "instant" });
      }
    }
    // 내 답이든 타인 제출·강제 공개든, 작성 중이던 답 양식이 사라져 포커스가 body로 떨어졌으면 공개된 답 묶음으로 부드럽게 복구한다.
    const active = document.activeElement;
    if (!active || active === document.body) document.getElementById(answersId)?.focus({ preventScroll: true });
  }, [revealSeq, cardsId, answersId, stopWatchingScroll]);

  async function mark(outcome: "aligned" | null) {
    setNotice(null);
    const ok = await action.run(() => send({ type: "mark-case", caseId: c.id, outcome }));
    if (ok) setNotice(outcome ? "'이미 맞음'으로 표시했습니다. 브리프의 '이미 맞는 것'에 들어갑니다." : "'이미 맞음' 표시를 해제했습니다.");
  }

  const lock = c.status === "open" ? caseLockEntries(view, c) : [];
  const splits = c.status === "revealed" ? caseSplits(view, c.id) : [];
  const split = splitSummaryParts(splits);
  const meta = [
    open ? null : clip(c.scenario, 32), // 펼치면 상황 전문이 본문에 있다(질문 바로 아래, 초안은 아래 한 덩어리)
    c.status === "open" ? <span key="lock" className={styles.lockMeta}><LockDots entries={lock} /><span>제출 {formatRatio(progress.done, progress.total)}</span></span> : null,
    c.status === "revealed" && c.missingAtReveal.length > 0 ? `미제출 ${c.missingAtReveal.length}명` : null,
    c.status === "draft" ? <OriginTag key="origin" origin={c.origin} /> : null,
    // "판별력 낮음"은 초안을 고르는 여는 사람에게만(열린 뒤에는 고칠 수 없어 답하는 사람에게 쓸모가 없다. E4 6차: 메타 두 항목)
    !c.discriminating && org && c.status === "draft" ? "판별력 낮음" : null,
    showStatus && c.outcome ? CASE_OUTCOME_LABEL[c.outcome] : null,
  ];
  // 내 답이 필요한 사례는 접혀 있어도 "답할 사례"가 보인다. 첫 사례만 펼치므로 둘째부터는 이 표시가 없으면
  // 답할 것인지 모른다(#47 검토 낮음 1). 잠긴 상태를 함께 말하므로 상태 Label 대신 같은 자리에 둔다. 톤은 "잠김"과 같은 중립
  // (코랄은 주 버튼·갈림만, 그리고 human 톤 12px 글자는 대비 4.45:1로 axe 기준 4.5:1에 못 미친다). 행 버튼 이름에는 제목 안의 같은 낱말이 든다.
  const needsMe = needsMyAnswer(c, me);
  const right = needsMe ? <span aria-hidden="true"><Label>{CASES_LEAD_TEXT.needsAnswer}</Label></span>
    : showStatus ? <CaseStatusBadge c={c} />
    : c.outcome ? <Label tone={c.outcome === "aligned" ? "success" : "coral"}>{CASE_OUTCOME_LABEL[c.outcome]}</Label> : null;

  const tools: OverflowItem[] = [];
  if (org && c.status === "draft") {
    tools.push({ label: "초안 편집", onSelect: () => { setNotice(null); setEditing(true); } });
    tools.push({ label: "삭제", tone: "danger", onSelect: () => onDialog("delete") });
  }
  if (org && c.status === "open") {
    const all = c.answerTargets.every((id) => c.answeredIds.includes(id));
    tools.push({ label: all ? "공개" : "강제 공개", tone: all ? "default" : "danger", hint: all ? undefined : "미제출자가 기록됩니다", onSelect: () => onDialog("reveal") });
  }
  if (org && c.status === "revealed") {
    if (c.outcome === "aligned") tools.push({ label: "이미 맞음 해제", onSelect: () => void mark(null) });
    else tools.push({ label: "이미 맞음 표시", disabled: c.outcome === "diverged", hint: c.outcome === "diverged" ? "수락된 갈린 지점이 연결되어 표시할 수 없습니다" : "브리프의 '이미 맞는 것'에 들어갑니다", onSelect: () => void mark("aligned") });
  }

  return (
    <li id={c.id} tabIndex={-1} className={[styles.row, splits.length > 0 && !open ? styles.rowSplit : ""].filter(Boolean).join(" ")} aria-labelledby={headingId}>
      <Collapsible level={3} open={open} onOpenChange={onOpenChange} className={styles.collapse}
        title={
          <span className={styles.rowTitle} id={headingId}>
            <span className={styles.rowQuestion}><span className="sr-only">사례 {index + 1}. {needsMe ? `${CASES_LEAD_TEXT.needsAnswer}. ` : ""}</span>{c.question}</span>
            <Meta as="span" items={meta} className={styles.rowMeta} />
            {/* 접힌 행의 코랄 요약은 수만("갈림 후보 3", E4 3차 진단 4번). 첫 요지 문장까지 든 한 줄은 행 이름(보조기기)에만 두어
                접힘·펼침에서 같게 둔다. 펼치면 요지 목록이 바로 아래에 있어 수도 숨긴다. */}
            {split && !open ? <span className={styles.rowSplitLine} aria-hidden="true">{split.count}</span> : null}
            {split ? <span className="sr-only">{split.count} · {split.summary}</span> : null}
          </span>
        }
        actions={right ?? undefined}>
        <div className={styles.body}>
          {/* 상황 문장은 늘 펼친 채 보인다(질문은 상황 없이는 뜻을 알 수 없다. #50 검토 높음). 답을 쓰는 동안은 내 카드의 답 양식 맨 위(AnswerPanel),
              그 밖(공개된 사례, 이미 답했거나 답할 사람이 아닌 열린 사례)은 역할 카드 줄 아래. 카드 줄 위에 두면 답 칸으로 옮길 때 카드 줄 위끝이
              화면 안으로 내려와 공개 순간 자리 규칙이 탭 머리 다음 행동 대신 카드 줄을 지킨다. 판별 이유만 접힘. 초안은 아래 한 덩어리. */}
          {c.status === "open" ? (
            <>
              {/* 공개되면 답 양식이 사라진다. 포커스·스크롤은 위 layout effect가 공개된 줄이 그려진 커밋에서 한 번 맡는다. */}
              <OpenRoles view={view} send={send} c={c} primary={primaryForm} onRevealed={setNotice}
                beforeSubmit={() => {
                  anchorTop.current = document.getElementById(cardsId)?.getBoundingClientRect().top ?? null;
                  watchScroll();
                  // 이 답으로 공개돼도 행을 펼친 채 둔다(참석자의 행은 공개되면 기본이 접힘이라 방금 쓴 자리가 사라진다).
                  onOpenChange(true);
                }}
                afterSubmit={(revealed) => { if (!revealed) { anchorTop.current = null; stopWatchingScroll(); } }} />
              {isTarget ? null : <p className={styles.calloutNote}>{notTargetReason(c, view.participants.find((p) => p.id === me)?.submittedAt ?? null, view.timeline)}</p>}
            </>
          ) : null}
          {c.status === "revealed" ? <RevealedAnswers view={view} c={c} titleHidden ownCitations cardsId={cardsId} groupId={answersId} unveil={unveil} onUnveilEnd={() => setUnveil("done")} /> : null}
          {c.status === "revealed" && orphanedDraft ? (
            <div className={styles.calloutRow} role="status">
              <span className={styles.calloutText}>공개되기 전 작성 중이던 미제출 초안이 있습니다.</span>
              <div className={styles.actions}>
                <Button size="sm" variant="ghost" onClick={() => void copyOrphan("orphan", orphanedDraft)}>
                  {copiedOrphan === "orphan" ? "초안 복사함" : "초안 복사"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setOrphanedDraft(null)}>닫기</Button>
              </div>
            </div>
          ) : null}

          <div aria-live="polite">{notice ? <DoneNote>{notice}</DoneNote> : null}</div>
          {action.error ? <Note tone="error" onDismiss={action.clearError}>{action.error}</Note> : null}

          {editing ? (
            <div className={styles.editor}>
              <CaseEditor send={send} agendaId={c.agendaId} existing={c} onCancel={() => setEditing(false)}
                onDone={() => { setEditing(false); setNotice("초안을 고쳤습니다."); }} />
            </div>
          ) : (
            // 초안(여는 사람이 열기 전에 읽고 고치는 것)은 상황·판별 이유를 한 덩어리로 펼쳐 둔다. 열린·공개된 사례는 상황이 위에 있고
            // 판별 이유만 접힘 한 줄(E4 6차 덜어내기).
            // 구분선(factsAfter)은 늘 같은 바깥 묶음에 둔다: 공개 순간(잠김 → 공개) 클래스가 바뀌면 여백 전환(움직임 줄이기에서도 .01ms)이
            // 공개 순간 자리 보정 다음 프레임에 문서 높이를 바꿔 카드 줄이 12px 밀렸다(1440×1300 체험 e2e 흔들림의 원인).
            c.status === "draft" ? <CaseFacts c={c} /> : (c.status === "revealed" || !(isTarget && !c.myAnswer) || c.rationale) ? (
              <div className={[styles.facts, styles.factsAfter].join(" ")}>
                {c.status === "revealed" || !(isTarget && !c.myAnswer) ? (
                  <dl className={styles.facts}>
                    <div className={styles.factItem}>
                      <dt className={styles.factTerm}>
                        <Compass size={14} aria-hidden="true" className={styles.factIcon} />
                        <span>상황</span>
                      </dt>
                      <dd className={styles.factDesc} data-case-scenario="">{c.scenario}</dd>
                    </div>
                  </dl>
                ) : null}
                {c.rationale ? (
                  <Collapsible title={CASE_CARD_TEXT.factsFold}>
                    <dl className={styles.facts}><div className={styles.fact}><dt className="sr-only">판별 이유</dt><dd className={styles.rationale}>{c.rationale}</dd></div></dl>
                  </Collapsible>
                ) : null}
              </div>
            ) : null
          )}
          {!c.discriminating && org && c.status === "draft" ? <p className={styles.lowDiscBanner} role="note">판별력 낮음: <AlertTriangle size={15} aria-hidden="true" className={styles.lowDiscIcon} /><span className={styles.lowDiscText}>역할마다 답이 비슷하게 나올 수 있습니다. 상황을 더 구체적으로 고치거나 지우세요.</span></p> : null}

          {c.status === "draft" && org && c.predicted && c.predicted.length > 0 ? <Predicted view={view} c={c} /> : null}

          {org && !editing && (tools.length > 0 || c.status === "draft") ? (
            <div className={styles.actions}>
              {c.status === "draft" ? <Button size="sm" onClick={() => onDialog("open")}>열기</Button> : null}
              <span className={styles.spacer} />
              {tools.length > 0 ? <Overflow label={`안건 ${agendaNo} 사례 ${index + 1} 동작`} items={tools} /> : null}
            </div>
          ) : null}
        </div>
      </Collapsible>
    </li>
  );
}

function Predicted({ view, c }: { view: MeetingView; c: CaseView }) {
  const me = view.me.participantId;
  return (
    <div className={styles.section}>
      <div className={styles.predictedHead}>
        <h4 className={styles.predictedTitle}>
          <Sparkles size={14} aria-hidden="true" className={styles.factIcon} />
          <span>AI 예측</span>
        </h4>
        <span className={styles.count}>참석자에게 보이지 않음</span>
      </div>
      <ul className={styles.predictedGrid} aria-label="AI 예측">
        {(c.predicted ?? []).map((p) => {
          const who = rolePerson(view, p.participantId);
          const isMe = p.participantId === me;
          const primaryLabel = who.roleLabel || who.name;
          const secondaryName = who.roleLabel ? who.name : "";
          return (
            <li key={p.participantId} className={styles.predictedCard}>
              <div className={styles.predictedWho}>
                <RoleToken size="sm" tone={who.tone} initial={who.initial} avatarSrc={roleAvatarSrc(who.tone)} />
                <div className={styles.predictedPerson}>
                  <span className={styles.predictedRole}>{primaryLabel}</span>
                  {secondaryName || isMe || who.synthetic ? (
                    <span className={styles.predictedName}>
                      {secondaryName}
                      {isMe ? <>{secondaryName ? " · " : ""}나</> : null}
                      {who.synthetic ? <SyntheticMark /> : null}
                    </span>
                  ) : null}
                </div>
              </div>
              <p className={styles.predictedAnswer}>{p.answer}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ── 대화상자(안건이 하나씩 그린다) ─────────────────────────

export interface CaseDialogsProps {
  view: MeetingView;
  send: TabProps["send"];
  /** 열린 대화상자와 대상 사례. 없으면 null */
  target: { kind: CaseDialog; c: CaseView } | null;
  onClose: () => void;
  /** 성공 문장(안건 알림 자리에 보인다) */
  onDone: (message: string, caseId: string | null) => void;
}

export function CaseDialogs({ view, send, target, onClose, onDone }: CaseDialogsProps) {
  const action = useAction();
  const cancel = () => { action.clearError(); onClose(); };
  async function act(command: Parameters<TabProps["send"]>[0], done: string, caseId: string | null) {
    const ok = await action.run(() => send(command));
    if (ok) { onClose(); onDone(done, caseId); }
  }
  const c = target?.c ?? null;
  return (
    <>
      <OpenDialog view={view} open={target?.kind === "open"} pending={action.pending} error={target?.kind === "open" ? action.error : null} onCancel={cancel}
        onConfirm={(targets) => c && act({ type: "open-case", caseId: c.id, answerTargets: targets }, CASE_CARD_TEXT.opened, c.id)} />
      <Dialog open={target?.kind === "delete"} tone="danger" title="이 초안을 지울까요?" description="지운 초안은 되살릴 수 없습니다." confirmLabel="삭제" loading={action.pending}
        onCancel={cancel} onConfirm={() => c && act({ type: "delete-case", caseId: c.id }, "초안을 지웠습니다.", null)}>
        {action.error && target?.kind === "delete" ? <Alert tone="error">{action.error}</Alert> : null}
      </Dialog>
      {c && target?.kind === "reveal" ? (
        <RevealDialog view={view} c={c} open pending={action.pending} error={action.error} onCancel={cancel}
          onConfirm={() => act({ type: "reveal-case", caseId: c.id, force: true }, "사례를 공개했습니다.", c.id)} />
      ) : null}
    </>
  );
}

interface DialogBaseProps {
  view: MeetingView;
  open: boolean;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
}

function OpenDialog({ view, open, pending, error, onCancel, onConfirm }: DialogBaseProps & { onConfirm: (targets: string[] | null) => void }) {
  const eligible = view.participants.filter((p) => p.submittedAt);
  const unsubmitted = unsubmittedParticipants(view.participants);
  const [selected, setSelected] = useState<string[] | null>(null); // null = 전원(기본)
  const id = useId();
  const chosen = selected ?? eligible.map((p) => p.id);
  const tooFew = chosen.length < 2;
  return (
    <Dialog open={open} title="사례 열기" confirmLabel="열기" loading={pending} confirmDisabled={tooFew}
      description="답할 사람을 고릅니다. 기본은 입장을 제출한 사람 전원입니다. 연 뒤에는 사례를 고칠 수 없습니다."
      onCancel={() => { setSelected(null); onCancel(); }}
      onConfirm={() => { onConfirm(chosen.length === eligible.length ? null : chosen); setSelected(null); }}>
      <fieldset className={styles.dialogChecks}>
        <legend className={styles.legend}>답할 사람 ({chosen.length}/{eligible.length})</legend>
        {eligible.map((p) => (
          <Checkbox key={p.id} id={`${id}-${p.id}`} label={personLabel(p)} checked={chosen.includes(p.id)}
            onChange={(e) => setSelected(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} />
        ))}
      </fieldset>
      {tooFew ? <p className={styles.muted}>2명 이상 골라야 열 수 있습니다.</p> : null}
      {unsubmitted.length > 0 ? (
        <div className={styles.dialogNote}>
          <p className={styles.legend}>입장 미제출 {unsubmitted.length}명</p>
          <ul className={styles.dialogList}>
            {unsubmitted.map((p) => <li key={p.id}>{personLabel(p)}</li>)}
          </ul>
          <p className={styles.muted}>이 사람들은 이 사례에 답할 수 없습니다. 모두 제출한 뒤 열면 전원이 답합니다.</p>
        </div>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </Dialog>
  );
}

function RevealDialog({ view, c, open, pending, error, onCancel, onConfirm }: DialogBaseProps & { c: CaseView; onConfirm: () => void }) {
  const missing = c.answerTargets.filter((id) => !c.answeredIds.includes(id));
  return (
    <Dialog open={open} tone="danger" title={missing.length ? "아직 답하지 않은 사람이 있습니다" : "사례를 공개할까요?"} confirmLabel={missing.length ? "강제 공개" : "공개"} loading={pending}
      description={missing.length ? "지금 공개하면 미제출자가 기록되고, 공개 뒤에는 누구도 답을 고칠 수 없습니다." : "공개 뒤에는 누구도 답을 고칠 수 없습니다."}
      onCancel={onCancel} onConfirm={onConfirm}>
      {missing.length ? (
        <div className={styles.dialogNote}>
          <p className={styles.legend}>미제출자 {missing.length}명</p>
          <ul className={styles.dialogList}>
            {missing.map((id) => <li key={id}>{personLabel(personOf(view, id))}</li>)}
          </ul>
        </div>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </Dialog>
  );
}
