// Slack 메시지 페이로드(순수). Block Kit 구조만 만든다. 전송·설정은 src/server/slack.ts.
// 명세: 재설계/설계/화면설계.md "Slack 화면". Slack은 알림 채널이 아니라 입력 경로다.
import type { Id } from "./types";
import type { CollectionAgendaProgress } from "./view-types";

/** Block Kit 블록. 쓰는 종류만 담는다(불필요한 타입 확장 금지). */
export type SlackBlock =
  | { type: "section"; text: { type: "mrkdwn"; text: string } }
  | { type: "context"; elements: { type: "mrkdwn"; text: string }[] }
  | { type: "divider" }
  | { type: "actions"; elements: { type: "button"; text: { type: "plain_text"; text: string }; action_id: string; url?: string; value?: string; style?: "primary" }[] };

export interface SlackMessage {
  text: string; // 알림 목록에 보이는 대체 문장
  blocks: SlackBlock[];
}

/** Slack mrkdwn 특수문자를 이스케이프한다. 사용자 입력을 그대로 넣으면 멘션이나 링크가 된다. */
export function escapeMrkdwn(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function meetingLine(title: string, scheduledAt: string | null): string {
  const t = escapeMrkdwn(title);
  if (!scheduledAt) return `*${t}*`;
  const d = new Date(scheduledAt);
  // 서버 tz에 의존하지 않도록 UTC 기준 시각과 날짜만 쓴다. Slack이 사용자 tz로 보여 준다.
  return `*${t}* · ${d.toISOString().slice(0, 10)}`;
}

/**
 * D-2 알림. 워크스페이스에 1건만 보낸다(참석자별 DM이 아니다).
 * 참석자를 멘션하지 않는다 — 멘션은 알림 부담을 키운다(검증계획.md).
 */
export function collectNotice(input: {
  meetingId: Id;
  title: string;
  scheduledAt: string | null;
  pendingCount: number;
  closesAt: string | null;
  appUrl: string;
  linkUrl: string;
}): SlackMessage {
  const alt = `${escapeMrkdwn(input.title)}: 안건 ${input.pendingCount}개에 답변을 남겨 주세요.`;
  const closing = input.closesAt
    ? `답변 마감 ${new Date(input.closesAt).toISOString().slice(0, 16).replace("T", " ")} (UTC)`
    : "답변 마감이 정해져 있지 않습니다.";
  return {
    text: alt,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `:clipboard: ${meetingLine(input.title, input.scheduledAt)}` } },
      { type: "section", text: { type: "mrkdwn", text: `안건 *${input.pendingCount}개*에 지금 생각을 남겨 주세요.\n${closing}` } },
      { type: "actions", elements: [
        { type: "button", text: { type: "plain_text", text: "답변하기" }, action_id: "open_response_modal", style: "primary", value: input.meetingId },
      ] },
      { type: "context", elements: [{ type: "mrkdwn", text: `<${input.linkUrl}|웹에서 자세히 보기>` }] },
    ],
  };
}

/** D-1 리마인더. 미제출자에게만 보낸다. */
export function reminderNotice(input: { title: string; pendingCount: number; closesAt: string | null; meetingId: Id }): SlackMessage {
  const closing = input.closesAt
    ? `오늘 ${new Date(input.closesAt).toISOString().slice(11, 16)} (UTC) 마감입니다.`
    : "곧 마감됩니다.";
  return {
    text: `미제출 안건이 ${input.pendingCount}개 있습니다.`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `미제출 안건이 *${input.pendingCount}개* 있습니다.\n${closing}` } },
      { type: "actions", elements: [
        { type: "button", text: { type: "plain_text", text: "답변하기" }, action_id: "open_response_modal", style: "primary", value: input.meetingId },
      ] },
    ],
  };
}

