// 바꿔 말하기 거절 신호 → "같은 말, 다른 뜻" 직접 추가 양식의 초안. 순수 함수.
import type { Paraphrase, StanceCard } from "@/domain/types";

export interface DivergencePrefill {
  /** 신호 id(양식을 다시 만들 때 key로 쓴다) */
  key: string;
  agendaId: string | null;
  category: "term";
  /** 미리 고를 인용 key(CreateDivergence의 "card:<id>") */
  picked: string[];
  participantIds: string[];
  summary: string;
}

const clip = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** 거절된 바꿔 말하기와 그 카드로 초안을 만든다. 카드 주인·바꿔 말한 사람 두 명, 카드 인용, 분류 term. */
export function termPrefill(
  p: Pick<Paraphrase, "id" | "authorId" | "text" | "reason">,
  card: Pick<StanceCard, "id" | "agendaId" | "participantId" | "text">,
  names: { owner: string; author: string },
): DivergencePrefill {
  const reason = p.reason?.trim();
  return {
    key: p.id,
    agendaId: card.agendaId,
    category: "term",
    picked: [`card:${card.id}`],
    participantIds: [...new Set([card.participantId, p.authorId])],
    summary: `${names.author}은(는) ${names.owner}의 “${clip(card.text)}”를 “${clip(p.text)}”로 읽었고, ${names.owner}은(는) ${reason ? `“${clip(reason)}”라며 ` : ""}맞지 않다고 했습니다.`,
  };
}
