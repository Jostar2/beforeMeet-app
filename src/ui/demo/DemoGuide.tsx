"use client";
// 체험 안내(다음 할 일): 작업공간 탭 내용 맨 위, 그 탭의 "지금 상태 + 다음 행동" 바로 위에 "체험 n/5"와 한 줄 설명을 둔다.
// 단계는 뷰의 실제 상태로만 정한다(demoProgress). 다음 행동이 다른 탭에 있으면 그 탭으로 옮기는 버튼이 되고,
// 이 탭에 있으면 그 탭의 기존 다음 행동 버튼을 쓴다(체험 전용 명령을 만들지 않는다). 아래에 가려진 버튼이면 "바로 가기"로 스크롤한다.
import Link from "next/link";
import { ArrowRight, BookOpen, Check, RotateCw } from "lucide-react";
import type { MeetingView } from "@/domain/view-types";
import { preferToken } from "../casebook/access";
import { casebookPath, type WorkspaceTab } from "../format";
import { DEMO_TEXT, TAB_LABEL } from "../labels";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import buttonStyles from "../kit/Button.module.css";
import { useServerSettings } from "../store";
import type { TabProps } from "../workspace/types";
import { demoProgress, type DemoProgress } from "./model";
import { useDemoStart } from "./useDemoStart";
import styles from "./DemoGuide.module.css";

const primaryLink = [buttonStyles.button, buttonStyles.primary, buttonStyles.small].join(" ");
const secondaryLink = [buttonStyles.button, buttonStyles.secondary, buttonStyles.small].join(" ");
const ghostLink = [buttonStyles.button, buttonStyles.ghost, buttonStyles.small].join(" ");

/**
 * 같은 탭 안에서 다음 행동으로 옮기는 방법. 탭 맨 위 다음 행동이 곧 버튼인 단계는 null.
 * - jump: 그 요소로 스크롤하고 포커스를 옮긴다.
 * - focus: 그 탭을 대상과 함께 다시 연다(분류함은 좁은 화면에서 목록 대신 상세가 열린다).
 */
export type GuideMove = { kind: "jump"; id: string } | { kind: "focus"; targetId: string };

export function guideMoveOf(p: Pick<DemoProgress, "key" | "targetId">): GuideMove | null {
  const jumpTo = (id: string): GuideMove => ({ kind: "jump", id });
  switch (p.key) {
    case "submit": return jumpTo("stance-submit");
    case "triage": case "reopen": case "reroute": case "concern":
      return p.targetId ? { kind: "focus", targetId: p.targetId } : null;
    case "publish": return jumpTo("brief-publish");
    case "republish": return jumpTo("brief-publish-open"); // 게시본이 있으면 "새 판 게시"로 양식을 연다
    case "write": return p.targetId ? jumpTo(`decision-statement-new-${p.targetId}`) : null;
    case "resave": return p.targetId ? jumpTo(`decision-statement-${p.targetId}`) : null;
    case "approve": return p.targetId ? jumpTo(`decision-approve-${p.targetId}`) : null;
    default: return null;
  }
}

function detailOf(p: DemoProgress): string {
  const d = DEMO_TEXT.detail;
  switch (p.key) {
    case "submit": return d.submit(p.counts.cards);
    case "generate": return d.generate;
    case "open": return d.open;
    case "answer": return d.answer(p.counts.answered, p.counts.targets);
    case "wait": return d.wait();
    case "compare": return d.compare;
    case "triage": return d.triage(p.counts.candidates);
    case "reopen": return d.reopen;
    case "reroute": return d.reroute;
    case "publish": return d.publish;
    case "republish": return d.republish;
    case "draft": return d.draft;
    case "write": return d.write;
    case "resave": return d.resave;
    case "concern": return d.concern;
    case "approve": return d.approve;
    default: return "";
  }
}

/**
 * 요소가 화면 안에 다 보이지 않을 때만 가장 적게 움직여 보이게 한다(block "nearest"와 같은 규칙). 맨 위에 붙은 띠(체험·테스트 모드,
 * AppShell의 --sticky-top) 아래를 화면 위 끝으로 본다: 띠에 가린 요소는 보이는 것으로 치지 않고, 위로 옮길 때도 띠 아래에 맞춘다.
 * 화면보다 크면 위 끝을 맞춘다. 이미 다 보이면 스크롤하지 않는다(탭 머리·진행 문장이 화면 밖으로 밀리지 않게).
 */
