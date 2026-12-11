// API 계약: 모든 쓰기 명령의 zod 스키마. 서버와 UI가 같은 정의를 쓴다.
import { z } from "zod";

const id = z.string().min(3).max(80);
const rev = z.number().int().min(1);
const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).nullable();
const reversibility = z.enum(["one-way", "two-way", "unknown"]);
const stanceKind = z.enum(["requirement", "constraint", "priority", "assumption", "question"]);
const cardKind = z.enum(["requirement", "constraint", "priority", "assumption", "question", "goal"]);
const category = z.enum(["term", "constraint", "priority", "goal", "owner"]);
const route = z.enum(["inform", "decide", "clarify-goal"]);
const inform = z.strictObject({ fromId: id, toIds: z.array(id).min(1).max(30), what: text(1000) });
const ref = z.strictObject({ type: z.enum(["card", "answer", "paraphrase"]), id, revision: rev });

export const LIMITS = { participants: 30, agenda: 30 } as const;

const person = z.strictObject({ name: text(60), roleLabel: text(40) });

export const CreateMeetingSchema = z.strictObject({
  title: text(200),
  scheduledAt: z.string().datetime({ offset: true }).nullable(),
  goal: optText(2000),
  nonGoals: optText(2000),
  successCriteria: optText(2000),
  /** 답변 수집 창 시작. null이면 즉시 열림. */
  collectionOpensAt: z.string().datetime({ offset: true }).nullable().optional(),
  /** 답변 수집 창 마감. null이면 기한 없음. */
  collectionClosesAt: z.string().datetime({ offset: true }).nullable().optional(),
  /** 선택적 GitHub 저장소 연동 ("owner/repo" 또는 GitHub URL). */
  githubRepo: optText(200).optional(),
  githubBaseBranch: optText(100).optional(),
  githubDocsPath: optText(200).optional(),
  organizer: person,
  participants: z.array(person).max(LIMITS.participants - 1),
  agenda: z.array(z.strictObject({
    question: text(500),
    context: optText(2000),
    // 0 = 여는 사람, i+1 = participants[i], null = 결정권자 없음
    ownerIndex: z.number().int().min(0).nullable(),
    reversibility,
  })).min(1).max(LIMITS.agenda),
});
export type CreateMeetingInput = z.infer<typeof CreateMeetingSchema>;

