// 승인 시점의 판례 스냅샷을 DB에서 만든다. 담당: A2.
// 스냅샷은 판례 생성 뒤 바뀌지 않으므로, 삭제된 참석자라도 이름·역할을 그대로 담는다.
import type { Db } from "./db";
import type { Decision, PrecedentSnapshot } from "@/domain/types";
import { get, list, query } from "./repo";

export function buildPrecedentSnapshot(db: Db, decision: Decision): PrecedentSnapshot {
  if (!decision.approvedAt) throw new Error("승인 시각이 없는 결정으로 판례 스냅샷을 만들 수 없음");
  const meeting = get(db, "meetings", { id: decision.meetingId });
  const agenda = get(db, "agenda", { id: decision.agendaId });
  if (!meeting || !agenda) throw new Error("판례 스냅샷: 회의 또는 안건이 없음");

  const people = new Map(list(db, "participants", { meetingId: meeting.id }).map((p) => [p.id, p]));
  const person = (id: string) => {
    const p = people.get(id);
    return p ? { name: p.name, roleLabel: p.roleLabel } : { name: "(알 수 없음)", roleLabel: "" };
  };
  const order = (id: string) => {
    const p = people.get(id);
    return p ? `${p.createdAt}\u0000${p.id}` : `\uffff${id}`;
  };

  const cases = list(db, "cases", { agendaId: agenda.id, status: "revealed" }, "createdAt")
    .filter((c) => c.meetingId === meeting.id)
    .map((c) => ({
      scenario: c.scenario,
      question: c.question,
      answers: list(db, "answers", { caseId: c.id })
        .sort((a, b) => (order(a.participantId) < order(b.participantId) ? -1 : 1))
        .map((a) => ({ ...person(a.participantId), stance: a.stance, answer: a.answer, reason: a.reason })),
    }));

  const linked = decision.divergenceIds.flatMap((id) => {
    const d = get(db, "divergences", { id });
    if (d) return [{ category: d.category, route: d.route, summary: d.summary }];
    const a = get(db, "alignments", { id });
    if (a && a.bucket === "decide") return [{ category: a.category, route: a.route ?? "decide", summary: a.summary }];
    return [];
  });
  const divergences = linked.length > 0
    ? linked
    : decision.divergenceIds.length === 0 && list(db, "divergences", { meetingId: meeting.id, agendaId: agenda.id, status: "accepted" }).length === 0
      ? list(db, "alignments", { meetingId: meeting.id, agendaId: agenda.id, status: "accepted" })
        .filter((a) => a.bucket === "decide" && !a.evidenceChanged)
        .map((a) => ({ category: a.category, route: a.route ?? "decide", summary: a.summary }))
      : [];

  // 후속 작업은 만든 순서(rowid). updatedAt은 수락 때 바뀌어 순서가 흔들린다.
  const actions = query(db, "actions", "decisionId = ?", [decision.id], "ORDER BY rowid")
    .map((a) => ({ assignee: person(a.assigneeId).name, text: a.text }));

  return {
    meetingTitle: meeting.title,
    goal: meeting.goal,
    agendaQuestion: agenda.question,
    owner: person(decision.ownerId),
    cases,
    divergences,
    decision: {
      statement: decision.statement,
      rationale: decision.rationale,
      dissent: decision.dissent,
      consequences: decision.consequences,
      confirmation: decision.confirmation,
      reviewAt: decision.reviewAt,
      appliesWhen: decision.appliesWhen,
      origin: decision.origin,
    },
    actions,
    approvedAt: decision.approvedAt,
  };
}
