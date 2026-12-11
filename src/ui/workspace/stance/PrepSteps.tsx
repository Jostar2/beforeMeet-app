"use client";
// 제출 전 세 단계(1 작업물 → 2 후보 확인 → 3 제출)를 세로로. 지금 단계만 펼치고 끝난 단계는 한 줄 요약.
// 제출 뒤에는 작업물·후보를 "작업물 n · 후보 n개 처리함" 한 줄로 접는다(PrivateWork).
import { Lock, MessageSquareText } from "lucide-react";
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
        {demo ? (
          <Collapsible
            id="demo-agent-origin"
            level={3}
            className={styles.demoOriginFold}
            title={(
              <span className={styles.demoOriginTitle}>
                <MessageSquareText size={14} aria-hidden="true" />
                <span>AI 대화에서 뽑은 의도 근거 (체험 예시)</span>
              </span>
            )}
            summary="Claude 대화 14턴 → 의도 2건 · 제출 시 원문 파기"
            defaultOpen={false}
          >
            <div className={styles.demoOriginBody}>
              <p className={styles.demoOriginLead}>
                회의 전에 각자 AI 에이전트와 나눈 대화·작업물에서 핵심 의도만 뽑아 본인이 확인한 예시입니다.
              </p>
              <dl className={styles.demoOriginTurns}>
                <div>
                  <dt>{`나 (${view.me.roleLabel})`}</dt>
                  <dd>&ldquo;출시 일정이 빠듯해서 결제 지연 시 10초 뒤 실패 화면과 다시 결제 버튼을 두는 현행 구조를 크게 안 바꾸고 싶어.&rdquo;</dd>
                </div>
                <div>
                  <dt>AI 에이전트</dt>
                  <dd>&ldquo;출시 일정 우선순위와 현행 10초 실패 기준을 입장 후보로 정리했습니다. 원문 대화는 비공개로 보관할까요?&rdquo;</dd>
                </div>
                <div>
                  <dt>{`나 (${view.me.roleLabel})`}</dt>
                  <dd>&ldquo;응, 아래 의도 카드 2장만 내가 확인해서 제출할게. 원문 대화는 제출할 때 바로 지워 줘.&rdquo;</dd>
                </div>
              </dl>
              <p className={styles.demoOriginNote}>
                <Lock size={12} aria-hidden="true" />
                <span>제출을 누르면 이 대화 원문은 즉시 파기되고, 아래에서 내가 확인한 의도 카드만 팀과 정렬됩니다.</span>
              </p>
            </div>
          </Collapsible>
        ) : (<>
        <Collapsible
          id="stance-artifacts"
          level={3}
          title={<StepTitle n={1}>AI 대화·작업물 올리기</StepTitle>}
          summary={step === 1 ? undefined : artifacts > 0 ? `작업물 ${artifacts}개` : "작업물 없음"}
          open={open[1]}
          onOpenChange={set(1)}
        >
          <ArtifactPanel view={view} token={token} send={send} ex={ex} runStatus={step === 1 ? runStatus : undefined} />
        </Collapsible>

        <Collapsible
          id="stance-candidates"
          level={3}
          title={<StepTitle n={2}>추출된 의도 후보 확인</StepTitle>}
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
          title={demo ? "내 의도 확인 후 제출" : <StepTitle n={3}>확정 후 제출 · 원문 파기</StepTitle>}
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
