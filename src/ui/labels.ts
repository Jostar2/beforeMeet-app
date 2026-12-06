// 상태·분류·종류의 한국어 이름. 용어는 docs/spec/product.md, screens.md 표 그대로 쓴다.
import type {
  ActionStatus, AiRunStatus, AiStage, AnswerStance, ArtifactKind, CandidateStatus, CardKind, CardOrigin, CardStatus,
  CaseOutcome, CaseStatus, ConcernStatus, ConcernTarget, DecisionOrigin, DecisionStatus, DivergenceCategory,
  DivergenceRoute, DivergenceStatus, Effort, Origin, ParaphraseStatus, PrecedentStatus, Reversibility,
} from "@/domain/types";
import type { BriefSection, Phase, Todo } from "@/domain/view-types";

/** 갈린 지점 분류 */
export const CATEGORY_LABEL: Record<DivergenceCategory, string> = {
  term: "같은 말, 다른 뜻",
  constraint: "서로 모르는 제약",
  priority: "우선순위 충돌",
  goal: "목적 이해 차이",
  owner: "결정권자 없음",
};

/** 분류가 풀리는 방법(product.md 표의 마지막 열) */
export const CATEGORY_RESOLUTION: Record<DivergenceCategory, string> = {
  term: "각자의 뜻을 적고 확인",
  constraint: "정보 공유",
  priority: "목적에 비춰 결정권자가 정함",
  goal: "목적을 첫 안건으로",
  owner: "누가 정할지 먼저 정함",
};

/** 입장 후보·카드 종류. goal은 목적 이해 카드. */
export const CARD_KIND_LABEL: Record<CardKind, string> = {
  requirement: "요구",
  constraint: "제약",
  priority: "우선순위",
  assumption: "전제",
  question: "질문",
  goal: "목적 이해",
};

export const ARTIFACT_KIND_LABEL: Record<ArtifactKind, string> = {
  doc: "문서",
  code: "코드",
  config: "설정",
  "design-note": "디자인 메모",
  "ai-chat": "AI 대화",
  other: "기타",
};

export const CANDIDATE_STATUS_LABEL: Record<CandidateStatus, string> = {
  pending: "확인 전",
  included: "포함",
  excluded: "제외",
  deferred: "보류",
};

export const CARD_STATUS_LABEL: Record<CardStatus, string> = {
  draft: "제출 전",
  shared: "공유됨",
  withdrawn: "철회됨",
};

export const CARD_ORIGIN_LABEL: Record<CardOrigin, string> = {
  "ai-verbatim": "AI 제안",
  "ai-edited": "AI 제안 → 본인 수정",
  manual: "직접 작성",
};

export const DECISION_ORIGIN_LABEL: Record<DecisionOrigin, string> = {
  "ai-draft": "AI 초안",
  "ai-edited": "AI 초안 → 본인 수정",
  manual: "직접 작성",
};

export const ORIGIN_LABEL: Record<Origin, string> = {
  ai: "AI 제안",
  manual: "직접 작성",
};

export const PARAPHRASE_STATUS_LABEL: Record<ParaphraseStatus, string> = {
  pending: "확인 대기",
  confirmed: "맞다고 확인",
  rejected: "거절",
  stale: "카드 바뀜",
};

/**
 * 공개 전 상태의 화면 문구(용어: 답을 "비공개로 낸다", 공개 전 상태는 "잠김", 공개는 "한꺼번에 열린다"·"공개됨").
 * 화면은 이 상수만 쓰고, 낱말을 바꿀 때는 여기만 고친다. 조사·어미가 낱말에 따라 달라지므로 문장은 통째로 둔다.
 * 공개 조건 문장은 서버 동작과 같아야 한다: 답할 사람이 모두 내면 자동 공개, 그 전에는 누구의 뷰에도 답 내용이 없다.
 */
export const LOCK_TEXT = {
  /** 상태형(사례 상태 Label, 목록 머리 "모두 …") */
  state: "잠김",
  /** 답할 사례 안내 문장 */
  answerNote: "답은 비공개로 잠깁니다. 답할 사람이 모두 내면 한꺼번에 공개됩니다.",
  /** 답을 기다리는 사례 수 한 줄 */
  waiting: (n: number) => `잠긴 사례 ${n}개 · 답을 기다리는 중`,
  /** 남의 답 안내 */
  peerNote: "남의 답은 공개 전까지 비공개입니다",
  /** 사례 공개 조건 */
  caseCondition: "답할 사람이 모두 내면 한꺼번에 열립니다. 남의 답은 공개 전까지 비공개이고, 여는 사람도 볼 수 없습니다.",
  /** 여는 사람에게만 덧붙이는 강제 공개 안내(공개 대화상자와 같은 사실) */
  forceNote: "여는 사람이 ⋯ 메뉴에서 먼저 공개하면 그때까지 안 낸 사람이 기록됩니다.",
  /** 입장 공개 조건(내가 제출하기 전에는 남의 카드가 뷰에 없다. 여는 사람도 같다) */
  stanceCondition: "자기 입장을 제출한 사람에게만 다른 사람이 낸 입장이 보입니다. 여는 사람도 같습니다.",
  /** 개요의 공개 전 현황 */
  overviewTitle: "공개 전 현황",
  overviewNote: "열리기 전에는 누가 냈는지만 보입니다.",
  /** 상태판의 이름 두 줄 머리 */
  doneKey: "낸 사람",
  waitKey: "아직",
} as const;

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  draft: "초안",
  open: LOCK_TEXT.state,
  revealed: "공개됨",
};