export const CommandSchema = z.discriminatedUnion("type", [
  // 회의·안건·참석자 (여는 사람)
  z.strictObject({ type: z.literal("update-meeting"), title: text(200), scheduledAt: z.string().datetime({ offset: true }).nullable(), goal: optText(2000), nonGoals: optText(2000), successCriteria: optText(2000) }),
  z.strictObject({ type: z.literal("add-agenda"), question: text(500), context: optText(2000), ownerId: id.nullable(), reversibility }),
  z.strictObject({ type: z.literal("update-agenda"), agendaId: id, question: text(500), context: optText(2000), ownerId: id.nullable(), reversibility }),
  z.strictObject({ type: z.literal("remove-agenda"), agendaId: id }),
  z.strictObject({ type: z.literal("reorder-agenda"), agendaIds: z.array(id).min(1).max(LIMITS.agenda) }),
  z.strictObject({ type: z.literal("add-participant"), name: text(60), roleLabel: text(40) }),
  z.strictObject({ type: z.literal("update-participant"), participantId: id, name: text(60), roleLabel: text(40) }),
  z.strictObject({ type: z.literal("remove-participant"), participantId: id }),
  z.strictObject({ type: z.literal("rotate-link"), participantId: id }),
  // 본인이 자기 링크를 새로 받는다(여는 사람이 가진 사본을 무효로). 결과 { token }.
  z.strictObject({ type: z.literal("rotate-own-link") }),
  // 초대코드·GitHub 저장소 연동 (여는 사람)
  z.strictObject({ type: z.literal("rotate-invite-code") }),
  z.strictObject({ type: z.literal("set-invite-open"), open: z.boolean() }),
  z.strictObject({
    type: z.literal("set-github-repo"),
    repo: z.string().trim().max(200).nullable(),
    baseBranch: z.string().trim().max(100).nullable().optional(),
    docsPath: z.string().trim().max(200).nullable().optional(),
  }),

  // 내 작업물과 입장 (본인)
  z.strictObject({ type: z.literal("add-artifact"), name: text(200), kind: z.enum(["doc", "code", "config", "design-note", "ai-chat", "other"]), content: z.string().min(1) }),
  // add-artifacts: 폴더·ZIP 올리기. 한 번에 200개까지(화면이 본문 크기에 맞춰 나눠 보낸다). 이미 올린 같은 이름·내용은 건너뛴다.
  z.strictObject({ type: z.literal("add-artifacts"), items: z.array(z.strictObject({ name: text(200), kind: z.enum(["doc", "code", "config", "design-note", "ai-chat", "other"]), content: z.string().min(1) })).min(1).max(200) }),
  z.strictObject({ type: z.literal("remove-artifact"), artifactId: id }),
  z.strictObject({ type: z.literal("run-extraction"), artifactIds: z.array(id).min(1).max(200) }),
  // run-compress: 참석자 본인이 붙여넣은 자료를 압축한다. 안건 하나씩.
  z.strictObject({ type: z.literal("run-compress"), agendaId: id }),
  // run-align: 여는 사람이 안건의 제출된 답변 전체를 정렬한다. 참여율이 낮을 때 강제 실행은 force: true.
  z.strictObject({ type: z.literal("run-align"), agendaId: id, force: z.boolean().optional() }),
  // cancel-run: 대기·실행 중인 AI 실행을 끊는다. 요청한 사람 또는 여는 사람만(본인 전용 실행은 요청자만). 결과 { runId }.
  z.strictObject({ type: z.literal("cancel-run"), runId: id }),
  z.strictObject({ type: z.literal("resolve-candidate"), candidateId: id, action: z.enum(["include", "exclude", "defer"]), text: optText(1000), kind: stanceKind.nullable(), agendaId: id.nullable() }),
  z.strictObject({ type: z.literal("create-card"), agendaId: id.nullable(), kind: cardKind, text: text(1000) }),
  z.strictObject({ type: z.literal("update-card"), cardId: id, kind: cardKind, text: text(1000), expectedRevision: rev }),
  z.strictObject({ type: z.literal("withdraw-card"), cardId: id }),
  z.strictObject({ type: z.literal("submit-stance") }),

  // 안건별 답변·자료·요약 (본인)
  z.strictObject({ type: z.literal("save-response"), agendaId: id, thought: z.string().max(1000), blocker: z.string().max(200).nullable(), expectedRevision: z.number().int().nullable() }),
  z.strictObject({ type: z.literal("submit-response"), agendaId: id, expectedRevision: rev, expectedSummaryRevision: rev.nullable() }),
  z.strictObject({ type: z.literal("add-paste"), agendaId: id, label: z.string().min(1).max(80), content: z.string().min(1) }),
  z.strictObject({ type: z.literal("delete-paste"), pasteId: id }),
  z.strictObject({ type: z.literal("update-summary"), responseId: id, text: z.string().max(300), expectedRevision: z.number().int() }),

  // 정렬 결과 확인과 수집 마감 (여는 사람)
  z.strictObject({ type: z.literal("accept-alignment"), alignmentId: id }),
  z.strictObject({ type: z.literal("dismiss-alignment"), alignmentId: id, reason: z.string().min(1).max(500) }),
  z.strictObject({ type: z.literal("close-collection"), meetingId: id }),

  // 바꿔 말하기
  z.strictObject({ type: z.literal("paraphrase-card"), cardId: id, cardRevision: rev, text: text(1000) }),
  z.strictObject({ type: z.literal("respond-paraphrase"), paraphraseId: id, verdict: z.enum(["confirmed", "rejected"]), reason: optText(1000) }),

  // 사례 (여는 사람) · 답 (본인)
  z.strictObject({ type: z.literal("generate-cases"), agendaId: id }),
  z.strictObject({ type: z.literal("create-case"), agendaId: id, scenario: text(2000), question: text(500), rationale: optText(1000) }),
  z.strictObject({ type: z.literal("update-case"), caseId: id, scenario: text(2000), question: text(500), rationale: optText(1000), expectedRevision: rev }),
  z.strictObject({ type: z.literal("delete-case"), caseId: id }),
  z.strictObject({ type: z.literal("open-case"), caseId: id, answerTargets: z.array(id).min(1).max(LIMITS.participants).nullable() }),
  z.strictObject({ type: z.literal("reveal-case"), caseId: id, force: z.boolean() }),
  z.strictObject({ type: z.literal("answer-case"), caseId: id, stance: z.enum(["answer", "not-mine"]), answer: z.string().trim().max(2000), reason: z.string().trim().max(1000), cardIds: z.array(id).max(20) }),
  z.strictObject({ type: z.literal("mark-case"), caseId: id, outcome: z.enum(["aligned"]).nullable() }),

  // 비교·분류 (여는 사람)
  z.strictObject({ type: z.literal("run-comparison"), agendaId: id.nullable() }),
  z.strictObject({ type: z.literal("triage-divergence"), divergenceId: id, action: z.enum(["accept", "edit", "decline", "merge", "snooze", "reopen"]), category: category.nullable(), route: route.nullable(), summary: optText(1000), inform: inform.nullable(), reason: optText(1000), mergeInto: id.nullable() }),
  z.strictObject({ type: z.literal("create-divergence"), agendaId: id.nullable(), caseIds: z.array(id).max(10), category, route, summary: text(1000), participantIds: z.array(id).min(1).max(LIMITS.participants), citations: z.array(ref).max(30), inform: inform.nullable() }),

  // 브리프 (여는 사람)
  z.strictObject({ type: z.literal("publish-brief"), organizerNote: optText(4000), expectedInputHash: z.string().min(8) }),
  z.strictObject({ type: z.literal("link-precedent"), precedentId: id, linked: z.boolean() }),

  // 이의 (누구나 / 건 사람 / 결정권자·여는 사람)
  z.strictObject({ type: z.literal("raise-concern"), targetType: z.enum(["brief-item", "decision", "divergence"]), targetId: z.string().min(1).max(200), text: text(1000) }),
  z.strictObject({ type: z.literal("resolve-concern"), concernId: id }),
  z.strictObject({ type: z.literal("dismiss-concern"), concernId: id, reason: text(1000) }),

  // 결정 (결정권자)
  // divergenceIds: AI 초안으로 결정할 내용 결정 항목. 없으면 아직 결정에 연결되지 않은 내용 결정 항목 전부.
  z.strictObject({ type: z.literal("draft-decision"), agendaId: id, divergenceIds: z.array(id).min(1).max(30).optional() }),
  z.strictObject({ type: z.literal("save-decision"), agendaId: id, decisionId: id.nullable(), expectedRevision: rev.nullable(), divergenceIds: z.array(id).max(30), statement: z.string().trim().max(4000), rationale: z.string().trim().max(4000), dissent: optText(4000), consequences: optText(4000), confirmation: optText(4000), reviewAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), appliesWhen: optText(2000), supersedes: id.nullable() }),
  z.strictObject({ type: z.literal("set-decision-status"), decisionId: id, status: z.enum(["rejected", "postponed", "draft"]), expectedRevision: rev }),
  z.strictObject({ type: z.literal("approve-decision"), decisionId: id, expectedRevision: rev }),
  z.strictObject({ type: z.literal("add-action"), decisionId: id, assigneeId: id, text: text(1000) }),
  z.strictObject({ type: z.literal("remove-action"), actionId: id }),
  z.strictObject({ type: z.literal("accept-action"), actionId: id }),
  z.strictObject({ type: z.literal("reflect-action"), actionId: id, link: z.string().trim().min(1).max(2000) }),
]);

export type Command = z.infer<typeof CommandSchema>;
export type CommandType = Command["type"];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;

/** AI 작업을 시작하는 명령. 응답 result는 { runId }. */
export const AI_COMMANDS = ["run-extraction", "run-compress", "run-align", "generate-cases", "run-comparison", "draft-decision"] as const satisfies readonly CommandType[];

export const ORGANIZER_COMMANDS = [
  "update-meeting", "add-agenda", "update-agenda", "remove-agenda", "reorder-agenda",
  "add-participant", "update-participant", "remove-participant", "rotate-link",
  "rotate-invite-code", "set-invite-open", "set-github-repo",
  "generate-cases", "create-case", "update-case", "delete-case", "open-case", "reveal-case", "mark-case",
  "run-comparison", "triage-divergence", "create-divergence", "publish-brief", "link-precedent",
  "run-align",
  "accept-alignment", "dismiss-alignment", "close-collection",
] as const satisfies readonly CommandType[];
