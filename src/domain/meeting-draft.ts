// 회의를 만들기 전 자료 분석 계약. 파일 원문과 반환 초안은 DB에 저장하지 않는다.
import { z } from "zod";
import type { Effort } from "./types";

export const MEETING_DRAFT_LIMITS = { files: 20, promptChars: 120_000, agenda: 8 } as const;
const file = z.strictObject({ name: z.string().trim().min(1).max(200), content: z.string().min(1) });
const common = { files: z.array(file).min(1).max(MEETING_DRAFT_LIMITS.files), instruction: z.string().trim().max(2000).optional() };
export const MeetingDraftRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("estimate"), ...common }),
  z.strictObject({ action: z.literal("generate"), ...common, expectedInputHash: z.string().regex(/^[a-f0-9]{64}$/), requestId: z.uuid() }),
]);
export type MeetingDraftInput = Pick<z.infer<typeof MeetingDraftRequestSchema>, "files" | "instruction">;
export type MeetingDraftRequest = z.infer<typeof MeetingDraftRequestSchema>;

const evidence = z.strictObject({ fileIndex: z.number().int().min(0), startLine: z.number().int().min(1), endLine: z.number().int().min(1) });
export const MeetingDraftOutputSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  goal: z.string().trim().min(1).max(2000).nullable(),
  nonGoals: z.string().trim().min(1).max(2000).nullable(),
  successCriteria: z.string().trim().min(1).max(2000).nullable(),
  evidence: z.array(evidence).min(1).max(5),
  agenda: z.array(z.strictObject({ question: z.string().trim().min(1).max(500), context: z.string().trim().min(1).max(2000).nullable(), evidence: z.array(evidence).min(1).max(3) })).max(MEETING_DRAFT_LIMITS.agenda),
  uncertainties: z.array(z.string().trim().min(1).max(500)).max(10),
});
export type MeetingDraftEvidence = z.infer<typeof evidence> & { quote: string };
export type MeetingDraft = Omit<z.infer<typeof MeetingDraftOutputSchema>, "evidence" | "agenda"> & {
  evidence: MeetingDraftEvidence[];
  agenda: { question: string; context: string | null; evidence: MeetingDraftEvidence[] }[];
};
export interface MeetingDraftEstimate {
  requestId: string;
  inputHash: string;
  model: string;
  effort: Effort;
  files: { name: string; chars: number }[];
  runChars: number;
  monthChars: number;
  monthLimit: number;
  monthRemainingAfter: number;
  overageKRW: number;
  blocked: { code: "invalid" | "rate_limited"; message: string } | null;
}
