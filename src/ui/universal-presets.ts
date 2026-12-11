// 범용 도메인 미리보기 시나리오 및 조직·직군 팀 프리셋.
// 기업·공공·교육·연구·의료·현장·서비스/IT 등 모든 조직이 1분 안에 자기 회의에 대입할 수 있도록 제공한다.

export interface PreviewScenarioPerson {
  readonly id: string;
  readonly name: string;
  readonly roleLabel: string;
  readonly agentWork: string;
  readonly answer: string;
  readonly split: boolean;
  readonly shortStance: string;
}

export interface PreviewScenario {
  readonly id: "corp" | "public" | "field" | "product";
  readonly domainLabel: string;
  readonly question: string;
  readonly splitSummary: string;
  readonly people: readonly [PreviewScenarioPerson, PreviewScenarioPerson, PreviewScenarioPerson];
  readonly me: { readonly id: string; readonly name: string; readonly roleLabel: string; readonly agentWork: string };
}

export const PREVIEW_SCENARIOS: readonly PreviewScenario[] = [
  {
    id: "corp",
    domainLabel: "기업·운영",
    question: "새 취소·환불 기준을 다음 주부터 바로 적용할까요, 2주 유예 기간을 둘까요?",
    splitSummary: "당장 새 기준을 적용해 손실을 막을지, 2주 안내 기간을 두어 현장 혼선을 줄일지가 갈립니다.",
    people: [
      {
        id: "fin",
        name: "서진",
        roleLabel: "재무·회계",
        agentWork: "Claude 대화 · 환불 정산 초안",
        answer: "다음 주부터 바로 새 기준을 적용해 환불 정산 누수를 막는다.",
        split: true,
        shortStance: "다음 주 즉시 시행",
      },
      {
        id: "ops",
        name: "하람",
        roleLabel: "운영",
        agentWork: "ChatGPT 정리 · 현장 운영안",
        answer: "신규 신청건부터 새 기준을 적용하고 기존 건은 현행대로 마무리한다.",
        split: false,
        shortStance: "신규 건부터 적용",
      },
      {
        id: "cs",
        name: "도윤",
        roleLabel: "고객지원",
        agentWork: "Gemini 요약 · 민원 데이터",
        answer: "민원 폭주를 막기 위해 2주 사전 공지와 유예 기간을 둔 뒤 전환한다.",
        split: true,
        shortStance: "2주 유예 후 전환",
      },
    ],
    me: { id: "lead", name: "나", roleLabel: "기획", agentWork: "내 AI 대화 14턴 · 의도 2건 추출" },
  },
  {
    id: "public",
    domainLabel: "공공·교육·행사",
    question: "합동 행사 예산을 현장 안전 인력 증원에 우선 배정할지, 참가 규모를 유지할지 정해야 합니다.",
    splitSummary: "안전 인력을 먼저 늘릴지, 예정된 참가 규모와 대외 홍보를 유지할지가 갈립니다.",
    people: [
      {
        id: "safety",
        name: "서진",
        roleLabel: "안전·시설",
        agentWork: "AI 안전 점검표 · 위험 분석",
        answer: "추가 안전 요원 배치가 확보되지 않으면 동시 입장 인원을 줄여야 한다.",
        split: true,
        shortStance: "안전 인력 우선",
      },
      {
        id: "pr",
        name: "하람",
        roleLabel: "홍보·브랜드",
        agentWork: "ChatGPT 초안 · 모집 안내",
        answer: "이미 안내된 모집 규모는 유지하고 안내 동선만 재배치한다.",
        split: false,
        shortStance: "동선 재배치 유지",
      },
      {
        id: "admin",
        name: "도윤",
        roleLabel: "행정·기획",
        agentWork: "Claude 대화 · 예비비 검토",
        answer: "예비비를 전용하더라도 안전 인력 확보와 참가 규모를 함께 지킨다.",
        split: true,
        shortStance: "규모 유지·예비비 배정",
      },
    ],
    me: { id: "lead", name: "나", roleLabel: "총괄", agentWork: "내 AI 대화 11턴 · 의도 2건 추출" },
  },
  {
    id: "field",
    domainLabel: "의료·연구·현장",
    question: "교대·인수인계 기록 절차를 즉시 전면 전환할지, 1개월 병행 시범 운영을 둘지 정합니다.",
    splitSummary: "단일 양식으로 바로 통일할지, 현장 적응을 위해 1개월 병행 운영을 둘지가 갈립니다.",
    people: [
      {
        id: "qa",
        name: "서진",
        roleLabel: "품질·안전",
        agentWork: "Claude 검토 · 규정 초안",
        answer: "이중 기록으로 인한 누락 위험을 없애려면 새 양식으로 즉시 일원화해야 한다.",
        split: true,
        shortStance: "즉시 일원화",
      },
      {
        id: "support",
        name: "하람",
        roleLabel: "행정·지원",
        agentWork: "ChatGPT 정리 · 전환 일정표",
        answer: "전산 반영 일정에 맞춰 주간 조부터 순차적으로 전환한다.",
        split: false,
        shortStance: "주간 조 순차 전환",
      },
      {
        id: "field",
        name: "도윤",
        roleLabel: "현장 실무",
        agentWork: "Gemini 메모 · 교대 기록",
        answer: "교대 시간 지연과 오기를 막기 위해 1개월 병행 시범 운영이 필요하다.",
        split: true,
        shortStance: "1개월 병행 운영",
      },
    ],
    me: { id: "lead", name: "나", roleLabel: "운영", agentWork: "내 AI 대화 9턴 · 의도 2건 추출" },
  },
  {
    id: "product",
    domainLabel: "서비스·IT",
    question: "오래된 환경의 결제 요청을 즉시 제한할지, 웹 우회 경로를 안내할지 정해야 합니다.",
    splitSummary: "보안 위험을 막기 위해 즉시 제한할지, 웹 우회 경로를 열어 둘지가 갈립니다.",
    people: [
      {
        id: "dev",
        name: "서진",
        roleLabel: "개발",
        agentWork: "Cursor·Claude 코드 분석",
        answer: "취약한 구버전 결제 요청은 즉시 차단하고 최신 환경 업데이트만 허용한다.",
        split: true,
        shortStance: "즉시 제한",
      },
      {
        id: "design",
        name: "하람",
        roleLabel: "디자인",
        agentWork: "AI UX 시안 · 전환 흐름",
        answer: "결제만 막고 나머지 조회 기능은 유지한 채 전환 안내 배너를 띄운다.",
        split: false,
        shortStance: "조회 유지·배너 안내",
      },
      {
        id: "cs",
        name: "도윤",
        roleLabel: "고객지원",
        agentWork: "ChatGPT 정리 · 이탈 문의",
        answer: "이용자 이탈을 막기 위해 14일간 웹 결제 우회 링크를 함께 안내한다.",
        split: true,
        shortStance: "웹 우회 경로 안내",
      },
    ],
    me: { id: "lead", name: "나", roleLabel: "기획", agentWork: "내 AI 대화 16턴 · 의도 2건 추출" },
  },
] as const;

