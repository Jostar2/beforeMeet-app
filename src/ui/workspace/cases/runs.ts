// 사례 탭의 AI 실행(사례 만들기·갈린 지점 찾기) 상태를 안건별로 한곳에서 든다.
// 탭 맨 위 다음 행동과 안건의 ⋯ 메뉴가 같은 실행을 부르기 때문이다. 끝난 실행 기록은 이 화면에서 돌린 것만 보인다.
import { useCallback, useRef, useState } from "react";
import { errorMessage, isAbortError } from "../../api";
import type { TabProps } from "../types";

export type RunStage = "cases" | "compare";
const key = (stage: RunStage, agendaId: string) => `${stage}:${agendaId}`;

/**
 * AI 실행 한 줄을 보일지. 순수 함수.
 * - 대기·실행 중: 늘 보인다.
 * - 실패(그 단계의 최신 실행이라 뒤에 성공이 없다): 닫기 전까지 보인다(탭을 옮겼다 와도 실패를 놓치지 않게).
 *   그 단계가 아직 다음 할 일이면 닫을 수 없다(다시 시도가 필요하다). 다음 단계로 넘어간 뒤의 옛 실패는 닫아 치운다.
 *   다시 시도할 수 없는 실패(retryable false, 운영자 조치)는 다음 할 일이어도 닫을 수 있다.
 * - 성공: 이 화면에서 돌렸을 때만(결과 한 줄).
 */
export function runVisible(run: { status: string; retryable?: boolean } | null | undefined, s: { isNext: boolean; watched: boolean; dismissed?: boolean }): boolean {
  if (!run) return false;
  if (run.status === "queued" || run.status === "running") return true;
  if (run.status === "failed") return !s.dismissed || (s.isNext && run.retryable !== false);
  return s.watched;
}

/**
 * 끝난 실행의 완료 줄을 사례 목록 머리 줄에 합칠지(E4 3차 진단 3번의 3). 순수 함수. 결과가 화면에 실제로 보일 때만 합친다.
 * - 성공했고 실행 중 입력이 바뀌지 않았으며 만든 것이 있어야 한다(만든 0개는 누른 사람에게 무반응으로 보이므로 완료 줄을 둔다).
 * - 사례 만들기: 사례 목록이 보여야 한다(머리 줄이 그 목록에 있다). 버린 근거·건너뛴 수는 머리 줄에 붙는다.
 * - 갈린 지점 찾기: 버린 근거·건너뛴 수가 있으면 완료 줄을 둔다(머리 줄은 사례 수를 말하는 자리라 비교의 수를 붙이지 않는다).
 */
export function runFoldsIntoHead(
  run: { stage: string; status: string; staleInput?: boolean; created: number; dropped: number; skipped?: number },
  casesShown: number,
): boolean {
  if (run.status !== "succeeded" || run.staleInput || run.created <= 0) return false;
  if (run.stage === "cases") return casesShown > 0;
  return run.dropped === 0 && (run.skipped ?? 0) === 0;
}

export interface AgendaRuns {
  start: (stage: RunStage, agendaId: string) => void;
  pending: (stage: RunStage, agendaId: string) => boolean;
  error: (stage: RunStage, agendaId: string) => string | null;
  clearError: (stage: RunStage, agendaId: string) => void;
  /** 이 화면에서 돌렸는지(끝난 결과 한 줄을 보일지) */
  watched: (stage: RunStage, agendaId: string) => boolean;
}

export function useAgendaRuns(send: TabProps["send"]): AgendaRuns {
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [watched, setWatched] = useState<Record<string, boolean>>({});
  const inFlight = useRef<Set<string>>(new Set());

  const start = useCallback((stage: RunStage, agendaId: string) => {
    const k = key(stage, agendaId);
    if (inFlight.current.has(k)) return;
    inFlight.current.add(k);
    setPending((p) => ({ ...p, [k]: true }));
    setErrors((e) => ({ ...e, [k]: null }));
    const command = stage === "cases" ? { type: "generate-cases" as const, agendaId } : { type: "run-comparison" as const, agendaId };
    send(command)
      .then(() => { setWatched((w) => ({ ...w, [k]: true })); })
      .catch((e: unknown) => {
        if (!isAbortError(e)) setErrors((x) => ({ ...x, [k]: errorMessage(e) }));
      })
      .finally(() => {
        inFlight.current.delete(k);
        setPending((p) => ({ ...p, [k]: false }));
      });
  }, [send]);

  return {
    start,
    pending: (s, a) => !!pending[key(s, a)],
    error: (s, a) => errors[key(s, a)] ?? null,
    clearError: (s, a) => setErrors((e) => ({ ...e, [key(s, a)]: null })),
    watched: (s, a) => !!watched[key(s, a)],
  };
}

/** 실패 한 줄에 닫기 버튼을 둘지: 다음 할 일이 아닌 단계의 실패(다음 할 일이면 다시 시도해야 한다), 또는 다시 시도할 수 없는 실패. */
export const runDismissible = (run: { status: string; retryable?: boolean } | null | undefined, isNext: boolean): boolean =>
  run?.status === "failed" && (!isNext || run.retryable === false);
