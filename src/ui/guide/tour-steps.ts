// 화면 가이드(다크 스포트라이트) 단계 정의. 경로마다 단계 목록을 두고, 연 순간 화면에 실제로 있는 요소만 비춘다.
// 순수 데이터 + 순수 함수(DOM은 resolveTourSteps에서 넘겨받은 찾기 함수로만 본다).
// 문장 원칙: AI는 초안·제안만 만들고 확정은 사람이 한다. 원문은 본인만 보고 제출하면 지운다(product.md 원칙).

/** 화면별 첫 진입 가이드 저장 구역(홈 · 새 회의 · 작업공간 · 결정 노트 목록 · 결정 노트 상세마다 각각 1회 자동 노출). */
export type GuideArea = "home" | "new" | "workspace" | "casebook" | "precedent" | "other";

export function guideAreaFor(pathname: string): GuideArea {
  if (pathname === "/") return "home";
  if (pathname === "/new" || pathname.startsWith("/new/")) return "new";
  if (pathname.startsWith("/p/")) return "workspace";
  if (pathname === "/casebook") return "casebook";
  if (pathname.startsWith("/casebook/")) return "precedent";
  return "other";
}

/** 화면별 첫 진입 가이드 1회 확인 저장 키. */
export function guideSeenKey(pathname: string): string {
  return `bm:guide-seen:v2:${guideAreaFor(pathname)}`;
}

/** 호환용 기본 키(홈 구역). */
export const GUIDE_SEEN_KEY = "bm:guide-seen:v2:home";

/** 화면 가이드 첫 단계에 보여 줄 플로우 모션 WebP(prefers-reduced-motion 시 정지 포스터). */
export interface GuideFlowMedia {
  src: string;
  poster: string;
  alt: string;
  caption: string;
}

const FLOW_MEDIA: Partial<Record<GuideArea, GuideFlowMedia>> = {
  home: {
    src: "/guides/flow-home.webp",
    poster: "/guides/flow-home-poster.webp",
    alt: "AI 대화·작업물에서 의도 추출 → 비공개 제출·동시 공개 → 갈린 지점만 회의에 올리는 흐름",
    caption: "핵심 흐름 · 의도 추출 → 동시 공개 → 갈린 지점 → 결정 노트",
  },
  new: {
    src: "/guides/flow-new.webp",
    poster: "/guides/flow-new-poster.webp",
    alt: "AI 대화·문서·GitHub 폴더 투입 → AI 안건 초안 → 사람 확인 후 초대코드·개인 링크 발급 흐름",
    caption: "새 회의 흐름 · 자료·GitHub 투입 → AI 초안 → 초대코드·링크 발급",
  },
  workspace: {
    src: "/guides/flow-workspace.webp",
    poster: "/guides/flow-workspace-poster.webp",
    alt: "내 입장 제출 → 사례 동시 공개 → 분류·AI 회의 도우미 → 결정권자 승인·GitHub PR 흐름",
    caption: "작업공간 흐름 · 좌측 진행 · 중앙 작업 · 우측 AI 회의 도우미",
  },
  casebook: {
    src: "/guides/flow-casebook.webp",
    poster: "/guides/flow-casebook-poster.webp",
    alt: "결정권자 승인 → 결정 노트 아카이브 보존 → 에이전트 기준 복사·GitHub PR 연결 흐름",
    caption: "결정 노트 흐름 · 사람 승인 → 대체 이력 보존 → 기준 재사용",
  },
  precedent: {
    src: "/guides/flow-casebook.webp",
    poster: "/guides/flow-casebook-poster.webp",
    alt: "결정 노트 상세에서 승인 문장·결정 경로·근거 사례를 확인하고 에이전트 기준 복사·GitHub PR로 연결하는 흐름",
    caption: "결정 노트 상세 · 승인 문장 → 근거 확인 → 에이전트 기준·PR",
  },
};

