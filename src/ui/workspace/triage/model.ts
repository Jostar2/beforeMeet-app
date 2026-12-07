// 분류함·갈린 지점 카드의 순수 함수: 진행 수, 비교 실행 상태(불러오는 중·실패), 근거 인용 나누기.
// 화면이 갈림을 판정하지 않는다. 서버가 준 divergences·citations·runs·refIndex만 쓴다.
import { refKey } from "@/domain/ids";
import type { Divergence, Ref } from "@/domain/types";
import type { AiRunView, MeetingView, RefView } from "@/domain/view-types";
import { latestRun } from "../../format";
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

/** 진행 한 줄: "갈린 지점 3개 중 1개 분류함". 모두 처리했으면 "갈린 지점 3개 모두 분류함". */
export function progressText(p: TriageProgress): string {
  return p.left === 0 ? `갈린 지점 ${p.total}개 모두 분류함` : `갈린 지점 ${p.total}개 중 ${p.classified}개 분류함`;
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
