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

  // 금액(원·달러). 천/만/억 수사는 KO_MULTIPLIERS로 공통 결합하며, 단독 '억'(예: 예산 2억)은 원화 단위로 본다.
  원: { group: "krw", factor: 1 },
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

const KO_MULTIPLIERS: Record<string, number> = {
  천: 1_000,
  만: 10_000,
  십만: 100_000,
  백만: 1_000_000,
  천만: 10_000_000,
  억: 100_000_000,
};
const KO_MULTIPLIER_PATTERN = "천만|백만|십만|천|만|억";

const escapeRe = (u: string) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const KOREAN_UNITS = Object.keys(UNIT_MAP).filter((u) => /[가-힣]/u.test(u)).sort((a, b) => b.length - a.length).map(escapeRe).join("|");
const LATIN_UNITS = Object.keys(UNIT_MAP).filter((u) => !/[가-힣]/u.test(u)).sort((a, b) => b.length - a.length).map(escapeRe).join("|");
const UNIT_KEYS_PATTERN = Object.keys(UNIT_MAP).sort((a, b) => b.length - a.length).map(escapeRe).join("|");

// 한국어 단위 뒤에 바로 붙을 수 있는 조사·어미(명사 합성어 오탐인 '초안·분류·회의·일정' 등은 막는다).
const KO_PARTICLE_TAIL = "(?:(?![A-Za-z가-힣])|(?=(?:이(?:다|고|며|면|라|니|지만|어도|어야)?|가|을|를|은|는|에(?:서)?|으로|로(?:서|써)?|와|과|도|만|씩|마다|까지|부터|동안|쯤|정도|내외|미만|이하|이상|초과|전후|가량|대신|말고|여야|이어야|이면|면|라야|보다|처럼|만큼|짜리|입니다|임)(?![가-힣])))";

// 복합 한글 수사 정규화(예: "1억 5천만 원" → "150000000 원", "1만 5천 명" → "15000 명").
const COMPOUND_EOK_RE = /(\d[\d,]*(?:\.\d+)?)\s*억\s*(\d[\d,]*(?:\.\d+)?)\s*(천만|백만|십만|만)(\s*(?:원|달러|명|인|개|건|회|번|자|점))?/gu;
const COMPOUND_MAN_RE = /(\d[\d,]*(?:\.\d+)?)\s*만\s*(\d[\d,]*(?:\.\d+)?)\s*천(?=\s*(?:원|달러|명|인|개|건|회|번|자|점))/gu;

const CONTRASTED_NUMBER_RE = new RegExp(
  `\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:${KO_MULTIPLIER_PATTERN}))?\\s*(?:${UNIT_KEYS_PATTERN})(?:을|를|이|가)?\\s*(?:대신|말고|(?:이|가)?\\s*아니(?:라|고|ㄴ)|에서\\s+(?=\\d))`,
  "giu",
);

