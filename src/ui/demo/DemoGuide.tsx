"use client";
// 체험 안내(다음 할 일): 작업공간 탭 내용 맨 위, 그 탭의 "지금 상태 + 다음 행동" 바로 위에 "체험 n/5"와 한 줄 설명을 둔다.
// 단계는 뷰의 실제 상태로만 정한다(demoProgress). 다음 행동이 다른 탭에 있으면 그 탭으로 옮기는 버튼이 되고,
// 이 탭에 있으면 그 탭의 기존 다음 행동 버튼을 쓴다(체험 전용 명령을 만들지 않는다). 아래에 가려진 버튼이면 "바로 가기"로 스크롤한다.
import Link from "next/link";
import { ArrowRight, BookOpen } from "lucide-react";
import type { MeetingView } from "@/domain/view-types";
import { casebookPath, type WorkspaceTab } from "../format";
import { DEMO_TEXT, TAB_LABEL } from "../labels";
import { Button } from "../kit/Button";
import buttonStyles from "../kit/Button.module.css";
import { useServerSettings } from "../store";
import type { TabProps } from "../workspace/types";
import { demoProgress, type DemoProgress } from "./model";
import styles from "./DemoGuide.module.css";

const secondaryLink = [buttonStyles.button, buttonStyles.secondary, buttonStyles.small].join(" ");
const ghostLink = [buttonStyles.button, buttonStyles.ghost, buttonStyles.small].join(" ");

/** 이 탭 안에서 버튼이 아래에 있을 수 있는 단계의 스크롤 대상(id). 탭 맨 위 다음 행동이 곧 버튼인 단계는 없다. */
export function jumpTargetOf(p: Pick<DemoProgress, "key" | "targetId">): string | null {
  switch (p.key) {
    case "submit": return "stance-submit";
    case "triage": return "triage-accept";
    case "publish": return "brief-publish";
    case "approve": return p.targetId ? `decision-approve-${p.targetId}` : null;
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
    case "wait": return d.wait(p.counts.answered, p.counts.targets);
    case "compare": return d.compare;
    case "triage": return d.triage(p.counts.candidates);
    case "accept-needed": return d.acceptNeeded;
    case "publish": return d.publish;
    case "draft": return d.draft;
    case "approve": return d.approve;
    default: return "";
  }
}

function jump(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  const focusable = el.matches("button, a, input, textarea, [tabindex]") ? el : el.querySelector<HTMLElement>("button:not([disabled]), a");
  focusable?.focus({ preventScroll: true });
}

export function DemoGuide({ view, tab, navigate }: { view: MeetingView; tab: WorkspaceTab; navigate: TabProps["navigate"] }) {
  const p = demoProgress(view);
  if (!p) return null;
  if (p.done) return <DemoDone p={p} />;
  const title = DEMO_TEXT.steps[p.step - 1];
  const target = jumpTargetOf(p);
  // 개요의 "지금 상태 + 다음 행동"이 이미 같은 탭으로 보내면(서버 할 일 첫째) 같은 이동 버튼을 하나 더 두지 않는다.
  const overviewLeads = tab === "overview" && view.todos[0]?.tab === p.tab;
  const action = overviewLeads ? null : p.tab !== tab
    ? <Button size="sm" icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => navigate(p.tab, p.targetId)}>{DEMO_TEXT.goTab(TAB_LABEL[p.tab])}</Button>
    : target ? <Button size="sm" variant="ghost" onClick={() => jump(target)}>{DEMO_TEXT.jump}</Button> : null;
  return (
    <section className={styles.guide} aria-label={DEMO_TEXT.guideLabel} data-demo-step={p.step}>
      <div className={styles.text}>
        <p className={styles.title}>
          <span className={styles.progress}>{DEMO_TEXT.progress(p.step, p.total)}</span>
          <span aria-hidden="true" className={styles.sep}> · </span><span className="sr-only">, </span>
          {title}
        </p>
        <p className={styles.detail}>{detailOf(p)}</p>
      </div>
      {action ? <div className={styles.action}>{action}</div> : null}
    </section>
  );
}

/** 마친 뒤: 만들어진 판례 링크, 새 회의 안내(운영자 권한이 필요한 서버면 그 사실). */
function DemoDone({ p }: { p: DemoProgress }) {
  const settings = useServerSettings();
  return (
    <section className={[styles.guide, styles.done].join(" ")} aria-labelledby="demo-done-title" data-demo-step="done">
      <div className={styles.text}>
        <p className={styles.progress}>{DEMO_TEXT.progress(p.total, p.total)}</p>
        <h2 id="demo-done-title" className={styles.doneTitle}>{DEMO_TEXT.doneTitle}</h2>
        <p className={styles.detail}>{DEMO_TEXT.doneDetail}</p>
        {settings ? <p className={styles.detail}>{settings.admin ? DEMO_TEXT.doneNewMeeting : DEMO_TEXT.doneNeedsAdmin}</p> : null}
      </div>
      <div className={styles.action}>
        {p.precedentCodes.map((code) => (
          <Link key={code} href={casebookPath(code)} className={secondaryLink}><BookOpen size={14} aria-hidden="true" />{DEMO_TEXT.donePrecedent(code)}</Link>
        ))}
        <Link href="/new" className={ghostLink}>{DEMO_TEXT.newMeeting}</Link>
      </div>
    </section>
  );
}
