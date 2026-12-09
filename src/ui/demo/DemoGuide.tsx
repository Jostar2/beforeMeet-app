"use client";
// 체험 안내(다음 할 일): 작업공간 탭 내용 맨 위, 그 탭의 "지금 상태 + 다음 행동" 바로 위에 한 줄("체험 n/5 · 할 일 한 문장" + 버튼)로 둔다.
// 단계는 뷰의 실제 상태로만 정한다(demoProgress). 다음 행동이 다른 탭에 있으면 그 탭으로 옮기는 버튼이 되고,
// 이 탭에 있으면 그 탭의 기존 다음 행동 버튼을 쓴다(체험 전용 명령을 만들지 않는다). 아래에 가려진 버튼이면 "바로 가기"로 스크롤한다.
import Link from "next/link";
import { useId, useState } from "react";
import { ArrowDown, ArrowRight, BookOpen, Check, ChevronRight, RotateCw } from "lucide-react";
import { flushSync } from "react-dom";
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

// 주 행동은 주요 버튼 높이(44px), 보조는 밀집 조작(32px)
const primaryLink = [buttonStyles.button, buttonStyles.primary].join(" ");
const secondaryLink = [buttonStyles.button, buttonStyles.secondary, buttonStyles.small].join(" ");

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

/**
 * 이 탭(tab)에서 체험 안내가 다른 탭으로 옮기는 주 버튼을 들고 있으면 그 목적지 탭, 아니면 null.
 * 그 화면의 다른 주 버튼은 보조로 낮추거나(목적지가 같으면 빼서) 첫 화면의 주 버튼을 하나로 둔다(ui-rules 4절). 실제 회의는 늘 null이다.
 */
