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
 * 공개 조건 문장은 서버 동작과 같아야 한다: 답할 사람이 모두 내면 자동 공개, 여는 사람이 먼저 공개하면 그때까지 안 낸 사람은
 * 미제출로 기록된다. 공개 전에는 누구의 뷰에도 남의 답 내용이 없다(여는 사람 포함).
 */
export const LOCK_TEXT = {
  /** 상태형(사례 상태 Label, 목록 머리 "모두 …") */
  state: "잠김",
  /** 잠긴 사례 Label의 설명 */
  stateTitle: "답은 공개 전까지 본인만 봅니다",
  /** 남의 답 안내(답할 사례 한 줄) */
  peerNote: "공개 전에는 여는 사람도 남의 답을 볼 수 없습니다.",
  /** 답을 기다리는 사례 수 한 줄 */
  waiting: (n: number) => `잠긴 사례 ${n}개 · 답을 기다리는 중`,
  /** 사례 탭이 기다리는 동안 머리 설명(공개 조건 첫 문장. 여는 사람·참석자 모두 사실. E4 4차 검토 M2) */
  waitCondition: "답할 사람이 모두 내거나 여는 사람이 먼저 공개하면 한꺼번에 열립니다.",
  /** 사례 공개 조건(개요 공개 전 현황에 한 번. E4 4차에 사례 탭의 안건마다 두던 문단은 뺐다) */
  caseCondition: "답할 사람이 모두 내거나 여는 사람이 먼저 공개하면 한꺼번에 열립니다. 그때까지 안 낸 사람은 미제출로 기록되고, 열리기 전에는 여는 사람도 답을 볼 수 없습니다.",
  /** 개요의 공개 전 현황 */
  overviewTitle: "공개 전 현황",
  /** 상태판의 이름 머리 */
  doneKey: "낸 사람",
  waitKey: "아직",
  /** 접힌 나머지 잠긴 사례 */
  more: (n: number) => `잠긴 사례 ${n}개 더`,
  /** 개요 접힘 줄 요약(E4 6차) */
  overviewSummary: (n: number) => `잠긴 사례 ${n}개`,
  /** 내 답 */
  answered: "답을 냈습니다. 공개 전까지 고칠 수 있습니다.",
  answeredAndOpened: "답을 냈습니다. 모두 답해 사례가 공개되었습니다.",
  mineOnly: "공개 전까지 나만 봅니다",
  /** 입장(사례와 달리 한꺼번에 열리지 않는다: 자기 입장을 제출하면 그때 남의 입장이 보인다) */
  stanceOpen: "다른 사람의 입장을 볼 수 있습니다.",
  stanceRemaining: (n: number) => `${n}개 안건이 남았습니다. 모든 안건을 제출하면 다른 사람의 입장이 열립니다.`,
} as const;

/**
 * 혼자 체험(product.md "혼자 체험")의 화면 문구. 공개 전 낱말은 위 LOCK_TEXT와 같은 용어를 쓴다("잠김", "비공개로 낸다", "한꺼번에 열린다").
 * 수는 모두 뷰에서 센 값을 넣는다(문구가 진행을 지어내지 않는다).
 */