export function guideFlowMediaFor(pathname: string): GuideFlowMedia | null {
  return FLOW_MEDIA[guideAreaFor(pathname)] ?? null;
}

/**
 * 화면 가이드를 자동으로 펼칠지 판정한다.
 * - `?guide=1`: 언제나 즉시 펼침("forced", 이미 본 브라우저·테스트 모드 포함).
 * - `?guide=0` 또는 `?code=...`(초대코드 바로 합류 진입): 자동 펼침 생략.
 * - `autoOpen && !seen`: 실제 사용자 각 주요 화면(홈·새 회의·작업공간·결정 노트) 첫 진입 시 1회 자동 펼침("first-visit").
 */
export function shouldAutoOpenGuide(opts: { autoOpen: boolean; search: string; seen: boolean }): "forced" | "first-visit" | null {
  const params = new URLSearchParams(opts.search);
  const param = params.get("guide");
  if (param === "1") return "forced";
  if (param === "0") return null;
  if (params.get("code")?.trim()) return null;
  if (opts.autoOpen && !opts.seen) return "first-visit";
  return null;
}

/** 비출 대상. 문자열은 CSS 선택자, closest가 있으면 찾은 요소에서 가장 가까운 그 조상을 비춘다. */
export type TourTarget = string | { selector: string; closest: string };

export interface TourCopy {
  title: string;
  body: string;
  /** "지금 해 볼 것" 한 줄 */
  tip?: string;
}

/** 작업공간 탭 값(format.ts WorkspaceTab과 같은 글자). 이 파일은 화면 모듈을 가져오지 않으려고 글자로 둔다. */
export type GuideTab = "overview" | "stance" | "cases" | "triage" | "align" | "brief" | "decisions";

export interface TourStep extends TourCopy {
  id: string;
  /** 앞에서부터 처음 보이는 요소를 비춘다. 비어 있으면 가운데 카드. */
  targets: readonly TourTarget[];
  /** 대상이 화면에 없으면 이 단계를 뺀다(없으면 가운데 카드로 남긴다). */
  optional?: boolean;
  /** 작업공간에서 지금 열린 탭에 맞춘 문장(있으면 위 문장을 바꾼다). */
  byTab?: Partial<Record<GuideTab, TourCopy>>;
}

/** 연 순간 정해진 한 단계: 문장과 비출 요소(없으면 null → 가운데 카드). targets는 화면이 다시 그려져 요소가 바뀌었을 때 다시 찾는 데 쓴다. */
export interface ResolvedTourStep extends TourCopy {
  id: string;
  target: Element | null;
  targets: readonly TourTarget[];
  /** 첫 단계 등에 함께 보여 줄 플로우 모션 프리뷰(있으면 레이어 안에 표시). */
  media?: GuideFlowMedia | null;
}

