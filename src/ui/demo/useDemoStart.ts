"use client";
// 체험 회의 만들기: POST /api/demo → 받은 방문자 토큰을 이 브라우저에 저장 → 작업공간. 홈과 체험 완료 카드가 같이 쓴다.
// 새로 만들면 이 브라우저에 저장된 이전 체험 링크는 목록에서 뺀다(체험이 목록에 쌓이지 않게). 서버의 체험 회의는 보관 기한에 정리된다.
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { createDemo, errorMessage, getView } from "../api";
import { meetingPath } from "../format";
import { DEMO_TEXT } from "../labels";
import { getSavedLinks, removeLink, saveLink } from "../store";

export function useDemoStart() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  async function start() {
    if (busy.current) return; // 중복 클릭 방지(로딩 표시 전에 두 번 눌려도 한 번만 만든다)
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const created = await createDemo();
      // 저장할 제목·역할·보관 기한은 뷰에서 읽는다. 뷰를 못 읽어도 링크는 저장한다(작업공간이 열리면 다시 맞춘다).
      const meta = await getView(created.token).then(
        (view) => ({ title: view.meeting.title, roleLabel: view.me.roleLabel, ...(view.demo ? { demoExpiresAt: view.demo.expiresAt } : {}) }),
        () => ({ title: DEMO_TEXT.start, roleLabel: "" }),
      );
      for (const old of getSavedLinks()) {
        if (old.demoExpiresAt && old.token !== created.token) removeLink(old.token);
      }
      saveLink({ token: created.token, meetingId: created.meetingId, ...meta });
      router.push(meetingPath(created.token)); // 이동이 끝날 때까지 로딩 표시를 유지한다
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
      busy.current = false;
    }
  }
  return { start: () => void start(), pending, error, clearError: () => setError(null) };
}
