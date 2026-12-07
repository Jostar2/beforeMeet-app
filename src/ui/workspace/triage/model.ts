// 분류함·갈린 지점 카드의 순수 함수: 진행 수, 비교 실행 상태(불러오는 중·실패), 근거 인용 나누기.
// 화면이 갈림을 판정하지 않는다. 서버가 준 divergences·citations·runs·refIndex만 쓴다.
import { refKey } from "@/domain/ids";
import type { Divergence, Ref } from "@/domain/types";
import type { AiRunView, MeetingView, RefView } from "@/domain/view-types";
import { latestRun } from "../../format";
import { DIVERGENCE_STATUS_LABEL, ROUTE_LABEL, TRIAGE_TEXT } from "../../labels";
import { splitLabel } from "../cases/model";

const CLASSIFIED = new Set<Divergence["status"]>(["accepted", "declined", "merged"]);

export interface TriageProgress {
  /** 분류함에 들어온 갈린 지점 전부(후보·보류·처리됨) */
  total: number;
  /** 사람이 처리한 것(수락·기각·병합) */
  classified: number;
  /** 아직 분류하지 않은 후보(보류 포함) */
  left: number;
  snoozed: number;
}

export function triageProgress(divergences: readonly Pick<Divergence, "status">[]): TriageProgress {
  const classified = divergences.filter((d) => CLASSIFIED.has(d.status)).length;
  const snoozed = divergences.filter((d) => d.status === "snoozed").length;
  return { total: divergences.length, classified, left: divergences.length - classified, snoozed };
}

/**
 * 탭 머리 큰 문장: "후보 3개 중 1개 분류함", 모두 처리했으면 "모두 분류했습니다", 갈린 지점이 하나도 없으면 "갈린 지점 후보가 없습니다".
 * 진행을 지어내지 않는다: 갈린 지점이 0개면(신호만 있거나 직접 추가를 연 때) 진행 수도 "모두 분류"도 쓰지 않는다.
 */
export function progressText(p: TriageProgress): string {
  if (p.total === 0) return TRIAGE_TEXT.leadNone;
  return p.left === 0 ? TRIAGE_TEXT.leadAllDone : TRIAGE_TEXT.leadProgress(p.total, p.classified);
}

/** 모두 분류함: 갈린 지점이 1개 이상이고 남은 후보(보류 포함)가 없다. */
export const allClassified = (p: TriageProgress): boolean => p.total > 0 && p.left === 0;

/**
 * 다 분류한 화면의 한 줄 요약(서버 값으로 센 수): 수락한 것은 경로별("회의에서 정함 1 · 정보 공유 2"), 이어서 기각·병합 수.
 * 0인 값은 쓰지 않는다. 경로 순서는 회의에서 정함 → 목적 먼저 정함 → 정보 공유(회의에서 할 일이 앞).
 */
export function doneSummary(done: readonly Pick<Divergence, "status" | "route">[]): string {
  const count = (pred: (d: Pick<Divergence, "status" | "route">) => boolean) => done.filter(pred).length;
  const routes: Divergence["route"][] = ["decide", "clarify-goal", "inform"];
  const parts = [
    ...routes.map((r) => [ROUTE_LABEL[r], count((d) => d.status === "accepted" && d.route === r)] as const),
    [DIVERGENCE_STATUS_LABEL.declined, count((d) => d.status === "declined")] as const,
    [DIVERGENCE_STATUS_LABEL.merged, count((d) => d.status === "merged")] as const,
  ];
  return parts.filter(([, n]) => n > 0).map(([label, n]) => `${label} ${n}`).join(" · ");
}

/**
 * 분류함의 처리 결과 문장(수락·기각 등)을 둘 때 기억하는 회의 단계. 체험이면 안내 단계(n/5), 아니면 서버의 회의 단계.
 * 단계가 달라지면 그 결과 문장은 그리지 않는다(ui-rules 11절 성공 알림 규칙).
 */