const HOME: readonly TourStep[] = [
  {
    id: "home-value",
    targets: ["[data-tour=\"home-hero\"]", "#welcome-heading"],
    title: "AI가 쓰고 AI가 반박하는 시대, 숨겨진 사람의 의도부터 맞춥니다",
    body: "그럴싸한 AI 결과물 핑퐁을 멈춥니다. 각자 AI와 나눈 대화·작업물에서 사람의 진짜 의도만 뽑아 비공개로 내고, 갈린 지점만 미팅에 올립니다.",
    tip: "‘혼자 체험해 보기’로 미리 준비한 예시와 함께 약 3분 만에 전 과정을 겪어 보세요.",
  },
  {
    id: "home-domain",
    targets: ["[role=\"tablist\"][aria-label=\"적용 분야 예시\"]"],
    optional: true,
    title: "어떤 조직의 회의에도 씁니다",
    body: "기업 운영, 공공·교육, 의료·현장, 서비스·IT처럼 역할과 이해관계가 다른 회의라면 같은 방식으로 회의 전에 기준을 맞출 수 있습니다.",
    tip: "분야를 바꾸면 해당 체험 예시의 1단계(비공개 제출)부터 바로 살펴볼 수 있습니다.",
  },
  {
    id: "home-showcase",
    targets: ["section[aria-labelledby=\"welcome-heading\"] figure", "figure[aria-labelledby=\"home-preview-caption\"]"],
    title: "비공개 제출 → 한꺼번에 공개 → 갈린 지점",
    body: "미리보기 안의 진행 단계를 눌러 보세요. 공개 전에는 여는 사람도 남의 답을 볼 수 없고, 전원이 내면 답이 한꺼번에 열립니다.",
    tip: "‘2. 한꺼번에 공개’를 눌러 답이 열리는 모습을 확인해 보세요.",
  },
  {
    id: "home-workflow",
    targets: ["[data-tour=\"home-workflow\"]", "section[aria-labelledby=\"workflow-heading\"]"],
    optional: true,
    title: "의도 추출 → 동시 공개 → 사람 확정 → 결정 노트",
    body: "AI 대화·자료에서 의도를 추출해 원문은 제출 시 파기하고, 동시 공개로 앵커링을 막은 뒤 사람이 확정한 기준만 결정 노트로 쌓습니다.",
  },
  {
    id: "home-continue",
    targets: ["section[aria-labelledby=\"saved-meetings-heading\"]"],
    optional: true,
    title: "저장된 회의를 바로 이어서 준비",
    body: "한 번 연 회의는 이 브라우저에 자동 저장되어 제출 현황과 다음 할 일을 한눈에 보여 줍니다.",
    tip: "회의 카드의 ‘다음 할 일’을 누르면 지금 처리할 자리로 바로 이동합니다.",
  },
  {
    id: "home-join",
    targets: ["#join-by-code", { selector: "#join-link", closest: "section" }, "#join-link"],
    optional: true,
    title: "초대코드 · 개인 링크로 바로 합류",
    body: "공유받은 초대코드(예: BM-7K2P9M)를 입력하면 회의 미리보기 확인 뒤 로그인 없이 바로 합류하고, 받은 개인 링크를 붙여 넣으면 내 입장을 이어서 준비합니다.",
    tip: "개인 링크를 가진 사람이 그 참석자로 행동하니 각자 본인 링크만 사용하세요.",
  },
];

const NEW_MEETING: readonly TourStep[] = [
  {
    id: "new-source",
    targets: ["section[aria-labelledby=\"draft-panel-title\"]", "section[aria-label=\"자료로 회의 초안 준비\"]", "section[aria-label=\"초안에 사용한 자료\"]"],
    title: "AI 대화·자료·GitHub 폴더로 회의 초안 만들기",
    body: "AI와 나눈 대화, 문서·ZIP, 또는 GitHub 저장소 폴더를 넣으면 제목·목표·안건 질문을 초안으로 채웁니다. 초안은 사람이 확인하기 전까지 회의가 되지 않으며 원문은 저장하지 않습니다.",
    tip: "‘샘플 ZIP 바로 올리기’나 ‘GitHub 저장소에서 가져오기’로 바로 시험해 보세요.",
  },
  {
    id: "new-github",
    targets: ["[data-tour=\"new-github\"]"],
    optional: true,
    title: "GitHub 폴더·파일 바로 불러오기",
    body: "저장소 주소(owner/repo)와 폴더 경로를 넣으면 팀 문서·스펙 파일을 한 번에 읽어 회의 안건 초안에 반영합니다.",
    tip: "공개 저장소는 토큰 없이 바로 읽고, 비공개 저장소는 설정에서 GitHub 토큰을 연결하면 사용할 수 있습니다.",
  },
  {
    id: "new-people",
    targets: ["[role=\"tablist\"][aria-label=\"빠른 참석 구성\"]", "#add-person", "[class*=\"manualStart\"]"],
    title: "참석자와 역할은 직접 고릅니다",
    body: "빠른 참석 구성으로 팀 역할을 한 번에 채우고, 조직에만 있는 역할은 직접 추가해 재사용할 수 있습니다. 회의를 만든 뒤 초대코드(BM-XXXXXX)로 추가 합류도 가능합니다.",
    tip: "양식이 닫혀 있으면 ‘자료 없이 직접 작성’을 눌러 바로 여세요.",
  },
  {
    id: "new-create",
    targets: ["form[aria-describedby=\"new-required-note\"] button[type=\"submit\"]", "aside[aria-label=\"작성 중인 회의 요약\"]"],
    optional: true,
    title: "확인한 뒤 회의를 만들고 초대코드·개인 링크 발급",
    body: "회의를 만들면 팀에 공유할 초대코드와 참석자별 개인 링크가 발급됩니다. 개인 링크를 가진 사람이 그 참석자로 행동하니 각자에게 따로 보내세요.",
    tip: "결정권자와 되돌림 가능성은 ‘결정 방식’에서 나중에 정해도 됩니다.",
  },
];

