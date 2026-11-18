// 판례집·회의 JSON 내보내기·가져오기(복원) 스키마.
// 내보내기 포맷을 서버 경계에서 엄격히 검증해 손상·변조된 JSON이 DB 불변 조건을 깨지 못하게 한다.
import { z } from "zod";

const idStr = z.string().trim().min(1).max(120);
const isoStr = z.string().trim().min(10).max(64);
const categoryEnum = z.enum(["term", "constraint", "priority", "goal", "owner"]);
const routeEnum = z.enum(["inform", "decide", "clarify-goal"]);
const reversibilityEnum = z.enum(["one-way", "two-way", "unknown"]);
const decisionOriginEnum = z.enum(["ai-draft", "ai-edited", "manual"]);
const actionStatusEnum = z.enum(["proposed", "accepted", "reflected"]);
const precedentStatusEnum = z.enum(["active", "superseded"]);
const refSchema = z.object({
  type: z.enum(["card", "answer", "paraphrase"]),
  id: idStr,
  revision: z.number().int().min(0),
});
const informSchema = z.object({
  fromId: idStr,
  toIds: z.array(idStr).min(1).max(30),
  what: z.string().trim().min(1).max(2000),
});

export const PrecedentSnapshotSchema = z.object({
  meetingTitle: z.string().trim().min(1).max(300),
  goal: z.string().max(4000).nullable(),
  agendaQuestion: z.string().trim().min(1).max(1000),
  owner: z.object({
    name: z.string().trim().min(1).max(100),
    roleLabel: z.string().max(100),
  }),
  cases: z.array(z.object({
    scenario: z.string().max(4000),
    question: z.string().max(1000),
    answers: z.array(z.object({
      name: z.string().max(100),
      roleLabel: z.string().max(100),
      stance: z.enum(["answer", "not-mine"]),
      answer: z.string().max(4000),
      reason: z.string().max(4000),
    })).max(50),
  })).max(50),
  divergences: z.array(z.object({
    category: categoryEnum,
    route: routeEnum,
    summary: z.string().trim().min(1).max(2000),
  })).max(50),
  decision: z.object({
    statement: z.string().trim().min(1).max(4000),
    rationale: z.string().trim().min(1).max(4000),
    dissent: z.string().max(4000).nullable(),
    consequences: z.string().max(4000).nullable(),
    confirmation: z.string().max(4000).nullable(),
    reviewAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    appliesWhen: z.string().max(2000).nullable(),
    origin: decisionOriginEnum,
  }),
  actions: z.array(z.object({
    assignee: z.string().trim().min(1).max(100),
    text: z.string().trim().min(1).max(2000),
  })).max(50),
  approvedAt: isoStr,
});

/** PrecedentScreen.tsx의 JSON 내보내기(PrecedentDetail) 또는 최소 스냅샷 형태를 모두 수용한다. */
export const PrecedentExportItemSchema = z.object({
  id: idStr.optional(),
  code: z.string().regex(/^BM-\d{4,}$/).optional(),
  status: precedentStatusEnum.default("active"),
  evidenceChanged: z.boolean().default(false),
  createdAt: isoStr.optional(),
  snapshot: PrecedentSnapshotSchema,
  actions: z.array(z.object({
    assignee: z.string().trim().min(1).max(100),
    text: z.string().trim().min(1).max(2000),
    status: actionStatusEnum.default("proposed"),
    link: z.string().max(2000).nullable().default(null),
  })).max(50).optional(),
});

export type PrecedentExportItem = z.infer<typeof PrecedentExportItemSchema>;

export const PrecedentImportSchema = z.union([
  PrecedentExportItemSchema.transform((item) => ({ precedents: [item] })),
  z.array(PrecedentExportItemSchema).min(1).max(100).transform((items) => ({ precedents: items })),
  z.object({ precedents: z.array(PrecedentExportItemSchema).min(1).max(100) }),
]);

export type PrecedentImportInput = z.infer<typeof PrecedentImportSchema>;

export const MEETING_EXPORT_FORMAT = "beforemeet-meeting-v1" as const;

