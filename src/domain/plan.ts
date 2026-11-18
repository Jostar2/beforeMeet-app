// 요금제(가설 값)와 처리량 계산. 값은 이 파일 한 곳에만 둔다. 명세: docs/spec/product.md "요금제", architecture.md "제한"
// 순수 로직. 서버(src/server/usage.ts)와 화면이 같이 쓴다.

export type PlanId = "free" | "team";
/** text: UTF-8 텍스트(txt, md, 코드 등), docx, pdf: 텍스트 PDF, chat-json: AI 대화 내보내기 JSON → 대화 텍스트 */
export type UploadFormat = "text" | "docx" | "pdf" | "chat-json";

const MiB = 1024 * 1024;

export interface Plan {
  id: PlanId;
  label: string;
  priceKRW: number;
  includedParticipants: number;
  /** null이면 기본 인원을 넘길 수 없다(free). */
  extraParticipantKRW: number | null;
  monthlyChars: number;
  /** null이면 월 한도를 넘길 수 없다(free). */
  overagePer10kCharsKRW: number | null;
  perMeetingChars: number;
  /** 원본 파일 하나의 최대 크기(DOCX·PDF는 바이너리, 텍스트는 원래 바이트). */
  fileMaxBytes: number;
  formats: readonly UploadFormat[];
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: "free", label: "무료", priceKRW: 0, includedParticipants: 3, extraParticipantKRW: null,
    monthlyChars: 100_000, overagePer10kCharsKRW: null, perMeetingChars: 50_000, fileMaxBytes: 5 * MiB, formats: ["text"],
  },
  team: {
    id: "team", label: "팀", priceKRW: 39_000, includedParticipants: 5, extraParticipantKRW: 5_000,
    monthlyChars: 1_000_000, overagePer10kCharsKRW: 300, perMeetingChars: 500_000, fileMaxBytes: 20 * MiB,
    formats: ["text", "docx", "pdf", "chat-json"],
  },
};

export const DEFAULT_PLAN: PlanId = "team";
export const PLAN_IDS = ["free", "team"] as const satisfies readonly PlanId[];

/** 폴더·ZIP 올리기 한 번의 한도(요금제 공통). */
export const UPLOAD_LIMITS = { zipMaxBytes: 200 * MiB, filesPerUpload: 2_000 } as const;

export const isPlanId = (v: unknown): v is PlanId => v === "free" || v === "team";

/** 모델별 처리량 가중치. 고단가 모델(Opus)은 기본 모델(Sonnet)의 2배로 환산한다. */
export const MODEL_USAGE_WEIGHTS: Record<string, number> = {
  "claude-sonnet-5-5": 1.0,
  "claude-opus-5-5": 2.0,
};

export function modelUsageWeight(model: string): number {
  const explicit = MODEL_USAGE_WEIGHTS[model];
  if (explicit !== undefined) return explicit;
  return model.toLowerCase().includes("opus") ? 2.0 : 1.0;
}

export function weightedChars(rawChars: number, model: string): number {
  return Math.ceil(Math.max(0, rawChars) * modelUsageWeight(model));
}

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const chars = (n: number) => `${n.toLocaleString("ko-KR")}자`;
export const formatChars = chars;
export const formatKRW = won;

/** 월 처리량의 초과 요금(원). team만. 10,000자 단위 올림. */
export function overageKRW(plan: Plan, monthChars: number): number {
  if (plan.overagePer10kCharsKRW === null) return 0;
  const over = monthChars - plan.monthlyChars;
  return over > 0 ? Math.ceil(over / 10_000) * plan.overagePer10kCharsKRW : 0;
}

/** 기본 인원을 넘은 참석자 수와 추가 요금(원). */
export function extraParticipants(plan: Plan, count: number): { extra: number; feeKRW: number } {
  const extra = Math.max(0, count - plan.includedParticipants);
  return { extra, feeKRW: extra * (plan.extraParticipantKRW ?? 0) };
}

