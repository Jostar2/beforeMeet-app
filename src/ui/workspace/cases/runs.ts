// 사례 탭의 AI 실행(사례 만들기·갈린 지점 찾기) 상태를 안건별로 한곳에서 든다.
// 탭 맨 위 다음 행동과 안건의 ⋯ 메뉴가 같은 실행을 부르기 때문이다. 끝난 실행 기록은 이 화면에서 돌린 것만 보인다.
import { useCallback, useState } from "react";
import { errorMessage } from "../../api";
import type { TabProps } from "../types";

export type RunStage = "cases" | "compare";
const key = (stage: RunStage, agendaId: string) => `${stage}:${agendaId}`;

/**
 * AI 실행 한 줄을 보일지. 순수 함수.
 * - 대기·실행 중: 늘 보인다.
 * - 실패: 그 단계가 아직 다음 할 일일 때(사례는 사례 만들기, 비교는 갈린 지점 찾기)나 이 화면에서 방금 돌렸을 때만.
 *   다음 단계로 넘어간 뒤에는 옛 실패 문구를 남기지 않는다.
 * - 성공: 이 화면에서 돌렸을 때만(결과 한 줄).
 */
export function runVisible(run: { status: string } | null | undefined, s: { isNext: boolean; watched: boolean }): boolean {
  if (!run) return false;
  if (run.status === "queued" || run.status === "running") return true;
  if (run.status === "failed") return s.isNext || s.watched;
  return s.watched;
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

  const start = useCallback((stage: RunStage, agendaId: string) => {
    const k = key(stage, agendaId);
    setWatched((w) => ({ ...w, [k]: true }));
    setPending((p) => ({ ...p, [k]: true }));
    setErrors((e) => ({ ...e, [k]: null }));
    const command = stage === "cases" ? { type: "generate-cases" as const, agendaId } : { type: "run-comparison" as const, agendaId };
    send(command)
      .catch((e: unknown) => setErrors((x) => ({ ...x, [k]: errorMessage(e) })))
      .finally(() => setPending((p) => ({ ...p, [k]: false })));
  }, [send]);

  return {
    start,
    pending: (s, a) => !!pending[key(s, a)],
    error: (s, a) => errors[key(s, a)] ?? null,
    clearError: (s, a) => setErrors((e) => ({ ...e, [key(s, a)]: null })),
    watched: (s, a) => !!watched[key(s, a)],
  };
}
