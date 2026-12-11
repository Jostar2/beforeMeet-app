// 도메인 계약의 정본. docs/spec/domain.md와 함께 고친다.

export type Id = string;
export type IsoTime = string;

export type Reversibility = "one-way" | "two-way" | "unknown";
export type ArtifactKind = "doc" | "code" | "config" | "design-note" | "ai-chat" | "other";
export type StanceKind = "requirement" | "constraint" | "priority" | "assumption" | "question";
export type CardKind = StanceKind | "goal";
export type CandidateStatus = "pending" | "included" | "excluded" | "deferred";
export type CardOrigin = "ai-verbatim" | "ai-edited" | "manual";
export type CardStatus = "draft" | "shared" | "withdrawn";
export type ParaphraseStatus = "pending" | "confirmed" | "rejected" | "stale";
export type CaseStatus = "draft" | "open" | "revealed";
export type CaseOutcome = "aligned" | "diverged" | null;
export type AnswerStance = "answer" | "not-mine";
export type DivergenceCategory = "term" | "constraint" | "priority" | "goal" | "owner";
export type DivergenceRoute = "inform" | "decide" | "clarify-goal";
export type DivergenceStatus = "candidate" | "accepted" | "declined" | "merged" | "snoozed";
export type Origin = "ai" | "manual";
export type ConcernTarget = "brief-item" | "decision" | "divergence";
export type ConcernStatus = "open" | "resolved" | "dismissed";
export type DecisionOrigin = "ai-draft" | "ai-edited" | "manual";
export type DecisionStatus = "draft" | "approved" | "rejected" | "postponed";
export type ActionStatus = "proposed" | "accepted" | "reflected";
export type PrecedentStatus = "active" | "superseded";
export type AiStage = "extract" | "cases" | "compare" | "decision-draft" | "compress" | "align";
export type ResponseState = "draft" | "submitted";
export type AlignState = "manual" | "collecting" | "closed" | "aligned";
export type SummaryOrigin = "ai" | "ai-edited" | "manual";
export type AlignmentStatus = "proposed" | "accepted" | "dismissed";
export type AlignmentConfidence = "normal" | "low";
export type AiRunStatus = "queued" | "running" | "succeeded" | "failed";
export type Effort = "low" | "medium" | "high" | "xhigh";

/** 공유 산출물이 인용할 수 있는 유일한 대상. Artifact·StanceCandidate는 가리킬 수 없다. */
export interface Ref {
  type: "card" | "answer" | "paraphrase";
  id: Id;
  revision: number;
}

export interface Meeting {
  id: Id;
  title: string;
  scheduledAt: IsoTime | null;
  goal: string | null;
  nonGoals: string | null;
  successCriteria: string | null;
  /** 수집 창. 둘 다 null이면 기한 없음. */
  collectionOpensAt?: IsoTime | null;
  collectionClosesAt?: IsoTime | null;
  /** 없다고 쓴 행은 DB 기본값 'manual'. */
  alignState?: AlignState;
  /** D-2 알림을 보낸 시각. 두 번 보내지 않으려고 기록한다. */
  collectNotifiedAt?: IsoTime | null;
  /** D-1 리마인더를 보낸 시각. */
  reminderNotifiedAt?: IsoTime | null;
  /** 초대코드(BM-XXXXXX). 체험 회의는 null. */
  inviteCode?: string | null;
  /** 초대코드 합류 허용 여부. 기본 true(체험 회의는 false). */
  inviteOpen?: boolean;
  /** 연결된 GitHub 저장소("owner/repo"). */
  githubRepo?: string | null;
  /** GitHub 기본 브랜치(기본 "main"). */
  githubBaseBranch?: string | null;
  /** 결정 노트 저장 경로(기본 "docs/decisions"). */
  githubDocsPath?: string | null;
  createdAt: IsoTime;
}

export interface Participant {
  id: Id;
  meetingId: Id;
  name: string;
  roleLabel: string;
  isOrganizer: boolean;
  tokenVersion: number;
  /** Slack 사용자 id(U...). 연결 전에는 null. */
  slackUserId?: string | null;
  createdAt: IsoTime;
}