/** 참석자 수가 요금제에서 허용되는지. 안 되면 사용자 문장. */
export function participantLimitMessage(plan: Plan, count: number): string | null {
  if (plan.extraParticipantKRW !== null || count <= plan.includedParticipants) return null;
  return `${plan.label} 요금제는 회의당 참석자 ${plan.includedParticipants}명(여는 사람 포함)까지입니다. 지금 ${count}명이 됩니다. 참석자를 줄이거나 팀 요금제로 바꾸세요.`;
}

export interface UsageNumbers {
  /** 이번 실행의 처리량(AI에 보낼 입력 글자 수) */
  runChars: number;
  /** 이 회의에서 이미 쓴 처리량(대기·실행 중 포함) */
  meetingChars: number;
  /** 이번 달(서버 전체) 이미 쓴 처리량 */
  monthChars: number;
}

export interface UsageEstimate extends UsageNumbers {
  plan: PlanId;
  perMeetingChars: number;
  monthlyChars: number;
  /** 이번 실행 뒤 남는 월 처리량. 넘으면 0. */
  monthRemainingAfter: number;
  /** 이번 실행으로 새로 생기는 초과 요금(원). team만, 청구하지 않고 보여 주기만 한다. */
  overageKRW: number;
  /** 이번 실행 뒤 이번 달 누적 초과 요금(원). */
  monthOverageKRWAfter: number;
  /** 막히면 오류 코드와 문장. 실행 명령도 같은 문장으로 거부한다. */
  blocked: { code: "invalid" | "rate_limited"; message: string } | null;
}

/**
 * 처리량 판정. 회의당 한도는 두 요금제 모두 넘을 수 없다(invalid). 월 한도는 free만 넘을 수 없다(rate_limited).
 * removeHint는 "다음 작업물을 빼세요: …" 같은 뒷문장(없으면 null).
 */
export function judgeUsage(plan: Plan, n: UsageNumbers, removeHint: (overBy: number) => string | null = () => null): UsageEstimate {
  const after = n.monthChars + n.runChars;
  let blocked: UsageEstimate["blocked"] = null;
  const meetingOver = n.meetingChars + n.runChars - plan.perMeetingChars;
  if (meetingOver > 0) {
    const hint = removeHint(meetingOver);
    blocked = {
      code: "invalid",
      message: `이 회의의 AI 처리량 한도(${chars(plan.perMeetingChars)})를 넘습니다. 이미 ${chars(n.meetingChars)}, 이번 실행 ${chars(n.runChars)}입니다. ${hint ?? `입력을 ${chars(meetingOver)} 이상 줄이세요.`}`,
    };
  } else if (plan.overagePer10kCharsKRW === null && after > plan.monthlyChars) {
    const over = after - plan.monthlyChars;
    const hint = removeHint(over);
    blocked = {
      code: "rate_limited",
      message: `${plan.label} 요금제의 이번 달 AI 처리량(${chars(plan.monthlyChars)})을 넘습니다. 남은 처리량 ${chars(Math.max(0, plan.monthlyChars - n.monthChars))}, 이번 실행 ${chars(n.runChars)}입니다. ${hint ?? `입력을 ${chars(over)} 이상 줄이거나 다음 달에 다시 시도하세요.`}`,
    };
  }
  const before = overageKRW(plan, n.monthChars);
  const afterKRW = overageKRW(plan, after);
  return {
    ...n, plan: plan.id, perMeetingChars: plan.perMeetingChars, monthlyChars: plan.monthlyChars,
    monthRemainingAfter: Math.max(0, plan.monthlyChars - after), overageKRW: afterKRW - before, monthOverageKRWAfter: afterKRW, blocked,
  };
}

/** 달력 월(Asia/Seoul) 경계. [start, end) ISO UTC. */
export function monthRange(nowIso: string): { start: string; end: string; label: string } {
  const KST = 9 * 60 * 60 * 1000;
  const k = new Date(Date.parse(nowIso) + KST);
  const y = k.getUTCFullYear();
  const m = k.getUTCMonth();
  const start = new Date(Date.UTC(y, m, 1) - KST).toISOString();
  const end = new Date(Date.UTC(y, m + 1, 1) - KST).toISOString();
  return { start, end, label: `${y}-${String(m + 1).padStart(2, "0")}` };
}
