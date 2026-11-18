// 결정론적 충돌 가드(순수 함수).
// 같은 안건에 대해 서로 다른 참석자의 카드·답변에 ① 수치+단위 불일치(예: 25초 vs 60초, 3일 vs 7일) 또는
// ② 명확한 긍정/부정 극성 충돌이 있으면, 모델이 실수로 agreed 버킷으로 묶더라도 후처리에서 decide로 승격시킨다.
import type { DivergenceCategory, DivergenceRoute, Id, InformSpec, Ref } from "./types";

export interface GuardStatement {
  id: Id;
  type: Ref["type"];
  text: string;
  revision: number;
}

export interface GuardParticipant {
  id: Id;
  statements: readonly GuardStatement[];
}

export interface GuardAlignment {
  agendaId: Id;
  bucket: "agreed" | "share" | "decide";
  category: DivergenceCategory;
  summary: string;
  participantIds: Id[];
  citations: Ref[];
  route: DivergenceRoute | null;
  inform: InformSpec | null;
}

interface UnitSpec {
  group: string;
  factor: number;
}

const UNIT_MAP: Record<string, UnitSpec> = {
  // 시간(초 기준 정규화)
  ms: { group: "time", factor: 0.001 },
  밀리초: { group: "time", factor: 0.001 },
  초: { group: "time", factor: 1 },
  s: { group: "time", factor: 1 },
  sec: { group: "time", factor: 1 },
  secs: { group: "time", factor: 1 },
  분: { group: "time", factor: 60 },
  min: { group: "time", factor: 60 },
  mins: { group: "time", factor: 60 },
  시간: { group: "time", factor: 3600 },
  h: { group: "time", factor: 3600 },
  hr: { group: "time", factor: 3600 },
  hrs: { group: "time", factor: 3600 },

  // 일·주 기간(일 기준 정규화)
  일: { group: "days", factor: 1 },
  일간: { group: "days", factor: 1 },
  day: { group: "days", factor: 1 },
  days: { group: "days", factor: 1 },
  주: { group: "days", factor: 7 },
  주일: { group: "days", factor: 7 },
  주간: { group: "days", factor: 7 },
  week: { group: "days", factor: 7 },
  weeks: { group: "days", factor: 7 },

  // 월·연 기간
  개월: { group: "months", factor: 1 },
  달: { group: "months", factor: 1 },
  month: { group: "months", factor: 1 },
  months: { group: "months", factor: 1 },
  분기: { group: "quarters", factor: 1 },
  년: { group: "years", factor: 1 },
  해: { group: "years", factor: 1 },
  year: { group: "years", factor: 1 },
  years: { group: "years", factor: 1 },

  // 비율·점수·배수
  "%": { group: "percent", factor: 1 },
  퍼센트: { group: "percent", factor: 1 },
  프로: { group: "percent", factor: 1 },
  "%p": { group: "percent_point", factor: 1 },
  bp: { group: "basis_point", factor: 1 },
  점: { group: "score", factor: 1 },
  배: { group: "multiplier", factor: 1 },

  // 용량(MB 기준 정규화)
  kb: { group: "bytes_mb", factor: 1 / 1024 },
  kib: { group: "bytes_mb", factor: 1 / 1024 },
  mb: { group: "bytes_mb", factor: 1 },
  mib: { group: "bytes_mb", factor: 1 },
  gb: { group: "bytes_mb", factor: 1024 },
  gib: { group: "bytes_mb", factor: 1024 },
  tb: { group: "bytes_mb", factor: 1024 * 1024 },

  // 금액(원·달러)
  원: { group: "krw", factor: 1 },
  천원: { group: "krw", factor: 1_000 },
  만원: { group: "krw", factor: 10_000 },
  억원: { group: "krw", factor: 100_000_000 },
  억: { group: "krw", factor: 100_000_000 },
  달러: { group: "usd", factor: 1 },
  usd: { group: "usd", factor: 1 },

  // 수량·빈도·처리량
  명: { group: "people", factor: 1 },
  인: { group: "people", factor: 1 },
  개: { group: "items", factor: 1 },
  건: { group: "cases_count", factor: 1 },
  회: { group: "count_freq", factor: 1 },
  번: { group: "count_freq", factor: 1 },
  자: { group: "chars", factor: 1 },
  rps: { group: "throughput", factor: 1 },
  tps: { group: "throughput", factor: 1 },
  qps: { group: "throughput", factor: 1 },
};

