"use client";
// 본인 링크 새로 받기(rotate-own-link). 여는 사람이 보낸 링크는 여는 사람도 갖고 있다.
// 새로 받으면 옛 링크(여는 사람이 가진 사본 포함)는 열리지 않고, 나만 이 화면을 연다.
// - 여는 사람이 아닌 참석자가 처음 열면 개요 큰 문장 아래 알림 한 줄(OwnLinkNotice, 문장 14/22). 닫으면 참석자별로 기억한다(localStorage).
// - 닫은 뒤에도 머리의 ⋯ 메뉴(회의 동작)에서 같은 동작을 확인 대화상자(OwnLinkRotateDialog)와 함께 쓴다.
// - 새로 받은 직후 새 주소에서 "새 링크를 복사·북마크하세요"(OwnLinkRotated).
import { Check, Copy, KeyRound, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import type { MeetingView } from "@/domain/view-types";
import { ApiError } from "../api";
import { meetingPath } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Dialog } from "../kit/Dialog";
import { DoneNote } from "../kit/DoneNote";
import {
  clearOwnLinkRotated, dismissOwnLinkNotice, markOwnLinkRotated, removeIssuedLink, removeLink, saveLink,
  useOwnLinkJustRotated, useOwnLinkNoticeDismissed,
} from "../store";
import { absoluteUrl, useAction, useCopy } from "./overview/hooks";
import type { TabProps } from "./types";
import styles from "./OwnLink.module.css";

export const OWN_LINK_TITLE = "내 링크 안내";
export const OWN_LINK_NOTICE = "이 링크는 여는 사람도 갖고 있습니다. 새로 받으면 나만 열 수 있습니다.";
export const OWN_LINK_BUTTON = "내 링크 새로 받기";

/** rotate-own-link → 새 토큰 저장, 옛 링크 저장 삭제, 새 주소로 이동(탭 유지). */
function useRotateOwnLink(view: MeetingView, token: string, send: TabProps["send"]) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const action = useAction();
  const run = () => action.run(async () => {
    const result = await send<{ token?: string }>({ type: "rotate-own-link" });
    const next = typeof result?.token === "string" ? result.token : null;
    if (!next) throw new ApiError("internal", "새 링크를 받지 못했습니다. 다시 시도하세요.", 200);
    const me = view.me.participantId;
    saveLink({ token: next, meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel });
    removeLink(token);
    removeIssuedLink(view.meeting.id, me); // 이 브라우저가 여는 사람 탭이기도 했다면 옛 발급 링크를 지운다
    dismissOwnLinkNotice(me);
    markOwnLinkRotated(me);
    const tab = searchParams.get("tab");
    router.replace(tab ? `${meetingPath(next)}?tab=${encodeURIComponent(tab)}` : meetingPath(next), { scroll: false });
  });
  return { run, pending: action.pending, error: action.error, clear: action.clear };
}

/** 개요 큰 문장 아래 알림 한 줄: 처음 연 참석자에게 한 번. 상자 1단(안에 상자를 넣지 않는다). 제목 글자 없이 열쇠 아이콘 + 문장, 영역 이름은 "내 링크 안내". */
export function OwnLinkNotice({ view, token, send }: Pick<TabProps, "view" | "token" | "send">) {
  const me = view.me.participantId;
  const dismissed = useOwnLinkNoticeDismissed(me);
  const justRotated = useOwnLinkJustRotated(me);
  const rotate = useRotateOwnLink(view, token, send);
  // 초대코드로 직접 합류(participant.joined)했거나 이미 본인 링크를 새로 받았으면 여는 사람에게 사본이 없다(타임라인 최신순).
  const latestLinkEvent = view.timeline.find(
    (e) => e.targetId === me && (e.type === "participant.joined" || e.type === "participant.link-claimed" || e.type === "participant.link-rotated"),
  );
  const selfOwned = latestLinkEvent?.type === "participant.joined" || latestLinkEvent?.type === "participant.link-claimed";
  if (view.me.isOrganizer || dismissed || justRotated || selfOwned) return null;
  return (
    <section aria-label={OWN_LINK_TITLE} className={styles.notice}>
      <KeyRound size={16} className={styles.noticeIcon} aria-hidden="true" />
      <div className={styles.noticeText}>
        <p className={styles.noticeSentence}>{OWN_LINK_NOTICE}</p>
        {rotate.error ? <p className={styles.noticeError} role="alert">{rotate.error}</p> : null}
      </div>
      <div className={styles.noticeActions}>
        <Button size="sm" variant="ghost" onClick={() => { if (!rotate.pending) void rotate.run(); }} disabled={rotate.pending} loading={rotate.pending} loadingLabel="받는 중">{OWN_LINK_BUTTON}</Button>
        <Button variant="ghost" size="sm" onClick={() => dismissOwnLinkNotice(me)} disabled={rotate.pending}>닫기</Button>
      </div>
    </section>
  );
}

/** 새로 받은 직후(새 주소): 복사·북마크 안내. 초록 상자 대신 DoneNote 한 줄로 알리고 닫을 때까지 보인다(이 탭에만). */
export function OwnLinkRotated({ view, token }: Pick<TabProps, "view" | "token">) {
  const me = view.me.participantId;
  const justRotated = useOwnLinkJustRotated(me);
  const { copied, failed, copy } = useCopy();
  if (!justRotated) return null;
  const url = absoluteUrl(meetingPath(token));
  return (
    <>
      <DoneNote
        announce
        action={
          <span className={styles.noticeActions}>
            <Button size="sm" onClick={() => void copy("own", url)} icon={copied === "own" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}>
              {copied === "own" ? "복사함" : "새 링크 복사"}
            </Button>
            <Button size="sm" variant="ghost" aria-label="알림 닫기" icon={<X size={14} aria-hidden="true" />} onClick={() => clearOwnLinkRotated(me)} />
          </span>
        }
      >
        <strong className={styles.noticeTitle}>내 링크를 새로 받았습니다</strong>{" "}
        예전 링크는 더 이상 열리지 않습니다. 이 주소를 북마크하거나 복사해 두세요. 이 브라우저의 내 회의에는 새 링크로 저장했습니다.
      </DoneNote>
      <LiveRegion>{failed ? <span className={styles.noticeError}>복사하지 못했습니다. 주소창의 주소를 직접 복사하세요.</span> : copied ? <span className="sr-only">링크를 복사했습니다.</span> : null}</LiveRegion>
    </>
  );
}

/** 머리 ⋯ 메뉴의 "내 링크 새로 받기": 확인 대화상자. 여는 사람이 아닌 참석자만. */
export function OwnLinkRotateDialog({ open, view, token, send, onClose }: Pick<TabProps, "view" | "token" | "send"> & { open: boolean; onClose: () => void }) {
  const rotate = useRotateOwnLink(view, token, send);
  return (
    <Dialog
      open={open}
      title={OWN_LINK_BUTTON}
      description={`${OWN_LINK_NOTICE} 지금 링크와 회의를 연 사람이 가진 사본은 바로 열리지 않게 됩니다. 입장과 답은 그대로 남습니다.`}
      confirmLabel="새로 받기"
      loading={rotate.pending}
      onCancel={() => { rotate.clear(); onClose(); }}
      onConfirm={async () => { if (await rotate.run()) onClose(); }}
    >
      {rotate.error ? <Alert tone="error">{rotate.error}</Alert> : null}
    </Dialog>
  );
}
