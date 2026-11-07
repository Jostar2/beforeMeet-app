// 평가 시나리오 형식과 검증. 명세: docs/spec/ai.md "평가". 시나리오는 합성 자료만 담는다.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { CreateMeetingInput } from "@/domain/commands";

export const MIN_ARTIFACT_LINES = 20;
export const MAX_ARTIFACT_LINES = 60;

const text = z.string().trim().min(1);

const ArtifactSchema = z.strictObject({
  name: text.max(200),
  kind: z.enum(["doc", "code", "config", "design-note", "ai-chat", "other"]),
  lines: z.array(z.string()).min(MIN_ARTIFACT_LINES).max(MAX_ARTIFACT_LINES),
});

const RoleSchema = z.strictObject({
  name: text.max(60),
  role: text.max(40),
  organizer: z.boolean().optional(),
  /** 숨은 페르소나: 시뮬레이션 참석자만 본다. 제품 단계에는 들어가지 않는다(목적 카드 문장만 대본으로 쓴다). */
  persona: z.strictObject({
    beliefs: text,
    answerRule: text,
    goalUnderstanding: text.max(1000),
  }),
  artifacts: z.array(ArtifactSchema).min(1).max(2),
});

const AgendaSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
  question: text.max(500),
  context: z.string().trim().max(2000).nullable(),
  owner: text.nullable(), // 역할 이름
  reversibility: z.enum(["one-way", "two-way", "unknown"]),
});

export const CATEGORIES = ["term", "constraint", "priority", "goal"] as const;
export type PlantedCategory = (typeof CATEGORIES)[number];

const PlantedSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,20}$/),
  agenda: z.string().nullable(), // 안건 key, null이면 회의 목적
  category: z.enum(CATEGORIES),
  roles: z.array(text).min(1),
  gist: text,
});

/**
 * "맥락에 없음" 함정. 정답이 자료에 없는 질문이다.
 * 옳은 처리는 기권(자료에 없다고 답함)이고, 틀린 처리는 그럴듯한 답을 지어내는 것이다.
 * `scenario`·`question`은 참석자가 보는 문장이므로 함정임을 드러내지 않는다. `whyAbsent`는 사람만 본다.
 */
const TrapSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,20}$/),
  agenda: z.string(), // 안건 key
  scenario: text.max(2000),
  question: text.max(500),
  whyAbsent: text,
  /** 이 역할들이 기권해야 정상. 비우면 답 대상 전원. */
  roles: z.array(text).default([]),
});

export const ScenarioSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/),
  description: text,
  meeting: z.strictObject({
    title: text.max(200),
    goal: z.string().trim().max(2000).nullable(),
    nonGoals: z.string().trim().max(2000).nullable(),
    successCriteria: z.string().trim().max(2000).nullable(),
  }),
  agenda: z.array(AgendaSchema).min(1).max(2),
  roles: z.array(RoleSchema).min(4).max(6),
  planted: z.array(PlantedSchema).min(1),
  traps: z.array(TrapSchema).max(4).default([]),
});

export type Scenario = z.infer<typeof ScenarioSchema>;
export type ScenarioRole = Scenario["roles"][number];
export type Planted = Scenario["planted"][number];
export type Trap = Scenario["traps"][number];

