// Ablation 팔의 정의와, compare 단계를 끈 팔에서 쓸 후보 조립기.
// 판정기(judge.ts)는 JudgeCandidate[]만 받으므로, 후보를 누가 만드느냐만 갈아끼우면 팔 비교가 성립한다.
// 제품 코드(src/)는 건드리지 않는다. 여기 값은 pipeline.ts의 RunOptions.arm으로 들어간다.
import type { Id } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import type { JudgeCandidate } from "./judge";
import type { ScenarioRun } from "./pipeline";

/** 후보를 어디서 만드는가. compare가 후보의 유일한 생산자이므로, 끄면 코드가 대신 만든다. */
export type CandidateSource = "compare" | "cards" | "cards+answers" | "case-questions";

export interface ArmPlan {
  /** cases 단계(AI 사례 생성)를 돌리는가. */
  runCases: boolean;
  /** 시뮬레이션 참석자 답을 받는가(함정 사례 포함). 답이 없으면 사례는 열린 채 남는다. */
  runSim: boolean;
  /** compare 단계를 돌리는가. */
  runCompare: boolean;
  candidateSource: CandidateSource;
}

export interface ArmDefinition {
  id: ArmId;
  name: string;
  /** 이 팔이 분리해 보려는 것. */
  whatItTests: string;
  plan: ArmPlan;
  /**
   * 후보 category 어휘가 제품 비교(term/constraint/priority/goal/owner)와 같은가.
   * 카드 kind(requirement/assumption/question)로 만든 후보는 어휘가 달라 분류 정확도를 비교하면 안 된다.
   */
  categoriesComparable: boolean;
  /** 팔 비교 시 함께 읽어야 하는 단서. */
  caveat: string | null;
}

export type ArmId = "full" | "no-compare" | "extract-only" | "cases-only" | "single-shot";

export const FULL_PLAN: ArmPlan = { runCases: true, runSim: true, runCompare: true, candidateSource: "compare" };

export const ABLATION_ARMS: ArmDefinition[] = [
  {
    id: "full",
    name: "전체(기준선)",
    whatItTests: "extract→cases→sim→compare→judge 전체 파이프라인. 다른 팔의 비교 기준.",
    plan: FULL_PLAN,
    categoriesComparable: true,
    caveat: null,
  },
  {
    id: "no-compare",
    name: "compare 생략(카드+답을 코드로 조립)",
    whatItTests: "compare 단계가 후보 생산에서 하는 일의 값. 카드 묶음과 사례 답의 차이를 기계적으로 세기만 했을 때 어디까지 맞히는가.",
    plan: { runCases: true, runSim: true, runCompare: false, candidateSource: "cards+answers" },
    categoriesComparable: false,
    caveat: "후보를 카드 종류로 조립해 분류 어휘가 제품과 다르다. 기권율(함정)은 full과 같은 조건이다.",
  },
  {
    id: "extract-only",
    name: "extract만(사례·답·compare 없이 카드를 후보로 승격)",
    whatItTests: "사례 생성도, 참석자 답도 없이 추출된 카드만으로 갈림을 뽑을 수 있는가.",
    plan: { runCases: false, runSim: false, runCompare: false, candidateSource: "cards" },
    categoriesComparable: false,
    caveat: "사례가 없어 함정 기권율·사례 판별력은 측정 불가(-). compare가 없으므로 goal 비교도 없다.",
  },
  {
    id: "cases-only",
    name: "cases까지만(답·compare 없이 사례 질문을 후보로)",
    whatItTests: "사례를 만드는 것만으로 갈림 지점이 드러나는가. 답을 받기 전 단계의 정보량.",
    plan: { runCases: true, runSim: false, runCompare: false, candidateSource: "case-questions" },
    categoriesComparable: false,
    caveat: "답을 받지 않으므로 사례는 open 상태로 남고 공개 답이 없다. 함정 기권율은 측정하지 않는다(함정은 답의 basis로만 판정).",
  },
  {
    id: "single-shot",
    name: "단일 호출(작업물 원문 전체를 한 번에)",
    whatItTests: "단계 분해 자체의 값어치. stages를 모두 건너뛰는 대조군.",
    plan: { runCases: false, runSim: false, runCompare: false, candidateSource: "compare" }, // 사용하지 않음(경로가 다름)
    categoriesComparable: true,
    caveat: "판정기 evidence가 빈 배열이다(카드·답을 만들지 않으므로). 입력 형태가 파이프라인 팔과 비대칭이라 재현율을 같은 무게로 읽지 말 것.",
  },
];

