"use client";
import { ArrowDown, ArrowRight, Eye, EyeOff, FileSearch, LockKeyhole, PenLine } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "../kit/Button";
import { Collapsible } from "../kit/Collapsible";
import { demoProgress } from "../demo/model";
import { DEMO_TEXT, LOCK_TEXT, STANCE_CARD_TEXT } from "../labels";
import { useHidePrivate } from "../store";
import { useFocusTarget } from "./overview/hooks";
import { useExtraction } from "./stance/ArtifactPanel";
import { OthersCards, roleRowIsNarrow } from "./stance/OthersCards";
import { PrepSteps, PrivateWork } from "./stance/PrepSteps";
import { ResponsePanel } from "./stance/ResponsePanel";
import { SharedStance } from "./stance/SharedStance";
import { StanceRoles } from "./stance/StanceRoles";
import { currentStep } from "./stance/stance";
import { currentNextTodo, NEXT_ACTION } from "./nextTodo";
import type { TabProps } from "./types";
import styles from "./stance/Stance.module.css";

/**
 * 제출 전 탭 머리의 "제출로 가는 주 행동": 누르면 그 자리로 스크롤하고 포커스를 옮긴다(누른 사람의 행동이라 지연 없이 바로).
 * 직접 작성: 열린 안건의 첫 입력칸(없으면 첫 안건). 자료에서 추출: 제출 단계의 제출 버튼(펼쳐져 있지 않으면 준비 단계 머리).
 */