export const CASE_OUTCOME_LABEL: Record<Exclude<CaseOutcome, null>, string> = {
  aligned: "이미 맞음",
  diverged: "갈림",
};

export const ANSWER_STANCE_LABEL: Record<AnswerStance, string> = {
  answer: "답",
  "not-mine": "내 소관 아님",
};

export const DIVERGENCE_STATUS_LABEL: Record<DivergenceStatus, string> = {
  candidate: "후보",
  accepted: "수락",
  declined: "기각",
  merged: "병합",
  snoozed: "보류",
};

export const ROUTE_LABEL: Record<DivergenceRoute, string> = {
  inform: "정보 공유",
  decide: "회의에서 정함",
  "clarify-goal": "목적 먼저 정함",
};

export const CONCERN_STATUS_LABEL: Record<ConcernStatus, string> = {
  open: "열림",
  resolved: "해결",
  dismissed: "기각",
};

export const CONCERN_TARGET_LABEL: Record<ConcernTarget, string> = {
  "brief-item": "브리프 항목",
  decision: "결정",
  divergence: "갈린 지점",
};

export const DECISION_STATUS_LABEL: Record<DecisionStatus, string> = {
  draft: "초안",
  approved: "승인됨",
  rejected: "반려",
  postponed: "미룸",
};

export const ACTION_STATUS_LABEL: Record<ActionStatus, string> = {
  proposed: "제안됨",
  accepted: "수락",
  reflected: "작업반영",
};

export const PRECEDENT_STATUS_LABEL: Record<PrecedentStatus, string> = {
  active: "유효",
  superseded: "대체됨",
};

export const REVERSIBILITY_LABEL: Record<Reversibility, string> = {
  "one-way": "되돌리기 어려움",
  "two-way": "되돌리기 쉬움",
  unknown: "모름",
};

export const STAGE_LABEL: Record<AiStage, string> = {
  extract: "입장 후보 뽑기",
  cases: "사례 만들기",
  compare: "갈린 지점 찾기",
  "decision-draft": "결정 초안",
  compress: "자료 압축",
  align: "정렬",
};

export const RUN_STATUS_LABEL: Record<AiRunStatus, string> = {
  queued: "대기 중",
  running: "실행 중",
  succeeded: "완료",
  failed: "실패",
};

export const EFFORT_LABEL: Record<Effort, string> = {
  low: "낮음",
  medium: "보통",
  high: "높음",
  xhigh: "매우 높음",
};

export const BRIEF_SECTION_LABEL: Record<BriefSection, string> = {
  goal: "목적",
  owner: "결정권자 없음",
  aligned: "이미 맞는 것",
  inform: "정보 공유로 풀리는 것",
  decide: "회의에서 정할 것",
  pending: "아직 안 된 것",
  precedents: "관련 판례",
};

export const PHASE_LABEL: Record<Phase, string> = {
  setup: "준비 중",
  collecting: "입장 수집 중",
  comparing: "비교 중",
  triage: "분류 중",
  briefed: "브리프 게시",
  deciding: "결정 중",
  done: "완료",
};

export const TAB_LABEL: Record<Todo["tab"], string> = {
  overview: "개요",
  stance: "내 입장",
  cases: "사례",
  triage: "분류함",
  align: "정렬",
  brief: "브리프",
  decisions: "결정",
};

/** 작업공간 탭 순서(screens.md). 분류함·정렬은 여는 사람에게만 보인다. */
export const TAB_ORDER: readonly Todo["tab"][] = ["overview", "stance", "cases", "triage", "align", "brief", "decisions"];

/** /new 역할 제안 칩. 역할 목록은 고정이 아니며 자유 입력이다. */
export const ROLE_SUGGESTIONS: readonly string[] = ["디자인", "퍼블리셔", "기획", "백엔드", "프론트", "PM", "PO", "PL", "인프라", "QA"];
