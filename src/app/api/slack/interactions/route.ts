// POST /api/slack/interactions: Slack Block Kit 액션·모달 제출 처리.
// 흐름:
//   본문 64 KiB 상한(서명 검증 전에 거대 본문을 읽지 않는다) → 서명 검증
//   open_response_modal(block_actions) → slackUserId 매핑 확인
//     → 없으면 아직 연결되지 않은 참석자만 담아 identityModal(신원 선택) → views.open (BM_SLACK_SELF_BIND=0이면 안내 모달만)
//     → 있으면 첫 안건 responseModal → views.open
//   select_identity(view_submission) → 이미 다른 Slack 사용자에 연결된 참석자 거부 → slackUserId 저장
//     → 첫 안건 responseModal → views.update
//   submit_response(view_submission) → save+submit → 다음 안건이면 views.update, 없으면 close
// 웹 초안(thought·blocker)은 어느 모달에도 초기값으로 넣지 않는다. Slack 신원 선택은 본인 확인이 아니어서
// 남의 참석자를 고른 사람에게 그 사람의 비공개 초안이 보이면 안 된다(S-01). revision만 넘겨 덮어쓰기 충돌은 그대로 막는다.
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

function resolveWebHomeUrl(): string | null {
  const raw = process.env.BM_URL?.trim();
  if (!raw) return null;
  return `${raw.replace(/\/+$/, "")}/`;
}

/** Slack 상호작용 본문 상한. 실제 페이로드는 수 KiB다. 서명 검증 전에 이보다 큰 본문은 읽지 않는다. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * Slack에서 본인을 골라 연결하는 흐름(select_identity)을 켤지. 기본 켬.
 * 이 선택은 본인 확인이 아니다(같은 워크스페이스 사람이면 아직 연결되지 않은 참석자를 고를 수 있다).
 * 운영에서 이 위험을 받아들이지 않으면 BM_SLACK_SELF_BIND=0으로 끄고, 이미 연결된 참석자만 Slack으로 답한다.
 */
function selfBindEnabled(): boolean {
  return process.env.BM_SLACK_SELF_BIND?.trim() !== "0";
}