const NUMERIC_UNIT_RE = new RegExp(
  `(?<![A-Za-z0-9_])(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(${KO_MULTIPLIER_PATTERN}))?\\s*(?:(${KOREAN_UNITS})${KO_PARTICLE_TAIL}|(${LATIN_UNITS})(?![A-Za-z]))`,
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
    cleaned = cleaned.replace(COMPOUND_EOK_RE, (_m, eokStr: string, subStr: string, subMult: string, unitTail?: string) => {
      const eok = Number(eokStr.replace(/,/g, ""));
      const sub = Number(subStr.replace(/,/g, ""));
      const mult = KO_MULTIPLIERS[subMult] ?? 10_000;
      if (!Number.isFinite(eok) || !Number.isFinite(sub)) return _m;
      const val = eok * 100_000_000 + sub * mult;
      return unitTail ? `${val}${unitTail}` : `${val}원`;
    });
    cleaned = cleaned.replace(COMPOUND_MAN_RE, (_m, manStr: string, cheonStr: string) => {
      const man = Number(manStr.replace(/,/g, ""));
      const cheon = Number(cheonStr.replace(/,/g, ""));
      if (!Number.isFinite(man) || !Number.isFinite(cheon)) return _m;
      return String(man * 10_000 + cheon * 1_000);
    });
    cleaned = cleaned.replace(CONTRASTED_NUMBER_RE, " ");

    for (const match of cleaned.matchAll(NUMERIC_UNIT_RE)) {
      const num = Number(match[1].replace(/,/g, ""));
      const multRaw = match[2] ?? "";
      const unitRaw = (match[3] ?? match[4] ?? "").toLowerCase();
      if (multRaw && unitRaw === "억") continue;
      const mult = multRaw ? (KO_MULTIPLIERS[multRaw] ?? 1) : 1;
      const spec = UNIT_MAP[unitRaw];
      if (!Number.isFinite(num) || !spec) continue;
      add(spec.group, num * mult * spec.factor);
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

// 이중부정("포함하지 않으면 안 됩니다", "제외하면 안 됩니다", "없으면 안 됩니다")은 강한 긍정이므로 부정 패턴보다 먼저 소비한다.
const DOUBLE_NEGATIVE_AFFIRMATIVE_PATTERNS: readonly RegExp[] = [
  /(?:포함|도입|허용|적용|진행|승인|채택|유지|지원|공개|배포|반영|시행|집행|발효|개편|운영|공고|배정)\s*(?:하지\s*않으면|치\s*않으면|안\s*하면|하지\s*않고는|안\s*하고는)\s*(?:안\s*(?:됩|됨|된|돼|되)|어렵|곤란|불가)/u,
  /(?:포함|도입|허용|적용|진행|승인|채택|유지|지원|공개|배포|반영|시행|집행|발효|개편|운영|공고|배정)\s*(?:하지\s*않을\s*수|치\s*않을\s*수|안\s*할\s*수)\s*없/u,
  /(?:제외|배제|생략|보류|연기|누락)\s*(?:하면|해서는|해선|하는\s*것은|하는\s*건)\s*(?:안\s*(?:됩|됨|된|돼|되)|불가|곤란|어렵|반대)/u,
  /(?:제외|배제|생략|보류|연기)\s*(?:하지\s*말|하지\s*맙시다|하지\s*않아야|말아야)/u,
  /(?:미루|빼|빠지)(?:면|서는|선)\s*(?:안\s*(?:됩|됨|된|돼|되)|불가|곤란|어렵)/u,
  /(?:미루|빼)지\s*(?:말|맙시다|맙|않아야)/u,
  /(?:없으면|없어서는|없어선)\s*안\s*(?:됩|됨|된|돼|되)/u,
];

// 부정된 긍정("포함하지", "찬성하지", "허용하면 안", "진행 불가")을 먼저 잡아 긍정 오탐을 막는다.
const NEGATIVE_PATTERNS: readonly RegExp[] = [
  /(?:포함|도입|허용|적용|진행|승인|채택|유지|지원|공개|배포|시행|집행|발효|개편|운영|공고|배정)\s*(?:하지|치\s*않|안\s*하|하면\s*안|할\s*수\s*없|불가|금지|반대|보류|어렵|무리)/u,
  /(?:찬성|동의)\s*(?:하지\s*않|못|안\s*함|어렵|불가)/u,
  /(?:반대|비동의|불허|불가합니다|불가능|불필요|금지)/u,
  /(?:제외|배제|생략|보류|연기|미루|미룹|빼야|뺍시다|빼자|빼는\s*것|하지\s*말|하지\s*맙시다|안\s*됩니다|안\s*된다)/u,
  /범위\s*밖/u,
  /다음\s*(?:배포|분기|버전|차수|학기|회계연도|달|회차)(?:로|에)\s*(?:미루|넘기|연기|보류)/u,
  /^\s*(?:아니[오요]|아니다|아닙니다|불가|반대)(?:[.!,\s]|$)/u,
];

const AFFIRMATIVE_PATTERNS: readonly RegExp[] = [
  /(?:찬성합니다|찬성임|찬성이다|전적으로\s*동의|동의합니다|동의함)/u,
  /(?:포함|도입|허용|적용|진행|채택|지원|시행|집행|발효|개편|운영|공고|배정)\s*(?:해야|합시다|하자|합니다|하는\s*것으로|하는\s*편이|하는\s*게|필수|필요)/u,
  /(?:넣어야|넣읍시다|넣자|즉시\s*(?:도입|적용|진행|배포|시행|집행|발효|개편|운영|공고|배정)|이번\s*(?:배포|범위|분기|학기|회계연도|달|회차)에\s*(?:포함|넣|반영|시행|집행|배정))/u,
  /반드시\s*(?:포함|도입|적용|지원|허용|진행|시행|집행|발효|개편|운영|공고|배정)/u,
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
    for (const re of DOUBLE_NEGATIVE_AFFIRMATIVE_PATTERNS) {
      if (re.test(residue)) {
        pos++;
        residue = residue.replace(new RegExp(re.source, "gu"), " ");
      }
    }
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

function findConflictingStatementRefs(participants: readonly GuardParticipant[]): { ids: Set<Id>; refs: Ref[] } {
  const ids = new Set<Id>();
  const refs: Ref[] = [];
  const addStmt = (s: GuardStatement) => {
    if (ids.has(s.id)) return;
    ids.add(s.id);
    refs.push({ type: s.type, id: s.id, revision: s.revision });
  };

  const quantByParticipant = participants.map((p) => [p.id, extractNormalizedQuantities(p.statements.map((s) => s.text))] as const);
  const conflictingGroups = new Set<string>();
  for (let i = 0; i < quantByParticipant.length; i++) {
    for (let j = i + 1; j < quantByParticipant.length; j++) {
      const [, qa] = quantByParticipant[i];
      const [, qb] = quantByParticipant[j];
      for (const [group, va] of qa) {
        const vb = qb.get(group);
        if (!vb || va.length === 0 || vb.length === 0) continue;
        const overlaps = va.some((a) => vb.some((b) => Math.abs(a - b) <= 1e-6));
        if (!overlaps) conflictingGroups.add(group);
      }
    }
  }
  if (conflictingGroups.size > 0) {
    for (const p of participants) {
      for (const s of p.statements) {
        const q = extractNormalizedQuantities([s.text]);
        for (const g of q.keys()) {
          if (conflictingGroups.has(g)) {
            addStmt(s);
            break;
          }
        }
      }
    }
  }

  const textsByParticipant = new Map<Id, readonly string[]>();
  for (const p of participants) {
    if (p.statements.length > 0) textsByParticipant.set(p.id, p.statements.map((s) => s.text));
  }
  if (detectPolarityConflict(textsByParticipant)) {
    for (const p of participants) {
      const participantPol = classifyPolarity(p.statements.map((s) => s.text));
      if (participantPol !== "affirmative" && participantPol !== "negative") continue;
      for (const s of p.statements) {
        const sp = classifyPolarity([s.text]);
        if (sp === "affirmative" || sp === "negative") addStmt(s);
      }
    }
  }

  return { ids, refs };
}

/**
 * 정렬 후처리 가드:
 * 1) agreed 항목이 직접 인용한 발언들 사이에 수치+단위 불일치 또는 극성 충돌이 있으면 decide로 승격한다.
 * 2) 이미 decide(owner 제외) 또는 share 항목이 충돌 발언을 다루고 있으면 무관한 agreed 요약을 강제로 변조하지 않는다.
 *    어떤 share/decide 항목에서도 다루지 않은 충돌이 남아 있을 때만 관련 agreed 항목을 decide로 승격하고 빠진 근거 인용을 보강한다.
 */
export function applyConflictGuard<T extends GuardAlignment>(
  input: { participants: readonly GuardParticipant[] },
  alignments: readonly T[],
): T[] {
  const stmtById = new Map<Id, { authorId: Id; stmt: GuardStatement }>();
  for (const p of input.participants) {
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

  // 2차: share 또는 decide(owner 제외)가 이미 다룬 발언을 제외하고도 남은 발언에 충돌이 있을 때만 승격
  const hasAnyDecide = afterDirect.some((a) => a.bucket === "decide" && a.category !== "owner");
  if (!hasAnyDecide) {
    const coveredIds = new Set<Id>(
      afterDirect
        .filter((a) => (a.bucket === "decide" && a.category !== "owner") || a.bucket === "share")
        .flatMap((a) => a.citations.map((c) => c.id)),
    );
    const uncoveredParticipants = input.participants.map((p) => ({
      id: p.id,
      statements: p.statements.filter((s) => !coveredIds.has(s.id)),
    }));
    const uncoveredTexts = new Map<Id, readonly string[]>();
    for (const p of uncoveredParticipants) {
      if (p.statements.length > 0) uncoveredTexts.set(p.id, p.statements.map((s) => s.text));
    }

    if (hasStatementConflict(uncoveredTexts)) {
      const { ids: conflictingIds, refs: conflictingRefs } = findConflictingStatementRefs(uncoveredParticipants);
      const extraRefs = conflictingRefs.length > 0
        ? conflictingRefs
        : uncoveredParticipants
            .map((p) => p.statements[0])
            .filter((s): s is GuardStatement => s !== undefined)
            .map((s) => ({ type: s.type, id: s.id, revision: s.revision }));

      let targetIdx = afterDirect.findIndex(
        (item) => item.bucket === "agreed" && item.citations.some((r) => conflictingIds.has(r.id)),
      );
      if (targetIdx === -1 && coveredIds.size === 0) {
        targetIdx = afterDirect.findIndex((item) => item.bucket === "agreed");
      }
      if (targetIdx !== -1) {
        return afterDirect.map((item, idx) => (idx === targetIdx ? promote(item, extraRefs) : item));
      }
    }
  }

  return afterDirect;
}