const WORKSPACE: readonly TourStep[] = [
  {
    id: "ws-summary",
    targets: ["aside[aria-label=\"회의 요약 현황\"]"],
    optional: true,
    title: "진행 흐름·안건·참석자 바로가기",
    body: "회의 단계, 안건, 참석자 제출 현황이 왼쪽에 고정됩니다. 항목을 누르면 해당 단계나 안건 자리로 바로 이동합니다.",
  },
  {
    id: "ws-tabs",
    targets: ["[role=\"tablist\"][aria-label=\"회의 작업공간\"]"],
    title: "단계 탭: 개요부터 결정까지",
    body: "개요 → 내 입장 → 사례 → 분류함 → 브리프 → 결정 순서로 진행합니다. 숫자가 붙은 탭에 지금 내가 처리할 일이 있습니다.",
    tip: "탭에 포커스를 두고 ←/→ 키로도 옮길 수 있습니다.",
  },
  {
    id: "ws-panel",
    targets: ["[id^=\"ws-panel-\"]"],
    title: "지금 단계의 작업",
    body: "맨 위 큰 문장이 지금 상태와 다음 행동 하나를 알려 줍니다. AI가 만든 것은 모두 초안·제안이고, 확정은 사람이 합니다.",
    byTab: {
      overview: {
        title: "개요: 지금 내 할 일 · 초대코드 · GitHub 허브",
        body: "맨 위 큰 문장이 지금 할 일 하나를 알려 주고, 아래에서 초대코드(BM-XXXXXX) 합류 관리와 GitHub 저장소 연결, 안건·참석자·타임라인을 관리합니다.",
        tip: "주 버튼을 눌러 다음 할 일로 가거나, 초대코드를 복사해 팀원을 바로 합류시켜 보세요.",
      },
      stance: {
        title: "내 입장: AI 대화·작업물·GitHub에서 의도 뽑기",
        body: "안건마다 내 생각을 직접 적거나, AI 대화·문서·GitHub 폴더에서 의도 후보를 뽑아 직접 확정합니다. 원문과 후보는 나만 보고, 제출하면 원문은 즉시 파기됩니다.",
        tip: "내 입장을 제출해야 다른 사람의 입장이 열립니다(앵커링 방지).",
      },
      cases: {
        title: "사례: 답을 비공개로 내고 한꺼번에 공개",
        body: "역할마다 답이 갈릴 구체적 상황에 각자 답합니다. 공개 전에는 여는 사람도 남의 답을 볼 수 없고, 전원이 내면 한꺼번에 열립니다.",
        tip: "‘내 소관 아님’도 답으로 셉니다.",
      },
      triage: {
        title: "분류함: AI 갈린 지점 후보를 사람이 확정",
        body: "AI가 찾은 갈린 지점 후보를 여는 사람이 하나씩 수락·기각·병합·보류합니다. 사람이 수락하기 전에는 브리프에 들어가지 않습니다.",
        tip: "A 수락 · D 기각 · M 병합 · S 보류 · J/K 이동",
      },
      align: {
        title: "정렬: 직접 답변을 나란히 비교",
        body: "안건에 직접 쓴 답변을 모아 이미 맞는 것과 회의에서 정할 것을 제안합니다. 최종 확정은 여는 사람이 합니다.",
      },
      brief: {
        title: "브리프: 회의 전에 읽을 한 장",
        body: "수락한 항목으로 이미 맞는 것, 정보 공유로 풀리는 것, 회의에서 정할 것을 정리합니다. 게시하면 판이 고정되고 참석자는 항목에 이의를 제기할 수 있습니다.",
      },
      decisions: {
        title: "결정: 결정권자 승인 · 에이전트 기준 · GitHub PR",
        body: "AI 초안은 제안일 뿐이며, 결정권자가 직접 승인해야 결정 노트가 됩니다. 승인된 결정 노트는 ‘에이전트 기준 복사’로 AI에 전달하거나 ‘GitHub PR 올리기’로 저장소에 바로 반영할 수 있습니다.",
        tip: "열린 이의가 남아 있으면 승인할 수 없습니다.",
      },
    },
  },
  {
    id: "ws-invite-hub",
    targets: ["#overview-invite-hub"],
    optional: true,
    title: "초대코드 합류 · GitHub 저장소 허브",
    body: "초대코드(BM-XXXXXX)나 합류 링크를 공유해 참석자를 즉시 초대하고, 연결된 GitHub 저장소에서 자료를 불러오거나 승인된 결정 노트를 PR로 올릴 수 있습니다.",
    tip: "합류 열림/닫힘 전환과 코드 재발급으로 접근을 언제든 통제할 수 있습니다.",
  },
  {
    id: "ws-inspector",
    targets: ["aside[aria-label=\"안건 맥락 및 실시간 근거\"]", "#ws-inspector-toggle"],
    optional: true,
    title: "할 일 바로가기·안건 맥락·AI 회의 도우미",
    body: "오른쪽 맥락 패널(좁은 화면에서는 ‘안건 맥락 · 의견 남기기’ 버튼)을 열면 지금 할 일로 바로 이동하거나 안건별 빠른 메모·이의 작성, AI 회의 도우미 질문을 한곳에서 처리할 수 있습니다.",
  },
  {
    id: "ws-assistant",
    targets: ["section[aria-labelledby=\"ws-assistant-title\"]"],
    optional: true,
    title: "AI 회의 도우미",
    body: "현재 회의의 공유된 입장·사례·결정 맥락을 바탕으로 막힌 지점을 질문하고 다음 행동을 안내받습니다. 도우미 답변은 참고용이며 확정은 사람이 합니다.",
    tip: "추천 질문을 눌러 지금 단계에서 확인할 핵심을 바로 물어보세요.",
  },
];

