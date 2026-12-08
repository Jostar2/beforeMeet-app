// 결정 탭의 순수 판정. 서버 판정(src/server/commands/decisions.ts)을 화면 표시용으로 따라 한다.
// 최종 판정은 서버가 한다. 여기 결과는 버튼을 잠그고 이유를 미리 알리는 데만 쓴다.
import type { Concern, Decision, DomainEvent, Id } from "@/domain/types";
import type { PrecedentListItem } from "@/domain/view-types";

/** 안건의 지금 결정: 진행 중(draft)·승인된 것이 있으면 그것, 없으면 가장 최근의 미룸·반려. */
export function currentDecision(decisions: readonly Decision[], agendaId: Id): Decision | null {
  const mine = decisions.filter((d) => d.agendaId === agendaId);
  const live = mine.find((d) => d.status === "approved") ?? mine.find((d) => d.status === "draft");
  if (live) return live;
  return [...mine].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))[0] ?? null;
}

export const isLive = (d: Decision | null) => !!d && (d.status === "draft" || d.status === "approved");

/** 안건의 결정 전부(만든 순서). 한 안건에 결정을 여러 건 둘 수 있다. */
export function decisionsOfAgenda<T extends Decision>(decisions: readonly T[], agendaId: Id): T[] {
  return decisions
    .filter((d) => d.agendaId === agendaId)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
}

export interface Blocking {
  decision: Concern[];
  divergence: Concern[];
  briefItem: Concern[];
  total: number;
}

/** 승인을 막는 열린 이의: 이 결정, 연결한 갈린 지점, 브리프의 "decide:<agendaId>" / "decide-aln:<agendaId>" 및 해당 안건 정렬 inform-aln 항목. */
export function blockingConcerns(
  concerns: readonly Concern[],
  d: Pick<Decision, "id" | "agendaId" | "divergenceIds">,
  alignmentIds: readonly Id[] = [],
): Blocking {
  const open = concerns.filter((c) => c.status === "open");
  const divs = new Set(d.divergenceIds);
  const alns = new Set([...alignmentIds, ...d.divergenceIds.filter((id) => id.startsWith("aln_"))]);
  const decision = open.filter((c) => c.targetType === "decision" && c.targetId === d.id);
  const divergence = open.filter((c) => c.targetType === "divergence" && divs.has(c.targetId));
  const briefItem = open.filter((c) => c.targetType === "brief-item" && (
    c.targetId === `decide:${d.agendaId}`
    || c.targetId === `decide-aln:${d.agendaId}`
    || [...divs].some((id) => c.targetId === `inform:${id}` || c.targetId === `owner-div:${id}`)
    || [...alns].some((id) => c.targetId === `inform-aln:${id}`)
  ));
  return { decision, divergence, briefItem, total: decision.length + divergence.length + briefItem.length };
}

/** 승인된 결정의 판례 코드. 타임라인의 decision.approved 이벤트, 없으면 판례집 목록에서 찾는다. */
export function precedentCodeOf(d: Decision & { precedentCode?: string | null }, timeline: readonly DomainEvent[], casebook: readonly PrecedentListItem[] | null): string | null {
  if (d.precedentCode) return d.precedentCode; // 뷰가 내려주는 값이 먼저
  const ev = timeline.find((e) => e.type === "decision.approved" && e.targetId === d.id);
  const code = ev?.payload.code;
  if (typeof code === "string") return code;
  if (d.precedentId && casebook) return casebook.find((p) => p.id === d.precedentId)?.code ?? null;
  return null;
}

/**
 * 결정 탭 머리 큰 문장이 말할 상태(누가 무엇을 할 차례인지). 순서: 모두 승인 → 내가 결정권자인 안건이 남음 →
 * 남은 안건 중 결정권자가 있는 것(그 사람의 승인을 기다림) → 남은 안건이 모두 결정권자 없음(누구의 승인도 기다리지 않는다).
 * 결정권자는 지금 참석자 중 한 사람일 때만 있다고 본다(카드의 "결정을 쓸 수 없습니다"와 같은 판정).
 */
export type DecisionsLead = "all-decided" | "mine" | "waiting-owner" | "no-owner";
export function decisionsLead(
  agenda: readonly { id: Id; ownerId: Id | null }[],
  decisions: readonly Pick<Decision, "agendaId" | "status">[],
  participantIds: readonly Id[],
  meId: Id,
): DecisionsLead {
  const open = agenda.filter((a) => !decisions.some((d) => d.agendaId === a.id && d.status === "approved"));
  if (open.length === 0) return "all-decided";
  const owned = open.filter((a) => !!a.ownerId && participantIds.includes(a.ownerId));
  if (owned.some((a) => a.ownerId === meId)) return "mine";
  return owned.length > 0 ? "waiting-owner" : "no-owner";
}

/** 반영 링크 형식: http(s) 주소 또는 경로·이름 텍스트. 서버가 막는 형식(javascript: 등)은 미리 알린다. */
export function reflectLinkError(link: string): string | null {
  const v = link.trim();
  if (!v) return "반영한 작업물 링크나 경로를 적어야 합니다.";
  if (/^\s*(javascript|data|vbscript|file):/i.test(v)) return "이 형식의 링크는 남길 수 없습니다. 웹 주소나 경로를 적으세요.";
  return null;
}