export function guideMoveTarget(view: MeetingView, tab: WorkspaceTab): WorkspaceTab | null {
  const p = demoProgress(view);
  if (!p || p.done || p.tab === tab) return null;
  // 개요의 "지금 상태 + 다음 행동"이 이미 같은 탭으로 보내면(서버 할 일 첫째) 안내는 버튼을 두지 않는다.
  if (tab === "overview" && view.todos[0]?.tab === p.tab) return null;
  return p.tab;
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
 * 다른 탭의 대상(targetId)으로 옮긴 뒤 그 안의 다음 행동 버튼(followUp)까지 간다. 탭 이동을 그 자리에서 그려(flushSync)
 * 옮겨 간 탭이 대상에 포커스를 준 커밋이 끝난 뒤 바로 버튼으로 옮긴다. 프레임마다 화면을 보며 기다리지 않는다(늦게 옮기지 않는다).
 * 대상 탭이 대상에 포커스를 주지 못했으면(대상이 없음) 버튼으로 옮기지 않는다.
 */
function navigateThenJump(navigate: TabProps["navigate"], tab: WorkspaceTab, targetId: string, followUp: string) {
  flushSync(() => navigate(tab, targetId));
  const target = document.getElementById(targetId);
  if (target && document.activeElement === target && document.getElementById(followUp)) jump(followUp);
}

export function DemoGuide({ view, token, tab, navigate }: { view: MeetingView; token: string; tab: WorkspaceTab; navigate: TabProps["navigate"] }) {
  const p = demoProgress(view);
  if (!p) return null;
  if (p.done) return <DemoDone p={p} token={token} tab={tab} />;
  const title = DEMO_TEXT.steps[p.step - 1];
  const move = guideMoveOf(p);
  const moveTarget = guideMoveTarget(view, tab);
  // 다른 탭으로 옮긴 뒤 포커스는 그 탭이 대상(targetId)에 주고, 대상이 없으면 작업공간이 이 안내로 옮긴다.
  // 분류는 대상 후보의 상세가 열린 뒤 그 아래 "수락" 버튼까지 옮긴다(좁은 화면에서 상세 위쪽만 보이고 끝나지 않게). 누른 그 자리에서 끝난다.
  const followUp = p.key === "triage" ? "triage-accept-submit" : null;
  const go = () => {
    if (followUp && p.targetId) navigateThenJump(navigate, p.tab, p.targetId, followUp);
    else navigate(p.tab, p.targetId);
  };
  let action = null;
  if (moveTarget) {
    // 다른 탭으로 옮기는 것이 이 화면의 다음 행동이라 주 버튼(44px)이다. 이 화면의 다른 주 버튼은 보조로 낮춘다(guideMoveTarget).
    action = <Button variant="primary" icon={<ArrowRight size={16} aria-hidden="true" />} onClick={go}>{DEMO_TEXT.goTab(TAB_LABEL[p.tab])}</Button>;
  } else if (p.tab === tab && move) {
    // 대상이 아직 없으면(양식이 이미 열려 있는 등) 같은 단계의 다른 자리로: 다시 게시는 열린 양식으로.
    const onJump = move.kind === "focus" ? go : () => { if (!jump(move.id) && !(move.id === "brief-publish-open" && jump("brief-publish"))) go(); };
    // 같은 탭 아래의 다음 행동으로 내려가는 상자 없는 글자 버튼(E4 6차, ghost). 주 행동은 그 자리의 버튼이다.
    // 탭 이동 버튼과 같은 Button이라 "~탭으로 가기"를 누른 자리가 그대로 이 버튼이 된다(포커스가 이어진다).
    action = <Button variant="ghost" size="sm" icon={<ArrowDown size={14} aria-hidden="true" />} onClick={onJump}>{DEMO_TEXT.jump}</Button>;
  }
  return (
    <section tabIndex={-1} className={styles.guide} aria-label={DEMO_TEXT.guideLabel} data-demo-step={p.step} data-demo-key={p.key ?? undefined}>
      {/* 한 줄: "체험 n/5 · 할 일 한 문장" + 버튼. 단계 이름은 화면 낭독기에만 읽힌다(탭 머리 큰 문장과 같은 말을 거듭 보이지 않는다). */}
      <p className={styles.line} aria-live="polite" aria-atomic="true">
        <span className={styles.progress} aria-hidden="true">{DEMO_TEXT.progress(p.step, p.total)}</span>
        <span className="sr-only">{`${DEMO_TEXT.guideLabel} ${DEMO_TEXT.progressSpoken(p.step, p.total)}, ${title}: `}</span>
        <span aria-hidden="true" className={styles.sep}> · </span>
        {detailOf(p)}
      </p>
      {/* 좁은 화면: 탭 이동(주 버튼)은 아래 줄 전폭, "바로 가기"(보조)는 문장 오른쪽에 둔다 */}
      {action ? <div className={[styles.action, moveTarget ? styles.moveAction : ""].filter(Boolean).join(" ")}>{action}</div> : null}
    </section>
  );
}

/**
 * 마친 뒤: 상자 없는 띠. 왼쪽은 "✓ 체험 5/5 · 체험을 마쳤습니다" + 접힌 줄 "지나온 단계", 그 아래 실제 회의 안내 한 줄(접지 않는다.
 * 관리자면 "새 회의 만들기" 링크가 든 안내, 아니면 관리자가 만든다는 안내만), 오른쪽은 주 행동 "판례 보기"(이 회의의 토큰으로 연다)와
 * 보조 "처음부터 다시 체험". 지나온 단계(입장 제출 → … → 판례)는 펼치면 띠 맨 아래에 나온다. 화면 순서와 DOM 순서가 같다
 * (접힌 줄 머리는 제자리, 내용은 행동 뒤). 결정 탭에서는 결정 카드(읽기 폭)와 같은 폭으로 두어 승인된 결정 문장이 첫 화면 위쪽에 오게 한다.
 */
function DemoDone({ p, token, tab }: { p: DemoProgress; token: string; tab: WorkspaceTab }) {
  const settings = useServerSettings();
  const { start, pending, error, clearError } = useDemoStart();
  const [stepsOpen, setStepsOpen] = useState(false);
  const stepsId = useId();
  const [first, ...rest] = p.precedentCodes;
  return (
    <section tabIndex={-1} className={[styles.guide, styles.done, tab === "decisions" ? styles.doneNarrow : ""].filter(Boolean).join(" ")} aria-labelledby="demo-done-title" data-demo-step="done">
      <div className={styles.doneText}>
        <div className={styles.doneHead}>
          <h2 className={styles.doneTitle}>
            <Check size={16} strokeWidth={2.25} className={styles.doneIcon} aria-hidden="true" />
            <span className={styles.progress}>{DEMO_TEXT.progress(p.total, p.total)}</span>
            <span aria-hidden="true" className={styles.sep}> · </span>
            <span id="demo-done-title">{DEMO_TEXT.doneTitle}</span>
          </h2>
          <button type="button" className={styles.doneToggle} aria-expanded={stepsOpen} aria-controls={stepsId} onClick={() => setStepsOpen((v) => !v)}>
            <ChevronRight size={14} className={styles.doneChevron} aria-hidden="true" />{DEMO_TEXT.doneStepsToggle}
          </button>
        </div>
        {/* 설정을 받기 전에도 줄 높이를 비워 두어 아래 결정 카드가 밀리지 않게 한다.
            관리자면 문장 가운데 "새 회의 만들기"가 곧 링크다(같은 말의 버튼을 행동 줄에 하나 더 두지 않는다). */}
        <p className={styles.doneNote}>
          {settings ? (settings.admin ? (
            <>{DEMO_TEXT.doneNewMeeting.before}<Link href="/new" className={styles.noteLink}>{DEMO_TEXT.newMeeting}</Link>{DEMO_TEXT.doneNewMeeting.after}</>
          ) : DEMO_TEXT.doneNeedsAdmin) : null}
        </p>
      </div>
      <div className={styles.action}>
        {first ? (
          <Link href={casebookPath(first)} className={primaryLink} onClick={() => preferToken(token)}><BookOpen size={16} aria-hidden="true" />{rest.length > 0 ? DEMO_TEXT.donePrecedentCode(first) : DEMO_TEXT.donePrecedent}</Link>
        ) : null}
        {rest.map((code) => (
          <Link key={code} href={casebookPath(code)} className={secondaryLink} onClick={() => preferToken(token)}><BookOpen size={14} aria-hidden="true" />{DEMO_TEXT.donePrecedentCode(code)}</Link>
        ))}
        <Button size="sm" icon={<RotateCw size={14} aria-hidden="true" />} onClick={start} loading={pending} loadingLabel={DEMO_TEXT.starting}>{DEMO_TEXT.startAgain}</Button>
      </div>
      <p id={stepsId} className={styles.doneSteps} hidden={!stepsOpen}>{DEMO_TEXT.doneDetail}</p>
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
