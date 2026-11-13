// 내 입장 탭의 순수 도우미: 파일 종류 추정, 후보 묶기, 제출 잠금 이유, 상대이해 요약.
import type { AgendaItem, ArtifactKind, Paraphrase, ParaphraseStatus, StanceCandidate, StanceCard } from "@/domain/types";

/** 올릴 수 있는 텍스트 확장자(소문자, 점 포함). 바이너리는 v0 범위 밖. */
export const TEXT_EXTENSIONS = [
  ".md", ".markdown", ".txt", ".text", ".log", ".json", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".properties",
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".sql", ".css", ".scss", ".html", ".htm", ".csv", ".tsv", ".xml",
  ".sh", ".bash", ".zsh", ".go", ".java", ".kt", ".kts", ".swift", ".rb", ".rs", ".php", ".c", ".h", ".cpp", ".hpp", ".cs",
  ".vue", ".svelte", ".graphql", ".gql", ".proto", ".tf", ".dockerfile", ".gradle", ".r", ".scala", ".dart", ".lua",
] as const;

/** 서버 사이드 파싱이 필요한 바이너리 확장자. */
export const PARSE_EXTENSIONS = [".docx", ".pdf"] as const;
/** 무료 요금제(텍스트만)의 파일 고르기 accept. */
export const TEXT_ACCEPT_ATTR = TEXT_EXTENSIONS.join(",");
export type ParseExtension = (typeof PARSE_EXTENSIONS)[number];

export const isParseFileName = (name: string): boolean =>
  (PARSE_EXTENSIONS as readonly string[]).includes(extensionOf(name));

export const ACCEPT_ATTR = [...TEXT_EXTENSIONS, ...PARSE_EXTENSIONS].join(",");

const CODE = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".sql", ".css", ".scss", ".html", ".htm", ".sh", ".bash", ".zsh", ".go", ".java", ".kt", ".kts", ".swift", ".rb", ".rs", ".php", ".c", ".h", ".cpp", ".hpp", ".cs", ".vue", ".svelte", ".graphql", ".gql", ".proto", ".r", ".scala", ".dart", ".lua"]);
const CONFIG = new Set([".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".properties", ".tf", ".dockerfile", ".gradle", ".xml"]);

export function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower === "dockerfile" || lower.endsWith("/dockerfile")) return ".dockerfile";
  const dot = lower.lastIndexOf(".");
  return dot > 0 ? lower.slice(dot) : "";
}

export const isTextFileName = (name: string) => (TEXT_EXTENSIONS as readonly string[]).includes(extensionOf(name));

/** 파일 이름으로 종류를 짐작한다(사용자가 고칠 수 있다). */
export function guessKind(name: string): ArtifactKind {
  const ext = extensionOf(name);
  const lower = name.toLowerCase();
  if ((ext === ".json" || ext === ".jsonl" || ext === ".md" || ext === ".txt") && /(chat|conversation|대화|claude|gpt)/.test(lower)) return "ai-chat";
  if (CODE.has(ext)) return "code";
  if (CONFIG.has(ext) || ext === ".json") return "config";
  if (/(design|디자인|figma)/.test(lower)) return "design-note";
  if ([".md", ".markdown", ".txt", ".text", ".csv", ".tsv", ".log", ".docx", ".pdf"].includes(ext)) return "doc";
  return "other";
}

export const byteLength = (s: string) => new Blob([s]).size;

export function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

export interface CandidateGroup { agendaId: string | null; title: string; items: StanceCandidate[] }

/** 남은(pending·deferred) 후보를 안건 순서로 묶는다. 안건 없는 후보는 맨 뒤 "안건 없음". 지운 안건을 가리키면 "안건 없음"으로. */
export function groupOpenCandidates(candidates: readonly StanceCandidate[], agenda: readonly AgendaItem[]): CandidateGroup[] {
  const open = candidates.filter((c) => c.status === "pending" || c.status === "deferred");
  const known = new Set(agenda.map((a) => a.id));
  const groups: CandidateGroup[] = agenda.map((a, i) => ({
    agendaId: a.id,
    title: `${i + 1}. ${a.question}`,
    items: open.filter((c) => c.agendaId === a.id),
  }));
  groups.push({ agendaId: null, title: "안건 없음", items: open.filter((c) => c.agendaId === null || !known.has(c.agendaId)) });
  return groups.filter((g) => g.items.length > 0);
}

/** 제출 잠금 이유. 빈 배열이면 제출할 수 있다. 서버 조건(submit-stance)과 같다. */
export function submitBlockers(candidates: readonly StanceCandidate[], myCards: readonly StanceCard[]): string[] {
  const reasons: string[] = [];
  const pending = candidates.filter((c) => c.status === "pending").length;
  if (pending > 0) reasons.push(`확인하지 않은 입장 후보가 ${pending}개 남았습니다. 포함·제외·보류 중 하나를 고르세요.`);
  if (!myCards.some((c) => c.kind === "goal" && c.status !== "withdrawn")) reasons.push("목적 이해 카드가 없습니다. 이 회의의 목적을 내 말로 적으세요.");
  return reasons;
}

/** 제출하면 공유될 카드(draft·shared). */
export const cardsToShare = (myCards: readonly StanceCard[]) => myCards.filter((c) => c.status !== "withdrawn");

/** 카드 하나의 상대이해 상태: 지금 판에 대한 바꿔 말하기 중 확인 대기 > 확인 > 거절 > 바뀜 > 없음. */
export function understandingOf(card: StanceCard, paraphrases: readonly Paraphrase[]): { state: ParaphraseStatus | "none"; count: number } {
  const mine = paraphrases.filter((p) => p.cardId === card.id);
  const current = mine.filter((p) => p.cardRevision === card.revision && p.status !== "stale");
  for (const s of ["pending", "confirmed", "rejected"] as const) {
    const n = current.filter((p) => p.status === s).length;
    if (n > 0) return { state: s, count: n };
  }
  if (mine.length > 0) return { state: "stale", count: mine.length };
  return { state: "none", count: 0 };
}

/** 목적 이해 카드 문장: "목적을 내 말로" + "내 역할에서의 성공 기준"을 한 문장 묶음으로. */
export function goalCardText(purpose: string, success: string): string {
  const p = purpose.trim();
  const s = success.trim();
  return s ? `${p}\n내 역할에서의 성공 기준: ${s}` : p;
}

export const lineLabel = (n: number) => `${n}줄`;

/** 제출 전 단계: 1 작업물 → 2 후보 확인 → 3 제출. 후보를 뽑는 중이거나 남은 후보가 있으면 2, 아무것도 없으면 1. */
export type StanceStep = 1 | 2 | 3;
export function currentStep(candidates: readonly StanceCandidate[], myCards: readonly StanceCard[], extracting: boolean): StanceStep {
  if (extracting || candidates.some((c) => c.status === "pending")) return 2;
  if (candidates.length === 0 && myCards.length === 0) return 1;
  return 3;
}

/** 메타 줄용 짧은 안건 이름: 목적 이해 / 안건 n / 안건 없음. */
export function agendaShort(agendaId: string | null, agenda: readonly AgendaItem[], noneLabel = "안건 없음"): string {
  if (agendaId === null) return "목적 이해";
  const i = agenda.findIndex((a) => a.id === agendaId);
  return i >= 0 ? `안건 ${i + 1}` : noneLabel;
}

/** 버튼 이름 등에 붙이는 짧은 발췌. */
export const clip = (s: string, n = 24) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n)}…` : one;
};