const CASEBOOK: readonly TourStep[] = [
  {
    id: "casebook-archive",
    targets: [{ selector: "section[aria-label=\"결정 노트\"] h1", closest: "section > div" }, "section[aria-label=\"결정 노트\"] h1"],
    title: "사람이 확정한 결정 노트만 쌓입니다",
    body: "결정권자가 승인한 결정과 이유, 역할별 근거가 결정 노트로 남습니다. 기존 노트를 임의로 고치지 않고, 기준을 바꿀 때는 새 결정 노트로 대체해 이력을 보존합니다.",
  },
  {
    id: "casebook-search",
    targets: ["form[role=\"search\"][aria-label=\"결정 노트 거르기\"]"],
    optional: true,
    title: "검색·역할 필터·결정 노트 가져오기",
    body: "비슷한 안건을 다시 논의하기 전에 지난 기준을 먼저 찾아봅니다. 상태·분류·역할 탭으로 거르고, 저장해 둔 결정 노트 JSON 파일을 바로 가져올 수 있습니다.",
    tip: "‘예산’, ‘일정’처럼 안건의 낱말로 검색해 보세요.",
  },
];

const PRECEDENT: readonly TourStep[] = [
  {
    id: "precedent-decision",
    targets: ["section[aria-labelledby=\"precedent-decision\"]", "#main h1"],
    title: "사람이 확정한 결정 문장과 결정 경로",
    body: "결정권자가 승인한 결정 문장, 이유, 작성·확정 이력이 읽기 전용 결정 노트로 보존됩니다. 기준이 바뀌면 기존 노트를 고치지 않고 새 결정으로 대체합니다.",
  },
  {
    id: "precedent-evidence",
    targets: ["#precedent-cases", "#precedent-divergences", "ol[aria-label=\"결정 경로\"]"],
    optional: true,
    title: "근거 사례·갈린 지점·후속 작업",
    body: "이 결정의 바탕이 된 사례별 역할 답변, 갈린 지점, 후속 작업 반영 상태를 접힘 목록에서 언제든 다시 확인할 수 있습니다.",
    tip: "사례나 갈린 지점 줄을 펼쳐 당시 역할별 관점을 확인해 보세요.",
  },
  {
    id: "precedent-export",
    targets: ["aside[aria-label=\"결정 노트 속성\"]"],
    optional: true,
    title: "에이전트 기준 복사 · GitHub PR 올리기",
    body: "‘에이전트 기준 복사’로 승인된 결정을 AI 도구에 바로 넘기거나, ‘GitHub PR 올리기’로 팀 저장소 문서에 바로 반영할 수 있습니다.",
    tip: "대체 이력과 Markdown·JSON 내보내기도 이 속성 열에서 바로 쓸 수 있습니다.",
  },
];