function revealNearest(el: HTMLElement) {
  const inset = Number.parseFloat(getComputedStyle(el).getPropertyValue("--sticky-top")) || 0;
  const r = el.getBoundingClientRect();
  const bottom = window.innerHeight;
  if (r.top >= inset && r.bottom <= bottom) return;
  const delta = r.top < inset || r.height > bottom - inset ? r.top - inset : r.bottom - bottom;
  window.scrollBy({ top: delta });
}

/** 다음 행동으로 옮긴다: 포커스 받을 요소가 화면 밖일 때만 스크롤하고(revealNearest), 포커스는 늘 옮긴다. */
function jump(id: string): boolean {
  const el = document.getElementById(id);
  if (!el) return false;
  // 상자 안이면 버튼을 먼저(양식의 첫 입력칸보다 그 단계의 버튼이 다음 행동이다).
  const focusable = el.matches("button, a, input, textarea, [tabindex]") ? el : el.querySelector<HTMLElement>("button:not([disabled])") ?? el.querySelector<HTMLElement>("a, textarea, input");
  revealNearest(focusable ?? el);
  focusable?.focus({ preventScroll: true });
  return true;
}

/**
 * 탭이 대상(targetId)에 포커스를 준 뒤에 그 안의 다음 행동 버튼(followUp)으로 옮긴다. 시간을 정해 기다리지 않고
 * 화면 상태(대상이 그려져 포커스를 받았는지)를 프레임마다 본다. 3초 안에 대상이 포커스를 받지 못하면 버튼이 있을 때 그대로 옮긴다.
 */
