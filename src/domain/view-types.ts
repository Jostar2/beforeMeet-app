// 서버가 행위자 기준으로 걸러 내려주는 뷰와 브리프의 형태. UI는 이 타입만 안다.
import type {
  ActionItem, AgendaItem, AiRun, AiStage, Alignment, AlignState, Artifact, Case, CaseAnswer, CardKind, Concern, Decision,
  Divergence, DivergenceCategory, DivergenceRoute, DomainEvent, Effort, Id, IsoTime, Meeting, Paraphrase, Participant,
  PrecedentSnapshot, PrecedentStatus, Ref, Reversibility, StanceCandidate, StanceCard,
} from "./types";
import type { Plan, UploadFormat } from "./plan";

/** 인용을 화면에 그릴 때 쓰는 해석된 형태. 원문 근거(작업물)는 절대 들어가지 않는다. */
export interface RefView {
  ref: Ref;
  currentRevision: number;
  stale: boolean; // ref.revision !== currentRevision
  withdrawn: boolean;
  authorId: Id;
  authorName: string;
  roleLabel: string;
  label: string; // "#카드번호" 같은 짧은 표시
  text: string; // 철회됐으면 "[철회됨]"
  kind: CardKind | "answer" | "paraphrase";
}

export type BriefSection = "goal" | "owner" | "aligned" | "inform" | "decide" | "pending" | "precedents";

export interface BriefItem {
  key: string; // 결정적: "goal", "owner:agd_x", "aligned:case_x", "aligned:aln_x", "inform:div_x", "decide:agd_x", "pending:..." "precedent:prc_x"
  section: BriefSection;
  title: string;
  body: string;
  agendaId: Id | null;
  refs: Ref[];
  participantIds: Id[];
  divergenceIds: Id[];
  caseIds: Id[];
  ownerId: Id | null;
  reversibility: Reversibility | null;
  inform: { fromId: Id; toIds: Id[]; what: string } | null;
  categories: DivergenceCategory[];
  /** 이 항목을 만든 정렬(alignments) 항목 id. 갈린 지점 경로로 만든 항목이면 빈 배열. */
  alignmentIds?: Id[];
}

export interface BriefMetrics {
  participants: number;
  submitted: number;
  casesOpen: number;
  casesRevealed: number;
  divergencesByCategory: Record<DivergenceCategory, number>;
  agendasWithoutOwner: number;
  openConcerns: number;
  pendingCandidates: number; // 분류함에 남은 AI 후보 수
}

export interface BriefContent {
  meetingId: Id;
  sections: Record<BriefSection, BriefItem[]>;
  metrics: BriefMetrics;
  inputHash: string; // 같은 입력이면 같은 값
}

export interface BriefVersionView {
  id: Id;
  version: number;
  content: BriefContent;
  organizerNote: string | null;
  publishedBy: Id;
  publishedAt: IsoTime;
}

export interface ParticipantView extends Participant {
  submittedAt: IsoTime | null;
  sharedCardCount: number;
  answeredCaseCount: number;
  // 링크는 뷰로 내려주지 않는다. 발급 응답(회의 생성, add-participant, rotate-link, rotate-own-link)에서 한 번만 받는다.
}

/**
 * 뷰의 실행 기록. retryable: 실패했을 때 화면에 "다시 시도"를 둘지(ai.md "실패 분류와 재시도").
 * 운영자 조치가 필요한 실패만 false. 실패가 아니거나 분류 기록이 없는 과거 실패 행은 true.
 */
export interface AiRunView extends AiRun {
  retryable: boolean;
}

export interface CaseView extends Omit<Case, "predicted"> {
  predicted: Case["predicted"] | null; // 여는 사람에게만
  answerTargets: Id[]; // 답할 사람(기본: 제출한 참석자 전원)
  answeredIds: Id[]; // 누가 냈는지(내용 없이)
  myAnswer: CaseAnswer | null;
  answers: CaseAnswer[] | null; // 공개 뒤에만
}

export type Phase = "setup" | "collecting" | "comparing" | "triage" | "briefed" | "deciding" | "done";