const escapeRe = (u: string) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const KOREAN_UNITS = Object.keys(UNIT_MAP).filter((u) => /[가-힣]/u.test(u)).sort((a, b) => b.length - a.length).map(escapeRe).join("|");
const LATIN_UNITS = Object.keys(UNIT_MAP).filter((u) => !/[가-힣]/u.test(u)).sort((a, b) => b.length - a.length).map(escapeRe).join("|");
const UNIT_KEYS_PATTERN = Object.keys(UNIT_MAP).sort((a, b) => b.length - a.length).map(escapeRe).join("|");

// 한국어 단위 뒤에 바로 붙을 수 있는 조사·어미(명사 합성어 오탐인 '초안·분류·회의·일정' 등은 막는다).
const KO_PARTICLE_TAIL = "(?:(?![A-Za-z가-힣])|(?=(?:이(?:다|고|며|면|라|니|지만|어도|어야)?|가|을|를|은|는|에(?:서)?|으로|로(?:서|써)?|와|과|도|만|씩|마다|까지|부터|동안|쯤|정도|내외|미만|이하|이상|초과|전후|가량|대신|말고|여야|이어야|이면|면|라야|보다|처럼|만큼|짜리|입니다|임)(?![가-힣])))";

const CONTRASTED_NUMBER_RE = new RegExp(
  `\\d[\\d,]*(?:\\.\\d+)?\\s*(?:${UNIT_KEYS_PATTERN})(?:을|를|이|가)?\\s*(?:대신|말고|(?:이|가)?\\s*아니(?:라|고|ㄴ)|에서\\s+(?=\\d))`,
  "giu",
);

const NUMERIC_UNIT_RE = new RegExp(
  `(?<![A-Za-z0-9_])(\\d[\\d,]*(?:\\.\\d+)?)\\s*(?:(${KOREAN_UNITS})${KO_PARTICLE_TAIL}|(${LATIN_UNITS})(?![A-Za-z]))`,
  "giu",
);

const CALENDAR_DATE_RE = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/gu;

/** 문장 묶음에서 단위군별 정규화 수치 집합을 뽑는다. "60초 대신 25초"처럼 부정·대조된 앞 수치는 제외한다. */
export function extractNormalizedQuantities(texts: readonly string[]): Map<string, number[]> {
  const byGroup = new Map<string, number[]>();
  const add = (group: string, value: number) => {
    const arr = byGroup.get(group) ?? [];
    if (!arr.some((x) => Math.abs(x - value) <= 1e-6)) arr.push(value);
    byGroup.set(group, arr);
  };

  for (const raw of texts) {
    let cleaned = raw.normalize("NFKC");
    // 달력 날짜(예: 11월 5일 vs 11월 12일)는 calendar_date 군으로 뽑고 본문에서 지워 "5일" 기간과 섞이지 않게 한다.
    cleaned = cleaned.replace(CALENDAR_DATE_RE, (_m, mStr: string, dStr: string) => {
      const month = Number(mStr);
      const day = Number(dStr);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) add("calendar_date", month * 100 + day);
      return " ";
    });
    cleaned = cleaned.replace(CONTRASTED_NUMBER_RE, " ");

    for (const match of cleaned.matchAll(NUMERIC_UNIT_RE)) {
      const num = Number(match[1].replace(/,/g, ""));
      const unitRaw = (match[2] ?? match[3] ?? "").toLowerCase();
      const spec = UNIT_MAP[unitRaw];
      if (!Number.isFinite(num) || !spec) continue;
      add(spec.group, num * spec.factor);
    }
  }
  return byGroup;
}