export const MeetingExportBundleSchema = z.strictObject({
  format: z.literal(MEETING_EXPORT_FORMAT),
  exportedAt: isoStr,
  meeting: z.strictObject({
    id: idStr,
    title: z.string().trim().min(1).max(200),
    scheduledAt: isoStr.nullable(),
    goal: z.string().max(2000).nullable(),
    nonGoals: z.string().max(2000).nullable(),
    successCriteria: z.string().max(2000).nullable(),
    collectionOpensAt: isoStr.nullable().optional(),
    collectionClosesAt: isoStr.nullable().optional(),
    alignState: z.enum(["manual", "collecting", "closed", "aligned"]).default("manual"),
    createdAt: isoStr,
  }),
  participants: z.array(z.strictObject({
    id: idStr,
    name: z.string().trim().min(1).max(60),
    roleLabel: z.string().trim().min(1).max(40),
    isOrganizer: z.boolean(),
    submittedAt: isoStr.nullable(),
    createdAt: isoStr,
  })).min(1).max(30),
  agenda: z.array(z.strictObject({
    id: idStr,
    position: z.number().int().min(0).max(100),
    question: z.string().trim().min(1).max(500),
    context: z.string().max(2000).nullable(),
    ownerId: idStr.nullable(),
    reversibility: reversibilityEnum,
  })).min(1).max(30),
  cards: z.array(z.strictObject({
    id: idStr,
    participantId: idStr,
    agendaId: idStr.nullable(),
    kind: z.enum(["requirement", "constraint", "priority", "assumption", "question", "goal"]),
    text: z.string().trim().min(1).max(2000),
    origin: z.enum(["ai-verbatim", "ai-edited", "manual"]),
    revision: z.number().int().min(1),
    createdAt: isoStr,
    updatedAt: isoStr,
  })).max(500).default([]),
  responses: z.array(z.strictObject({
    id: idStr,
    agendaId: idStr,
    participantId: idStr,
    thought: z.string().max(2000),
    blocker: z.string().max(500).nullable(),
    submittedAt: isoStr,
    revision: z.number().int().min(1),
    createdAt: isoStr,
    updatedAt: isoStr,
  })).max(500).default([]),
  paraphrases: z.array(z.strictObject({
    id: idStr,
    cardId: idStr,
    cardRevision: z.number().int().min(1),
    authorId: idStr,
    text: z.string().trim().min(1).max(2000),
    status: z.enum(["pending", "confirmed", "rejected", "stale"]),
    reason: z.string().max(2000).nullable(),
    createdAt: isoStr,
    respondedAt: isoStr.nullable(),
  })).max(500).default([]),
  cases: z.array(z.strictObject({
    id: idStr,
    agendaId: idStr,
    scenario: z.string().trim().min(1).max(4000),
    question: z.string().trim().min(1).max(1000),
    rationale: z.string().max(2000),
    discriminating: z.boolean(),
    origin: z.enum(["ai", "manual"]),
    revision: z.number().int().min(1),
    status: z.enum(["open", "revealed"]),
    outcome: z.enum(["aligned", "diverged"]).nullable(),
    answerTargets: z.array(idStr).max(30),
    revealedAt: isoStr.nullable(),
    missingAtReveal: z.array(idStr).max(30),
    createdAt: isoStr,
  })).max(200).default([]),
  answers: z.array(z.strictObject({
    id: idStr,
    caseId: idStr,
    participantId: idStr,
    stance: z.enum(["answer", "not-mine"]),
    answer: z.string().max(4000),
    reason: z.string().max(2000),
    cardIds: z.array(idStr).max(30),
    revision: z.number().int().min(1),
    submittedAt: isoStr,
  })).max(1000).default([]),
  divergences: z.array(z.strictObject({
    id: idStr,
    agendaId: idStr.nullable(),
    caseIds: z.array(idStr).max(20),
    category: categoryEnum,
    summary: z.string().trim().min(1).max(2000),
    participantIds: z.array(idStr).max(30),
    citations: z.array(refSchema).max(50),
    route: routeEnum,
    inform: informSchema.nullable(),
    origin: z.enum(["ai", "manual"]),
    status: z.enum(["candidate", "accepted", "declined", "merged", "snoozed"]),
    declineReason: z.string().max(1000).nullable(),
    mergedInto: idStr.nullable(),
    evidenceChanged: z.boolean(),
    createdAt: isoStr,
    triagedBy: idStr.nullable(),
    triagedAt: isoStr.nullable(),
  })).max(300).default([]),
  alignments: z.array(z.strictObject({
    id: idStr,
    agendaId: idStr,
    bucket: z.enum(["agreed", "share", "decide"]),
    category: categoryEnum,
    summary: z.string().trim().min(1).max(2000),
    participantIds: z.array(idStr).max(30),
    citations: z.array(refSchema).max(50),
    route: routeEnum.nullable(),
    inform: informSchema.nullable(),
    origin: z.enum(["ai", "manual"]),
    status: z.enum(["proposed", "accepted", "dismissed"]),
    confidence: z.enum(["normal", "low"]),
    note: z.string().max(1000).nullable(),
    declineReason: z.string().max(1000).nullable(),
    evidenceChanged: z.boolean(),
    createdAt: isoStr,
    acceptedBy: idStr.nullable(),
    acceptedAt: isoStr.nullable(),
  })).max(300).default([]),
  concerns: z.array(z.strictObject({
    id: idStr,
    targetType: z.enum(["brief-item", "decision", "divergence"]),
    targetId: z.string().min(1).max(200),
    raiserId: idStr,
    text: z.string().trim().min(1).max(2000),
    status: z.enum(["open", "resolved", "dismissed"]),
    resolvedBy: idStr.nullable(),
    reason: z.string().max(2000).nullable(),
    createdAt: isoStr,
    resolvedAt: isoStr.nullable(),
  })).max(300).default([]),
  decisions: z.array(z.strictObject({
    id: idStr,
    agendaId: idStr,
    divergenceIds: z.array(idStr).max(50),
    ownerId: idStr,
    statement: z.string().max(4000),
    rationale: z.string().max(4000),
    dissent: z.string().max(4000).nullable(),
    consequences: z.string().max(4000).nullable(),
    confirmation: z.string().max(4000).nullable(),
    reviewAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    appliesWhen: z.string().max(2000).nullable(),
    origin: decisionOriginEnum,
    revision: z.number().int().min(1),
    status: z.enum(["draft", "approved", "rejected", "postponed"]),
    evidenceChanged: z.boolean(),
    approvedRevision: z.number().int().min(1).nullable(),
    approvedAt: isoStr.nullable(),
    createdAt: isoStr,
    updatedAt: isoStr,
  })).max(100).default([]),
  actions: z.array(z.strictObject({
    id: idStr,
    decisionId: idStr,
    assigneeId: idStr,
    text: z.string().trim().min(1).max(2000),
    status: actionStatusEnum,
    link: z.string().max(2000).nullable(),
    updatedAt: isoStr,
  })).max(300).default([]),
  briefs: z.array(z.strictObject({
    version: z.number().int().min(1),
    organizerNote: z.string().max(4000).nullable(),
    publishedBy: idStr,
    publishedAt: isoStr,
  })).max(50).default([]),
});

export type MeetingExportBundle = z.infer<typeof MeetingExportBundleSchema>;