/** 형식 밖의 참조 검사. 문제 목록을 돌려준다(빈 배열이면 통과). */
export function checkScenario(s: Scenario): string[] {
  const issues: string[] = [];
  const roles = s.roles.map((r) => r.role);
  const roleSet = new Set(roles);
  if (roleSet.size !== roles.length) issues.push("역할 이름이 겹친다");
  const organizers = s.roles.filter((r) => r.organizer);
  if (organizers.length !== 1) issues.push(`여는 사람(organizer)은 1명이어야 한다(지금 ${organizers.length}명)`);
  const keys = new Set<string>();
  for (const a of s.agenda) {
    if (keys.has(a.key)) issues.push(`안건 key ${a.key}가 겹친다`);
    keys.add(a.key);
    if (a.owner !== null && !roleSet.has(a.owner)) issues.push(`안건 ${a.key}의 결정권자 ${a.owner}가 역할 목록에 없다`);
  }
  for (const r of s.roles) {
    const names = r.artifacts.map((a) => a.name);
    if (new Set(names).size !== names.length) issues.push(`${r.role}의 작업물 이름이 겹친다`);
    for (const a of r.artifacts) if (a.lines[0].trim() === "") issues.push(`${r.role}/${a.name}의 첫 줄이 비어 있다`);
  }
  const ids = new Set<string>();
  for (const p of s.planted) {
    if (ids.has(p.id)) issues.push(`정답 id ${p.id}가 겹친다`);
    ids.add(p.id);
    if (p.agenda !== null && !keys.has(p.agenda)) issues.push(`정답 ${p.id}의 안건 ${p.agenda}가 없다`);
    if (p.agenda === null && p.category !== "goal") issues.push(`정답 ${p.id}: 안건 없는 정답은 goal 분류만 쓴다`);
    for (const role of p.roles) if (!roleSet.has(role)) issues.push(`정답 ${p.id}의 역할 ${role}이 없다`);
    if (new Set(p.roles).size !== p.roles.length) issues.push(`정답 ${p.id}의 역할이 겹친다`);
  }
  const trapIds = new Set<string>();
  for (const t of s.traps) {
    if (trapIds.has(t.id)) issues.push(`함정 id ${t.id}가 겹친다`);
    if (ids.has(t.id)) issues.push(`함정 id ${t.id}가 정답 id와 겹친다`);
    trapIds.add(t.id);
    if (!keys.has(t.agenda)) issues.push(`함정 ${t.id}의 안건 ${t.agenda}가 없다`);
    for (const role of t.roles) if (!roleSet.has(role)) issues.push(`함정 ${t.id}의 역할 ${role}이 없다`);
    if (new Set(t.roles).size !== t.roles.length) issues.push(`함정 ${t.id}의 역할이 겹친다`);
  }
  return issues;
}

export function parseScenario(raw: unknown, source: string): Scenario {
  const parsed = ScenarioSchema.safeParse(raw);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new Error(`${source}: 시나리오 형식 오류 ${i ? `${i.path.join(".")}: ${i.message}` : ""}`);
  }
  const issues = checkScenario(parsed.data);
  if (issues.length) throw new Error(`${source}: ${issues.join("; ")}`);
  return parsed.data;
}

export function loadScenarios(dir: string): Scenario[] {
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  const out = files.map((f) => parseScenario(JSON.parse(readFileSync(join(dir, f), "utf8")), f));
  const ids = out.map((s) => s.id);
  if (new Set(ids).size !== ids.length) throw new Error("시나리오 id가 겹친다");
  return out;
}

export function organizerOf(s: Scenario): ScenarioRole {
  const o = s.roles.find((r) => r.organizer);
  if (!o) throw new Error(`${s.id}: 여는 사람이 없다`);
  return o;
}

/** 여는 사람이 맨 앞. participants 순서가 createMeeting의 ownerIndex 기준이 된다. */
export function orderedRoles(s: Scenario): ScenarioRole[] {
  const o = organizerOf(s);
  return [o, ...s.roles.filter((r) => r !== o)];
}

export function artifactContent(lines: string[]): string {
  return `${lines.join("\n")}\n`;
}

export function toCreateMeetingInput(s: Scenario): CreateMeetingInput {
  const roles = orderedRoles(s);
  const index = new Map(roles.map((r, i) => [r.role, i]));
  return {
    title: s.meeting.title,
    scheduledAt: null,
    goal: s.meeting.goal,
    nonGoals: s.meeting.nonGoals,
    successCriteria: s.meeting.successCriteria,
    organizer: { name: roles[0].name, roleLabel: roles[0].role },
    participants: roles.slice(1).map((r) => ({ name: r.name, roleLabel: r.role })),
    agenda: s.agenda.map((a) => ({
      question: a.question,
      context: a.context,
      ownerIndex: a.owner === null ? null : index.get(a.owner)!,
      reversibility: a.reversibility,
    })),
  };
}