/** 정렬 완료 알림(여는 사람). 덩어리별 개수만 보인다. */
export function alignDoneNotice(input: { title: string; counts: { agreed: number; share: number; decide: number }; participants: number; total: number; linkUrl: string }): SlackMessage {
  const { counts } = input;
  const partial = input.participants < input.total ? ` (${input.total}명 중 ${input.participants}명 참여)` : "";
  return {
    text: `정렬이 완료되었습니다. 회의에서 정할 것 ${counts.decide}개.`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*정렬이 완료되었습니다*${partial}` } },
      { type: "section", text: { type: "mrkdwn", text: `:white_check_mark: 이미 맞는 것 *${counts.agreed}개*\n:arrow_right: 정보 공유로 풀리는 것 *${counts.share}개*\n:triangular_flag_on_post: 회의에서 정할 것 *${counts.decide}개*` } },
      { type: "actions", elements: [
        { type: "button", text: { type: "plain_text", text: "검토하기" }, action_id: "open_align", url: input.linkUrl, style: "primary" },
      ] },
    ],
  };
}

/** 브리프 게시 알림(참석자). */
export function briefPublishedNotice(input: { title: string; scheduledAt: string | null; linkUrl: string }): SlackMessage {
  return {
    text: `${input.title} 브리프가 게시되었습니다.`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*브리프가 게시되었습니다*\n${meetingLine(input.title, input.scheduledAt)}` } },
      { type: "section", text: { type: "mrkdwn", text: "회의 전에 5분만 읽어 주세요." } },
      { type: "actions", elements: [
        { type: "button", text: { type: "plain_text", text: "브리프 보기" }, action_id: "open_brief", url: input.linkUrl, style: "primary" },
      ] },
    ],
  };
}

/**
 * 답변 모달. 안건 하나당 한 화면에서 공유를 확인하고 다음 미제출 안건으로 이어 간다.
 * 붙여넣기·AI 압축은 모달에 넣지 않는다 — 모달이 길어지면 참석율이 떨어진다.
 */
export function responseModal(input: {
  meetingId: Id;
  agendaId: Id;
  question: string;
  index: number;
  total: number;
  thought: string;
  blocker: string;
  responseRevision: number | null;
  webUrl?: string | null;
}): Record<string, unknown> {
  const cleanWebUrl = input.webUrl?.trim() || null;
  const blocks: Record<string, unknown>[] = [
    { type: "section", text: { type: "mrkdwn", text: escapeMrkdwn(input.question) } },
    { type: "context", elements: [{ type: "mrkdwn", text: "공유하면 아래 답변만 같은 회의 참석자에게 공개되고 수정할 수 없습니다. 이 안건에 붙여넣은 원문은 삭제되며, 웹의 압축문은 공유하지 않습니다." }] },
    {
      type: "input",
      block_id: "thought",
      label: { type: "plain_text", text: "현재 생각" },
      element: { type: "plain_text_input", action_id: "value", multiline: true, max_length: 1000, initial_value: input.thought || undefined },
    },
    {
      type: "input",
      block_id: "blocker",
      optional: true,
      label: { type: "plain_text", text: "결정 필요한 것 (선택)" },
      element: { type: "plain_text_input", action_id: "value", max_length: 200, initial_value: input.blocker || undefined },
    },
  ];
  if (cleanWebUrl) {
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `<${cleanWebUrl}|웹에서 자료 붙여넣기 →>` }] });
  }
  return {
    type: "modal",
    callback_id: "submit_response",
    private_metadata: JSON.stringify({ meetingId: input.meetingId, agendaId: input.agendaId, expectedRevision: input.responseRevision }),
    title: { type: "plain_text", text: `안건 ${input.index} / ${input.total}` },
    submit: { type: "plain_text", text: input.index >= input.total ? "확인하고 공유" : "공유하고 다음" },
    close: { type: "plain_text", text: "취소" },
    blocks,
  };
}

/**
 * 신원 선택 모달. 처음 "답변하기"를 누른 사람이 참석자 목록에서 자기를 고른다.
 * 선택하면 slackUserId가 저장되고 이후에는 이 모달 없이 바로 답변 모달이 열린다.
 */
export function identityModal(input: {
  meetingId: Id;
  participants: { id: Id; name: string; roleLabel: string }[];
}): Record<string, unknown> {
  return {
    type: "modal",
    callback_id: "select_identity",
    private_metadata: JSON.stringify({ meetingId: input.meetingId }),
    title: { type: "plain_text", text: "본인 확인" },
    submit: { type: "plain_text", text: "확인" },
    close: { type: "plain_text", text: "취소" },
    blocks: [
      {
        type: "section",
        text: { type: "mrkdwn", text: "처음 답변하기를 누르셨습니다. 목록에서 본인을 선택해 주세요." },
      },
      {
        type: "input",
        block_id: "participant",
        label: { type: "plain_text", text: "본인" },
        element: {
          type: "static_select",
          action_id: "value",
          placeholder: { type: "plain_text", text: "이름을 고르세요" },
          options: input.participants.map((p) => ({
            text: { type: "plain_text", text: `${p.name} (${p.roleLabel})` },
            value: p.id,
          })),
        },
      },
    ],
  };
}

/** 수집 현황을 한 줄로. 정렬 탭·개요 탭이 같은 문장을 쓴다. */
export function collectionLine(p: CollectionAgendaProgress): string | null {
  if (p.mode === "full") return null;
  return p.message;
}