export interface AgendaItem {
  id: Id;
  meetingId: Id;
  position: number;
  question: string;
  context: string | null;
  ownerId: Id | null;
  reversibility: Reversibility;
}

export interface Artifact {
  id: Id;
  participantId: Id;
  kind: ArtifactKind;
  name: string;
  content: string;
  sha256: string;
  lineCount: number;
  createdAt: IsoTime;
  /** 입장 제출 때 원문을 지운 시각. 지운 뒤 content는 빈 문자열이고 이 값만 남는다. */
  purgedAt: IsoTime | null;
}

export interface Evidence {
  artifactId: Id;
  startLine: number; // 1부터, 포함
  endLine: number; // 포함
  quote: string; // 앱이 원문에서 자른 문자열
  requestedEndLine?: number; // 모델이 고른 끝 줄이 길이 제한으로 줄었을 때 원래 값
}

export interface StanceCandidate {
  id: Id;
  participantId: Id;
  agendaId: Id | null;
  kind: StanceKind;
  text: string;
  evidence: Evidence[];
  needsConfirmation: boolean;
  status: CandidateStatus;
  aiRunId: Id;
  createdAt: IsoTime;
}

export interface StanceCard {
  id: Id;
  participantId: Id;
  meetingId: Id;
  agendaId: Id | null; // null이면 kind는 "goal"(목적 이해 카드)
  kind: CardKind;
  text: string;
  origin: CardOrigin;
  candidateId: Id | null;
  revision: number;
  status: CardStatus;
  createdAt: IsoTime;
  updatedAt: IsoTime;
}

export interface Submission {
  participantId: Id;
  submittedAt: IsoTime | null;
}

export interface Paraphrase {
  id: Id;
  cardId: Id;
  cardRevision: number;
  authorId: Id;
  text: string;
  status: ParaphraseStatus;
  reason: string | null;
  createdAt: IsoTime;
  respondedAt: IsoTime | null;
}

export interface PredictedAnswer {
  participantId: Id;
  answer: string;
  cardIds: Id[];
}

export interface Case {
  id: Id;
  meetingId: Id;
  agendaId: Id;
  scenario: string;
  question: string;
  rationale: string;
  predicted: PredictedAnswer[]; // 여는 사람만 본다(앵커링 방지)
  discriminating: boolean;
  origin: Origin;
  aiRunId: Id | null;
  revision: number;
  status: CaseStatus;
  outcome: CaseOutcome;
  revealedAt: IsoTime | null;
  missingAtReveal: Id[];
  createdAt: IsoTime;
}

export interface CaseAnswer {
  id: Id;
  caseId: Id;
  participantId: Id;
  stance: AnswerStance;
  answer: string;
  reason: string;
  cardIds: Id[];
  revision: number;
  submittedAt: IsoTime;
}

export interface InformSpec {
  fromId: Id;
  toIds: Id[];
  what: string;
}

export interface Divergence {
  id: Id;
  meetingId: Id;
  agendaId: Id | null; // null이면 회의 목적 비교
  caseIds: Id[];
  category: DivergenceCategory;
  summary: string;
  participantIds: Id[];
  citations: Ref[];
  route: DivergenceRoute;
  inform: InformSpec | null;
  origin: Origin;
  aiRunId: Id | null;
  status: DivergenceStatus;
  declineReason: string | null;
  mergedInto: Id | null;
  evidenceChanged: boolean;
  createdAt: IsoTime;
  triagedBy: Id | null;
  triagedAt: IsoTime | null;
}

export interface Response {
  id: Id;
  meetingId: Id;
  agendaId: Id;
  participantId: Id;
  thought: string;
  blocker: string | null;
  state: ResponseState;
  submittedAt: IsoTime | null;
  revision: number;
  createdAt: IsoTime;
  updatedAt: IsoTime;
}

export interface Paste {
  id: Id;
  meetingId: Id;
  agendaId: Id;
  participantId: Id;
  label: string;
  content: string | null;
  purgedAt: IsoTime | null;
  charCount: number;
  createdAt: IsoTime;
}

export interface Summary {
  id: Id;
  responseId: Id;
  text: string;
  origin: SummaryOrigin;
  confirmedAt: IsoTime | null;
  revision: number;
  aiRunId: Id | null;
  createdAt: IsoTime;
  updatedAt: IsoTime;
}