/** 서로 다른 참석자 사이에 같은 단위군의 수치가 서로 겹치지 않고 갈리는지 판정한다. */
export function detectNumericUnitConflict(byParticipant: ReadonlyMap<Id, readonly string[]>): boolean {
  const entries = [...byParticipant.entries()].map(([id, texts]) => [id, extractNormalizedQuantities(texts)] as const);
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const [, qa] = entries[i];
      const [, qb] = entries[j];
      for (const [group, va] of qa) {
        const vb = qb.get(group);
        if (!vb || va.length === 0 || vb.length === 0) continue;
        const overlaps = va.some((a) => vb.some((b) => Math.abs(a - b) <= 1e-6));
        if (!overlaps) return true;
      }
    }
  }
  return false;
}

// 부정된 긍정("포함하지", "찬성하지", "허용하면 안", "진행 불가")을 먼저 잡아 긍정 오탐을 막는다.
const NEGATIVE_PATTERNS: readonly RegExp[] = [
  /(?:포함|도입|허용|적용|진행|승인|채택|유지|지원|공개|배포)\s*(?:하지|치\s*않|안\s*하|하면\s*안|할\s*수\s*없|불가|금지|반대|보류|어렵|무리)/u,
  /(?:찬성|동의)\s*(?:하지\s*않|못|안\s*함|어렵|불가)/u,
  /(?:반대|비동의|불허|불가합니다|불가능|불필요|금지)/u,
  /(?:제외|배제|생략|보류|연기|미루|미룹|빼야|뺍시다|빼자|빼는\s*것|하지\s*말|하지\s*맙시다|안\s*됩니다|안\s*된다)/u,
  /범위\s*밖/u,
  /다음\s*(?:배포|분기|버전|차수)(?:로|에)\s*(?:미루|넘기|연기|보류)/u,
  /^\s*(?:아니[오요]|아니다|아닙니다|불가|반대)(?:[.!,\s]|$)/u,
];

const AFFIRMATIVE_PATTERNS: readonly RegExp[] = [
  /(?:찬성합니다|찬성임|찬성이다|전적으로\s*동의|동의합니다|동의함)/u,
  /(?:포함|도입|허용|적용|진행|채택|지원)\s*(?:해야|합시다|하자|합니다|하는\s*것으로|하는\s*편이|하는\s*게|필수|필요)/u,
  /(?:넣어야|넣읍시다|넣자|즉시\s*(?:도입|적용|진행|배포)|이번\s*(?:배포|범위|분기)에\s*(?:포함|넣|반영))/u,
  /반드시\s*(?:포함|도입|적용|지원|허용|진행)/u,
  /^\s*(?:예|네|그렇다|그렇습니다|맞다|맞습니다|찬성)(?:[.!,\s]|$)/u,
];

export type StancePolarity = "affirmative" | "negative" | "neutral" | "mixed";

/** 한 참석자의 발언 묶음에서 순 극성(긍정/부정/중립/혼합)을 분류한다. */
export function classifyPolarity(texts: readonly string[]): StancePolarity {
  let pos = 0;
  let neg = 0;
  for (const raw of texts) {
    const text = raw.normalize("NFKC").trim();
    if (!text) continue;
    let residue = text;
    for (const re of NEGATIVE_PATTERNS) {
      if (re.test(residue)) {
        neg++;
        residue = residue.replace(new RegExp(re.source, "gu"), " ");
      }
    }
    for (const re of AFFIRMATIVE_PATTERNS) {
      if (re.test(residue)) pos++;
    }
  }
  if (pos > 0 && neg === 0) return "affirmative";
  if (neg > 0 && pos === 0) return "negative";
  if (pos > 0 && neg > 0) return "mixed";
  return "neutral";
}

