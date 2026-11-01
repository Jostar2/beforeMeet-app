"use client";
// 본인 링크 새로 받기(rotate-own-link). 여는 사람이 보낸 링크는 여는 사람도 갖고 있다.
// 새로 받으면 옛 링크(여는 사람이 가진 사본 포함)는 열리지 않고, 나만 이 화면을 연다.
// - 여는 사람이 아닌 참석자가 처음 열면 안내 카드(OwnLinkNotice). 닫으면 참석자별로 기억한다(localStorage).
// - 개요의 "내 링크"(OwnLinkSection)에도 같은 동작.
// - 새로 받은 직후 새 주소에서 "새 링크를 복사·북마크하세요"(OwnLinkRotated).
import { Check, Copy, KeyRound } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import type { MeetingView } from "@/domain/view-types";
import { ApiError } from "../api";
import { meetingPath } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Card, Section } from "../kit/Card";
import { Dialog } from "../kit/Dialog";
import {
  clearOwnLinkRotated, dismissOwnLinkNotice, markOwnLinkRotated, removeIssuedLink, removeLink, saveLink,
  useOwnLinkJustRotated, useOwnLinkNoticeDismissed,
} from "../store";
import { absoluteUrl, useAction, useCopy } from "./overview/hooks";
import type { TabProps } from "./types";
import styles from "./Workspace.module.css";

export const OWN_LINK_NOTICE = "이 링크는 회의를 연 사람도 받은 링크입니다. 내 링크를 새로 받으면 나만 이 화면을 열 수 있습니다.";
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

/** 작업공간 맨 위: 처음 연 참석자에게 한 번. */
export function OwnLinkNotice({ view, token, send }: Pick<TabProps, "view" | "token" | "send">) {
  const me = view.me.participantId;
  const dismissed = useOwnLinkNoticeDismissed(me);
  const justRotated = useOwnLinkJustRotated(me);
  const rotate = useRotateOwnLink(view, token, send);
  if (view.me.isOrganizer || dismissed || justRotated) return null;
  return (
    <Card as="section" aria-labelledby="own-link-title" className={styles.ownLink}>
      <h2 id="own-link-title" className={styles.ownLinkTitle}><KeyRound size={15} aria-hidden="true" />내 링크 안내</h2>
      <p>{OWN_LINK_NOTICE}</p>
      {rotate.error ? <Alert tone="error">{rotate.error}</Alert> : null}
      <div className={styles.ownLinkActions}>
        <Button variant="primary" size="sm" onClick={() => void rotate.run()} loading={rotate.pending} loadingLabel="받는 중">{OWN_LINK_BUTTON}</Button>
        <Button variant="ghost" size="sm" onClick={() => dismissOwnLinkNotice(me)} disabled={rotate.pending}>닫기</Button>
      </div>
    </Card>
  );
}

/** 새로 받은 직후(새 주소): 복사·북마크 안내. 닫을 때까지 보인다(이 탭에만). */
export function OwnLinkRotated({ view, token }: Pick<TabProps, "view" | "token">) {
  const me = view.me.participantId;
  const justRotated = useOwnLinkJustRotated(me);
  const { copied, failed, copy } = useCopy();
  if (!justRotated) return null;
  const url = absoluteUrl(meetingPath(token));
  return (
    <Alert
      tone="success"
      title="내 링크를 새로 받았습니다"
      onDismiss={() => clearOwnLinkRotated(me)}
      action={
        <Button size="sm" onClick={() => void copy("own", url)} icon={copied === "own" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}>
          {copied === "own" ? "복사함" : "새 링크 복사"}
        </Button>
      }
    >
      예전 링크는 더 이상 열리지 않습니다. 이 주소를 북마크하거나 복사해 두세요. 이 브라우저의 내 회의에는 새 링크로 저장했습니다.
      <LiveRegion>{failed ? <span>복사하지 못했습니다. 주소창의 주소를 직접 복사하세요.</span> : copied ? <span className="sr-only">링크를 복사했습니다.</span> : null}</LiveRegion>
    </Alert>
  );
}

/** 개요 오른쪽: 내 링크 새로 받기(확인 대화상자). 여는 사람이 아닌 참석자만. */
export function OwnLinkSection({ view, token, send }: Pick<TabProps, "view" | "token" | "send">) {
  const [confirming, setConfirming] = useState(false);
  const rotate = useRotateOwnLink(view, token, send);
  if (view.me.isOrganizer) return null;
  return (
    <Section id="overview-own-link" title="내 링크" description={OWN_LINK_NOTICE}>
      <div>
        <Button size="sm" icon={<KeyRound size={13} aria-hidden="true" />} onClick={() => { rotate.clear(); setConfirming(true); }}>{OWN_LINK_BUTTON}</Button>
      </div>
      <Dialog
        open={confirming}
        title={OWN_LINK_BUTTON}
        description="지금 링크와 회의를 연 사람이 가진 사본은 바로 열리지 않게 됩니다. 새 링크로 이 화면을 다시 엽니다. 입장과 답은 그대로 남습니다."
        confirmLabel="새로 받기"
        loading={rotate.pending}
        onCancel={() => setConfirming(false)}
        onConfirm={async () => { if (await rotate.run()) setConfirming(false); }}
      >
        {rotate.error ? <Alert tone="error">{rotate.error}</Alert> : null}
      </Dialog>
    </Section>
  );
}
