// 판례 스냅샷과 내보내기(순수). 담당: A2.
import type { DivergenceCategory, DivergenceRoute, PrecedentSnapshot } from "./types";
import type { PrecedentDetail } from "./view-types";

const CATEGORY_LABEL: Record<DivergenceCategory, string> = {
  term: "같은 말, 다른 뜻", constraint: "서로 모르는 제약", priority: "우선순위 충돌", goal: "목적", owner: "결정권자",
};
const ROUTE_LABEL: Record<DivergenceRoute, string> = { inform: "정보 공유", decide: "결정", "clarify-goal": "목적 정리" };
const STATUS_LABEL = { active: "유효", superseded: "대체됨" } as const;
const ACTION_LABEL = { proposed: "제안됨", accepted: "수락됨", reflected: "작업반영" } as const;
const ORIGIN_LABEL = { "ai-draft": "AI 초안", "ai-edited": "AI 초안 → 결정권자 수정", manual: "직접 작성" } as const;

/** 한 줄 안의 사용자 텍스트. HTML 태그·엔티티와 Markdown 인라인 문법(강조, 코드, 링크, 표)을 무력화한다. */
function inline(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\\`*_[\]<>&|~!]/g, (ch) => (ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch === "&" ? "&amp;" : `\\${ch}`));
}

/** 줄 머리의 블록 문법(제목, 인용, 목록, 번호 목록, 구분선)을 무력화한다. */
function lineStart(line: string): string {
  return line.replace(/^(\s*)([#>+\-=]|\d+[.)])/, "$1\\$2");
}

/** 여러 줄 문단. 줄바꿈은 Markdown 강제 줄바꿈(백슬래시)으로 살린다. */
function block(text: string): string {
  return inline(text.trim()).split("\n").map((l) => lineStart(l.trimEnd())).join("\\\n");
}

/** 표 칸. 줄바꿈은 공백으로 바꾼다(표가 깨지지 않게). */
function cell(text: string): string {
  return inline(text).replace(/\s*\n\s*/g, " ");
}

function section(title: string, body: string | null | undefined): string[] {
  return [`## ${title}`, "", body && body.trim() ? block(body) : "_없음_", ""];
}

/** 판례 상세를 Markdown으로. 사용자 입력은 그대로 텍스트로 넣고 HTML로 해석될 일이 없게 한다. */
export function precedentToMarkdown(detail: PrecedentDetail): string {
  const s = detail.snapshot;
  const d = s.decision;
  const out: string[] = [];

  out.push(`# ${inline(detail.code)} ${inline(s.agendaQuestion)}`, "");
  out.push(`- 상태: ${STATUS_LABEL[detail.status]}${detail.supersededByCode ? ` → ${inline(detail.supersededByCode)}` : ""}`);
  out.push(`- 결정권자: ${inline(s.owner.name)}${s.owner.roleLabel ? ` · ${inline(s.owner.roleLabel)}` : ""}`);
  out.push(`- 승인 시각: ${inline(s.approvedAt)}`);
  out.push(`- 회의: ${inline(s.meetingTitle)}`);
  if (s.goal) out.push(`- 회의 목적: ${cell(s.goal)}`);
  out.push(`- 작성: ${ORIGIN_LABEL[d.origin]}`, "");

  out.push(...section("결정", d.statement));
  out.push(...section("이유", d.rationale));

  out.push("## 사례", "");
  if (s.cases.length === 0) out.push("_없음_", "");
  s.cases.forEach((c, i) => {
    out.push(`### 사례 ${i + 1}`, "", `- 상황: ${cell(c.scenario)}`, `- 질문: ${cell(c.question)}`, "");
  });

  out.push("## 역할별 답", "");
  const withAnswers = s.cases.filter((c) => c.answers.length > 0);
  if (withAnswers.length === 0) out.push("_없음_", "");
  s.cases.forEach((c, i) => {
    if (c.answers.length === 0) return;
    out.push(`### 사례 ${i + 1}`, "", "| 역할 | 이름 | 답 | 이유 |", "| --- | --- | --- | --- |");
    for (const a of c.answers) {
      const answer = a.stance === "not-mine" ? "내 소관 아님" : cell(a.answer);
      out.push(`| ${cell(a.roleLabel)} | ${cell(a.name)} | ${answer} | ${cell(a.reason)} |`);
    }
    out.push("");
  });

  out.push("## 갈린 지점", "");
  if (s.divergences.length === 0) out.push("_없음_");
  for (const v of s.divergences) out.push(`- [${CATEGORY_LABEL[v.category]} · ${ROUTE_LABEL[v.route]}] ${cell(v.summary)}`);
  out.push("");

  out.push(...section("반대 의견", d.dissent));
  out.push(...section("손해 보는 역할", d.consequences));
  out.push(...section("확인 방법", d.confirmation));
  out.push(...section("재검토일", d.reviewAt));
  out.push(...section("적용 조건", d.appliesWhen));

  out.push("## 후속 작업", "");
  if (detail.actions.length === 0) out.push("_없음_");
  else out.push(`작업반영 ${detail.actionsReflected}/${detail.actionsTotal}`, "");
  for (const a of detail.actions) {
    // 링크도 텍스트로만 넣는다(Markdown 링크로 만들지 않는다).
    out.push(`- ${cell(a.assignee)}: ${cell(a.text)} (${ACTION_LABEL[a.status]}${a.link ? `: ${cell(a.link)}` : ""})`);
  }
  out.push("");

  out.push("## 대체 관계", "");
  if (!detail.supersedesCode && !detail.supersededByCode) out.push("_없음_");
  if (detail.supersedesCode) out.push(`- 이 결정 노트가 대체한 결정 노트: ${inline(detail.supersedesCode)}`);
  if (detail.supersededByCode) out.push(`- 이 결정 노트를 대체한 결정 노트: ${inline(detail.supersededByCode)}`);
  out.push("");

  if (detail.evidenceChanged) {
    out.push("## 근거 변경됨", "", "승인 뒤 이 결정 노트가 인용한 입장 카드가 바뀌었습니다. 결정 노트 내용은 승인 시점 그대로입니다.", "");
  }

  // AI 기본법 제31조 고지
  out.push("> 생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다.");

  return `${out.join("\n").trimEnd()}\n`;
}

export type { PrecedentSnapshot };
