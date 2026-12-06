// 체험 회의: 방문자가 사례를 열면(open-case 커밋 뒤) 합성 참석자가 낼 answer-case 명령을 만든다.
// 명령을 실제로 넣는 일은 dispatch.ts가 같은 명령 처리기로 한다(서버가 방문자 대신 확정하지 않는다: 합성 참석자 자신의 답만).
import { CommandSchema, type CommandOf } from "@/domain/commands";
import type { Id } from "@/domain/types";
import type { Actor } from "../context";
import type { Db } from "../db";
import { get, list } from "../repo";
import { getDemoMarker } from "./marker";
import { FALLBACK_ANSWER_REASON, getDemoScenario, type DemoAnswerScript } from "./scenario";

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

export interface PlannedSyntheticAnswer {
  actor: Actor;
  command: CommandOf<"answer-case">;
}

/**
 * 체험 회의의 열린 사례에 아직 답하지 않은 합성 참석자 답 대상의 answer-case 명령. 체험이 아니면 빈 배열.
 * 대본의 사례와 질문(또는 상황)이 같으면 대본 답을, 방문자가 열기 전에 문구를 고친 사례면 그 사람의 입장 카드를 답으로 낸다
 * (체험 회의에서는 사례를 직접 만들 수 없다: marker.ts DEMO_REJECTED_COMMANDS).
 */
export function plannedSyntheticAnswers(db: Db, meetingId: Id, caseId: Id): PlannedSyntheticAnswer[] {
  const marker = getDemoMarker(db, meetingId);
  if (!marker) return [];
  const c = get(db, "cases", { id: caseId });
  if (!c || c.meetingId !== meetingId || c.status !== "open") return [];
  const scenario = getDemoScenario(marker.scenarioId);
  const agendaIndex = marker.agendaIds.indexOf(c.agendaId);
  const agendaScript = scenario && agendaIndex >= 0 ? scenario.agenda[agendaIndex] ?? null : null;
  const scripted = agendaScript?.cases.find((s) => same(s.question, c.question) || same(s.scenario, c.scenario)) ?? null;

  const out: PlannedSyntheticAnswer[] = [];
  marker.syntheticParticipantIds.forEach((participantId, index) => {
    if (!c.answerTargets.includes(participantId)) return;
    const p = get(db, "participants", { id: participantId });
    if (!p || p.removedAt !== null || p.meetingId !== meetingId) return;
    if (get(db, "answers", { caseId: c.id, participantId })) return;
    const cards = list(db, "cards", { participantId, agendaId: c.agendaId, status: "shared" });
    const script: DemoAnswerScript = scripted?.answers[index] ?? (cards.length > 0
      ? { stance: "answer", answer: cards[0].text, reason: FALLBACK_ANSWER_REASON }
      : { stance: "not-mine", answer: "", reason: FALLBACK_ANSWER_REASON });
    const command = CommandSchema.parse({
      type: "answer-case", caseId: c.id, stance: script.stance, answer: script.answer, reason: script.reason,
      cardIds: script.stance === "answer" ? cards.map((card) => card.id).slice(0, 20) : [],
    }) as CommandOf<"answer-case">;
    out.push({ actor: { participantId, meetingId, isOrganizer: false }, command });
  });
  return out;
}
