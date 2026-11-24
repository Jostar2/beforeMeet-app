// 결정 초안·저장이 보는 "이 안건에서 결정할 내용"을 DB에서 읽는다. 규칙 자체는 src/domain/decision-basis.ts.
import type { Id } from "@/domain/types";
import { basisOverlaps, isContentDecision, uncoveredTargets } from "@/domain/decision-basis";
import type { Db } from "./db";
import { list } from "./repo";

/** 이 안건의 수락된 내용 결정 항목 id(갈린 지점 + 결정 버킷의 수락된 정렬 항목). */
export function contentTargetIds(db: Db, meetingId: Id, agendaId: Id): Id[] {
  const divs = list(db, "divergences", { meetingId, agendaId, status: "accepted" })
    .filter((d) => isContentDecision(d))
    .map((d) => d.id);
  const alns = list(db, "alignments", { meetingId, agendaId, status: "accepted" })
    .filter((a) => a.bucket === "decide" && !a.evidenceChanged && isContentDecision({ category: a.category, route: a.route }))
    .map((a) => a.id);
  return [...divs, ...alns];
}

/** 이 안건의 결정(draft·approved 등 전부). */
export const decisionsOfAgenda = (db: Db, meetingId: Id, agendaId: Id) => list(db, "decisions", { meetingId, agendaId });

/** 이 안건에서 아직 어떤 결정에도 연결되지 않은 내용 결정 항목 id. */
export function freeTargetIds(db: Db, meetingId: Id, agendaId: Id): Id[] {
  const ids = contentTargetIds(db, meetingId, agendaId);
  return uncoveredTargets(ids.map((id) => ({ id, category: "", route: "decide" })), decisionsOfAgenda(db, meetingId, agendaId)).map((x) => x.id);
}

/** 이 근거 목록과 겹치는, 작성 중이거나 승인된 다른 결정. */
export function overlappingLive(db: Db, meetingId: Id, agendaId: Id, divergenceIds: readonly Id[], exceptId: Id | null) {
  return decisionsOfAgenda(db, meetingId, agendaId)
    .filter((d) => d.id !== exceptId && (d.status === "draft" || d.status === "approved") && basisOverlaps(d.divergenceIds, divergenceIds));
}