function jumpToSubmit(method: "response" | "artifacts") {
  const visible = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && !el.closest("[hidden]");
  let target: HTMLElement | null = null;
  if (method === "response") {
    const root = document.getElementById("stance-responses");
    const field = root?.querySelector("[id^='response-body-']:not([hidden]) textarea") ?? null;
    target = visible(field) ? field : root?.querySelector<HTMLElement>("article") ?? null;
  } else {
    const bar = document.getElementById("stance-submit");
    const button = bar?.querySelector("button:not([disabled])") ?? null;
    // 제출 단계가 접혀 있으면 그 단계의 펼침 버튼으로.
    target = visible(button) ? button : visible(bar) ? bar : document.getElementById("stance-share")?.querySelector<HTMLElement>("button[aria-expanded]") ?? null;
  }
  if (!target) return;
  target.scrollIntoView({ block: "center" });
  if (!target.matches("button, a, input, textarea, [tabindex]")) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

export function StanceTab({ view, token, send, navigate, focusId }: TabProps) {
  useFocusTarget(focusId);
  const ex = useExtraction(view, send);
  const [justSubmitted, setJustSubmitted] = useState(0);
  const [hidden, setHidden] = useHidePrivate();
  // 자료에서 뽑는 길(작업물·후보·AI가 만든 카드)이 이미 시작됐을 때만 그 길로 연다. 직접 쓴 카드·보완 의견(origin "manual") 하나로는 방법이 바뀌지 않는다.
  const hasLegacyWork = view.artifacts.length > 0 || view.candidates.length > 0
    || (view.myResponses.length === 0 && view.myCards.some((c) => c.status !== "withdrawn" && (c.origin !== "manual" || c.candidateId !== null)));
  // 공유한 카드는 status "shared"만 센다(초안·철회 카드는 공유되지 않았다).
  const sharedCardCount = view.myCards.filter((c) => c.status === "shared").length;
  const draftCardCount = view.myCards.filter((c) => c.status === "draft").length;
  // 체험 회의: 미리 채운 입장 카드로만 진행한다(자료 올리기·붙여넣기·추출·압축은 서버가 거부한다). 직접 작성·자료 단계는 두지 않는다.
  const demo = !!view.demo;
  const [method, setMethod] = useState<"response" | "artifacts">(demo || hasLegacyWork ? "artifacts" : "response");
  const done = view.myResponses.filter((r) => r.state === "submitted").length;
  const remaining = view.agenda.length - done;
  const legacyComplete = view.me.submitted && done < view.agenda.length;
  // 제출 직후 다른 사람의 입장 목록을 펼칠지: 역할 카드 줄이 한 열(앞 1장만 보임)이면 펼친다. 누른 순간 잰다(OthersCards).
  const [expandOthers, setExpandOthers] = useState(false);
  const onSubmitted = () => { setExpandOthers(roleRowIsNarrow()); setJustSubmitted((n) => n + 1); };
  // 제출 직후(누른 제출 버튼과 확인 창이 사라짐): 포커스·스크롤 대상은 탭 머리(역할 카드 줄). 머리 문장, 방금 열린 역할 카드,
  // 체험 안내의 다음 버튼이 한 화면에 남게, 안내(없으면 탭 머리) 위끝이 맨 위 띠 아래로 가려졌을 때만 그만큼 올린다.
  // 제출이 그려진 커밋의 layout effect에서 한 번(그려지기 전이라 튐이 보이지 않는다). 포커스는 잃었을 때만, 스크롤 없이.
  const submitFocusDone = useRef(0);
  useLayoutEffect(() => {
    if (justSubmitted === 0 || !view.me.submitted || submitFocusDone.current === justSubmitted) return;
    submitFocusDone.current = justSubmitted;
    const head = document.getElementById("stance-roles");
    if (!head) return;
    const top = (document.querySelector<HTMLElement>("[data-demo-step]") ?? head).getBoundingClientRect().top;
    const inset = Number.parseFloat(getComputedStyle(head).getPropertyValue("--sticky-top")) || 0;
    if (top < inset) window.scrollBy({ top: top - inset, behavior: "instant" });
    const active = document.activeElement;
    if (!active || active === document.body) head.focus({ preventScroll: true });
  }, [justSubmitted, view.me.submitted]);
  const step = currentStep(view.candidates, view.myCards, ex.running);
  const compareTab = view.readiness.submitted > 0 && view.collection.agendas.some((a) => a.submitterCount < view.readiness.submitted) ? "cases" : "align";
  const nextTodo = view.me.submitted ? currentNextTodo(view) : undefined;
  const nextTab = nextTodo?.tab ?? (view.brief.published ? "brief" : compareTab);
  const nextLabel = nextTodo ? NEXT_ACTION[nextTodo.kind] ?? nextTodo.label
    : nextTab === "brief" ? "게시된 브리프 보기"
    : nextTab === "cases" ? "사례 진행 보기" : "비교 진행 보기";
  // 체험 안내(n/5)가 같은 행동을 들고 있으면(같은 탭으로 보내기, 제출 버튼으로 바로 가기) 탭 머리에는 두지 않는다(ui-rules 11절).
  const guide = demo ? demoProgress(view) : null;
  const othersDone = view.participants.some((p) => p.id !== view.me.participantId && p.submittedAt);
  const guideActive = !!guide && !guide.done;
  // 비공개 영역을 가렸으면 옮겨 갈 자리가 보이지 않으므로 두지 않는다.
  const leadAction = !view.me.submitted
    ? (demo || hidden ? undefined : (
      <Button variant="primary" icon={<ArrowDown size={16} aria-hidden="true" />} onClick={() => jumpToSubmit(method)}>
        {method === "response" ? STANCE_CARD_TEXT.goWrite : STANCE_CARD_TEXT.goSubmit}
      </Button>
    ))
    : guideActive && guide.tab === nextTab ? undefined
    // 체험을 마쳤으면 완료 띠의 "결정 노트 보기"가 주 행동이라 이 버튼은 보조로 둔다(첫 화면 주 버튼 하나)
    : <Button variant={guide?.done ? "secondary" : "primary"} icon={<ArrowRight size={16} aria-hidden="true" />} onClick={() => navigate(nextTab, nextTodo?.targetId)}>{nextLabel}</Button>;
  // 낸 뒤 설명 줄: 서버 할 일 문장(버튼 글자와 다를 때) → 게시된 브리프 안내 → 상태 기본 설명(아직 안 낸 사람이 있을 때).
  // 제출 전: "제출해야 다른 사람의 입장이 보인다"는 뜻을 화면에 한 번. 먼저 낸 사람이 있으면 탭 머리 기본 설명(subBefore),
  // 없으면 오른쪽 열(stanceRemaining). 체험도 같다(체험 안내는 할 일만 말한다. E4 3차 틀에서 안내가 한 줄로 줄며 이 문장을 뺐다).
  // 체험 안내가 같은 다음 행동을 말하고 있으면(머리 버튼을 비우는 조건과 같다) "다음: …" 꼬리를 두지 않는다(E4 4차: 다음 행동을 세 번 말했다).
  const leadDescription = !view.me.submitted ? undefined
    : nextTodo && nextTodo.label !== nextLabel && !(guideActive && guide.tab === nextTab) ? STANCE_CARD_TEXT.nextTodo(nextTodo.label)
    : view.brief.published ? STANCE_CARD_TEXT.nextBrief : undefined;

  function switchMethod(next: "response" | "artifacts") {
    setMethod(next);
    requestAnimationFrame(() => {
      const target = next === "artifacts"
        ? (document.querySelector<HTMLElement>("#stance-artifacts button[aria-expanded]") ?? document.getElementById("stance-prep"))
        : (document.querySelector<HTMLElement>("[data-stance-extract-btn]") ?? document.getElementById("stance-responses"));
      if (target) {
        if (next === "artifacts") {
          const rect = target.getBoundingClientRect();
          if (rect.top < 0 || rect.bottom > window.innerHeight) {
            target.scrollIntoView({ block: "nearest" });
          }
        }
        if (!target.matches("button, a, input, textarea, [tabindex]")) target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
    });
  }

  const showResponse = !view.me.submitted ? method === "response" : view.myResponses.length > 0;
  const activeCardCount = sharedCardCount + draftCardCount;
  const hasGoalCard = view.myCards.some((c) => c.kind === "goal" && c.status !== "withdrawn");
  const pendingCandidates = view.candidates.filter((c) => c.status === "pending").length;
  const artifactsReady = !view.me.submitted && !demo && method === "artifacts" && hasGoalCard && pendingCandidates === 0;
  const trackPct = view.me.submitted
    ? 100
    : !demo && method === "artifacts"
      ? (artifactsReady ? 100 : activeCardCount > 0 ? 60 : view.artifacts.length > 0 ? 30 : 0)
      : (view.agenda.length ? (done / view.agenda.length) * 100 : 0);

  return (
    <div className={styles.page}>
    {/* 탭 머리(StageLead) 큰 문장 하나 + 다음 행동 1개, 그 아래 역할 카드 줄(누가 냈는지, 남의 내용은 내가 낸 뒤에만).
        낸 뒤에는 다음 행동 자리 id가 stance-share다. 낸 뒤의 큰 문장(모두 냈습니다 · 낸 사람의 입장이 보입니다 · 아직 나만 냈습니다)이
        모두 내가 냈다는 사실을 담아 "준비를 마쳤습니다" 줄은 두지 않는다(E4 4차 검토 L7). */}
    <StanceRoles view={view} action={leadAction}
      description={leadDescription}
      leadId={view.me.submitted ? "stance-share" : undefined} />
    <div className={styles.layout}>
      <div className={styles.main}>
        {/* 쓰는 곳: 직접 작성(기본)일 때 머리. 오른쪽에 'AI 대화·자료에서 추출하기'를 바로 배치해 핵심 경로를 전면에 드러낸다. */}
        {!view.me.submitted && !demo && method === "response" ? (
          <header className={styles.preparationHead}>
            <div className={styles.writeHeadRow}>
              <div className={styles.writeHead}>
                <h2>{STANCE_CARD_TEXT.writeTitle}</h2>
                <span className={styles.lockMark}><LockKeyhole size={12} aria-hidden="true" />{STANCE_CARD_TEXT.writeMark}</span>
              </div>
              <Button data-stance-extract-btn="" data-tour="stance-extract" variant="secondary" size="sm" icon={<FileSearch size={14} aria-hidden="true" />} onClick={() => switchMethod("artifacts")}>
                {STANCE_CARD_TEXT.toExtract}
              </Button>
            </div>
          </header>
        ) : null}

        {/* AI 대화·자료에서 추출 모드일 때 직접 작성으로 돌아가는 한 줄을 맨 위에 둔다. */}
        {!view.me.submitted && !demo && method === "artifacts" ? (
          <div><Button variant="ghost" size="sm" icon={<PenLine size={16} aria-hidden="true" />} onClick={() => switchMethod("response")}>{STANCE_CARD_TEXT.backToWrite}</Button></div>
        ) : null}

        {hidden && showResponse ? <p className={styles.help}>비공개 영역을 가렸습니다. 가리기 버튼으로 다시 볼 수 있습니다.</p> : null}
        {demo ? null : (
          <div hidden={hidden || !showResponse}>
            <ResponsePanel view={view} send={send} />
          </div>
        )}
        {!view.me.submitted && method === "artifacts" ? (
          <PrepSteps view={view} token={token} send={send} ex={ex} step={step} onSubmitted={onSubmitted} />
        ) : null}

        {view.me.submitted ? (
          <>
            <OthersCards view={view} send={send} expandSignal={justSubmitted} expand={expandOthers} />
            {sharedCardCount + draftCardCount > 0 ? <Collapsible title="공유한 입장 카드" summary={sharedCardCount > 0 ? `${sharedCardCount}개${draftCardCount > 0 ? ` · 공유 안 한 초안 ${draftCardCount}개` : ""}` : `공유한 카드 없음 · 초안 ${draftCardCount}개`}><SharedStance view={view} send={send} onSubmitted={onSubmitted} /></Collapsible> : null}
            {demo ? null : <PrivateWork view={view} token={token} send={send} ex={ex} />}
          </>
        ) : null}
      </div>
      <aside className={styles.aside} aria-label="내 준비 현황">
        <div className={styles.preparationAside}>
          {/* 이름·역할은 맨 위 역할 카드 줄의 내 카드("나")가 말한다. 이 열은 진행 수와 비공개 안내만(E4 6차 덜어내기). */}
          {legacyComplete ? <div className={styles.completionCount}><strong>제출 완료</strong><span>공유 카드 {sharedCardCount}개</span></div>
            : demo && !view.me.submitted ? <div className={styles.completionCount}><strong>{DEMO_TEXT.stanceDraftCount(view.myCards.filter((c) => c.status === "draft").length)}</strong><span>{DEMO_TEXT.stanceDraftCards}</span></div>
            : !view.me.submitted && method === "artifacts" ? <div className={styles.completionCount}><strong>{activeCardCount}</strong><span>입장 카드 준비</span></div>
            : <div className={styles.completionCount}><strong>{done}</strong><span>/ {view.agenda.length} 안건 제출</span></div>}
          <div className={styles.completionTrack} aria-hidden="true" data-full={view.me.submitted || artifactsReady || (view.agenda.length > 0 && done >= view.agenda.length) ? "" : undefined}><span style={{ width: `${trackPct}%` }} /></div>
          {/* 체험에서 제출 전: "제출하면 열린다"는 체험 안내와 아래 잠김 상자가 이미 말한다. 한 번만 쓴다. */}
          {/* "모든 안건을 제출하면 다른 사람의 입장이 열립니다"는 탭 머리 설명이 같은 말을 하지 않을 때만(먼저 낸 사람이 없을 때).
              낸 뒤의 "다른 사람의 입장을 볼 수 있습니다"는 탭 머리 문장이 말한다. */}
          {demo || view.me.submitted || othersDone ? null : <p>{LOCK_TEXT.stanceRemaining(remaining)}</p>}
          {/* 다른 사람의 제출 여부는 맨 위 역할 카드 줄이 말한다(한 곳). */}
          <div className={styles.privacyNote}><LockKeyhole size={18} aria-hidden="true" /><p>작업물 원문과 AI 후보는 나만 봅니다. 직접 제출한 답변과 카드만 공유됩니다.</p></div>
          <Button size="sm" variant="ghost" aria-pressed={hidden} icon={hidden ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />} onClick={() => setHidden(!hidden)}>비공개 영역 가리기</Button>
        </div>
      </aside>
    </div>
    </div>
  );
}
