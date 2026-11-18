// 처리량(AI에 보낸 입력 글자 수) 집계. 회의별·달력 월별(서버 전체, v0은 작업공간 하나). 명세: docs/spec/architecture.md "제한"
import type { Db } from "./db";
import type { Id } from "@/domain/types";
import { extraParticipants, monthRange, overageKRW, weightedChars } from "@/domain/plan";
import type { PlanView } from "@/domain/view-types";
import { list } from "./repo";
import { getPlan } from "./settings";

const sumWeighted = (db: Db, table: "aiRuns" | "meetingDraftRuns", where: string, params: (string | number)[]): number => {
  const rows = db.prepare(`SELECT model, inputChars FROM ${table} WHERE ${where}`).all(...params) as { model: string; inputChars: number }[];
  return rows.reduce((acc, r) => acc + weightedChars(r.inputChars, r.model), 0);
};

/** 이 회의에서 쓴 처리량(모델 가중치 반영). 대기·실행 중인 실행은 예상값으로 들어 있다. */
export function meetingChars(db: Db, meetingId: Id): number {
  return sumWeighted(db, "aiRuns", `meetingId = ?`, [meetingId]);
}

/** 이번 달(Asia/Seoul 달력 월, 실행 시작 시각 기준) 서버 전체 처리량(모델 가중치 반영). */
export function monthChars(db: Db, nowIso: string): number {
  const { start, end } = monthRange(nowIso);
  const drafts = sumWeighted(db, "meetingDraftRuns", `startedAt >= ? AND startedAt < ?`, [start, end]);
  return sumWeighted(db, "aiRuns", `startedAt >= ? AND startedAt < ?`, [start, end]) + drafts;
}

/** 화면용 요금제·사용량. 숫자만 담는다(내용 없음). */
export function planView(db: Db, meetingId: Id | null, nowIso: string): PlanView {
  const plan = getPlan(db);
  const month = monthChars(db, nowIso);
  const count = meetingId ? list(db, "participants", { meetingId, removedAt: null }).length : 0;
  const extra = extraParticipants(plan, count);
  return {
    ...plan,
    formats: [...plan.formats],
    month: monthRange(nowIso).label,
    monthChars: month,
    monthRemaining: Math.max(0, plan.monthlyChars - month),
    monthOverageKRW: overageKRW(plan, month),
    meetingChars: meetingId ? meetingChars(db, meetingId) : 0,
    participants: count,
    extraParticipants: extra.extra,
    extraParticipantFeeKRW: extra.feeKRW,
  };
}