/** 상한을 넘으면 null. Content-Length를 먼저 보고, 없거나 거짓이어도 읽는 도중 상한을 넘으면 멈춘다. */
async function readBodyWithLimit(request: Request, limit: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

/** 연결되지 않은 Slack 사용자에게 보이는 안내 모달(제출 버튼 없음). 참석자 목록을 담지 않는다. */
function notLinkedModal(webUrl: string | null): Record<string, unknown> {
  const text = webUrl
    ? `이 Slack 계정은 이 회의의 참석자로 연결되어 있지 않습니다. 받은 참석 링크로 <${webUrl}|웹에서> 답변해 주세요.`
    : "이 Slack 계정은 이 회의의 참석자로 연결되어 있지 않습니다. 받은 참석 링크로 웹에서 답변해 주세요.";
  return {
    type: "modal",
    title: { type: "plain_text", text: "연결 필요" },
    close: { type: "plain_text", text: "닫기" },
    blocks: [{ type: "section", text: { type: "mrkdwn", text } }],
  };
}

export async function POST(request: Request): Promise<Response> {
  const ctx = getRuntime();
  const settings = getSlackSettings(ctx.db, ctx.secret);

  // Signing Secret이 설정되지 않은 경우 서명을 검증할 수 없으므로 즉시 401로 거부한다.
  if (!settings.signingSecret) {
    return new Response("Unauthorized", { status: 401 });
  }

  const timestamp = request.headers.get("x-slack-request-timestamp") ?? "";
  const signature = request.headers.get("x-slack-signature") ?? "";
  const rawBody = await readBodyWithLimit(request, MAX_BODY_BYTES);
  if (rawBody === null) return new Response("Payload Too Large", { status: 413 });
  const valid = verifySlackSignature({
    signingSecret: settings.signingSecret,
    timestamp,
    signature,
    body: rawBody,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  if (!valid) return new Response("Unauthorized", { status: 401 });

  return handlePayload(ctx, settings, rawBody);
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
  const webUrl = resolveWebHomeUrl();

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
      if (!selfBindEnabled()) {
        await openView(settings, triggerId, notLinkedModal(webUrl));
        return ok();
      }
      // 아직 어떤 Slack 계정에도 연결되지 않은 참석자만 선택 목록에 노출한다.
      const unclaimed = participants.filter((p) => !p.slackUserId);
      if (unclaimed.length === 0) return ok();
      const modal = identityModal({
        meetingId,
        participants: unclaimed.map((p) => ({ id: p.id, name: p.name, roleLabel: p.roleLabel })),
      });
      await openView(settings, triggerId, modal);
      return ok();
    }

    // 이미 매핑됨 → 첫 미제출 안건. 중간에 닫아도 제출한 안건을 다시 편집하지 않는다.
    // 웹 초안은 초기값으로 넣지 않는다(파일 머리 주석). revision만 넘겨 모달을 연 뒤 웹에서 고친 내용을 덮어쓰지 않게 한다.
    const agendas = list(ctx.db, "agenda", { meetingId }, "position");
    const first = agendas.find((a) => get(ctx.db, "responses", { agendaId: a.id, participantId: matched.id })?.state !== "submitted");
    if (!first) return ok();
    const existing = get(ctx.db, "responses", { agendaId: first.id, participantId: matched.id });
    const modal = responseModal({
      meetingId,
      agendaId: first.id,
      question: first.question,
      index: agendas.indexOf(first) + 1,
      total: agendas.length,
      thought: "",
      blocker: "",
      responseRevision: existing?.revision ?? null,
      webUrl,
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
      if (!selfBindEnabled()) return errorModal("Slack에서 본인을 골라 연결하는 기능이 꺼져 있습니다. 받은 참석 링크로 웹에서 답변해 주세요.");

      const meta = safeJsonParse(view.private_metadata as string | undefined);
      const meetingId = typeof meta?.meetingId === "string" ? meta.meetingId : null;
      if (!meetingId) return ok();

      const stateValues = (view.state as Record<string, unknown> | undefined)?.values as Record<string, unknown> | undefined;
      const elementVal = (stateValues?.participant as Record<string, unknown> | undefined)?.value as Record<string, unknown> | undefined;
      const selectedOption = elementVal?.selected_option as Record<string, unknown> | undefined;
      const participantId = typeof selectedOption?.value === "string" ? selectedOption.value : undefined;
      if (!participantId) return errorModal("참석자를 선택해 주세요.");

      const participant = get(ctx.db, "participants", { id: participantId });
      if (!participant || participant.removedAt !== null || participant.meetingId !== meetingId) {
        return errorModal("참석자를 찾을 수 없습니다.");
      }

      // 이미 다른 Slack 사용자가 연결해 둔 참석자를 가로채지 못하게 막는다.
      if (participant.slackUserId && participant.slackUserId !== slackUserId) {
        return errorModal("이미 다른 Slack 계정에 연결된 참석자입니다.");
      }

      // 호출자 본인의 Slack 계정이 이미 다른 참석자에 연결되어 있는지도 확인한다.
      const conflict = list(ctx.db, "participants", { meetingId, removedAt: null }).find(
        (p) => p.slackUserId === slackUserId && p.id !== participantId,
      );
      if (conflict) return errorModal(`이 Slack 계정은 이미 ${conflict.name}으로 연결되어 있습니다.`);

      update(ctx.db, "participants", { id: participantId }, { slackUserId });

      // 첫 안건 답변 모달로 전환. 웹에 저장되어 있던 기존 thought·blocker는 모달 초기값으로 넣지 않는다(파일 머리 주석).
      const agendas = list(ctx.db, "agenda", { meetingId }, "position");
      const first = agendas.find((a) => get(ctx.db, "responses", { agendaId: a.id, participantId })?.state !== "submitted");
      if (!first) return ok();
      const existing = get(ctx.db, "responses", { agendaId: first.id, participantId });
      const nextModal = responseModal({
        meetingId,
        agendaId: first.id,
        question: first.question,
        index: agendas.indexOf(first) + 1,
        total: agendas.length,
        thought: "",
        blocker: "",
        responseRevision: existing?.revision ?? null,
        webUrl,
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
        // 다음 안건의 웹 초안도 초기값으로 넣지 않는다. 신원 선택 직후 모달만 비우면 둘째 안건부터 남의 초안이 보였다(S-01).
        const nextExisting = get(ctx.db, "responses", { agendaId: next.id, participantId: participant.id });
        const nextModal = responseModal({
          meetingId,
          agendaId: next.id,
          question: next.question,
          index: agendas.indexOf(next) + 1,
          total: agendas.length,
          thought: "",
          blocker: "",
          responseRevision: nextExisting?.revision ?? null,
          webUrl,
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
