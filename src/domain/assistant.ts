// 우측 패널 AI 회의 도우미 챗봇 계약(요청·응답 스키마).
// 서버는 호출자의 권한으로 걸러진 MeetingView만 참조하며, AI는 초안·조언만 제안하고 결정을 확정하지 않는다.
import { z } from "zod";

export const AssistantTabSchema = z.enum(["overview", "stance", "cases", "triage", "align", "brief", "decisions"]);
export type AssistantTab = z.infer<typeof AssistantTabSchema>;

export const AssistantTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(1500),
});
export type AssistantTurn = z.infer<typeof AssistantTurnSchema>;

export const AssistantRequestSchema = z.object({
  message: z.string().trim().min(1, "질문을 입력해 주세요.").max(1000, "질문은 1,000자까지 입력할 수 있습니다."),
  tab: AssistantTabSchema.default("overview"),
  agendaId: z.string().trim().min(1).max(120).nullable().optional(),
  history: z.array(AssistantTurnSchema).max(8).default([]),
});
export type AssistantRequest = z.infer<typeof AssistantRequestSchema>;

/** AI 모델이 반환하는 구조화 출력(Strict JSON Schema). */
export const AssistantOutputSchema = z.object({
  /** 참석자의 질문에 대한 간결하고 실용적인 한국어 답변(2~5문장). */
  reply: z.string().trim().min(1).max(1200),
  /** 사용자가 우측 메모·입장·이의 입력칸에 바로 넣어 다듬을 수 있는 1~2문장 초안(필요할 때만, 아니면 null). */
  draftSuggestion: z.string().trim().max(500).nullable(),
  /** 이어서 물어볼 만한 짧은 후속 질문(최대 2개). */
  followUps: z.array(z.string().trim().min(1).max(60)).max(2),
});
export type AssistantOutput = z.infer<typeof AssistantOutputSchema>;

export type AssistantSource = "ai" | "demo" | "fixture";

export interface AssistantReply extends AssistantOutput {
  source: AssistantSource;
}