function jumpAfterFocus(targetId: string, followUp: string) {
  let frames = 0;
  const tick = () => {
    frames += 1;
    const target = document.getElementById(targetId);
    const focused = !!target && document.activeElement === target;
    if (focused || frames > 180) {
      if (document.getElementById(followUp)) jump(followUp);
      return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

export function DemoGuide({ view, token, tab, navigate }: { view: MeetingView; token: string; tab: WorkspaceTab; navigate: TabProps["navigate"] }) {
  const p = demoProgress(view);
  if (!p) return null;
  if (p.done) return <DemoDone p={p} token={token} tab={tab} />;
  const title = DEMO_TEXT.steps[p.step - 1];
  const move = guideMoveOf(p);
  // 개요의 "지금 상태 + 다음 행동"이 이미 같은 탭으로 보내면(서버 할 일 첫째) 같은 이동 버튼을 하나 더 두지 않는다.
  const overviewLeads = tab === "overview" && view.todos[0]?.tab === p.tab;
  // 다른 탭으로 옮긴 뒤 포커스는 그 탭이 대상(targetId)에 주고, 대상이 없으면 작업공간이 이 안내로 옮긴다.
  // 분류는 대상 후보의 상세가 열린 뒤 그 아래 "수락" 버튼까지 옮긴다(좁은 화면에서 상세 위쪽만 보이고 끝나지 않게).
  const followUp = p.key === "triage" ? "triage-accept-submit" : null;
  const go = () => {
    navigate(p.tab, p.targetId);
    if (followUp && p.targetId) jumpAfterFocus(p.targetId, followUp);
  };
  let action = null;
  if (overviewLeads) action = null;
  else if (p.tab !== tab) {
    action = <Button size="sm" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={go}>{DEMO_TEXT.goTab(TAB_LABEL[p.tab])}</Button>;
  } else if (move) {
    // 대상이 아직 없으면(양식이 이미 열려 있는 등) 같은 단계의 다른 자리로: 다시 게시는 열린 양식으로.
    const onJump = move.kind === "focus" ? go : () => { if (!jump(move.id) && !(move.id === "brief-publish-open" && jump("brief-publish"))) go(); };
    action = <Button size="sm" variant="ghost" onClick={onJump}>{DEMO_TEXT.jump}</Button>;
  }
  return (
    <section tabIndex={-1} className={styles.guide} aria-label={DEMO_TEXT.guideLabel} data-demo-step={p.step} data-demo-key={p.key ?? undefined}>
      <div className={styles.text} aria-live="polite" aria-atomic="true">
        <p className={styles.title}>
          <span className={styles.progress} aria-hidden="true">{DEMO_TEXT.progress(p.step, p.total)}</span>
          <span className="sr-only">{`${DEMO_TEXT.guideLabel} ${DEMO_TEXT.progressSpoken(p.step, p.total)}, `}</span>
          <span aria-hidden="true" className={styles.sep}> · </span>
          {title}
        </p>
        <p className={styles.detail}>{detailOf(p)}</p>
      </div>
      {action ? <div className={styles.action}>{action}</div> : null}
    </section>
  );
}

/**
 * 마친 뒤: 한 줄 띠 "체험 5/5 · 체험을 마쳤습니다" + 접힌 "거친 단계와 실제 회의"(펼치면 띠 아래로: 입장 제출 → … → 판례,
 * 새 회의 안내는 관리자 여부에 맞춘다. 관리자면 새 회의 만들기 링크, 아니면 관리자가 만든다는 안내만) + 주 행동 "판례 보기"(이 회의의 토큰으로 연다),
 * 보조 "처음부터 다시 체험". 정보는 그대로 두고 높이만 낮춰, 결정 탭에서 승인된 결정 문장이 화면 위쪽에 오게 한다.
 * 결정 탭에서는 결정 카드(읽기 폭)와 같은 폭으로 둔다.
 */
function DemoDone({ p, token, tab }: { p: DemoProgress; token: string; tab: WorkspaceTab }) {
  const settings = useServerSettings();
  const { start, pending, error, clearError } = useDemoStart();
  const [first, ...rest] = p.precedentCodes;
  return (
    <section tabIndex={-1} className={[styles.guide, styles.done, tab === "decisions" ? styles.doneNarrow : ""].filter(Boolean).join(" ")} aria-labelledby="demo-done-title" data-demo-step="done">
      <h2 className={styles.doneTitle}>
        <Check size={16} strokeWidth={2.25} className={styles.doneIcon} aria-hidden="true" />
        <span className={styles.progress}>{DEMO_TEXT.progress(p.total, p.total)}</span>
        <span aria-hidden="true" className={styles.sep}> · </span>
        <span id="demo-done-title">{DEMO_TEXT.doneTitle}</span>
      </h2>
      {/* 거친 단계와 새 회의 안내는 접힌 한 줄(펼치면 띠 아래로). 정보는 그대로 둔다. */}
      <details className={styles.doneSteps}>
        <summary>{DEMO_TEXT.doneStepsSummary}</summary>
        <div className={styles.doneMore}>
          <p className={styles.detail}>{DEMO_TEXT.doneDetail}</p>
          {settings ? <p className={styles.detail}>{settings.admin ? DEMO_TEXT.doneNewMeeting : DEMO_TEXT.doneNeedsAdmin}</p> : null}
        </div>
      </details>
      <div className={styles.action}>
        {first ? (
          <Link href={casebookPath(first)} className={primaryLink} onClick={() => preferToken(token)}><BookOpen size={14} aria-hidden="true" />{DEMO_TEXT.donePrecedent(first)}</Link>
        ) : null}
        {rest.map((code) => (
          <Link key={code} href={casebookPath(code)} className={secondaryLink} onClick={() => preferToken(token)}><BookOpen size={14} aria-hidden="true" />{DEMO_TEXT.donePrecedent(code)}</Link>
        ))}
        <Button size="sm" icon={<RotateCw size={14} aria-hidden="true" />} onClick={start} loading={pending} loadingLabel={DEMO_TEXT.starting}>{DEMO_TEXT.startAgain}</Button>
        {settings?.admin ? <Link href="/new" className={ghostLink}>{DEMO_TEXT.newMeeting}</Link> : null}
      </div>
      {error ? (
        <div className={styles.doneError}>
          <Alert tone="error" title={DEMO_TEXT.startFailed} onDismiss={clearError}
            action={<Button size="sm" icon={<RotateCw size={14} aria-hidden="true" />} onClick={start} loading={pending}>{DEMO_TEXT.retry}</Button>}>
            {error}
          </Alert>
        </div>
      ) : null}
    </section>
  );
}
