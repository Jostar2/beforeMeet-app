export const ID_PREFIX = {
  meeting: "mtg", participant: "par", agenda: "agd", artifact: "art", candidate: "cand", card: "card",
  paraphrase: "para", case: "case", answer: "ans", divergence: "div", concern: "con", brief: "brf", briefView: "bvw",
  decision: "dec", action: "act", precedent: "prc", run: "run", event: "evt",
  response: "resp", paste: "pst", summary: "sum", alignment: "aln",
} as const;
export type IdKind = keyof typeof ID_PREFIX;

export const precedentCode = (seq: number) => `BM-${String(seq).padStart(4, "0")}`;

/** "card:card_x" 형태. MeetingView.refIndex 키. */
export const refKey = (ref: { type: string; id: string }) => `${ref.type}:${ref.id}`;