export const DEMO_TEXT = {
  /** 홈 */
  homeHeading: ["회의 전에,", "각자의 입장부터 맞춥니다"] as const,
  homeEyebrow: "회의 전 사전 조율",
  homeDescription: "각자 입장을 비공개로 내고 한꺼번에 열어, 갈린 지점만 회의에 올립니다.",
  start: "혼자 체험해 보기",
  starting: "체험 회의 만드는 중…",
  resume: "하던 체험 이어서 하기",
  restart: "새로 시작",
  /** 끝낸 체험이 저장돼 있을 때: 주 행동은 새 체험, 보조는 끝낸 체험 다시 보기 */
  startAgain: "처음부터 다시 체험",
  reviewFinished: "마친 체험 다시 보기",
  startHint: "가입·로그인 없이 시작 · 합성 참석자 3명과 미리 준비한 AI 결과로 진행 · 약 3분",
  resumeHint: (until: string) => `이 브라우저에 저장된 체험 회의를 ${until}까지 다시 열 수 있습니다. 새로 시작하면 저장된 체험 링크는 목록에서 빠집니다.`,
  finishedHint: "마친 체험은 다시 볼 수 있습니다. 처음부터 다시 하면 저장된 체험 링크는 목록에서 빠지고 새 체험 회의를 만듭니다.",
  startFailed: "체험 회의를 만들지 못했습니다",
  retry: "다시 시도",
  /** 관리자가 아니면 새 회의 버튼 대신(새 회의는 관리자 토큰이 있어야 만든다) */
  newMeetingAdminOnly: "새 회의는 관리자가 만들어 참석자에게 링크를 보냅니다.",
  /** 홈 미리보기(체험 대본과 다른 주제의 합성 예시) */
  previewCaption: "실제 화면 부품으로 그린 미리보기",
  previewLockTitle: "공개 전 · 잠김",
  previewRevealTitle: "공개 뒤 · 갈린 지점",
  previewTableLabel: "공개된 답(합성 예시)",
  previewQuestion: "3년 전 버전의 앱으로 결제하려는 사용자를 어떻게 하나?",
  previewSplit: "결제를 막고 업데이트를 강제할지, 웹 결제로 우회시킬지가 갈립니다.",
  previewPeople: [
    { id: "dev", name: "서진", roleLabel: "개발", answer: "결제를 막고 업데이트 화면만 보인다.", split: true },
    { id: "design", name: "하람", roleLabel: "디자인", answer: "결제만 막고 나머지 기능은 쓰게 둔 채 업데이트 배너를 띄운다.", split: false },
    { id: "support", name: "도윤", roleLabel: "고객지원", answer: "업데이트를 강제하지 말고 웹 결제 링크로 안내한다.", split: true },
  ] as const,
  // 상태판 이름 줄에 "기획 나"(역할 + 이름 "나")가 한 덩어리로 읽혀서 "기획(나)" 한 낱말로 둔다(E4 4차). 머리글자는 "기".
  previewMe: { id: "pm", name: "기획(나)", roleLabel: "" },
  /** 저장된 회의 목록 */
  savedTag: "체험",
  savedExpired: "체험 보관 기간이 끝났습니다. 이 링크는 목록에서 지워 주세요.",
  savedGone: "정리된 체험 회의입니다. 이 링크는 목록에서 지워 주세요.",
  /** 체험 띠(AppShell 맨 위): 작업공간, 체험 링크로 연 판례집·판례 */
  bannerLabel: "체험 모드",
  bannerTitle: "체험 모드 · 합성 예시 회의입니다.",
  bannerDetail: (n: number) => `다른 참석자 ${n}명과 AI 결과는 미리 준비한 예시입니다.`,
  /** 뷰를 받기 전(불러오는 중)의 체험 띠: 참석자 수를 아직 모른다. 받은 뒤 문장("다른 참석자 3명과 …")과 글자 폭을 맞춰(255 대 251px)
   *  띠가 한 줄 ↔ 두 줄로 바뀌는 폭을 좁힌다(전에는 20px 차이로 617~636px에서 18px 튐). */
  bannerDetailPending: "다른 참석자 모두와 AI 결과는 미리 준비한 예시입니다.",
  keepUntil: (date: string) => `${date}까지 다시 열 수 있습니다.`,
  precedentBannerTitle: "체험 모드 · 합성 예시 판례입니다.",
  precedentBannerDetail: "혼자 체험에서 만든 판례입니다. 다른 참석자의 답과 AI 결과는 미리 준비한 예시입니다.",
  casebookBannerTitle: "체험 모드 · 합성 예시 판례만 보입니다.",
  casebookBannerDetail: "혼자 체험에서 만든 판례입니다. 체험 회의의 판례만 보입니다.",
  /** 보관이 끝났거나 정리된 체험 링크를 직접 열었을 때 */
  fatalTitle: "체험 보관이 끝났습니다",
  fatalBody: "체험 회의는 보관 기한이 지나면 정리됩니다. 홈에서 새로 체험을 시작하세요.",
  fatalAction: "새로 체험 시작",
  /** 합성 참석자 표시(SyntheticMark) */
  synthetic: "합성 예시",
  syntheticAll: "모두 합성 예시",
  /** 재생한 AI 실행(RunStatus) */
  replayedRun: "합성 예시 · 미리 준비한 AI 결과",
  /** 사례 목록 머리에 합친 재생 실행 표시(합성 예시는 띠와 이름마다의 표시가 말한다. E4 6차) */
  replayedRunShort: "미리 준비한 AI 결과",
  /** 체험 내 입장 탭(카드로만 준비) */
  stanceDraftCount: (n: number) => `${n}장`,
  stanceDraftCards: "제출 전 입장 카드",
  /** 체험 안내(다음 할 일) */
  guideLabel: "체험 안내",
  progress: (n: number, total: number) => `체험 ${n}/${total}`,
  /** 화면 낭독용: "5단계 중 2단계" */
  progressSpoken: (n: number, total: number) => `${total}단계 중 ${n}단계`,
  steps: [
    "내 입장 제출",
    "사례 열고 답을 비공개로 내기",
    "한꺼번에 공개 확인과 갈린 지점 찾기",
    "갈린 지점 분류와 브리프 게시",
    "결정 승인과 판례",
  ] as const,
  detail: {
    submit: (cards: number) => `내 입장 카드 ${cards}장을 읽고 고친 뒤 '제출'을 누르세요.`,
    generate: "'AI로 사례 만들기'를 누르면 사례 초안이 들어옵니다.",
    open: "사례를 '열기'로 열면 합성 참석자가 답을 비공개로 냅니다.",
    // 몇 명이 냈는지(n/m)는 바로 아래 상태판이 보인다. 안내는 할 일만 말한다.
    answer: (done: number, total: number) => done + 1 >= total
      ? "내 답만 남았습니다: 비공개로 내면 모두의 답이 한꺼번에 열립니다."
      : "내 답을 비공개로 내면, 답할 사람이 모두 낸 뒤 한꺼번에 열립니다.",
    wait: () => "답할 사람이 모두 내면 한꺼번에 열립니다.",
    // 열렸다는 상태는 바로 아래 사례 탭 머리(CASES_LEAD_TEXT.revealed)가 말한다. 안내는 무엇을 볼지만.
    compare: "역할별 답이 어떻게 다른지 보고 'AI로 갈린 지점 찾기'를 누르세요.",
    // AI 결정 초안의 입력은 경로가 '회의에서 정함'인 항목이다(decision-basis). 결정 저장은 경로를 가리지 않고 수락된 항목을 근거로 받는다.
    triage: (n: number) => `갈린 지점 후보 ${n}개를 하나씩 수락하거나 기각하세요.`,
    reopen: "결정할 항목을 기각해 결정 초안을 받을 수 없으니, 분류함 '처리됨'에서 ⋯ '되돌리기'로 되살려 수락하세요.",
    reroute: "경로가 '회의에서 정함'인 항목이 없으니, 분류함 '처리됨'에서 '고치기'로 경로를 바꾸세요.",
    publish: "브리프를 확인하고 '게시'를 누르세요.",
    republish: "게시한 뒤 분류가 바뀌었으니 바뀐 브리프를 다시 게시하세요.",
    draft: "'AI 초안 받기'로 결정 초안을 받으세요.",
    write: "미리 준비한 AI 결정 초안을 받을 수 없으니 아래에 결정과 이유를 직접 써서 저장하세요.",
    resave: "근거나 내용이 바뀐 결정을 확인해 다시 저장한 뒤 승인하세요.",
    concern: "열린 이의를 '해결'로 닫거나 사유를 남겨 기각한 뒤 승인하세요.",
    approve: "결정 초안을 확인하고 승인하면 판례로 남습니다.",
  },
  goTab: (tab: string) => `${tab} 탭으로 가기`,
  jump: "바로 가기",
  /** 마친 뒤: 주 행동 "판례 보기", 보조 "처음부터 다시 체험". 새 회의 안내는 관리자 여부에 맞춘다(문장과 행동이 어긋나지 않게). */
  doneTitle: "체험을 마쳤습니다",
  doneDetail: "입장 제출 → 답을 비공개로 내기 → 한꺼번에 공개 → 갈린 지점 → 브리프 → 결정 → 판례까지 모두 거쳤습니다.",
  /** 띠 안 접힌 줄 이름(펼치면 doneDetail). 실제 회의 안내(doneNewMeeting·doneNeedsAdmin)는 접지 않는다. */
  doneStepsToggle: "지나온 단계",
  /** 주 행동. 판례 코드는 승인 표시 한 곳에서만 보인다(같은 코드를 세 번 쓰지 않는다). 판례가 둘 이상이면(한 안건에 결정 여러 건) 모든 버튼을 코드로 구분. */
  donePrecedent: "판례 보기",
  donePrecedentCode: (code: string) => `판례 ${code} 보기`,
  /** 관리자: 실제 회의 안내 한 줄. 가운데에 "새 회의 만들기"(newMeeting) 링크가 들어간다(따로 버튼을 두지 않는다). */
  doneNewMeeting: { before: "실제 회의는 ", after: "에서 자료와 참석자를 넣어 시작합니다." },
  doneNeedsAdmin: "실제 회의는 관리자가 만들어 참석자에게 링크를 보냅니다.",
  newMeeting: "새 회의 만들기",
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

/** AI 실행 한 줄(RunStatus)의 AI 표시. 모델 이름·추론 세기는 이 표시의 툴팁으로만(E4 4차, 일반 회의 비평 5번: 내부 설정값이 문서 안에 보였다). */
export const RUN_AI_MARK = "AI";
export const runModelTitle = (model: string, effort: string) => `${model} · 추론 ${effort}`;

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
/** 머리 칩: 분류를 끝내고 게시 전(서버 단계는 "비교 중"으로 돌아간다). format.headPhase */
export const PHASE_BRIEF_PREPARING = "브리프 준비 중";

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

/** 백업·판례 파일 이름(E4 4차): 파일 형식(JSON) 대신 무엇을 받고 가져오는지로 부른다. */
/** 판례집·판례 상세(E4 6차: 읽는 문서. 받침 문장 한 줄) */
export const CASEBOOK_TEXT = {
  lead: "무엇을, 왜 결정했는지 찾아봅니다.",
} as const;

export const BACKUP_TEXT = {
  /** 머리 ⋯ "회의 동작": 공유 산출물만 담은 복원용 파일 */
  meetingExport: "회의 백업 받기",
  /** 홈 "백업 파일에서 회의 복원"(관리자 실행에서만 보인다): 머리 ⋯ "회의 백업 받기"로 받은 파일을 넣는다 */
  meetingRestoreTitle: "백업 파일에서 회의 복원",
  meetingRestoreSummary: "받아 둔 백업 파일로 이어갑니다",
  meetingRestoreNote: "회의 동작 메뉴의 \"회의 백업 받기\"로 받은 파일을 고르면 새 개인 링크로 복원합니다.",
  meetingImport: "회의 백업 가져오기",
  meetingImporting: "복원 중…",
  meetingPick: "회의 백업 파일 선택",
  meetingBadFile: "올바른 회의 백업 파일이 아닙니다.",
  /** 판례 상세 "내보내기": 다른 판례집에서 "판례 가져오기"로 넣는 파일 */
  precedentExport: "판례 파일 받기",
  /** 판례집 머리 */
  precedentImport: "판례 가져오기",
  precedentPick: "판례 파일 선택",
  precedentBadFile: "올바른 판례 파일이 아닙니다.",
} as const;

/** 작업공간 틀(E4 2차): 머리 안내와 상태 4종(빈·불러오는 중·실패·완료)의 공통 문구. ui-rules 11절. */
export const FRAME_TEXT = {
  /** AI 기본법 제31조 안내(머리 메타 한 줄) */
  aiLaw: "생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다",
  loadingMeeting: "회의를 불러오는 중…",
  /**
   * 뷰 실패. 링크·권한·회의 없음은 다시 시도로 풀리지 않는다(다시 시도 없음, 원인은 정해진 문장 + 서버 문장은 회색 줄).
   * 그 밖에는 종류별 제목 + 서버(또는 연결 단계)가 준 문장을 원인으로 그대로 쓰고 다시 시도를 둔다.
   */
  fatal: {
    unauthorized: { title: "이 링크로는 열 수 없습니다", cause: "링크가 잘못됐거나, 재발급되어 더 이상 쓰이지 않거나, 참석자에서 빠졌습니다. 여는 사람에게 새 링크를 받으세요." },
    forbidden: { title: "이 회의를 볼 권한이 없습니다", cause: "여는 사람에게 링크를 다시 받으세요." },
    not_found: { title: "회의를 찾을 수 없습니다", cause: "회의가 지워졌거나 다른 서버의 링크입니다." },
  },
  /** 다시 시도할 수 있는 뷰 실패의 제목(원인은 서버·연결 단계의 문장) */
  fatalTitle: {
    network: "서버에 연결하지 못했습니다",
    rate_limited: "요청이 많아 잠시 받지 못했습니다",
    server: "서버에서 회의를 불러오지 못했습니다",
  },
  fatalDetail: (message: string) => `서버 응답: ${message}`,
  goHome: "내 회의로 가기",
  /** 없는 주소(앱 전체의 not-found) */
  notFound: { title: "찾는 화면이 없습니다", cause: "주소가 바뀌었거나 없는 화면입니다." },
  removeLink: "이 링크를 내 회의에서 지우기",
  removedLink: "목록에서 지웠습니다",
  staleTitle: "최신 상태를 불러오지 못했습니다",
  staleBody: (message: string) => `${message} 화면은 마지막으로 받은 상태입니다.`,
  reload: "다시 불러오기",
  /** 머리 오른쪽(⋯ 왼쪽)의 펼침: 메타·목적 */
  headDetails: "회의 정보",
} as const;

/**
 * 역할 카드·인용 카드(src/ui/kit/RoleCard·QuoteCard)의 상태 문구. 공개 전 낱말은 LOCK_TEXT와 같은 용어("잠김", "비공개로 낸다")다.
 * 카드는 서버가 준 상태만 그린다: 낸 사람은 locked, 안 낸 사람은 pending, 공개된 뒤에만 revealed.
 */
export const ROLE_TEXT = {
  /** locked 카드 바닥(냈지만 내용은 공개 전까지 비공개) */
  locked: "비공개로 냈음",
  /** pending 카드 바닥(아직 내지 않음) */
  pending: "아직",
  /** mine 카드 이름 옆 */
  me: "나",
  /** 회의에서 빠진 사람(뷰의 참석자 목록에 없음) */
  unknownPerson: "알 수 없음",
  /** 역할 토큰의 보조기기용 이름("역할 · 이름", 역할이 없으면 이름만) */
  tokenLabel: (roleLabel: string, name: string) => (roleLabel ? `${roleLabel} · ${name}` : name),
  /** 인용 카드 윗줄의 출처 종류 */
  quoteSource: { card: "입장 카드", answer: "공개된 답" } as const,
  quoteExpand: "펼치기",
  quoteCollapse: "접기",
  /** 접기·펼치기 버튼의 접근 가능한 이름(카드마다 다르게, 보이는 글자를 포함): "백엔드 · 다온 인용 펼치기" */
  quoteToggle: (who: string, open: boolean) => `${who} 인용 ${open ? "접기" : "펼치기"}`,
} as const;

/**
 * 분류함·갈린 지점 카드 문구(E4 2차). 카드 안 설명은 바닥 한 문장(notInBrief)뿐이다(E4 4차).
 * "AI가 제안하고 사람이 확정한다"는 카드 머리 출처("AI 제안")·수락·기각 버튼과 작업공간 머리의 AI 기본법 안내가 말한다.
 */
export const TRIAGE_TEXT = {
  /**
   * 탭 머리 받침(후보가 남은 보통 때, E4 6차 지휘 결정). 수락 전 화면에서 "수락해야 브리프에 들어간다"를 말하는 곳은 여기 하나다(카드 바닥 문장은 뺐다).
   * 분류함은 여는 사람에게만 있고, 후보(candidate)는 AI 갈린 지점 찾기만 만든다(직접 추가는 바로 수락됨). 체험·일반 회의 모두 사실이다.
   */
  leadDefault: "AI가 찾은 후보입니다. 수락한 것만 브리프에 들어갑니다.",
  /** 탭 머리(StageLead) 큰 문장 */
  leadProgress: (total: number, classified: number) => `후보 ${total}개 중 ${classified}개 분류함`,
  leadAllDone: "모두 분류했습니다",
  leadNone: "갈린 지점 후보가 없습니다",
  /** 탭 머리 한 줄 설명(처리 결과 문장이 오면 그 자리에 바뀌어 든다. 후보가 남은 보통 때는 비워 두어 머리가 큰 문장 한 줄이다, E4 6차) */
  /** 처리 결과 문장 뒤(후보가 남았을 때): 받침의 사실을 이어 붙인다 */
  leadAfterNotice: "남은 후보도 수락해야 브리프에 들어갑니다.",
  leadOnlySnoozed: "남은 후보는 보류한 것뿐입니다. 수락한 것만 브리프에 들어갑니다.",
  leadSignals: "바꿔 말하기 거절 신호를 보고 갈린 지점으로 직접 추가할 수 있습니다.",
  leadCreating: "직접 만든 항목은 바로 수락되어 처리됨에 들어갑니다.",
  /** 다 분류한 화면: 한 줄 요약(서버 값으로 센 수, doneSummary) 끝에 붙는 브리프 상태. 게시 전이면 붙이지 않는다(다음 행동이 말한다). */
  doneBriefCurrent: (version: number) => `브리프 v${version}에 반영됨`,
  doneRepublish: "게시한 뒤 분류가 바뀜 · 브리프 다시 게시 필요",
  goBrief: "브리프 탭으로 가기",
  /** 탭 머리 오른쪽의 조용한 전환(처리됨이 1개 이상이고 후보가 남았을 때만). 탭 목록 이름과 각 탭 */
  switchLabel: "분류함 목록",
  switchQueue: "후보",
  switchDone: "처리됨",
  /** 다 분류한 화면의 처리됨 목록 머리 */
  doneListTitle: (n: number) => `처리됨 ${n}개`,
  /** 상태 4종: 빈(찾기 전·찾았는데 0개), 불러오는 중, 실패 */
  emptyBeforeTitle: "갈린 지점 후보가 없습니다",
  emptyBeforeCompare: "사례 탭에서 공개된 사례로 'AI로 갈린 지점 찾기'를 돌리면 여기에 들어옵니다.",
  emptyAfterTitle: "찾은 갈린 지점이 없습니다",
  emptyAfterCompare: "갈린 지점 찾기에서 나온 것이 없었습니다. 공개된 사례가 늘면 사례 탭에서 다시 찾아 보세요.",
  waiting: "갈린 지점을 찾는 중입니다. 끝나면 후보가 여기에 들어옵니다.",
  failedTitle: "갈린 지점을 찾지 못했습니다",
  failedNoMessage: "실패 원인 문장이 없습니다.",
  retryInCases: "사례 탭에서 다시 찾기",
  goCases: "사례 탭으로 가기",
  unavailable: (n: number) => `근거 ${n}개를 볼 수 없음`,
  /** 인용 묶음 펼치기: 접힌 나머지 인용과 카드 인용의 출처·본인 확정·시각 */
  detail: (hidden: number) => (hidden > 0 ? `근거 ${hidden}개 더 · 출처 보기` : "근거 출처 보기"),
  detailClose: "근거 접기",
  /** 사례 탭 요지 한 줄의 펼치기: 인용 n개(없으면 분류·출처만) */
  lineOpen: (n: number) => (n > 0 ? `근거 ${n}개 보기` : "분류·출처 보기"),
  lineClose: "접기",
} as const;

/**
 * 사례 탭의 역할 카드 줄(화면 2). 공개 전에는 답할 사람마다 잠김·아직·내 카드, 공개 뒤에는 같은 자리에 역할별 답.
 * 수는 뷰의 answerTargets·answeredIds에서 센 값만 넣는다.
 */
export const CASE_CARD_TEXT = {
  /** 카드 줄 이름(보조기기용) */
  openRow: "답할 사람",
  revealedRow: "역할별 답",
  /** 내 카드 바닥: 낸 뒤(공개 전) */
  mineSent: `${ROLE_TEXT.locked} · ${LOCK_TEXT.mineOnly}`,
  /** 공개 뒤 답이 없는 칸 */
  missing: "미제출(공개 때 기록)",
  noAnswer: "답 없음",
  /** 공개된 답 카드 접기(8줄): 보이는 글자와 접근 가능한 이름("백엔드 · 다온 답 더 보기") */
  answerMore: "더 보기",
  answerLess: "접기",
  answerToggle: (who: string, open: boolean) => `${who} 답 ${open ? "접기" : "더 보기"}`,
  /** 열린·공개된 사례의 판별 이유 접힘 줄 이름(E4 6차 덜어내기. 상황은 질문 바로 아래 펼친 채, 초안은 둘 다 펼친 채) */
  factsFold: "판별 이유",
  /** 답 양식의 근거 카드 고르기(선택, 접힘 한 줄) */
  pickCards: "근거로 고를 내 입장 카드",
  pickOptional: "선택",
  pickedCards: (n: number) => `${n}장 고름`,
  /** 답 카드 안에서 카드 주인 자신의 입장 카드를 가리키는 인용(역할·이름은 카드 머리에 있어 뺀다. 누르면 펼침. E4 3차) */
  ownCards: (count: number) => `근거 카드 ${count}장`,
  /** 사례를 연 뒤 성공 알림 한 줄(E4 4차: 열린 사례는 행의 "잠김"과 답할 사람의 탭 머리가 말해 꼬리 문장을 뺐다) */
  opened: "사례를 열었습니다.",
} as const;

/**
 * 내 입장 탭·개요의 입장 제출 현황(화면 1). 입장은 사례와 달리 한꺼번에 열리지 않는다: 내가 제출하면 그때 이미 낸 사람의 입장이 보인다.
 * 문장은 실제 상태(내 제출 여부, 모두 냈는지)에 맞춰 고른다.
 */
export const STANCE_CARD_TEXT = {
  /** 탭 머리 큰 문장(StageLead). 제출 수는 개요의 참석자 요약("n명 · 입장 제출 n")이 말한다(작업공간 머리에는 회의 단계 하나, E4 4차). 낸 뒤의 세 문장이 내가 냈다는 사실을 담아 done 줄은 탭 머리에 두지 않는다(E4 4차). */
  headBefore: "각자 입장을 비공개로 냅니다",
  headMine: "낸 사람의 입장이 보입니다",
  /** 나만 냈을 때(보일 입장이 아직 없다) */
  headMineAlone: "아직 나만 냈습니다",
  subMineAlone: "다른 사람이 내면 그 입장이 여기에 보입니다.",
  headAll: "모두 냈습니다. 역할별 입장을 나란히 봅니다",
  /** 제출 전 설명 한 줄(E4 6차: 까닭 문장 "먼저 보면 내 생각이 그쪽으로 끌려가서…"는 다른 탭의 제출 전 잠금 문장이 말한다) */
  subBefore: "내 입장을 제출하면 먼저 낸 사람의 입장이 보입니다.",
  subMine: "아직 안 낸 사람의 입장은 그 사람이 낼 때까지 비어 있습니다.",
  done: "준비를 마쳤습니다",
  /** 낸 뒤 설명 줄: 서버 할 일이 있으면 그 문장, 브리프가 게시됐으면 브리프 안내 */
  nextTodo: (label: string) => `다음: ${label}`,
  nextBrief: "게시된 브리프에서 회의에서 정할 것과 비교 결과를 확인하세요.",
  row: "역할별 입장",
  /** 내 카드 바닥: 상태만(카드 수는 제출 단계 머리·속성 열·'공유한 입장 카드' 줄이, "나만 보임"은 쓰는 곳 머리가 말한다. E4 3차) */
  mineFooterBefore: "제출 전",
  mineSubmitted: "제출함",
  /** 남의 카드 바닥: 카드 안에는 앞의 몇 장만 보이고 나머지는 아래 목록에 있다. 전체 수는 아래 목록 줄이 말한다. */
  othersMore: (n: number) => `외 ${n}장은 아래`,
  /** 낸 사람이 공유 카드를 모두 철회해 남은 카드가 없을 때(내가 낸 뒤라 숨긴 것이 없다) */
  othersNone: "제출함 · 공유한 카드 없음",
  /** 제출로 가는 다음 행동(제출 전, 탭 머리). 직접 작성이면 열린 안건의 답 칸, 자료에서 추출이면 제출 단계로 옮긴다. */
  goSubmit: "제출하러 가기",
  goWrite: "입장 쓰러 가기",
  /** 쓰는 곳 제목 */
  writeTitle: "내 입장 쓰기",
  writeMark: "나만 보임",
  /** 자료에서 추출(보조 도구)은 고르는 상자 대신 쓰는 곳 아래 한 줄 버튼으로 연다(E4 6차 덜어내기) */
  toExtract: "자료에서 추출해 입장 후보 뽑기",
  backToWrite: "직접 작성으로 돌아가기",
} as const;

/** 결정·판례(E4 2차): 승인 전(초안 없음·초안 있음·고치는 중)과 승인 뒤를 나누는 문구. AI는 초안까지, 확정은 사람. */
export const DECISION_TEXT = {
  /** 결정 탭 머리 설명 줄 맨 앞(굵게): 승인된 안건 수. 회의 전체의 승인 수는 여기 한 곳에서 말한다(머리에는 회의 단계 하나). */
  leadApproved: (approved: number, total: number) => `안건 ${total}개 중 ${approved}개 승인`,
  cardEyebrow: (agendaLabel: string) => `결정 · ${agendaLabel}`,
  none: "결정문 없음",
  /** 승인 전 결정의 Label: 출처 + 아직 확정 아님 */
  notFinal: (origin: string) => `${origin} · 아직 확정 아님`,
  editingStatus: (revision: number) => `판 ${revision} 초안 · 고치는 중`,
  edit: "고쳐 쓰기",
  cancelEdit: "고치기 취소",
  approveHint: "승인하면 판례가 되어 판례집에 쌓입니다. 승인 뒤에는 고칠 수 없습니다.",
  /** 결정권자가 아닌 사람이 결정 없는 안건을 볼 때(이름 뒤에 조사를 붙이지 않는다) */
  waitingOwner: (owner: string) => `결정권자가 쓰고 승인하면 여기에 결정문이 나옵니다. 결정권자: ${owner}`,
  emptyStatement: "결정문이 비어 있습니다.",
  /** 결정 경로 "작성" 칸(칸 이름과 같은 낱말을 되풀이하지 않는다) */
  trailOrigin: { "ai-draft": "AI 초안", "ai-edited": "AI 초안 → 본인 수정", manual: "결정권자가 직접" } as const,
  /** 결정 경로 목록의 이름(접힌 결정 기록 요약의 첫 항목) */
  trailName: "결정 경로",
  /** 승인 표시 옆의 짧은 출처(E4 6차): 결정 경로가 접혀도 AI가 초안까지, 확정은 승인이라는 것이 첫 화면에 남는다 */
  approvedOrigin: { "ai-draft": "AI 초안 → 승인", "ai-edited": "AI 초안 → 본인 수정 → 승인", manual: "직접 작성 → 승인" } as const,
  /** 결정 문장이 8줄을 넘을 때(버튼 이름은 "안건 1 결정 문장 더 보기"처럼 안건 구분을 앞에) */
  statementMore: "더 보기",
  statementLess: "접기",
  statementToggle: (label: string, open: boolean) => `${label} ${open ? "접기" : "더 보기"}`,
  /** 결정 탭 머리 큰 문장(decisions/model.ts decisionsLead): 누가 무엇을 할 차례인지 */
  lead: {
    "all-decided": "모든 안건을 결정했습니다",
    mine: "내가 승인할 결정이 남았습니다",
    "waiting-owner": "결정권자의 승인을 기다리는 안건이 있습니다",
    "no-owner": "결정권자를 정하지 않은 안건이 있습니다",
  } as const,
  /** 승인 주 버튼: 버튼은 "이 결정", 어느 판인지는 확인 창 설명과 결정 경로("확정 … 승인 · 시각 · 판 n")에 남는다 */
  approve: "이 결정 승인",
  approveConfirmTitle: "이 결정을 승인할까요?",
  approveConfirmBody: (revision: number) => `저장된 판 ${revision}의 내용으로 판례가 만들어집니다. 판례는 고칠 수 없고, 바꾸려면 새 결정으로 대체해야 합니다.`,
  /** 결정 상태를 바꾼 뒤 성공 한 줄(조사는 낱말마다: "반려로", "미룸으로") */
  statusDone: { draft: "초안으로 되돌렸습니다.", rejected: "반려로 바꿨습니다.", postponed: "미룸으로 바꿨습니다." } as const,
  /** 결정 탭 머리의 다음 행동(좁은 화면에서도 첫 화면에): 내가 결정권자인 안건으로 */
  leadReview: "초안 읽고 승인하기",
  leadWrite: "결정 쓰러 가기",
  /** 결정이 아직 없는 안건의 갈린 지점(근거라고 부르지 않는다) */
  divergencesTitle: "갈린 지점",
  followUps: "후속 작업",
  followUpsSummary: (reflected: number, total: number) => (total > 0 ? `반영 ${reflected}/${total}` : ""),
  /** 판례 상세: 대체된 판례는 승인 표시 옆에 */
  superseded: "대체됨 →",
  reason: "이유",
  reasonExpand: "이유 펼치기",
  reasonCollapse: "이유 접기",
  reasonToggle: (label: string, open: boolean) => `${label} 이유 ${open ? "접기" : "펼치기"}`,
  record: "결정 기록",
  basisTitle: "근거",
  basisDivergence: "갈린 지점",
  basisCard: "입장 카드",
  basisAnswer: "공개된 답",
  /** 인용한 뒤 원문이 바뀐 근거(인용 칩의 "내용 바뀜"과 같은 말) */
  quoteStale: "내용 바뀜",
  /** 체험의 초안 없음: 직접 쓰는 양식은 이 글자 버튼 뒤에 접는다(체험에서는 AI 초안 받기가 다음 행동) */
  writeDirect: "직접 쓰기",
} as const;

/**
 * 사례 탭 머리(StageLead) 큰 문장: 상태만 말한다. 행동은 옆 주 버튼이 말한다(ui-rules 11절 "같은 말을 두 번 하지 않는다").
 * 예: "안건 1 · 사례 2개의 답이 한꺼번에 열렸습니다" + 주 버튼 "AI로 갈린 지점 찾기".
 */
export const CASES_LEAD_TEXT = {
  /** 사례가 아직 없음(주 버튼 "AI로 사례 만들기") */
  noCases: (where: string) => `${where}아직 사례가 없습니다`,
  /** 열지 않은 초안이 있음(주 버튼 "열기") */
  drafts: (where: string, n: number) => `${where}사례 초안 ${n}개가 아직 열리지 않았습니다`,
  /** 공개된 사례가 있고 갈린 지점 찾기 전(주 버튼 "AI로 갈린 지점 찾기") */
  revealed: (where: string, n: number) => `${where}사례 ${n}개의 답이 한꺼번에 열렸습니다`,
  /** 분류할 갈린 지점 후보가 있음(주 버튼 "분류함으로 가기") */
  candidates: (where: string, n: number) => `${where}갈린 지점 후보 ${n}개가 분류를 기다립니다`,
  /** 할 일이 끝남: 명사("지금 할 일 없음") 대신 결과 문장(수는 서버 값). 비교 전이면 할 일이 없다는 문장. E4 3차 */
  doneFound: (n: number) => `갈린 지점 ${n}개를 찾았습니다`,
  doneNone: "갈린 지점 없이 비교를 마쳤습니다",
  doneIdle: "지금 할 일이 없습니다",
  /** 할 일은 없고 갈린 지점을 찾기 전인 공개 사례가 있음(참석자가 공개 순간에 보는 문장. E4 4차). 그 행들은 펼쳐져 있다. */
  doneRevealed: (n: number) => `사례 ${n}개의 답이 열렸습니다`,
  doneRevealedDetail: "아래에서 역할별 답을 나란히 봅니다.",
  /** 머리가 기다림일 때 다른 안건의 사례 만들기를 머리 옆 보조 버튼으로(#47 검토 M2). 안건 구역에는 같은 버튼을 다시 두지 않는다. */
  generateFor: (no: number) => `안건 ${no} · AI로 사례 만들기`,
  /** 접힌 사례 행에도 보이는 "내 답이 필요함" 표시(중립 Label, 행 버튼 이름에도 든다. #47 검토 낮음 1) */
  needsAnswer: "답할 사례",
  /** 회의 목적 이해 비교: 목적 이해 카드가 아직 없을 때 접힌 줄 요약(0을 쓰지 않는다. #47 검토 낮음 8) */
  goalNone: "아직 없음",
} as const;

/**
 * 정렬 탭 머리(StageLead). 큰 문장은 상태, 설명은 그 상태에서 할 일 한 문장(E4 4차, #47 검토 낮음 4).
 * 여는 사람은 제안까지 다 보고(기각 제외), 참석자는 수락된 것만 본다(뷰가 거른다).
 */
export const ALIGN_LEAD_TEXT = {
  /** 여는 사람, 정렬 전: "정렬 실행"을 둘 안건 수 */
  toRun: (n: number) => `정렬할 안건 ${n}개`,
  /** 여는 사람, 정렬 전인데 실행할 수 있는 안건이 없음(직접 답변이 모자람. 안건 구역의 안내가 까닭을 말한다) */
  waitAnswers: "직접 답변을 기다리는 중",
  /** 참석자, 볼 결과가 없음(정렬 전이거나 여는 사람이 아직 수락하지 않음) */
  waitOrganizer: "여는 사람의 정렬을 기다리는 중",
  /** 정렬 뒤: 보이는 항목 수 */
  found: (n: number) => `같은 점과 다른 점 ${n}개를 찾았습니다`,
  /** 입장 카드로만 진행해 직접 답변이 없음: 이 한 문장과 "사례 진행 보기"만 둔다 */
  cardsOnly: "입장 카드로 준비한 내용은 사례에서 비교합니다",
  beforeOrganizer: "안건마다 직접 답변을 나란히 놓고 같은 점과 다른 점을 찾습니다.",
  beforeParticipant: "여는 사람이 확인하면 안건마다 같은 점과 다른 점이 여기 보입니다.",
  afterOrganizer: "근거를 보고 수락하거나 기각하세요. 수락한 항목만 브리프에 담깁니다.",
  afterParticipant: "여는 사람이 수락한 것만 보입니다. 회의에서 정할 것을 먼저 살펴보세요.",
} as const;

/** 숫자 뒤 목적격 조사: 읽을 때 끝소리에 받침이 있으면 "을"(0 영·1 일·3 삼·6 육·7 칠·8 팔), 없으면 "를"(2 이·4 사·5 오·9 구). */
export function objectParticle(n: number): "을" | "를" {
  return [0, 1, 3, 6, 7, 8].includes(Math.abs(Math.trunc(n)) % 10) ? "을" : "를";
}

/** 브리프 탭(E4 3차 B2) */
export const BRIEF_TEXT = {
  /** 게시 성공 한 줄(탭 머리 설명 자리). 판 번호를 받지 못했으면 번호 없이. */
  published: (version: number | null) => (version === null
    ? "브리프를 게시했습니다. 참석자에게 이 판이 보입니다."
    : `브리프 v${version}${objectParticle(version)} 게시했습니다. 참석자에게 이 판이 보입니다.`),
  /**
   * 탭 머리 큰 문장: 회의에서 정할 것의 수. settled는 분류를 기다리는 후보도 "아직 안 된 것"도 없을 때다.
   * 정리 전이면 "n개만 정하면 됩니다"·"없습니다"로 단정하지 않고 지금까지의 수나 정리 전이라는 사실만 말한다.
   */
  lead: (decide: number, settled: boolean) => (decide > 0
    ? (settled ? `회의에서는 ${decide}개만 정하면 됩니다` : `지금까지 회의에서 정할 것은 ${decide}개입니다`)
    : (settled ? "회의에서 따로 정할 것이 없습니다" : "회의에서 정할 것은 아직 정리되지 않았습니다")),
} as const;

/**
 * 개요 "직접 답변 수집"(E4 4차). 집계 범위("직접 작성해 제출한 답변만")는 섹션 설명 한 곳에서만 말한다(한 사실은 한 곳).
 * 입장 카드로 준비한 회의는 카드를 어디서 비교하는지를 같은 설명 한 문장에 넣는다(따로 떨어진 줄을 두지 않는다). 합계 문장은 행의 수와 같은 말이라 두지 않는다.
 */
export const COLLECTION_TEXT = {
  scope: "안건에 직접 작성해 제출한 답변만 집계합니다.",
  /** 입장 카드를 낸 사람이 있는 회의 */
  scopeWithCards: "카드로 준비한 입장은 사례에서 비교하고, 여기서는 안건에 직접 작성해 제출한 답변만 집계합니다.",
  /** 모두 냈을 때 접힘 줄 요약 */
  allIn: (ratio: string) => `직접 답변 ${ratio} · 모두 제출`,
  /** 아직 안 낸 사람이 있을 때 접힘 줄 요약(E4 6차) */
  total: (ratio: string) => `직접 답변 ${ratio} 제출`,
} as const;

/**
 * 개요 탭 머리(E4 4차 #44 2차 검토). 내 할 일이 있으면 큰 문장·설명·주 버튼을 모두 그 첫 할 일 하나에서 고른다(큰 문장과 버튼이
 * 다른 일을 가리키지 않게). 큰 문장 = 무엇을 할 차례인지, 설명 = 그 대상(안건·사례·후속 작업), 버튼 = 짧은 동사.
 */
export const TODO_TITLE: Record<Todo["kind"], string> = {
  "review-candidates": "입장 후보를 확인할 차례입니다",
  "submit-stance": "내 입장을 낼 차례입니다",
  "answer-case": "사례에 답할 차례입니다",
  "respond-paraphrase": "바꿔 말한 문장을 확인할 차례입니다",
  triage: "갈린 지점을 분류할 차례입니다",
  "publish-brief": "브리프를 게시할 차례입니다",
  "approve-decision": "결정을 승인할 차례입니다",
  "accept-action": "후속 작업을 수락할 차례입니다",
  "reflect-action": "후속 작업에 반영 링크를 남길 차례입니다",
  "resolve-concern": "이의를 확인할 차례입니다",
  "assign-owner": "결정권자를 정할 차례입니다",
  "generate-cases": "사례를 만들 차례입니다",
  "run-comparison": "갈린 지점을 찾을 차례입니다",
  "run-align": "정렬을 실행할 차례입니다",
  "write-decision": "결정문을 쓸 차례입니다",
};
/** 같은 종류인데 할 일 문장이 다른 경우의 큰 문장(다시 게시·다시 정렬·남은 결정) */
export const TODO_TITLE_AGAIN = {
  republish: "바뀐 브리프를 다시 게시할 차례입니다",
  realign: "다시 정렬할 차례입니다",
  remainingDecision: "남은 결정을 쓸 차례입니다",
} as const;
/**
 * 개요 주 버튼 글자. 기본은 내 입장 탭과 같은 nextTodo.ts의 NEXT_ACTION이고, 거기에 없는 종류와 게시만 여기서.
 * 게시는 큰 문장("게시할 차례")·체험 안내("'게시'를 누르세요")와 같은 낱말로 이끈다.
 */
export const LEAD_ACTION: Partial<Record<Todo["kind"], string>> = {
  "review-candidates": "후보 확인하기",
  "submit-stance": "내 입장 쓰기",
  "respond-paraphrase": "바꿔 말하기 확인",
  "publish-brief": "게시하러 가기",
};

/** 할 일이 없을 때 개요 큰 문장(지금 상태, 비교 단계는 COMPARING_TEXT)과 설명 줄 */
export const OVERVIEW_STATE_TEXT = {
  waitStances: "다른 사람의 입장을 기다리는 중",
  triage: "갈린 지점 분류 중",
  briefed: "회의에서 정할 것이 정리됐습니다",
  deciding: "안건별 결정을 승인하는 중",
  allDecided: "모든 안건을 결정했습니다",
  undecidedLeft: "결정하지 않은 안건이 남았습니다",
  noTodo: "지금 할 일이 없습니다.",
  noTodoWaiting: "지금 할 일이 없습니다. 다른 사람이 움직이면 여기에 생깁니다.",
} as const;

/**
 * 할 일이 없을 때 개요 큰 문장 중 비교 단계(모두 낸 뒤 ~ 브리프 게시 전). 한 문장("사례 답 비교 중")으로 두면 사례가 0개일 때도,
 * 분류를 마친 뒤에도 같은 말이라 지금 상태를 말하지 못한다. 안건별 사례·수락 수로 가른다. 수는 쓰지 않는다.
 */
export const COMPARING_TEXT = {
  /** 수락된 갈린 지점이 있고 아직 게시 전(참석자는 게시할 수 없다) */
  waitBrief: "브리프 게시를 기다리는 중",
  /** 공개된 사례가 있다 */
  revealed: "사례 답이 열렸습니다",
  /** 열린 사례에 다른 사람의 답을 기다린다 */
  waitAnswers: "사례 답을 기다리는 중",
  /** 여는 사람: 만든 사례 초안을 아직 열지 않았다(서버 할 일이 없다). 주 버튼은 사례 탭으로 */
  openDrafts: "사례 초안을 열 차례입니다",
  openDraftsAction: "사례 탭으로 가기",
  /** 사례가 아직 없다 */
  allIn: "입장이 모두 모였습니다",
} as const;

/**
 * 개요 오른쪽 열의 회의 목적 전문(E4 4차 후속). 머리의 "회의 정보"(나·여는 사람·일시·목적 한 줄)와 이름이 겹치지 않게 내용대로 부른다.
 * 목적 칸 이름은 머리와 같은 "목적". 요약 메타는 제목과 겹치므로 고치는 중일 때만.
 */
export const MEETING_PURPOSE_TEXT = {
  title: "목적과 성공 기준",
  goal: "목적",
  nonGoals: "비목표",
  success: "성공 기준",
  editing: "고치는 중",
} as const;

/**
 * 개요 탭 머리 설명 한 줄: 첫 할 일의 대상(할 일 문장이 "동사: 대상"일 때). 무엇을 할지는 큰 문장이 말하므로 여기서는 어디에(안건·사례·후속 작업)만.
 * 대상이 없으면 null(큰 문장과 같은 말을 거듭하지 않는다).
 */
export function nextTodoText(kind: Todo["kind"], target: string | null): string | null {
  if (!target) return null;
  switch (kind) {
    case "answer-case": return `사례 “${target}”`;
    case "accept-action":
    case "reflect-action": return `후속 작업 “${target}”`;
    default: return `안건 “${target}”`;
  }
}

/** AI 단계 이름 + 목적격 조사 */
const STAGE_OBJECT: Record<AiStage, string> = {
  extract: "입장 후보 뽑기를",
  cases: "사례 만들기를",
  compare: "갈린 지점 찾기를",
  "decision-draft": "결정 초안 쓰기를",
  compress: "자료 압축을",
  align: "정렬을",
};

/** 만든 수가 있는 AI 실행의 결과 문장(단계마다 무엇을 만들었는지). 0개는 "…를 마쳤습니다(…없음)". */
const AI_DONE: Record<AiStage, (n: number) => string> = {
  extract: (n) => (n > 0 ? `입장 후보 ${n}개를 뽑았습니다` : "입장 후보 뽑기를 마쳤습니다(뽑은 후보 없음)"),
  cases: (n) => (n > 0 ? `사례 초안 ${n}개를 만들었습니다` : "사례 만들기를 마쳤습니다(만든 사례 없음)"),
  compare: (n) => (n > 0 ? `갈린 지점 후보 ${n}개를 찾았습니다` : "갈린 지점 후보 없이 비교를 마쳤습니다"),
  "decision-draft": () => "결정 초안을 썼습니다",
  compress: () => "자료 압축을 마쳤습니다",
  align: (n) => (n > 0 ? `정렬 제안 ${n}개를 만들었습니다` : "정렬을 마쳤습니다"),
};

/**
 * 타임라인의 AI 실행 줄(E4 4차 후속). "AI 작업을 마쳤습니다: 갈린 지점 찾기 (1개 만듦)" 대신 무엇을 몇 개 만들었는지 사람 말로.
 * 요청한 사람이 행위자 자리에 오면(끝난 실행은 요청 줄과 묶인다) "AI로 …"라고 써서 만든 것이 AI임을 밝힌다. 행위자가 "AI"면 그대로.
 */
const stageObject = (stage: AiStage | null) => (stage ? STAGE_OBJECT[stage] : "작업을");
export const AI_TIMELINE_TEXT = {
  queued: (stage: AiStage | null) => `AI에게 ${stageObject(stage)} 맡겼습니다`,
  /** created: 보는 사람이 그 수를 볼 수 있을 때만(뷰는 후보·초안 수를 여는 사람에게만 준다). null이면 수 없이 "…를 마쳤습니다" */
  succeeded: (stage: AiStage | null, created: number | null, byPerson: boolean) =>
    `${byPerson ? "AI로 " : ""}${stage && created !== null ? AI_DONE[stage](created) : `${stageObject(stage)} 마쳤습니다`}`,
  failed: (stage: AiStage | null, byPerson: boolean) => `${byPerson ? "AI로 " : ""}${stageObject(stage)} 마치지 못했습니다`,
} as const;
