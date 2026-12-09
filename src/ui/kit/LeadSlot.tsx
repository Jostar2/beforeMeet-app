"use client";
// 탭 머리(StageLead)의 받침 줄 자리를 바깥 틀이 채우는 통로. 작업공간 틀이 체험 안내 한 줄("체험 n/5 · 할 일" + 바로 가기)을 넣으면
// 그 탭의 StageLead가 받침 줄 대신 그것을 그린다(E4 6차: 탭 머리 = 제목 한 줄 + 받침 한 줄). 이 부품은 무엇이 들어오는지 모른다.
// 넣을지는 틀이 그리는 그 자리에서 정한다(효과로 세지 않는다: 탭을 옮긴 첫 그림부터 안내가 한 자리에만 있어야 그 커밋의 포커스 대체가 안내를 찾는다).
import { createContext, useContext, type ReactNode } from "react";

const LeadSlotContext = createContext<ReactNode>(null);

/** node가 있으면 아래 StageLead(slot을 끄지 않은 것)가 받침 줄로 그린다. */
export function LeadSlotProvider({ node, children }: { node: ReactNode; children: ReactNode }) {
  return <LeadSlotContext.Provider value={node}>{children}</LeadSlotContext.Provider>;
}

/** StageLead용: 이 머리가 받침 줄로 그릴 것. 받지 않거나(enabled false) 넘어온 것이 없으면 null. */
export function useLeadSlot(enabled = true): ReactNode | null {
  const node = useContext(LeadSlotContext);
  return enabled && node ? node : null;
}