const SETTINGS: readonly TourStep[] = [
  {
    id: "settings-overview",
    targets: ["[aria-label=\"현재 설정 요약\"]", "nav[aria-label=\"설정 항목\"]"],
    title: "AI 실행 모드 · 요금제 · 관리자 권한",
    body: "현재 연결된 AI 실행 방식(Claude 구독 CLI 또는 API 키), 이번 달 처리량, 관리자 권한 상태를 한눈에 확인합니다.",
  },
  {
    id: "settings-models",
    targets: ["#settings-models", "#settings-plan"],
    optional: true,
    title: "단계별 모델·추론 강도와 요금제",
    body: "회의 초안·입장 추출·사례·비교·결정 초안 단계마다 사용할 모델과 추론 강도를 고르고, 팀 규모에 맞는 요금제를 관리합니다.",
    tip: "기본값은 로컬 Claude 구독 CLI이며, 관리자 권한이 있을 때만 설정을 바꿀 수 있습니다.",
  },
  {
    id: "settings-integrations",
    targets: ["#settings-connection", "#settings-privacy"],
    optional: true,
    title: "AI · Slack · GitHub 연동과 비공개 원칙",
    body: "AI 연결 시험, Slack 알림, 비공개 저장소 읽기 및 결정 노트 GitHub PR 생성을 위한 토큰과 기본 저장소를 관리합니다.",
    tip: "GitHub 토큰이 없어도 공개 저장소 읽기와 웹 PR 작성 링크는 그대로 동작합니다.",
  },
];

const GENERIC: readonly TourStep[] = [
  {
    id: "generic-nav",
    targets: ["nav[aria-label=\"주 메뉴\"]"],
    title: "주 메뉴",
    body: "내 회의, 결정 노트, 설정으로 옮깁니다. 회의 링크는 이 브라우저에 저장되어 내 회의에 모입니다.",
  },
  {
    id: "generic-main",
    targets: ["#main"],
    title: "이 화면의 내용",
    body: "생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다. 원문과 입장 후보는 본인만 봅니다.",
  },
];

