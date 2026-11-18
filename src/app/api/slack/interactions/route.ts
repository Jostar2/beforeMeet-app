// POST /api/slack/interactions: Slack Block Kit 액션·모달 제출 처리.
// 흐름:
//   open_response_modal(block_actions) → slackUserId 매핑 확인
//     → 없으면 identityModal(신원 선택) → views.open
//     → 있으면 첫 안건 responseModal → views.open
//   select_identity(view_submission) → slackUserId 저장 → 첫 안건 responseModal → views.update
//   submit_response(view_submission) → save+submit → 다음 안건이면 views.update, 없으면 close
// 명세: 재설계/설계/아키텍처.md 5.2
import { identityModal, responseModal } from "@/domain/slack-blocks";
import { get, list, update } from "@/server/repo";
import { getSlackSettings, openView, updateView, verifySlackSignature } from "@/server/slack";
import { getRuntime } from "@/server/runtime";
import { dispatch, parseCommand } from "@/server/commands/dispatch";
import type { Actor } from "@/server/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Slack은 HTTP 200 + 빈 body를 받으면 성공으로 처리한다.
function ok(): Response {
  return new Response(null, { status: 200 });
}

function errorModal(text: string, blockId = "participant"): Response {
  return Response.json({
    response_action: "errors",
    errors: { [blockId]: text },
  });
}

export async function POST(request: Request): Promise<Response> {
  const ctx = getRuntime();
  const settings = getSlackSettings(ctx.db);

  // 서명 검증: Signing Secret이 없으면 로컬 개발 환경에서만 허용
  if (settings.signingSecret) {
    const timestamp = request.headers.get("x-slack-request-timestamp") ?? "";
    const signature = request.headers.get("x-slack-signature") ?? "";
    const rawBody = await request.text();
    const valid = verifySlackSignature({
      signingSecret: settings.signingSecret,
      timestamp,
      signature,
      body: rawBody,
      nowSeconds: Math.floor(Date.now() / 1000),
    });
    if (!valid) return new Response("Unauthorized", { status: 401 });
    // 검증 후 body를 다시 파싱
    return handlePayload(ctx, settings, rawBody);
  }

  // Signing Secret 없음: URLSearchParams로 직접 읽기
  const formData = await request.formData();
  const rawPayload = formData.get("payload");
  if (typeof rawPayload !== "string") return ok();
  return handlePayload(ctx, settings, `payload=${encodeURIComponent(rawPayload)}`);
}

