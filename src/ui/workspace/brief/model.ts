// 브리프 탭의 순수 계산(화면 밖에서 시험한다). 내용은 서버가 조립한 BriefContent 그대로이고, 여기서는 순서·수만 본다.
import type { BriefContent, BriefItem, BriefSection } from "@/domain/view-types";

/** 본문 섹션 순서(ui-rules 8절). 머리 경고(goal·owner)는 이 앞에 따로 둔다. */
export const BODY_SECTIONS = ["decide", "inform", "pending", "aligned"] as const satisfies readonly BriefSection[];

/** 내가 참석자로 들어 있거나 결정권자인 항목 */
export const isRelevant = (item: BriefItem, meId: string) => item.ownerId === meId || item.participantIds.includes(meId);

/** "나와 관련된 것 먼저": 관련 항목을 위로 올리고 나머지 순서는 그대로(안정 정렬). */
export function ordered(items: BriefItem[], meId: string, mineFirst: boolean): BriefItem[] {
  if (!mineFirst) return items;
  return [...items.filter((i) => isRelevant(i, meId)), ...items.filter((i) => !isRelevant(i, meId))];
}

/**
 * "나와 관련된 것 먼저"를 켰을 때 실제로 순서가 바뀌는 목록이 있는지(관련 없는 항목 뒤에 관련 항목이 있는 목록).
 * 없으면 켜도 화면이 그대로라 토글을 두지 않는다. 목록은 화면에서 따로 정렬하는 단위(목적·결정권자 경고, 본문 섹션, 결정 노트)다.
 */
export function mineFirstChangesOrder(content: BriefContent, meId: string): boolean {
  const s = content.sections;
  const lists = [s.goal, s.owner, ...BODY_SECTIONS.map((sec) => s[sec]), s.precedents];
  return lists.some((items) => ordered(items, meId, true).some((it, i) => it !== items[i]));
}

/**
 * 탭 머리 큰 문장에 쓸 수: 회의에서 정할 것의 수와 정리가 끝났는지.
 * 정리 끝 = 분류를 기다리는 후보(게시본이면 게시 시점의 수)도 "아직 안 된 것"(입장 미제출·미공개 사례·비교 전 안건)도 없다.
 */
export function leadCounts(content: BriefContent): { decide: number; settled: boolean } {
  return {
    decide: content.sections.decide.length,
    settled: content.metrics.pendingCandidates === 0 && content.sections.pending.length === 0,
  };
}