export function noticeStage(view: Pick<MeetingView, "readiness">, demoStep: number | null): string {
  return demoStep !== null ? `demo:${demoStep}` : `phase:${view.readiness.phase}`;
}

export type BriefNext = "publish" | "republish" | "current";

/**
 * 모두 분류한 뒤 브리프 쪽 다음 행동. 게시본이 없으면 게시, 게시 뒤 분류가 바뀌었으면 다시 게시, 그대로면 할 일이 없다(current).
 * 서버가 준 brief 상태만 본다(끝난 단계를 다음 행동으로 안내하지 않는다).
 */
export function briefNextOf(view: Pick<MeetingView, "brief">): BriefNext {
  if (!view.brief.published) return "publish";
  return view.brief.draftDiffersFromPublished ? "republish" : "current";
}

export interface CompareRunState {
  /** 대기·실행 중인 갈린 지점 찾기(안건·회의 목적별 최신) */
  active: AiRunView[];
  /** 최신 실행이 실패했고 그 대상의 갈린 지점이 하나도 없는 것(분류할 것이 그 실패로 비었다) */
  failed: AiRunView[];
  /** 갈린 지점 찾기를 끝까지 돌린 적이 있는지(찾았는데 0개인 빈 상태를 가른다) */
  compared: boolean;
}

/** 분류함 위에 보일 갈린 지점 찾기 상태. 대상(안건, 회의 목적=null)마다 가장 최근 실행만 본다. */
export function compareRunState(view: Pick<MeetingView, "runs" | "divergences">): CompareRunState {
  const targets = [...new Set(view.runs.filter((r) => r.stage === "compare").map((r) => r.targetId))];
  const latest = targets.map((t) => latestRun(view.runs, "compare", t)).filter((r): r is AiRunView => !!r);
  return {
    active: latest.filter((r) => r.status === "queued" || r.status === "running"),
    failed: latest.filter((r) => r.status === "failed" && !view.divergences.some((d) => d.agendaId === r.targetId)),
    compared: view.runs.some((r) => r.stage === "compare" && r.status === "succeeded"),
  };
}

/** 갈림 표시(코랄 + 글자). 수락이면 "갈림", 후보·보류면 "갈림 후보". 기각·병합은 갈림이 아니라 표시하지 않는다. */
export const splitMarkOf = (d: Pick<Divergence, "status">): string | null =>
  d.status === "declined" || d.status === "merged" ? null : splitLabel(d);

/** 인용 하나의 출처 종류(인용 카드 윗줄). 카드는 "입장 카드", 사례 답은 "공개된 답". */
export function quoteSource(kind: RefView["kind"]): string {
  if (kind === "answer") return "공개된 답";
  if (kind === "paraphrase") return "바꿔 말하기";
  return "입장 카드";
}

export interface QuoteItem {
  key: string;
  ref: Ref;
  view: RefView;
}

export interface QuoteSplit {
  /** 펼치지 않아도 보이는 인용(앞에서부터 limit개) */
  shown: QuoteItem[];
  /** 접힌 나머지 */
  hidden: QuoteItem[];
  /** 뷰에 없거나 철회돼 볼 수 없는 인용 수("근거를 볼 수 없음") */
  unavailable: number;
}

/**
 * 갈린 지점의 근거 인용을 서버 순서 그대로 나눈다. 볼 수 있는 인용만 카드로 그리고, 뷰에 없거나 철회된 것은 수만 센다.
 * 인용이 0개(직접 추가 등)면 모두 빈 배열이다(인용 자리를 그리지 않는다).
 */
export function splitQuotes(view: Pick<MeetingView, "refIndex">, citations: readonly Ref[], limit = 3): QuoteSplit {
  const visible: QuoteItem[] = [];
  let unavailable = 0;
  for (const ref of citations) {
    const rv = view.refIndex[refKey(ref)];
    if (!rv || rv.withdrawn) { unavailable += 1; continue; }
    visible.push({ key: `${ref.type}:${ref.id}`, ref, view: rv });
  }
  return { shown: visible.slice(0, limit), hidden: visible.slice(limit), unavailable };
}