async function handlePayload(
  ctx: ReturnType<typeof getRuntime>,
  settings: ReturnType<typeof getSlackSettings>,
  rawBody: string,
): Promise<Response> {
  let payloadStr: string;
  try {
    const params = new URLSearchParams(rawBody);
    payloadStr = params.get("payload") ?? "";
  } catch {
    return ok();
  }
  if (!payloadStr) return ok();

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(payloadStr) as Record<string, unknown>;
  } catch {
    return ok();
  }

  const type = payload.type;

  // ── block_actions: 버튼 클릭 ────────────────────────────────
  if (type === "block_actions") {
    const actions = Array.isArray(payload.actions) ? payload.actions : [];
    const action = actions[0] as Record<string, unknown> | undefined;
    if (!action) return ok();

    const actionId = action.action_id as string | undefined;
    if (actionId !== "open_response_modal") return ok();

    const triggerId = payload.trigger_id as string | undefined;
    if (!triggerId) return ok();

    const slackUserId = (payload.user as Record<string, unknown> | undefined)?.id as string | undefined;
    if (!slackUserId) return ok();

    const meetingId = action.value as string | undefined;
    if (!meetingId) return ok();

    const meeting = get(ctx.db, "meetings", { id: meetingId });
    if (!meeting) return ok();

    const participants = list(ctx.db, "participants", { meetingId, removedAt: null });

    // slackUserId가 이미 매핑된 참석자를 찾는다
    const matched = participants.find((p) => p.slackUserId === slackUserId);

    if (!matched) {
      // 신원 선택 모달
      const modal = identityModal({
        meetingId,
        participants: participants.map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel })),
      });
      await openView(settings, triggerId, modal);
      return ok();
    }

    // 이미 매핑됨 → 첫 미제출 안건. 중간에 닫아도 제출한 안건을 다시 편집하지 않는다.
    const agendas = list(ctx.db, "agenda", { meetingId }, "position");
    const first = agendas.find((a) => get(ctx.db, "responses", { agendaId: a.id, participantId: matched.id })?.state !== "submitted");
    if (!first) return ok();
    const existing = get(ctx.db, "responses", { agendaId: first.id, participantId: matched.id });
    const appUrl = process.env.BM_URL ?? "";
    const modal = responseModal({
      meetingId,
      agendaId: first.id,
      question: first.question,
      index: agendas.indexOf(first) + 1,
      total: agendas.length,
      thought: existing?.thought ?? "",
      blocker: existing?.blocker ?? "",
      responseRevision: existing?.revision ?? null,
      webUrl: `${appUrl}/m/${matched.id}`,
    });
    await openView(settings, triggerId, modal);
    return ok();
  }

  // ── view_submission: 모달 제출 ──────────────────────────────
  if (type === "view_submission") {
    const view = payload.view as Record<string, unknown> | undefined;
    if (!view) return ok();

    const callbackId = view.callback_id as string | undefined;
    const viewId = view.id as string | undefined;

    // ── 신원 선택 제출 ──────────────────────────────────────────
    if (callbackId === "select_identity") {
      const slackUserId = (payload.user as Record<string, unknown> | undefined)?.id as string | undefined;
      if (!slackUserId || !viewId) return ok();

      const meta = safeJsonParse(view.private_metadata as string | undefined);
      const meetingId = typeof meta?.meetingId === "string" ? meta.meetingId : null;
      if (!meetingId) return ok();

      const stateValues = (view.state as Record<string, unknown> | undefined)?.values as Record<string, unknown> | undefined;
      const elementVal = (stateValues?.participant as Record<string, unknown> | undefined)?.value as Record<string, unknown> | undefined;
      const selectedOption = elementVal?.selected_option as Record<string, unknown> | undefined;
      const participantId = typeof selectedOption?.value === "string" ? selectedOption.value : undefined;
      if (!participantId) return errorModal("참석자를 선택해 주세요.");

      const participant = get(ctx.db, "participants", { id: participantId });
      if (!participant || participant.meetingId !== meetingId) return errorModal("참석자를 찾을 수 없습니다.");

      // slackUserId 저장 (이미 다른 사람이 쓰고 있으면 거부)
      const conflict = list(ctx.db, "participants", { meetingId, removedAt: null }).find(
        (p) => p.slackUserId === slackUserId && p.id !== participantId,
      );
      if (conflict) return errorModal(`이 Slack 계정은 이미 ${conflict.name}으로 연결되어 있습니다.`);

      update(ctx.db, "participants", { id: participantId }, { slackUserId });

      // 첫 안건 답변 모달로 전환
      const agendas = list(ctx.db, "agenda", { meetingId }, "position");
      const first = agendas.find((a) => get(ctx.db, "responses", { agendaId: a.id, participantId })?.state !== "submitted");
      if (!first) return ok();
      const existing = get(ctx.db, "responses", { agendaId: first.id, participantId });
      const appUrl = process.env.BM_URL ?? "";
      const nextModal = responseModal({
        meetingId,
        agendaId: first.id,
        question: first.question,
        index: agendas.indexOf(first) + 1,
        total: agendas.length,
        thought: existing?.thought ?? "",
        blocker: existing?.blocker ?? "",
        responseRevision: existing?.revision ?? null,
        webUrl: `${appUrl}/m/${participantId}`,
      });
      await updateView(settings, viewId, nextModal);
      return ok();
    }

    // ── 답변 제출 ───────────────────────────────────────────────
    if (callbackId === "submit_response") {
      const slackUserId = (payload.user as Record<string, unknown> | undefined)?.id as string | undefined;
      if (!slackUserId || !viewId) return ok();

      const meta = safeJsonParse(view.private_metadata as string | undefined);
      const meetingId = typeof meta?.meetingId === "string" ? meta.meetingId : null;
      const agendaId = typeof meta?.agendaId === "string" ? meta.agendaId : null;
      if (!meetingId || !agendaId) return ok();
      const expectedRevision = meta?.expectedRevision;
      if (expectedRevision !== null && !(typeof expectedRevision === "number" && Number.isInteger(expectedRevision) && expectedRevision > 0)) {
        return errorModal("답변 화면을 다시 열고 내용을 확인해 주세요.", "thought");
      }

      const participant = list(ctx.db, "participants", { meetingId, removedAt: null }).find(
        (p) => p.slackUserId === slackUserId,
      );
      if (!participant) return ok();

      const stateValues = (view.state as Record<string, unknown> | undefined)?.values as Record<string, unknown> | undefined;
      const thought = extractText(stateValues, "thought");
      const blocker = extractText(stateValues, "blocker");

      const actor: Actor = {
        participantId: participant.id,
        meetingId: participant.meetingId,
        isOrganizer: participant.isOrganizer,
      };

      try {
        // 모달에서 확인한 판을 기준으로 저장한다. 다른 탭에서 고친 내용을 덮어쓰지 않는다.
        const saved = dispatch(ctx, actor, parseCommand({
          type: "save-response",
          agendaId,
          thought,
          blocker: blocker || null,
          expectedRevision,
        })).result as { revision: number };
        // 이 모달에 보인 답변만 공유한다. 웹에서 만든 압축문은 확인하지 않았으므로 제외한다.
        dispatch(ctx, actor, { type: "submit-response", agendaId, expectedRevision: saved.revision, expectedSummaryRevision: null });
        const agendas = list(ctx.db, "agenda", { meetingId }, "position");
        const next = agendas.find((a) => get(ctx.db, "responses", { agendaId: a.id, participantId: participant.id })?.state !== "submitted");
        if (!next) {
          // 모달 닫기: Slack은 빈 200으로 닫는다
          return ok();
        }

        // view_submission의 응답으로 다음 화면을 바꾼다(별도 Slack API 호출은 필요 없다).
        const nextExisting = get(ctx.db, "responses", { agendaId: next.id, participantId: participant.id });
        const appUrl = process.env.BM_URL ?? "";
        const nextModal = responseModal({
          meetingId,
          agendaId: next.id,
          question: next.question,
          index: agendas.indexOf(next) + 1,
          total: agendas.length,
          thought: nextExisting?.thought ?? "",
          blocker: nextExisting?.blocker ?? "",
          responseRevision: nextExisting?.revision ?? null,
          webUrl: `${appUrl}/m/${participant.id}`,
        });
        return Response.json({ response_action: "update", view: nextModal });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "오류가 났습니다.";
        return errorModal(msg, "thought");
      }
    }

    return ok();
  }

  return ok();
}

function safeJsonParse(s: string | undefined): Record<string, unknown> | null {
  if (!s) return null;
  try { return JSON.parse(s) as Record<string, unknown>; } catch { return null; }
}

function extractText(
  stateValues: Record<string, unknown> | undefined,
  blockId: string,
): string {
  if (!stateValues) return "";
  const block = stateValues[blockId] as Record<string, unknown> | undefined;
  const element = block?.value as Record<string, unknown> | undefined;
  return typeof element?.value === "string" ? element.value : "";
}