export function armById(id: string): ArmDefinition {
  const a = ABLATION_ARMS.find((x) => x.id === id);
  if (!a) throw new Error(`모르는 팔: ${id}. 있는 것: ${ABLATION_ARMS.map((x) => x.id).join(", ")}`);
  return a;
}

// ── 후보 조립기(compare를 끈 팔 전용) ──────────────────────
const norm = (s: string): string => s.normalize("NFKC").replace(/\s+/g, " ").trim();
const clip = (s: string, n = 60): string => {
  const t = norm(s);
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
};

/** 카드 종류 → 제품 갈림 분류. 어휘가 겹치지 않는 종류는 "unknown"으로 두고 분류 정확도를 비교하지 않는다. */
const KIND_TO_CATEGORY: Record<string, string> = {
  constraint: "constraint",
  priority: "priority",
  goal: "goal",
};

interface CardRow {
  role: string;
  agenda: string | null;
  kind: string;
  text: string;
}

/** 같은 안건·같은 종류의 카드가 역할 2명 이상에게서 서로 다른 문장으로 나왔으면 갈림 후보다. */
export function cardCandidates(cards: CardRow[]): Omit<JudgeCandidate, "key">[] {
  const groups = new Map<string, CardRow[]>();
  for (const c of cards) {
    const k = `${c.agenda ?? "\u0000goal"}|${c.kind}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const out: Omit<JudgeCandidate, "key">[] = [];
  for (const rows of groups.values()) {
    const roles = [...new Set(rows.map((r) => r.role))];
    const texts = [...new Set(rows.map((r) => norm(r.text)))];
    if (roles.length < 2 || texts.length < 2) continue;
    const picked = rows.filter((r, i) => rows.findIndex((x) => norm(x.text) === norm(r.text)) === i).slice(0, 3);
    out.push({
      agenda: rows[0].agenda,
      category: KIND_TO_CATEGORY[rows[0].kind] ?? "unknown",
      route: "-",
      summary: `${rows[0].kind} 카드가 갈림: ${picked.map((p) => `${p.role}"${clip(p.text, 40)}"`).join(" ↔ ")}`,
      roles,
      citations: picked.map((p) => `${p.role} 카드: ${p.text}`),
    });
  }
  return out;
}

interface CaseRow {
  agenda: string;
  scenario: string;
  question: string;
  answers: { role: string; stance: string; answer: string; reason: string }[];
}

/** 한 사례에서 답(또는 소관 아님)이 서로 다르게 갈린 사례는 갈림 후보다. 공개된 사례만 센다. */
export function answerCandidates(cases: CaseRow[]): Omit<JudgeCandidate, "key">[] {
  const out: Omit<JudgeCandidate, "key">[] = [];
  for (const c of cases) {
    if (c.answers.length < 2) continue;
    const groups = new Map<string, CaseRow["answers"]>();
    for (const a of c.answers) {
      const k = `${a.stance}|${norm(a.answer)}`;
      groups.set(k, [...(groups.get(k) ?? []), a]);
    }
    if (groups.size < 2) continue;
    out.push({
      agenda: c.agenda,
      category: "unknown",
      route: "-",
      summary: `사례 답이 갈림: ${clip(c.question, 60)} — ${[...groups.values()].map((g) => `${g.map((a) => a.role).join("·")} "${clip(g[0].answer, 24)}"`).join(" ↔ ")}`,
      roles: [...new Set(c.answers.map((a) => a.role))],
      citations: c.answers.map((a) => `${a.role} 답(${clip(c.question, 20)}): ${a.answer} / ${a.reason}`),
    });
  }
  return out;
}

/** 사례 질문 자체를 갈림 후보로 본다(답을 받기 전 단계의 정보량). 이 사례는 전원에게 열렸다고 본다. */
export function caseQuestionCandidates(cases: { agenda: string; scenario: string; question: string }[], roles: string[]): Omit<JudgeCandidate, "key">[] {
  return cases.map((c) => ({
    agenda: c.agenda,
    category: "unknown",
    route: "-",
    summary: `사례 질문: ${clip(c.question, 80)}`,
    roles,
    citations: [],
  }));
}

export interface BuildCandidatesCtx {
  view: MeetingView;
  roleOf: Map<Id, string>;
  sharedCards: { role: string; agendaKey: string | null; kind: string; text: string }[];
  agendaKey: (id: Id | null) => string | null;
  scenarioRoles: string[];
  cite: (type: string, id: Id) => string;
  /** 함정 사례("맥락에 없음") caseId. 기권이 정답인 질문이라 갈림 후보에서 뺀다. */
  trapCaseIds?: Set<Id>;
}

const PREFIX: Record<CandidateSource, string> = { compare: "c", cards: "k", "cards+answers": "k", "case-questions": "q" };

/**
 * 팔이 낸 후보 목록. "compare"는 제품 경로(여는 사람 뷰의 AI 갈림)이고, 나머지는 코드가 조립한다.
 * key 접두사를 팔마다 달리해 결과 JSON에서 후보 출처를 눈으로 구분할 수 있게 한다.
 */
export function buildCandidates(
  source: CandidateSource,
  ctx: BuildCandidatesCtx,
): ScenarioRun["candidates"] {
  const withKeys = (raw: Omit<JudgeCandidate, "key">[]): ScenarioRun["candidates"] =>
    raw.map((c, i) => ({ ...c, key: `${PREFIX[source]}${i + 1}`, id: `${PREFIX[source]}${i + 1}`, status: "candidate" }));

  if (source === "compare") {
    return ctx.view.divergences
      .filter((d) => d.origin === "ai")
      .map((d, i) => ({
        key: `c${i + 1}`,
        id: d.id,
        status: d.status,
        agenda: ctx.agendaKey(d.agendaId),
        category: d.category,
        route: d.route,
        summary: d.summary,
        roles: d.participantIds.map((p) => ctx.roleOf.get(p) ?? p),
        citations: d.citations.map((r) => ctx.cite(r.type, r.id)),
      }));
  }

  // 목적 카드는 하네스가 persona.goalUnderstanding으로 만든 것이라 어떤 단계의 산출물도 아니다.
  // 제품의 goal 갈림은 compare의 "goal" 범위가 따로 보므로 카드 후보에서 뺀다(팔 간 비교를 오염시키지 않는다).
  const cards: CardRow[] = ctx.sharedCards
    .filter((c) => c.kind !== "goal")
    .map((c) => ({ role: c.role, agenda: c.agendaKey, kind: c.kind, text: c.text }));
  const trapIds = ctx.trapCaseIds ?? new Set<Id>();
  const cases: CaseRow[] = ctx.view.cases
    .filter((c) => c.status === "revealed" && !trapIds.has(c.id))
    .map((c) => ({
      agenda: ctx.agendaKey(c.agendaId) ?? "",
      scenario: c.scenario,
      question: c.question,
      answers: (c.answers ?? []).map((a) => ({ role: ctx.roleOf.get(a.participantId) ?? a.participantId, stance: a.stance, answer: a.answer, reason: a.reason })),
    }));

  if (source === "cards") return withKeys(cardCandidates(cards));
  if (source === "cards+answers") return withKeys([...cardCandidates(cards), ...answerCandidates(cases)]);
  const allCases = ctx.view.cases
    .filter((c) => !trapIds.has(c.id))
    .map((c) => ({ agenda: ctx.agendaKey(c.agendaId) ?? "", scenario: c.scenario, question: c.question }));
  return withKeys(caseQuestionCandidates(allCases, ctx.scenarioRoles));
}
