"use client";
// 담당: B2. 명세: docs/spec/screens.md "사례" (Example Mapping 보드, FigJam 봉인 투표, Polis 참여 화면)
import { Target } from "lucide-react";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { EmptyState } from "../kit/EmptyState";
import { RunStatus } from "../kit/RunStatus";
import { latestRun } from "../format";
import { AgendaBoard, TriageLink } from "./cases/AgendaBoard";
import styles from "./cases/cases.module.css";
import { useAction, useFocusTarget } from "./cases/hooks";
import { visibleSharedCards } from "./cases/model";
import type { TabProps } from "./types";

export function CasesTab({ view, token, send, navigate, focusId }: TabProps) {
  useFocusTarget(focusId, view.me.submitted);

  if (!view.me.submitted) {
    return (
      <div className={styles.tab}>
        <EmptyState
          message="입장을 제출하면 사례를 볼 수 있습니다."
          action={<Button variant="primary" onClick={() => navigate("stance")}>내 입장 탭으로 가기</Button>}
        />
      </div>
    );
  }

  const open = view.cases.filter((c) => c.status === "open");
  const toAnswer = open.filter((c) => c.answerTargets.includes(view.me.participantId) && !c.myAnswer).length;

  return (
    <div className={styles.tab}>
      <div className={styles.lead}>
        <p>
          {toAnswer > 0 ? `답할 사례가 ${toAnswer}개 있습니다. ` : ""}
          사례마다 내 답을 봉인해 냅니다. 답할 사람이 모두 내면 한꺼번에 공개됩니다.
        </p>
      </div>
      {view.me.isOrganizer ? <GoalComparison view={view} token={token} send={send} navigate={navigate} /> : null}
      {view.agenda.length === 0 ? <EmptyState message="안건이 없습니다. 개요 탭에서 안건을 추가하세요." /> : null}
      {view.agenda.map((a, i) => (
        <AgendaBoard key={a.id} view={view} token={token} send={send} navigate={navigate} agenda={a} index={i} />
      ))}
    </div>
  );
}

/** 회의 단위 "목적 이해 비교"(run-comparison agendaId null). 여는 사람만. */
function GoalComparison({ view, token, send, navigate }: Pick<TabProps, "view" | "token" | "send" | "navigate">) {
  const action = useAction();
  const run = latestRun(view.runs, "compare", null);
  const busy = !!run && (run.status === "queued" || run.status === "running");
  const goalOwners = new Set(visibleSharedCards(view, null).filter((c) => c.kind === "goal").map((c) => c.participantId)).size;
  const start = () => action.run(() => send({ type: "run-comparison", agendaId: null }));
  return (
    <section className={styles.tools} aria-labelledby="cases-goal-title">
      <div className={styles.toolsHead}>
        <h2 id="cases-goal-title" className={styles.toolsTitle}>회의 목적 이해 비교</h2>
      </div>
      <div className={styles.toolRow}>
        <Button size="sm" icon={<Target size={14} aria-hidden="true" />} onClick={start} loading={action.pending || busy} loadingLabel="비교하는 중"
          aria-describedby="cases-goal-note">AI로 목적 이해 비교</Button>
        <span id="cases-goal-note" className={styles.toolNote}>참석자들이 쓴 목적 이해 카드끼리 비교합니다. 지금 {goalOwners}명이 공유했습니다.</span>
      </div>
      {action.error ? <Alert tone="error" onDismiss={action.clearError}>{action.error}</Alert> : null}
      <RunStatus run={run} onRetry={start} retrying={action.pending} />
      {run?.status === "succeeded" ? <TriageLink token={token} navigate={navigate} /> : null}
    </section>
  );
}
