"use client";
// 쓰임새: AI 실행 상태 한 줄(실행 중·완료는 상자 없이, 실패만 옅은 빨간 상자와 다시 시도. 운영자 조치 실패는 닫기만).
// 실행 중이 1분을 넘으면 자동 중단 안내를 한 줄 더하고, onCancel을 넘기면 실행 중에 작은 "취소" 보조 버튼을 둔다.
import { CircleCheck, CircleX, Clock, LoaderCircle, RotateCw, TriangleAlert, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import type { AiRunView } from "@/domain/view-types";
import { elapsedBetween, formatElapsed, runFailureControls, runResultSummary } from "../format";
import { DEMO_TEXT, EFFORT_LABEL, RUN_AI_MARK, runModelTitle, STAGE_LABEL } from "../labels";
import { isReplayedRun } from "../demo/model";
import { Button } from "./Button";
import { TooltipText } from "./Tooltip";
import styles from "./RunStatus.module.css";

// 1초마다 바뀌는 공용 시계. 구독자가 없으면 멈춘다. 서버 렌더에서는 null(경과 초를 그리지 않음).
let clockNow = 0;
let clockTimer: ReturnType<typeof setInterval> | null = null;
const clockListeners = new Set<() => void>();
function subscribeClock(fn: () => void) {
  clockListeners.add(fn);
  if (!clockTimer) {
    clockNow = Date.now();
    clockTimer = setInterval(() => { clockNow = Date.now(); for (const l of clockListeners) l(); }, 1000);
  }
  return () => {
    clockListeners.delete(fn);
    if (clockListeners.size === 0 && clockTimer) { clearInterval(clockTimer); clockTimer = null; }
  };
}
const useNow = (enabled: boolean) => useSyncExternalStore(enabled ? subscribeClock : noopSubscribe, () => (enabled ? clockNow || Date.now() : 0), () => null);
const noopSubscribe = () => () => {};

/** 실행 중 이만큼 지나면 "길어지고 있다" 안내를 보인다. 호출 제한 시간(9분)은 서버(src/ai/stages/shared.ts CALL_TIMEOUT_MS)가 정한다. */
const SLOW_NOTICE_MS = 60_000;

export interface RunStatusProps {
  run: AiRunView | null | undefined;
  /** 실패했을 때 "다시 시도". 넘기지 않거나 run.retryable이 false(운영자 조치)면 버튼이 없다. */
  onRetry?: () => void;
  retrying?: boolean;
  /** 실패 한 줄 닫기. 넘기지 않으면 닫기 버튼이 없다. 단 run.retryable이 false면 이 자리에서만 닫는 버튼을 둔다. */
  onDismiss?: () => void;
  /** 대기·실행 중일 때 "취소"(cancel-run 명령). 넘기지 않으면 버튼이 없다. */
  onCancel?: () => void;
  cancelling?: boolean;
}

/**
 * AI 실행 상태(screens.md): 대기·실행 중(모델명, 경과 초, 1분이 넘으면 자동 중단 안내, 선택적 취소),
 * 실패(오류 문장 그대로, 다시 시도 또는 닫기), 성공(만든 수, 버린 근거 수, 건너뛴 수).
 */
export function RunStatus({ run, onRetry, retrying, onDismiss, onCancel, cancelling }: RunStatusProps) {
  const active = !!run && (run.status === "queued" || run.status === "running");
  const now = useNow(active);
  const [closedId, setClosedId] = useState<string | null>(null);
  if (!run) return null;

  const stage = STAGE_LABEL[run.stage];
  // 체험 회의의 재생 실행은 "합성 예시"로 보인다(product.md "혼자 체험"). 그 밖에는 "AI" 표시 하나만 보이고
  // 모델 이름·추론 세기는 그 표시의 툴팁으로 둔다(E4 4차: 내부 설정값을 문서 본문에 쓰지 않는다). 키보드 포커스로도 열리게
  // title 속성이 아니라 kit의 TooltipText(#47 검토 낮음 5). 재생 실행은 툴팁이 없다(포커스도 받지 않는다).
  const replayed = isReplayedRun(run);
  const model = replayed ? DEMO_TEXT.replayedRun : RUN_AI_MARK;
  const modelTitle = replayed ? undefined : runModelTitle(run.model, EFFORT_LABEL[run.effort]);

  if (run.status === "failed") {
    if (closedId === run.id) return null;
    const controls = runFailureControls(run, { retry: !!onRetry, dismiss: !!onDismiss });
    const dismiss = onDismiss ?? (() => setClosedId(run.id));
    return (
      <div className={[styles.run, styles.failed].join(" ")} role="alert">
        <div className={styles.row}>
          <span className={styles.state}><CircleX size={15} aria-hidden="true" />{stage} 실패</span>
          <TooltipText className={styles.meta} title={modelTitle}>{model}</TooltipText>
          <span className={styles.spacer} />
          {controls.retry ? <Button size="sm" icon={<RotateCw size={13} aria-hidden="true" />} onClick={onRetry} loading={retrying}>다시 시도</Button> : null}
          {controls.dismiss ? <Button size="sm" variant="ghost" icon={<X size={13} aria-hidden="true" />} onClick={dismiss}>닫기<span className="sr-only">: {stage} 실패</span></Button> : null}
        </div>
        <p className={styles.error}>{run.error ?? "일시적인 오류가 발생했습니다. 잠시 뒤 다시 시도해 주세요."}</p>
      </div>
    );
  }

  if (active) {
    const elapsedMs = now === null ? null : elapsedBetween(run.startedAt, null, now);
    const elapsed = elapsedMs === null ? null : formatElapsed(elapsedMs);
    const slow = run.status === "running" && elapsedMs !== null && elapsedMs >= SLOW_NOTICE_MS;
    return (
      <div className={styles.run}>
        <div className={styles.row}>
          <span className={styles.state} role="status">
            {run.status === "queued" ? <Clock size={15} aria-hidden="true" /> : <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" />}
            {stage} {run.status === "queued" ? "대기 중" : "실행 중"}
          </span>
          <TooltipText className={styles.meta} title={modelTitle}>{model}</TooltipText>
          {elapsed ? <span className={styles.meta} aria-hidden="true">{elapsed} 지남</span> : null}
          {onCancel ? (
            <>
              <span className={styles.spacer} />
              <Button size="sm" variant="ghost" icon={<X size={13} aria-hidden="true" />} onClick={onCancel} loading={cancelling}>취소<span className="sr-only">: {stage} 실행</span></Button>
            </>
          ) : null}
        </div>
        {slow ? (
          <p className={styles.warn}><Clock size={14} aria-hidden="true" />AI 응답이 길어지고 있습니다 · 최대 9분 뒤 자동 중단됩니다.</p>
        ) : null}
      </div>
    );
  }

  // 재생한 실행은 걸린 시간이 뜻이 없어(미리 준비한 결과) 쓰지 않는다.
  const took = run.finishedAt && !isReplayedRun(run) ? formatElapsed(elapsedBetween(run.startedAt, run.finishedAt, 0)) : null;
  return (
    <div className={styles.run} role="status">
      <div className={styles.row}>
        <span className={styles.state}><CircleCheck size={15} className={styles.done} aria-hidden="true" />{stage} 완료</span>
        <span>{runResultSummary(run)}</span>
        <span className={styles.meta}><TooltipText title={modelTitle}>{model}</TooltipText>{took ? ` · ${took} 걸림` : ""}</span>
      </div>
      {run.staleInput ? (
        <p className={styles.warn}><TriangleAlert size={14} aria-hidden="true" />실행 중 입력이 바뀌었습니다. 결과가 지금 내용과 다를 수 있으니 다시 실행해 보세요.</p>
      ) : null}
    </div>
  );
}
