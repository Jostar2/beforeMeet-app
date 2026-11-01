// 서버가 행위자 기준으로 걸러 내려주는 뷰와 브리프의 형태. UI는 이 타입만 안다.
import type {
  ActionItem, AgendaItem, AiRun, AiStage, Artifact, Case, CaseAnswer, CardKind, Concern, Decision, Divergence,
  DivergenceCategory, DivergenceRoute, DomainEvent, Effort, Id, IsoTime, Meeting, Paraphrase, Participant,
  PrecedentSnapshot, PrecedentStatus, Ref, Reversibility, StanceCandidate, StanceCard,
} from "./types";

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
  key: string; // 결정적: "goal", "owner:agd_x", "aligned:case_x", "inform:div_x", "decide:agd_x", "pending:..." "precedent:prc_x"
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
  | "generate-cases" | "run-comparison" | "write-decision";

export interface Todo {
  kind: TodoKind;
  label: string;
  tab: "overview" | "stance" | "cases" | "triage" | "brief" | "decisions";
  targetId: Id | null;
}

export interface MeetingView {
  me: { participantId: Id; name: string; roleLabel: string; isOrganizer: boolean; submitted: boolean };
  meeting: Meeting;
  participants: ParticipantView[];
  agenda: AgendaItem[];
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
  runs: AiRun[]; // 나에게 보이는 것만(privateTo 확인)
  refIndex: Record<string, RefView>; // key: `${type}:${id}`. 인용된 대상 + 내가 볼 수 있는 모든 카드(라벨 표시용)
  timeline: DomainEvent[]; // 공유 이벤트 + 내 비공개 이벤트, 최신순 최대 100
  readiness: Readiness;
  todos: Todo[];
  testMode: boolean;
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

export interface StageSetting {
  stage: AiStage;
  model: string;
  effort: Effort;
}

export interface SettingsView {
  stages: StageSetting[];
  keyPresent: boolean;
  admin: boolean; // 이 요청이 설정 쓰기·회의 만들기를 할 수 있는지
  adminVia: "local" | "token" | null; // local: BM_ADMIN=1(루프백 바인딩 실행), token: x-admin-token 헤더
  lan: boolean; // BM_LAN=1(같은 네트워크 공개 실행)
  testMode: boolean;
  gatewayBaseUrl: string;
}

export type { DivergenceRoute };