/** 경로에 맞는 단계 목록. */
export function tourStepsFor(pathname: string): readonly TourStep[] {
  if (pathname === "/") return HOME;
  if (pathname === "/new" || pathname.startsWith("/new/")) return NEW_MEETING;
  if (pathname.startsWith("/p/")) return WORKSPACE;
  if (pathname === "/casebook") return CASEBOOK;
  if (pathname.startsWith("/casebook/")) return PRECEDENT;
  if (pathname === "/settings" || pathname.startsWith("/settings/")) return SETTINGS;
  return GENERIC;
}

/** 탭 값인지. */
const TABS: readonly GuideTab[] = ["overview", "stance", "cases", "triage", "align", "brief", "decisions"];
export const isGuideTab = (v: string | null | undefined): v is GuideTab => !!v && (TABS as readonly string[]).includes(v);

/**
 * 연 순간의 단계: 각 단계의 대상 중 처음 찾은 요소를 붙이고, 없는 선택(optional) 단계는 뺀다. 남은 것이 없으면 가운데 카드 하나.
 * find는 대상 하나를 화면에서 찾는다(보이지 않으면 null). tab은 작업공간에서 지금 열린 탭.
 */
export function resolveTourSteps(
  steps: readonly TourStep[],
  find: (target: TourTarget) => Element | null,
  tab: GuideTab | null = null,
  flowMedia: GuideFlowMedia | null = null,
): ResolvedTourStep[] {
  const out: ResolvedTourStep[] = [];
  for (const step of steps) {
    let target: Element | null = null;
    for (const t of step.targets) {
      target = find(t);
      if (target) break;
    }
    if (!target && step.optional) continue;
    const copy = (tab && step.byTab?.[tab]) || step;
    out.push({ id: step.id, title: copy.title, body: copy.body, tip: copy.tip, target, targets: step.targets });
  }
  if (out.length === 0) {
    out.push({ id: "welcome", title: "beforeMeet 화면 가이드", body: "회의 전에 각자의 입장을 비공개로 모으고, 갈린 지점만 회의에 올립니다. AI는 초안만 만들고 확정은 사람이 합니다.", target: null, targets: [] });
  }
  if (flowMedia && out.length > 0) {
    out[0] = { ...out[0], media: flowMedia };
  }
  return out;
}

/** 화면 좌표의 사각형. */
export interface GuideRect { x: number; y: number; w: number; h: number }

