// 수집 창 알림 발송. 담당: 알림. 명세: 재설계/설계/아키텍처.md 5.1·5.2.
// 이 파일이 "정해 둔 일정이 실제로 나가게" 하는 부분이다. 없으면 수집 창은 표시만 되고 아무 알림도 가지 않는다.
//
// 실행 방식: 상시 스케줄러가 아니라 **부를 때 지연 실행**이다(v0가 로컬 프로세스라 상시 실행을 보장할 수 없다).
// 여는 사람이 회의를 열거나 /api/notify를 부르면 그 시점에 밀린 알림을 따라잡아 보낸다.
// 보낸 기록은 meetings.collectNotifiedAt·reminderNotifiedAt에 남겨 두 번 보내지 않는다.
import type { Ctx } from "./context";
import type { Db } from "./db";
import { list, update, get } from "./repo";
import { getSlackSettings, sendWebhook } from "./slack";
import { collectNotice, reminderNotice } from "@/domain/slack-blocks";
import { alignMode } from "@/domain/align-mode";
import { isDemoMeeting } from "./demo/marker";

/** 리마인더를 보내는 시점: 마감 몇 시간 전. */
export const REMINDER_LEAD_MS = 12 * 60 * 60 * 1000;

export type DueKind = "collect" | "reminder";

export interface DueNotification {
  kind: DueKind;
  meetingId: string;
  title: string;
  scheduledAt: string | null;
  closesAt: string | null;
  /** 그 회의에서 아직 답변을 내지 않은 참석자 수. 알림 문구에 쓴다. */
  pendingCount: number;
  /** 그 회의의 정렬 가능 여부(참여율 기준). 지금 정렬할 수 있으면 collect 알림을 보내지 않는다. */
  canAlign: boolean;
}

/**
 * 지금 보내야 할 알림을 고른다(보내지 않고 목록만). 순수에 가깝다 — DB를 읽기만 한다.
 * - collect: 수집이 열렸고(now >= collectionOpensAt) 아직 안 보냈으면
 * - reminder: 마감 12시간 전 ≤ now < 마감, 아직 안 보냈으면
 * 둘 다 alignState가 "collecting"(또는 manual)일 때만. 이미 마감·정렬된 회의는 보내지 않는다.
 */
export function findDueNotifications(db: Db, now: string): DueNotification[] {
  const nowMs = Date.parse(now);
  const meetings = list(db, "meetings", {});
  const due: DueNotification[] = [];

  for (const m of meetings) {
    // 체험 회의에는 외부 알림을 보내지 않는다.
    if (isDemoMeeting(db, m.id)) continue;
    const state = m.alignState ?? "manual";
    if (state !== "collecting" && state !== "manual") continue;
    if (!m.collectionOpensAt) continue; // 수집 창이 없으면 알림 대상이 아니다

    const participants = list(db, "participants", { meetingId: m.id, removedAt: null });
    if (participants.length === 0) continue;

    // 이미 제출한 참석자와 미제출자를 가른다. 알림 문구와 참여율 판정 둘 다에 쓴다.
    const agenda = list(db, "agenda", { meetingId: m.id });
    const submittedIds = new Set(
      list(db, "responses", { meetingId: m.id, state: "submitted" }).map((r) => r.participantId),
    );
    const pendingCount = participants.filter((p) => !submittedIds.has(p.id)).length;

    // 모든 안건이 정렬 가능할 만큼 모였으면 "답변해 달라"고 재촉하지 않는다.
    const canAlign = agenda.length > 0 && agenda.every((a) => {
      const submitterCount = list(db, "responses", { agendaId: a.id, state: "submitted" })
        .filter((r) => participants.some((p) => p.id === r.participantId)).length;
      return alignMode({ participantCount: participants.length, submitterCount }).canRun;
    });

    const opensMs = m.collectionOpensAt ? Date.parse(m.collectionOpensAt) : NaN;
    const closesMs = m.collectionClosesAt ? Date.parse(m.collectionClosesAt) : NaN;

    if (Number.isFinite(opensMs) && nowMs >= opensMs && !m.collectNotifiedAt && !m.reminderNotifiedAt) {
      due.push({
        kind: "collect", meetingId: m.id, title: m.title, scheduledAt: m.scheduledAt,
        closesAt: m.collectionClosesAt ?? null, pendingCount, canAlign,
      });
      continue; // 첫 알림을 보낼 때는 리마인더를 겹쳐 보내지 않는다
    }

    if (
      Number.isFinite(closesMs) &&
      nowMs >= closesMs - REMINDER_LEAD_MS &&
      nowMs < closesMs &&
      !m.reminderNotifiedAt
    ) {
      due.push({
        kind: "reminder", meetingId: m.id, title: m.title, scheduledAt: m.scheduledAt,
        closesAt: m.collectionClosesAt ?? null, pendingCount, canAlign,
      });
    }
  }
  return due;
}

