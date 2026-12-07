// 사례·분류함 탭 공용 훅: 명령 실행 상태, navigate로 들어온 항목 보이기.
import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../../api";

export interface ActionState {
  pending: boolean;
  /** 마지막 실패의 서버 문장(DomainError 메시지 그대로) */
  error: string | null;
  clearError: () => void;
  /** fn을 실행한다. 성공하면 true, 실패하면 오류 문장을 남기고 false. 진행 중이면 무시. */
  run: (fn: () => Promise<unknown>) => Promise<boolean>;
}

export function useAction(): ActionState {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setPending(false);
    }
  }, []);
  const clearError = useCallback(() => setError(null), []);
  return { pending, error, clearError, run };
}

/**
 * 처리 중 누른 버튼·양식이 사라져 포커스를 잃었을 때 대상 행으로 옮긴다. 돌려준 함수를 부르면, 그 상태 변경이 화면에 그려진
 * 커밋의 효과에서 한 번, 포커스가 body(잃은 상태)일 때만 id 요소(tabIndex={-1})로 옮긴다. 프레임 시각에 기대지 않으므로
 * 대상이 아직 없거나, 이미 다른 곳에 자리 잡은 포커스를 늦게 빼앗지 않는다(사례 열기 대화상자 뒤 CasesTab과 같은 방식).
 */
export function useRefocusWhenLost(): (id: string) => void {
  const [target, setTarget] = useState<{ id: string; seq: number } | null>(null);
  useEffect(() => {
    if (!target) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    document.getElementById(target.id)?.focus();
  }, [target]);
  return useCallback((id: string) => setTarget((t) => ({ id, seq: (t?.seq ?? 0) + 1 })), []);
}

/** focusId 요소(id 속성)를 보이게 하고 포커스한다. 요소는 tabIndex={-1}을 가져야 한다. */
export function useFocusTarget(focusId: string | null, ready = true): void {
  useEffect(() => {
    if (!focusId || !ready) return;
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById(focusId);
      if (!el) return;
      el.scrollIntoView({ block: "start" });
      el.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusId, ready]);
}
