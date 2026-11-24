// 결정의 근거가 되는 항목(수락된 갈린 지점·정렬 항목) 중 "결정할 내용"이 무엇인지 가르는 순수 규칙.
// 서버(결정 초안 요청·저장·할 일)와 화면(결정 탭)이 같은 규칙을 쓴다. 명세: docs/spec/domain.md "결정"
import type { Id } from "./types";

export interface BasisLike {
  id: Id;
  category: string;
  /** 갈린 지점의 처리 경로. 정렬 항목(bucket decide)은 null일 수 있고, null은 결정으로 본다. */
  route: string | null;
}

/**
 * 내용 결정 항목: 처리 경로가 결정이고 유형이 목적(goal)·결정권자(owner)가 아닌 것.
 * 알림(inform)은 알리면 풀리고, 목적 명확화(clarify-goal)와 목적 유형은 목적을 맞추는 일이며,
 * 유형이 owner인 항목은 "누가 정하나"가 먼저라서 내용을 결정하는 대상이 아니다.
 */
export function isContentDecision(x: Pick<BasisLike, "category" | "route">): boolean {
  return (x.route ?? "decide") === "decide" && x.category !== "owner" && x.category !== "goal";
}

interface LiveLike {
  status: string;
  divergenceIds: readonly Id[];
}

/**
 * 작성 중(draft)이거나 승인된 결정이 이미 가리키는 근거.
 * 연결 대상이 비어 있는 결정은 그 안건 전체에 해당하는 것으로 보아 `all`을 켠다(안건당 결정 1건이던 때의 결정과 같은 뜻).
 */
export function coveredByLive(decisions: readonly LiveLike[]): { all: boolean; ids: Set<Id> } {
  const ids = new Set<Id>();
  let all = false;
  for (const d of decisions) {
    if (d.status !== "draft" && d.status !== "approved") continue;
    if (d.divergenceIds.length === 0) all = true;
    for (const id of d.divergenceIds) ids.add(id);
  }
  return { all, ids };
}

/** 두 결정(근거 목록)이 겹치는지. 어느 한쪽이 비어 있으면 안건 전체에 해당하므로 겹친다. */
export function basisOverlaps(a: readonly Id[], b: readonly Id[]): boolean {
  if (a.length === 0 || b.length === 0) return true;
  const set = new Set(a);
  return b.some((id) => set.has(id));
}

/** 아직 어떤 결정에도 연결되지 않은 내용 결정 항목. */
export function uncoveredTargets<T extends BasisLike>(items: readonly T[], decisions: readonly LiveLike[]): T[] {
  const covered = coveredByLive(decisions);
  if (covered.all) return [];
  return items.filter((x) => isContentDecision(x) && !covered.ids.has(x.id));
}