export interface NotifyResult {
  sent: number;
  skipped: number;
  /** 사용자에게 보일 실패 사유(있으면). 비밀값은 넣지 않는다. */
  error: string | null;
  details: { meetingId: string; kind: DueKind; ok: boolean }[];
}

/**
 * due 알림을 실제로 보낸다. fetch는 테스트가 주입한다.
 * Webhook이 없으면 아무것도 보내지 않고 skipped로 센다(설정 전이지 오류가 아니다).
 */
export async function sendDueNotifications(
  ctx: Ctx,
  fetchImpl: typeof fetch = fetch,
): Promise<NotifyResult> {
  const now = ctx.now();
  const due = findDueNotifications(ctx.db, now);
  if (due.length === 0) return { sent: 0, skipped: 0, error: null, details: [] };

  const settings = getSlackSettings(ctx.db);
  if (!settings.webhookUrl) {
    return { sent: 0, skipped: due.length, error: null, details: [] };
  }

  const details: NotifyResult["details"] = [];
  let sent = 0;
  let firstError: string | null = null;

  for (const n of due) {
    // 이미 정렬할 만큼 모였으면 재촉 알림을 보내지 않고, 보낸 것으로 기록해 계속 반복되지 않게 한다.
    if (n.canAlign && n.kind === "collect") {
      update(ctx.db, "meetings", { id: n.meetingId }, { collectNotifiedAt: now });
      details.push({ meetingId: n.meetingId, kind: n.kind, ok: true });
      sent++;
      continue;
    }

    const message = n.kind === "collect"
      ? collectNotice({
          meetingId: n.meetingId, title: n.title, scheduledAt: n.scheduledAt,
          pendingCount: Math.max(1, n.pendingCount), closesAt: n.closesAt,
          appUrl: "", linkUrl: "/",
        })
      : reminderNotice({
          title: n.title, pendingCount: Math.max(1, n.pendingCount), closesAt: n.closesAt, meetingId: n.meetingId,
        });

    const result = await sendWebhook(settings, message, fetchImpl);
    details.push({ meetingId: n.meetingId, kind: n.kind, ok: result.ok });

    if (result.ok) {
      sent++;
      // 성공한 것만 기록한다. 실패하면 다음 호출에서 다시 시도한다.
      update(
        ctx.db,
        "meetings",
        { id: n.meetingId },
        n.kind === "collect" ? { collectNotifiedAt: now } : { reminderNotifiedAt: now },
      );
    } else if (!firstError) {
      firstError = result.error;
    }
  }

  return { sent, skipped: due.length - sent, error: firstError, details };
}

/** 여는 사람이 "지금 보내기"를 눌렀을 때 쓰는 강제 발송. 기록 시각을 무시하고 한 번 보낸다. */
export async function sendNow(
  ctx: Ctx,
  meetingId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; error: string | null }> {
  const meeting = get(ctx.db, "meetings", { id: meetingId });
  if (!meeting) return { ok: false, error: "회의를 찾지 못했습니다." };
  if (isDemoMeeting(ctx.db, meetingId)) return { ok: false, error: "체험 회의에는 알림을 보내지 않습니다." };

  const settings = getSlackSettings(ctx.db);
  if (!settings.webhookUrl) return { ok: false, error: "Slack Webhook이 설정되지 않았습니다." };

  const participants = list(ctx.db, "participants", { meetingId, removedAt: null });
  const submitted = new Set(list(ctx.db, "responses", { meetingId, state: "submitted" }).map((r) => r.participantId));
  const pendingCount = participants.filter((p) => !submitted.has(p.id)).length;

  const message = collectNotice({
    meetingId, title: meeting.title, scheduledAt: meeting.scheduledAt,
    pendingCount: Math.max(1, pendingCount), closesAt: meeting.collectionClosesAt ?? null,
    appUrl: "", linkUrl: "/",
  });
  const result = await sendWebhook(settings, message, fetchImpl);
  if (result.ok) update(ctx.db, "meetings", { id: meetingId }, { collectNotifiedAt: ctx.now() });
  return result;
}