export interface Readiness {
  phase: Phase;
  submitted: number;
  participants: number;
  agendas: {
    agendaId: Id;
    sharedCards: number;
    casesDraft: number;
    casesOpen: number;
    casesRevealed: number;
    accepted: number;
    candidates: number;
    hasOwner: boolean;
    decision: "none" | "draft" | "approved";
  }[];
}

export type TodoKind =
  | "review-candidates" | "submit-stance" | "answer-case" | "respond-paraphrase" | "triage"
  | "publish-brief" | "approve-decision" | "accept-action" | "reflect-action" | "resolve-concern" | "assign-owner"
  | "generate-cases" | "run-comparison" | "run-align" | "write-decision";

export interface Todo {
  kind: TodoKind;
  label: string;
  tab: "overview" | "stance" | "cases" | "triage" | "brief" | "align" | "decisions";
  targetId: Id | null;
}

/** 안건별 제출 현황. 제출 전에도 보인다: 누가 냈는지만 알려주고 내용은 안 보인다. */
export interface CollectionAgendaProgress {
  agendaId: Id;
  submitterCount: number;
  participantCount: number; // 분모(삭제되지 않은 참석자)
  missingNames: string[]; // 미제출자 이름
  mode: "full" | "partial" | "insufficient" | "single";
  canRunAlign: boolean;
  message: string | null; // 화면에 그대로 쓰는 문장
}

export interface MyResponseView {
  agendaId: Id;
  responseId: Id;
  thought: string;
  blocker: string | null;
  state: "draft" | "submitted";
  submittedAt: IsoTime | null;
  revision: number;
  summary: { text: string; origin: "ai" | "ai-edited" | "manual"; revision: number } | null;
}

/** 붙여넣은 자료의 목록. **원문(content)은 뷰에 넣지 않는다.** 본인도 서버에서 압축할 때만 쓰고 화면에는 이름·길이만 보인다. */
export interface MyPasteView {
  pasteId: Id;
  agendaId: Id;
  label: string;
  charCount: number;
  /** 제출로 파기되었는지. 파기 뒤에는 content가 없다. */
  purged: boolean;
}

/** 작업물 요약 뷰(요약 조회에서는 원문 content가 빈 문자열로 생략된다). */
export type ArtifactSummaryView = Omit<Artifact, "content"> & { content: string };

export interface MeetingView {
  me: { participantId: Id; name: string; roleLabel: string; isOrganizer: boolean; submitted: boolean };
  /** inviteCode(여는 사람만), inviteOpen, github* 필드는 getMeetingView가 항상 채워 내려준다. */
  meeting: Meeting & {
    inviteCode?: string | null;
    inviteOpen?: boolean;
    githubRepo?: string | null;
    githubBaseBranch?: string | null;
    githubDocsPath?: string | null;
  };
  participants: ParticipantView[];
  agenda: AgendaItem[];
  /** 수집 창과 참여율. 참석자·여는 사람 모두 본다. */
  collection: {
    alignState: AlignState;
    opensAt: IsoTime | null;
    closesAt: IsoTime | null;
    agendas: CollectionAgendaProgress[];
  };
  /** 내 답변·압축문. 본인만. */
  myResponses: MyResponseView[];
  /** 내가 붙여넣은 자료 목록(원문 없음). 본인만. */
  myPastes: MyPasteView[];
  /** 정렬 결과. 제출 전에는 빈 배열(제출 전 열람 금지). 여는 사람은 proposed 포함 전부, 나머지는 accepted만. */
  alignments: (Alignment & { agendaQuestion: string })[];
  artifacts: Artifact[]; // 내 것만
  candidates: StanceCandidate[]; // 내 것만
  myCards: StanceCard[];
  sharedCards: StanceCard[]; // 남의 shared 카드. 내가 제출하기 전에는 빈 배열
  sharedCardsHidden: boolean; // 제출 전이라 숨겼는지
  paraphrases: Paraphrase[];
  cases: CaseView[];
  divergences: Divergence[]; // 여는 사람: 전부. 나머지: accepted만
  concerns: Concern[];
  decisions: (Decision & { precedentCode: string | null })[];
  actions: ActionItem[];
  brief: { published: BriefVersionView | null; draft: BriefContent | null; draftDiffersFromPublished: boolean };
  precedentLinks: { precedentId: Id; code: string; statement: string; status: PrecedentStatus }[];
  runs: AiRunView[]; // 나에게 보이는 것만(privateTo 확인)
  refIndex: Record<string, RefView>; // key: `${type}:${id}`. 인용된 대상 + 내가 볼 수 있는 모든 카드(라벨 표시용)
  timeline: DomainEvent[]; // 공유 이벤트 + 내 비공개 이벤트, 최신순 최대 100
  readiness: Readiness;
  todos: Todo[];
  testMode: boolean;
  /** 혼자 체험 회의 표시. 체험이 아닌 회의는 항상 null. 모든 참석자에게 같은 값이다. */
  demo: DemoView | null;
  plan: PlanView;
}