/** 서로 다른 참석자 사이에 명확한 긍정 대 부정 극성 충돌이 있는지 판정한다. */
export function detectPolarityConflict(byParticipant: ReadonlyMap<Id, readonly string[]>): boolean {
  let hasAffirmative = false;
  let hasNegative = false;
  for (const texts of byParticipant.values()) {
    const p = classifyPolarity(texts);
    if (p === "affirmative") hasAffirmative = true;
    else if (p === "negative") hasNegative = true;
    if (hasAffirmative && hasNegative) return true;
  }
  return false;
}

export function hasStatementConflict(byParticipant: ReadonlyMap<Id, readonly string[]>): boolean {
  if (byParticipant.size < 2) return false;
  return detectNumericUnitConflict(byParticipant) || detectPolarityConflict(byParticipant);
}

/**
 * 정렬 후처리 가드:
 * 1) agreed 항목이 직접 인용한 발언들 사이에 수치+단위 불일치 또는 극성 충돌이 있으면 decide로 승격한다.
 * 2) 안건 전체 발언에 충돌이 있는데 decide 항목이 하나도 없다면(모델이 충돌을 누락하고 agreed만 낸 경우),
 *    해당 참석자들이 얽힌 agreed 항목을 decide로 승격하고 빠진 근거 인용을 보강한다.
 */
export function applyConflictGuard<T extends GuardAlignment>(
  input: { participants: readonly GuardParticipant[] },
  alignments: readonly T[],
): T[] {
  const stmtById = new Map<Id, { authorId: Id; stmt: GuardStatement }>();
  const agendaTextsByParticipant = new Map<Id, string[]>();
  for (const p of input.participants) {
    if (p.statements.length > 0) {
      agendaTextsByParticipant.set(p.id, p.statements.map((s) => s.text));
    }
    for (const s of p.statements) stmtById.set(s.id, { authorId: p.id, stmt: s });
  }

  const promote = (item: T, extraRefs: Ref[] = []): T => {
    const seen = new Set(item.citations.map((c) => `${c.type}:${c.id}`));
    const citations = [...item.citations];
    const participantIds = new Set(item.participantIds);
    for (const r of extraRefs) {
      const k = `${r.type}:${r.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        citations.push(r);
      }
      const found = stmtById.get(r.id);
      if (found) participantIds.add(found.authorId);
    }
    const route: DivergenceRoute = item.category === "goal" ? "clarify-goal" : "decide";
    return {
      ...item,
      bucket: "decide",
      route,
      inform: null,
      citations,
      participantIds: [...participantIds],
    };
  };

  // 1차: 각 agreed 항목 자체의 인용 발언끼리 충돌하는지 검사
  const afterDirect = alignments.map((item) => {
    if (item.bucket !== "agreed") return item;
    const citedByParticipant = new Map<Id, string[]>();
    for (const ref of item.citations) {
      const found = stmtById.get(ref.id);
      if (!found) continue;
      const list = citedByParticipant.get(found.authorId) ?? [];
      list.push(found.stmt.text);
      citedByParticipant.set(found.authorId, list);
    }
    return hasStatementConflict(citedByParticipant) ? promote(item) : item;
  });

  // 2차: 안건 전체에 충돌이 있는데 decide 항목이 하나도 없다면 agreed 항목을 decide로 승격해 묻힘 방지
  const hasAnyDecide = afterDirect.some((a) => a.bucket === "decide" && a.category !== "owner");
  if (!hasAnyDecide && hasStatementConflict(agendaTextsByParticipant)) {
    const allFirstRefs: Ref[] = input.participants
      .map((p) => p.statements[0])
      .filter((s): s is GuardStatement => s !== undefined)
      .map((s) => ({ type: s.type, id: s.id, revision: s.revision }));
    let promotedOne = false;
    return afterDirect.map((item) => {
      if (!promotedOne && item.bucket === "agreed") {
        promotedOne = true;
        return promote(item, allFirstRefs);
      }
      return item;
    });
  }

  return afterDirect;
}