/** 스포트라이트 구멍: 대상 사각형을 pad만큼 키우고 화면 안(가장자리 inset)으로 자른다. 화면과 거의 겹치지 않으면 null. */
export function spotlightHole(r: GuideRect, vw: number, vh: number, pad = 8, inset = 6): GuideRect | null {
  const x1 = Math.max(r.x - pad, inset);
  const y1 = Math.max(r.y - pad, inset);
  const x2 = Math.min(r.x + r.w + pad, vw - inset);
  const y2 = Math.min(r.y + r.h + pad, vh - inset);
  if (x2 - x1 < 8 || y2 - y1 < 8) return null;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/**
 * 설명이 놓인 자리: 구멍의 아래·위·오른쪽·왼쪽(어두운 덮개 위), over(대상이 커서 밝은 구멍 위에 겹침), center(대상 없음).
 * over·center일 때만 설명 뒤에 어두운 유리 받침을 깐다(밝은 면 위 가독성).
 */
export type NoteSide = "bottom" | "top" | "right" | "left" | "over" | "center";

export interface NotePlacement { left: number; top: number; side: NoteSide }

/**
 * 플로팅 설명 위치(왼쪽 위 꼭짓점). 아래 → 위 → 오른쪽 → 왼쪽 순으로 들어갈 자리를 찾고(gap은 지시선이 지나갈 거리),
 * 어디에도 안 들어가면(큰 대상) 화면 아래쪽에 겹쳐 둔다(over). 어느 경우든 화면 가장자리 margin 안으로 자른다(390px에서도 밖으로 나가지 않는다).
 */
export function placeCard(hole: GuideRect | null, cw: number, ch: number, vw: number, vh: number, gap = 32, margin = 16): NotePlacement {
  const maxX = Math.max(margin, vw - cw - margin);
  const maxY = Math.max(margin, vh - ch - margin);
  const clampX = (x: number) => Math.min(Math.max(x, margin), maxX);
  const clampY = (y: number) => Math.min(Math.max(y, margin), maxY);
  if (!hole) return { left: clampX((vw - cw) / 2), top: clampY((vh - ch) / 2), side: "center" };
  const cx = hole.x + hole.w / 2;
  const cy = hole.y + hole.h / 2;
  const bottom = hole.y + hole.h;
  const right = hole.x + hole.w;
  if (vh - bottom - gap - margin >= ch) return { left: clampX(cx - cw / 2), top: bottom + gap, side: "bottom" };
  if (hole.y - gap - margin >= ch) return { left: clampX(cx - cw / 2), top: hole.y - gap - ch, side: "top" };
  if (vw - right - gap - margin >= cw) return { left: right + gap, top: clampY(cy - ch / 2), side: "right" };
  if (hole.x - gap - margin >= cw) return { left: hole.x - gap - cw, top: clampY(cy - ch / 2), side: "left" };
  return { left: clampX(cx - cw / 2), top: maxY, side: "over" };
}

/** 지시선: 시작점(구멍 변 가운데, 발광 점), 끝점(설명 쪽, 화살촉), SVG 경로. */
export interface LeaderLine { sx: number; sy: number; ex: number; ey: number; d: string }

/**
 * 구멍에서 설명을 가리키는 곡선 지시선. 설명이 놓인 쪽 변의 가운데에서 나가 설명의 제목 머리 쪽으로 들어간다(3차 베지어).
 * over·center이거나 둘 사이가 너무 가까우면 null(그리지 않는다). note는 설명의 실제 크기.
 */
export function leaderPath(hole: GuideRect | null, note: { left: number; top: number; w: number; h: number }, side: NoteSide, inset = 8): LeaderLine | null {
  if (!hole || side === "over" || side === "center") return null;
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const r = (n: number) => Math.round(n * 10) / 10;
  let sx: number, sy: number, ex: number, ey: number, c1x: number, c1y: number, c2x: number, c2y: number;
  if (side === "bottom" || side === "top") {
    sx = hole.x + hole.w / 2;
    sy = side === "bottom" ? hole.y + hole.h : hole.y;
    // 끝점은 구멍 가운데에서 설명 가운데 쪽으로 56px 비켜 둬 늘 부드러운 S 곡선이 되게 한다(설명 폭 안으로 자름).
    const noteMid = note.left + note.w / 2;
    ex = clamp(sx + (sx > noteMid ? -56 : 56), note.left + 18, note.left + note.w - 18);
    ey = side === "bottom" ? note.top - inset : note.top + note.h + inset;
    const k = (ey - sy) * 0.55;
    c1x = sx; c1y = sy + k; c2x = ex; c2y = ey - k;
  } else {
    sy = hole.y + hole.h / 2;
    sx = side === "right" ? hole.x + hole.w : hole.x;
    ex = side === "right" ? note.left - inset : note.left + note.w + inset;
    ey = clamp(sy, note.top + 14, note.top + 40);
    const k = (ex - sx) * 0.55;
    c1x = sx + k; c1y = sy; c2x = ex - k; c2y = ey;
  }
  if (Math.hypot(ex - sx, ey - sy) < 16) return null;
  return { sx: r(sx), sy: r(sy), ex: r(ex), ey: r(ey), d: `M ${r(sx)} ${r(sy)} C ${r(c1x)} ${r(c1y)}, ${r(c2x)} ${r(c2y)}, ${r(ex)} ${r(ey)}` };
}