export interface Alignment {
  id: Id;
  meetingId: Id;
  agendaId: Id;
  bucket: "agreed" | "share" | "decide";
  category: DivergenceCategory;
  summary: string;
  participantIds: Id[];
  citations: Ref[];
  route: DivergenceRoute | null;
  inform: InformSpec | null;
  origin: Origin;
  aiRunId: Id | null;
  status: AlignmentStatus;
  confidence: AlignmentConfidence;
  note: string | null;
  declineReason: string | null;
  evidenceChanged: boolean;
  createdAt: IsoTime;
  acceptedBy: Id | null;
  acceptedAt: IsoTime | null;
}

export interface Concern {  id: Id;
  meetingId: Id;
  targetType: ConcernTarget;
  targetId: Id; // brief-item이면 BriefItem.key
  raiserId: Id;
  text: string;
  status: ConcernStatus;
  resolvedBy: Id | null;
  reason: string | null;
  createdAt: IsoTime;
  resolvedAt: IsoTime | null;
}

export interface ActionItem {
  id: Id;
  decisionId: Id;
  assigneeId: Id;
  text: string;
  status: ActionStatus;
  link: string | null;
  updatedAt: IsoTime;
}

export interface Decision {
  id: Id;
  meetingId: Id;
  agendaId: Id;
  divergenceIds: Id[];
  ownerId: Id;
  statement: string;
  rationale: string;
  dissent: string | null;
  consequences: string | null;
  confirmation: string | null;
  reviewAt: string | null; // YYYY-MM-DD
  appliesWhen: string | null;
  supersedes: Id | null; // Precedent id
  origin: DecisionOrigin;
  aiRunId: Id | null;
  revision: number;
  status: DecisionStatus;
  evidenceChanged: boolean;
  approvedRevision: number | null;
  approvedAt: IsoTime | null;
  precedentId: Id | null;
  createdAt: IsoTime;
  updatedAt: IsoTime;
}

export interface PrecedentSnapshot {
  meetingTitle: string;
  goal: string | null;
  agendaQuestion: string;
  owner: { name: string; roleLabel: string };
  cases: {
    scenario: string;
    question: string;
    answers: { name: string; roleLabel: string; stance: AnswerStance; answer: string; reason: string }[];
  }[];
  divergences: { category: DivergenceCategory; route: DivergenceRoute; summary: string }[];
  decision: {
    statement: string;
    rationale: string;
    dissent: string | null;
    consequences: string | null;
    confirmation: string | null;
    reviewAt: string | null;
    appliesWhen: string | null;
    origin: DecisionOrigin;
  };
  actions: { assignee: string; text: string }[];
  approvedAt: IsoTime;
}

export interface Precedent {
  id: Id;
  code: string; // BM-0001
  decisionId: Id;
  meetingId: Id;
  snapshot: PrecedentSnapshot;
  status: PrecedentStatus;
  supersededBy: Id | null;
  supersedes: Id | null;
  evidenceChanged: boolean;
  createdAt: IsoTime;
}

export interface AiRun {
  id: Id;
  meetingId: Id;
  stage: AiStage;
  targetId: Id | null; // agendaId, decisionId 등
  model: string;
  effort: Effort;
  status: AiRunStatus;
  error: string | null;
  actorId: Id;
  privateTo: Id | null;
  inputHash: string;
  staleInput: boolean;
  created: number; // 만든 행 수
  dropped: number; // 근거 검증에서 버린 수
  skipped: number; // 이미 있는 것과 같아 만들지 않은 수
  inputChars: number; // 처리량: AI에 보낸 입력 글자 수(재시도 포함). 대기 중에는 예상값
  usage: { inputTokens: number | null; outputTokens: number | null; costUsd: number | null } | null;
  startedAt: IsoTime;
  finishedAt: IsoTime | null;
}

export interface DomainEvent {
  id: Id;
  meetingId: Id;
  actorId: Id | null; // null이면 시스템(AI 작업 완료 등)
  type: string;
  targetType: string;
  targetId: Id;
  revision: number | null;
  payload: Record<string, unknown>;
  privateTo: Id | null;
  at: IsoTime;
}
