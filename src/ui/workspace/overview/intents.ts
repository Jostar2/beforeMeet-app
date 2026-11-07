// 머리의 ⋯ 메뉴(회의 동작)가 개요 탭에 넘기는 "열 양식" 표시. navigate("overview", id)의 targetId로 쓴다.
// 개요는 이 id를 받으면 해당 양식을 열고(양식 첫 칸이 포커스를 가져간다) 그 자리로 스크롤한다.
export const INTENT_EDIT_MEETING = "overview-edit-meeting";
export const INTENT_ADD_AGENDA = "overview-add-agenda";
export const INTENT_ADD_PERSON = "overview-add-person";

export type OverviewIntent = typeof INTENT_EDIT_MEETING | typeof INTENT_ADD_AGENDA | typeof INTENT_ADD_PERSON;

const INTENTS: readonly string[] = [INTENT_EDIT_MEETING, INTENT_ADD_AGENDA, INTENT_ADD_PERSON];

export const isOverviewIntent = (id: string | null): id is OverviewIntent => id !== null && INTENTS.includes(id);
