"use client";
// 브리프·결정 탭이 함께 쓰는 작은 도구. 담당: B3.
import { useEffect } from "react";
import type { MeetingView } from "@/domain/view-types";

/** navigate로 들어온 항목(id 속성 = focusId)을 보이게 하고 포커스를 옮긴다. 대상 요소는 tabIndex={-1}을 가진다. */
export function useFocusTarget(focusId: string | null): void {
  useEffect(() => {
    if (!focusId) return;
    let tries = 0;
    let frame = 0;
    const go = () => {
      const el = document.getElementById(focusId);
      if (el) {
        el.scrollIntoView({ block: "center" });
        el.focus({ preventScroll: true });
      } else if (tries++ < 5) {
        frame = requestAnimationFrame(go);
      }
    };
    go();
    return () => cancelAnimationFrame(frame);
  }, [focusId]);
}

export interface People {
  name: (id: string | null | undefined) => string;
  /** "이름 · 역할" */
  label: (id: string | null | undefined) => string;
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
  };
}

/** http(s) 주소인지. 그 밖의 링크는 글자로만 보인다(경로 텍스트). */
export const isWebLink = (link: string) => /^https?:\/\/\S+$/i.test(link.trim());
