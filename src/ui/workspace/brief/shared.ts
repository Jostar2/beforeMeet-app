"use client";
// 브리프·결정 탭이 함께 쓰는 작은 도구. 담당: B3.

import type { MeetingView } from "@/domain/view-types";
import { meetingPath, personShort, type WorkspaceTab } from "../../format";
import { useNavigationFocus } from "../navFocus";

/**
 * navigate로 들어온 항목(id 속성 = focusId)을 보이게 하고 포커스를 옮긴다. 대상 요소는 tabIndex={-1}을 가진다.
 * 규칙은 navFocus 한 곳(들어온 커밋에서 바로, 대상이 늦게 생기면 포커스를 잃었을 때만). 프레임마다 다시 찾지 않는다.
 */
export function useFocusTarget(focusId: string | null): void {
  useNavigationFocus(focusId, { block: "center" });
}

/** 게시본이 있을 때 양식을 여는 "새 판 게시"(게시 뒤 포커스 대상, 체험 안내·개요 할 일 "게시하러 가기"의 대상) */
export const PUBLISH_OPEN_ID = "brief-publish-open";
/** 처음 게시의 "게시" 버튼(개요 할 일 "게시하러 가기"의 대상. 게시 자리는 문서 끝이다, E4 6차) */
export const PUBLISH_SUBMIT_ID = "brief-publish-submit";

export interface People {
  name: (id: string | null | undefined) => string;
  /** "이름 · 역할" */
  label: (id: string | null | undefined) => string;
  /** "이름(역할)": 메타 줄 안에서 " · " 구분과 섞이지 않게(역할의 괄호는 겹치지 않게 푼다) */
  short: (id: string | null | undefined) => string;
}

/** 참석자 id → 이름. 회의에서 빠진 사람은 "빠진 참석자". */
export function peopleOf(view: Pick<MeetingView, "participants">): People {
  const byId = new Map(view.participants.map((p) => [p.id, p]));
  return {
    name: (id) => (id ? byId.get(id)?.name : undefined) ?? "빠진 참석자",
    label: (id) => {
      const p = id ? byId.get(id) : undefined;
      return p ? `${p.name} · ${p.roleLabel}` : "빠진 참석자";
    },
    short: (id) => {
      const p = id ? byId.get(id) : undefined;
      return p ? personShort(p.name, p.roleLabel) : "빠진 참석자";
    },
  };
}

/** http(s) 주소인지. 그 밖의 링크는 글자로만 보인다(경로 텍스트). */
export const isWebLink = (link: string) => /^https?:\/\/\S+$/i.test(link.trim());

/**
 * 다른 탭으로 가는 글자 링크. 주소는 실제 탭 주소(새 탭으로 열기 가능)이고, 그냥 누르면 navigate로 그 항목까지 옮긴다.
 * 버튼 대신 링크로 둬서 "다른 화면으로 간다"는 뜻을 지킨다.
 */
export function tabHref(token: string, tab: WorkspaceTab): string {
  return meetingPath(token, tab);
}

/** 수정 키 없이 왼쪽 버튼으로 누른 것인지(그때만 화면 안에서 옮긴다). */
export const plainClick = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
