// DB에서 BriefInput을 모은다. 담당: A2.
import type { Db } from "./db";
import type { BriefInput } from "@/domain/brief";
import type { BriefContent } from "@/domain/view-types";
import type { Participant } from "@/domain/types";
import { compileBrief } from "@/domain/brief";
import { notFound } from "@/domain/errors";
import { get, list } from "./repo";

export function loadBriefInput(db: Db, meetingId: string): BriefInput {
  const meeting = get(db, "meetings", { id: meetingId });
  if (!meeting) throw notFound("회의");

  // 삭제된 참석자 제외. removedAt은 Participant 계약에 없으므로 떼어 낸다.
  const participants: Participant[] = list(db, "participants", { meetingId, removedAt: null }, "createdAt")
    .map(({ removedAt, ...p }) => { void removedAt; return p; });
  const active = new Set(participants.map((p) => p.id));

  const agenda = list(db, "agenda", { meetingId }, "position");
  const submissions = participants.map((p) => get(db, "submissions", { participantId: p.id }) ?? { participantId: p.id, submittedAt: null });
  const cards = list(db, "cards", { meetingId, status: "shared" }).filter((c) => active.has(c.participantId));
  const paraphrases = list(db, "paraphrases", { meetingId }).map(({ meetingId: m, ...p }) => { void m; return p; });
  const cases = list(db, "cases", { meetingId }, "createdAt").filter((c) => c.status !== "draft");
  const answers = cases
    .filter((c) => c.status === "revealed")
    .flatMap((c) => list(db, "answers", { caseId: c.id }))
    .filter((a) => active.has(a.participantId));
  const divergences = list(db, "divergences", { meetingId }, "createdAt");
  // 정렬(alignments). 수락된 것만 브리프에 쓰지만, 조립 규칙상 전부 넘기고 compileBrief가 거른다.
  const alignments = list(db, "alignments", { meetingId }, "createdAt");
  const concerns = list(db, "concerns", { meetingId, status: "open" }, "createdAt");

  const precedents = list(db, "precedentLinks", { meetingId })
    .map((link) => get(db, "precedents", { id: link.precedentId }))
    .filter((p) => p !== null)
    .map((p) => ({ id: p.id, code: p.code, statement: p.snapshot.decision.statement, status: p.status }));

  return { meeting, participants, agenda, submissions, cards, paraphrases, cases, answers, divergences, alignments, concerns, precedents };
}

export function computeDraftBrief(db: Db, meetingId: string): BriefContent {
  return compileBrief(loadBriefInput(db, meetingId));
}
