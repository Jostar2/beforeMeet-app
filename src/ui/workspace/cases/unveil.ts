// 공개 순간 전환(가림 걷힘) 상태: playing(걷히는 중) → done(끝남). 사례 공개(CaseCard)와 입장 제출(StanceRoles)이 같이 쓴다.
// 판단은 순수 함수(단위 테스트: tests/ui-unveil.test.ts), 화면은 렌더 중 상태 조정으로 부른다.

export type Unveil = "playing" | "done" | null;

/**
 * 공개 순간에 전환을 시작할지. 가릴 카드(그 순간 새로 보이는 남의 카드)가 있을 때만 playing이다.
 * 0장이면(내가 처음 낸 사람, 남의 답이 하나도 없는 공개) 끝을 알릴 animationend가 오지 않아 playing에 남으므로 시작하지 않는다.
 */
export function startUnveil(targets: number, reducedMotion: boolean): Unveil {
  return targets > 0 && !reducedMotion ? "playing" : null;
}

/**
 * 도는 중에 그 줄이 화면에서 빠지면(사례 행을 접음) 끝난 것으로 정리한다. 접힌 패널에서는 animationend가 오지 않아
 * 가림이 DOM에 남고 다시 펼 때 한 번 더 돌았다.
 */
export function settleUnveil(current: Unveil, visible: boolean): Unveil {
  return current === "playing" && !visible ? "done" : current;
}