/**
 * 혼자 체험 회의(POST /api/demo로 만든 회의). 다른 참석자는 합성 예시이고 AI 결과는 미리 만든 예시를 재생한다.
 * 토큰·비공개 내용을 담지 않는다. testMode(서버 전체 고정 응답)와 뜻이 다르다.
 */
export interface DemoView {
  /** 합성 참석자 id */
  syntheticParticipantIds: Id[];
  /** 이 회의의 AI 결과는 미리 만든 예시를 재생한 것이다. */
  aiReplayed: true;
  /** 자동 정리 예정 시각(ISO) */
  expiresAt: IsoTime;
}

/**
 * 첫 그림의 틀. 페이지(서버 컴포넌트)가 링크로 정해 화면에 넘긴다: 띠(테스트 모드·체험)가 데이터를 받은 뒤에 붙어
 * 화면이 띠 높이만큼 밀리지 않게 한다. 토큰·비공개 내용을 담지 않는다.
 */
export interface FrameHint {
  testMode: boolean;
  /** 링크가 체험 회의면 체험 띠 문장에 쓰는 값(보관 기한, 합성 참석자 수). 아니거나 모르면 null. */
  demo: { expiresAt: IsoTime; syntheticCount: number } | null;
}

export interface PrecedentListItem {
  id: Id;
  code: string;
  agendaQuestion: string;
  caseSummary: string;
  statement: string;
  categories: DivergenceCategory[];
  owner: { name: string; roleLabel: string };
  roles: string[];
  status: PrecedentStatus;
  supersededByCode: string | null;
  actionsReflected: number;
  actionsTotal: number;
  evidenceChanged: boolean;
  createdAt: IsoTime;
}

export interface PrecedentDetail extends PrecedentListItem {
  snapshot: PrecedentSnapshot;
  supersedesCode: string | null;
  actions: { assignee: string; text: string; status: ActionItem["status"]; link: string | null }[];
}

/** 요금제와 사용량(숫자만). 모든 참석자에게 같다. */
export interface PlanView extends Omit<Plan, "formats"> {
  formats: UploadFormat[];
  month: string; // "2026-11"
  monthChars: number;
  monthRemaining: number;
  monthOverageKRW: number;
  meetingChars: number;
  participants: number;
  extraParticipants: number;
  extraParticipantFeeKRW: number;
}

export interface StageSetting {
  stage: AiStage;
  model: string;
  effort: Effort;
}

export interface ClaudeAuthStatus {
  ok: boolean;
  loggedIn: boolean;
  authMethod: string | null;
  subscriptionType: string | null;
  planTier: string | null;
  email: string | null;
  latencyMs: number | null;
  error: string | null;
  /** 점검한 직접 API 전송(BM_AI_PROVIDER). 없으면 Claude 구독 CLI(claude auth status). API 모드는 키 설정 여부만 본다. */
  provider?: "anthropic" | "openai";
}

export interface SettingsView {
  stages: StageSetting[];
  cliPresent: boolean;
  admin: boolean; // 이 요청이 설정 쓰기·회의 만들기를 할 수 있는지
  adminVia: "local" | "token" | null; // local: BM_ADMIN=1(루프백 바인딩 실행), token: x-admin-token 헤더
  lan: boolean; // BM_LAN=1(같은 네트워크 공개 실행)
  testMode: boolean;
  plan: PlanView;
  selectableModels: string[];
  github?: { configured: boolean; via: "settings" | "env" | null; defaultRepo: string | null };
}

export type { DivergenceRoute };
