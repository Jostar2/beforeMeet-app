"use client";
// 제출 전 세 단계(1 작업물 → 2 후보 확인 → 3 제출)를 세로로. 지금 단계만 펼치고 끝난 단계는 한 줄 요약.
// 제출 뒤에는 작업물·후보를 "작업물 n · 후보 n개 처리함" 한 줄로 접는다(PrivateWork).
import { Lock } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { TabProps } from "../types";
import { Collapsible } from "../../kit/Collapsible";
import { RunStatus } from "../../kit/RunStatus";
import { useHidePrivate } from "../../store";
import { ArtifactPanel, type Extraction } from "./ArtifactPanel";
import { CandidateQueue, candidateSummary } from "./CandidateQueue";
import { SharedStance } from "./SharedStance";
import type { StanceStep } from "./stance";
import styles from "./Stance.module.css";

function StepTitle({ n, children }: { n: number; children: ReactNode }) {
  return <><span className={styles.stepNum}>{n}</span>{children}</>;
}

export function PrepSteps({ view, token, send, ex, step, onSubmitted }: Pick<TabProps, "view" | "token" | "send"> & { ex: Extraction; step: StanceStep; onSubmitted: () => void }) {
  const [hidden] = useHidePrivate();
  const hasCards = view.myCards.length > 0;
  // 지금 단계가 바뀌거나 첫 카드가 생기면 기본 펼침으로 되돌린다. 그 사이에는 사람이 연 것·닫은 것을 따른다.
  const key = `${step}:${hasCards}`;
  const defaults = (): Record<StanceStep, boolean> => ({ 1: step === 1, 2: step === 2, 3: step === 3 || hasCards });
  const [open, setOpen] = useState(defaults);
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setOpen(defaults());
  }
  const set = (s: StanceStep) => (o: boolean) => setOpen((x) => ({ ...x, [s]: o }));

  const runStatus = <RunStatus run={ex.run} onRetry={ex.selected.length > 0 ? () => void ex.start() : undefined} retrying={ex.action.pending} />;
  const artifacts = view.artifacts.length;
  // 체험 회의: 작업물·후보 단계(자료 올리기·추출)는 서버가 거부하므로 그리지 않고, 미리 채운 카드의 제출 단계만 둔다.
  const demo = !!view.demo;
  const cards = view.myCards.filter((c) => c.status !== "withdrawn").length;

  return (
    <section id="stance-prep" className={styles.section} aria-labelledby="stance-prep-title">
      <div className={styles.privateHead}>
        <h2 id="stance-prep-title" className={styles.sectionTitle}>내 입장 준비</h2>
        <span className={styles.lockMark}><Lock size={12} aria-hidden="true" />나만 보임</span>
      </div>
      {hidden ? (
        <p className={styles.help}>화면 공유 중이라 가렸습니다. 다시 보려면 &quot;비공개 영역 가리기&quot;를 끄세요.</p>
      ) : (
      <div className={styles.steps}>
        {demo ? null : (<>
        <Collapsible
          id="stance-artifacts"
          level={3}
          title={<StepTitle n={1}>작업물</StepTitle>}
          summary={step === 1 ? undefined : artifacts > 0 ? `작업물 ${artifacts}개` : "작업물 없음"}
          open={open[1]}
          onOpenChange={set(1)}
        >
          <ArtifactPanel view={view} token={token} send={send} ex={ex} runStatus={step === 1 ? runStatus : undefined} />
        </Collapsible>

        <Collapsible
          id="stance-candidates"
          level={3}
          title={<StepTitle n={2}>후보 확인</StepTitle>}
          summary={candidateSummary(view.candidates) || undefined}
          open={open[2]}
          onOpenChange={set(2)}
        >
          <CandidateQueue view={view} send={send} runStatus={step === 2 ? runStatus : undefined} onAllDone="stance-share" />
        </Collapsible>
        </>)}

        <Collapsible
          id="stance-share"
          level={3}
          title={demo ? "제출" : <StepTitle n={3}>제출</StepTitle>}
          summary={cards > 0 ? `공유될 카드 ${cards}개` : undefined}
          open={open[3]}
          onOpenChange={set(3)}
        >
          <SharedStance view={view} send={send} onSubmitted={onSubmitted} />
        </Collapsible>
      </div>
      )}
    </section>
  );
}

/** 제출 뒤: 작업물·후보를 한 줄로 접는다. 자물쇠 + "나만 보임"은 이 줄에 한 번. */
export function PrivateWork({ view, token, send, ex }: Pick<TabProps, "view" | "token" | "send"> & { ex: Extraction }) {
  const [hidden] = useHidePrivate();
  const pending = view.candidates.filter((c) => c.status === "pending").length;
  const handled = view.candidates.filter((c) => c.status === "included" || c.status === "excluded").length;
  // 0은 쓰지 않는다(ui-rules 5절. E4 4차): 작업물이 없으면 수 없이 "작업물"(접힘 줄 이름은 남긴다).
  const summary = [
    view.artifacts.length > 0 ? `작업물 ${view.artifacts.length}` : "작업물",
    view.candidates.length > 0 ? `후보 ${handled}개 처리함` : null,
    pending > 0 ? `남은 후보 ${pending}개` : null,
  ].filter(Boolean).join(" · ");
  const runStatus = <RunStatus run={ex.run} onRetry={ex.selected.length > 0 ? () => void ex.start() : undefined} retrying={ex.action.pending} />;

  return (
    <section className={styles.section} aria-labelledby="stance-private-title">
      <div className={styles.privateHead}>
        <h2 id="stance-private-title" className={styles.sectionTitle}>내 작업물·후보</h2>
        <span className={styles.lockMark}><Lock size={12} aria-hidden="true" />나만 보임</span>
      </div>
      <Collapsible id="stance-private" level={3} title={summary} defaultOpen={pending > 0 || ex.running}>
        {hidden ? (
          <p className={styles.help}>화면 공유 중이라 가렸습니다. 다시 보려면 &quot;비공개 영역 가리기&quot;를 끄세요.</p>
        ) : (
          <>
            <h4 className={styles.subTitle} id="stance-artifacts">작업물</h4>
            <ArtifactPanel view={view} token={token} send={send} ex={ex} />
            <h4 className={styles.subTitle} id="stance-candidates">후보</h4>
            <CandidateQueue view={view} send={send} runStatus={runStatus} onAllDone="stance-private" />
          </>
        )}
      </Collapsible>
    </section>
  );
}
