// 사전 브리프 조립(순수, 결정적). 담당: A2. 명세: docs/spec/domain.md "브리프 조립"
import type {
  AgendaItem, Case, CaseAnswer, Concern, Divergence, Meeting, Paraphrase, Participant, StanceCard, Submission,
} from "./types";
import type { BriefContent } from "./view-types";

export interface BriefInput {
  meeting: Meeting;
  participants: Participant[]; // 삭제되지 않은 참석자
  agenda: AgendaItem[]; // position 순
  submissions: Submission[];
  cards: StanceCard[]; // status "shared"만
  paraphrases: Paraphrase[];
  cases: (Case & { answerTargets: string[] })[]; // draft 제외(open, revealed)
  answers: CaseAnswer[]; // revealed 사례의 답만
  divergences: Divergence[]; // 전부(조립 때 accepted만 쓴다)
  concerns: Concern[]; // open만
  precedents: { id: string; code: string; statement: string; status: "active" | "superseded" }[]; // 이 회의에 연결된 것
}

export function compileBrief(input: BriefInput): BriefContent {
  void input;
  throw new Error("compileBrief: 아직 구현되지 않음");
}