export interface MeetingTeamTemplate {
  readonly id: "dept" | "policy" | "public" | "field" | "product";
  readonly label: string;
  readonly description: string;
  readonly organizerRole: string;
  readonly participantRoles: readonly string[];
}

export const MEETING_TEAM_TEMPLATES: readonly MeetingTeamTemplate[] = [
  {
    id: "dept",
    label: "부서·실무 협의",
    description: "기획·운영·재무·현장이 일정과 예산을 맞추는 정기 협의",
    organizerRole: "기획",
    participantRoles: ["운영", "재무·회계", "현장 담당"],
  },
  {
    id: "policy",
    label: "사업·정책·계약",
    description: "사업 조건과 법무·고객 영향 범위를 사전에 조율하는 회의",
    organizerRole: "사업기획",
    participantRoles: ["마케팅", "법무·감사", "고객지원"],
  },
  {
    id: "public",
    label: "행정·교육·행사",
    description: "학사·행정·홍보·안전 담당자가 운영 기준을 맞추는 회의",
    organizerRole: "정책·행정",
    participantRoles: ["교수·교사", "홍보·브랜드", "안전·시설"],
  },
  {
    id: "field",
    label: "연구·의료·현장",
    description: "연구·임상·품질·운영 간 절차와 제약 조건을 조율하는 회의",
    organizerRole: "운영",
    participantRoles: ["연구", "임상·의료", "물류·품질"],
  },
  {
    id: "product",
    label: "서비스·제품",
    description: "기획·디자인·개발·QA가 출시 기준과 우선순위를 정하는 회의",
    organizerRole: "서비스 기획",
    participantRoles: ["디자인", "개발", "QA"],
  },
] as const;
