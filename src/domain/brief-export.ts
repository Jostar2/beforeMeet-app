// 브리프 내보내기(순수): 게시된 브리프(없으면 초안)를 Markdown·Slack 공유 텍스트로 바꾼다.
// src/server/를 가져오지 않는다. 토큰·링크·참석자 id·인용 원문(refs)은 넣지 않고, 화면에 보이는 제목·본문·여는 사람 메모만 쓴다.
import type { BriefItem, BriefSection, MeetingView } from "./view-types";

/** MeetingView.brief와 같은 모양(게시본·초안·차이 표시). 호출하는 쪽은 view.brief를 그대로 넘긴다. */
export type BriefView = MeetingView["brief"];

/** 내보낼 때 쓰는 섹션 순서와 이름(화면 문서와 같은 순서: 정할 것 → 정보 공유 → 아직 안 됨 → 이미 맞음 → 관련 노트). */
const SECTIONS: ReadonlyArray<readonly [BriefSection, string]> = [
  ["goal", "회의 목적"],
  ["owner", "결정권자 확인 필요"],
  ["decide", "회의에서 정할 것"],
  ["inform", "정보 공유로 풀리는 것"],
  ["pending", "아직 안 된 것"],
  ["aligned", "이미 맞는 것"],
  ["precedents", "관련 결정 노트"],
];

const AI_NOTICE = "생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다.";
const NO_BRIEF = "게시된 브리프가 없습니다.";

const SLACK_ITEM_CHARS = 140;
const SLACK_NOTE_CHARS = 300;
const SLACK_TOTAL_CHARS = 2800;

type Picked = { items: (section: BriefSection) => BriefItem[]; note: string | null; version: number | null; draft: boolean } | null;

/** 게시본이 있으면 게시본, 없으면 초안. 둘 다 없으면 null. */
function pick(brief: BriefView): Picked {
  const src = brief.published?.content ?? brief.draft;
  if (!src) return null;
  const sections = src.sections;
  const published = !!brief.published;
  return {
    items: (s) => sections?.[s] ?? [],
    note: published ? brief.published?.organizerNote?.trim() || null : null,
    version: published ? brief.published?.version ?? null : null,
    draft: !published,
  };
}

/** 예정 시각을 한국 시간 "2026-12-10 14:00"으로. 비었거나 읽을 수 없으면 null. */
function formatWhen(scheduledAt: string | null): string | null {
  if (!scheduledAt) return null;
  const d = new Date(scheduledAt);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

// ── Markdown ───────────────────────────────────────────────

/** 한 줄 안의 사용자 텍스트. HTML과 Markdown 인라인 문법을 무력화한다. */
function mdInline(text: string): string {
  return oneLine(text).replace(/[\\`*_[\]<>&|~]/g, (ch) => (ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch === "&" ? "&amp;" : `\\${ch}`));
}

/** 줄 머리의 블록 문법(제목, 인용, 목록, 번호 목록, 구분선)을 무력화한다. */
function mdLineStart(line: string): string {
  return line.replace(/^(\s*)([#>+\-=]|\d+[.)])/, "$1\\$2");
}

/** 여러 줄 본문. 줄마다 인라인 문법을 무력화하고 들여쓴다(목록 항목 안에 머문다). */
function mdBody(text: string, indent: string): string[] {
  return text.replace(/\r\n?/g, "\n").trim().split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => `${indent}${mdLineStart(mdInline(l))}`);
}

export function briefToMarkdown(brief: BriefView, meetingTitle: string, scheduledAt: string | null): string {
  const picked = pick(brief);
  const out: string[] = [`# ${mdInline(meetingTitle) || "회의"} 브리프`, ""];
  const when = formatWhen(scheduledAt);
  if (when) out.push(`- 회의 일시: ${when} (한국 시간)`);
  if (picked) out.push(`- 상태: ${picked.draft ? "초안(아직 게시 전)" : `게시됨${picked.version ? ` v${picked.version}` : ""}`}`);
  if (when || picked) out.push("");

  if (!picked) {
    out.push(NO_BRIEF, "");
  } else {
    if (picked.note) out.push("## 여는 사람 메모", "", ...mdBody(picked.note, ""), "");
    for (const [section, label] of SECTIONS) {
      const items = picked.items(section);
      if (items.length === 0) continue;
      out.push(`## ${label}`, "");
      for (const it of items) {
        const title = mdInline(it.title);
        const body = mdBody(it.body ?? "", "  ");
        out.push(`- **${title || "(제목 없음)"}**`);
        if (body.length > 0) out.push(...body, "");
      }
      if (out[out.length - 1] !== "") out.push("");
    }
  }

  out.push(`> ${AI_NOTICE}`);
  return `${out.join("\n").trimEnd()}\n`;
}

// ── Slack ─────────────────────────────────────────────────

/** Slack mrkdwn에서 해석되는 문자(&, <, >)만 바꾼다. */
const slackEscape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 한 줄로 줄이고 길면 자른 뒤 Slack이 해석하는 문자만 바꾼다. */
function slackLine(text: string, max: number): string {
  const flat = oneLine(text);
  const cut = flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
  return slackEscape(cut);
}

export function briefToSlackText(brief: BriefView, meetingTitle: string, scheduledAt: string | null): string {
  const picked = pick(brief);
  const when = formatWhen(scheduledAt);
  const head = [`*${slackLine(meetingTitle, 120) || "회의"} 브리프*${when ? ` · ${when}` : ""}`];
  const footer = AI_NOTICE;

  if (!picked) return [...head, NO_BRIEF, "", footer].join("\n");
  if (picked.draft) head.push("_아직 게시 전 초안입니다._");

  const lines: string[] = [];
  if (picked.note) lines.push("", `*여는 사람 메모*`, slackLine(picked.note, SLACK_NOTE_CHARS));

  let used = head.join("\n").length + footer.length + lines.join("\n").length;
  let omitted = 0;
  for (const [section, label] of SECTIONS) {
    const items = picked.items(section);
    if (items.length === 0) continue;
    const block: string[] = ["", `*${label}* (${items.length})`];
    const start = lines.length;
    lines.push(...block);
    used += block.join("\n").length;
    for (const it of items) {
      const title = slackLine(it.title, SLACK_ITEM_CHARS);
      const body = it.body ? slackLine(it.body, SLACK_ITEM_CHARS) : "";
      const line = `• ${title || "(제목 없음)"}${body && body !== title ? ` — ${body}` : ""}`;
      if (used + line.length + 1 > SLACK_TOTAL_CHARS) { omitted += 1; continue; }
      lines.push(line);
      used += line.length + 1;
    }
    // 이 섹션의 항목이 하나도 못 들어갔으면 머리줄도 뺀다.
    if (lines.length === start + block.length) lines.length = start;
  }
  if (omitted > 0) lines.push("", `그 밖의 ${omitted}개는 beforeMeet 브리프에서 확인하세요.`);

  return [...head, ...lines, "", footer].join("\n");
}
