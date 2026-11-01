"use client";
// 여는 사람: 아직 제출하지 않은 참석자에게 보낼 링크 복사 표.
// 서버는 링크를 뷰로 내려주지 않는다. 회의 생성·추가·재발급 응답의 토큰을 이 탭의 sessionStorage에 두고 거기서 읽는다.
// 저장된 것이 없거나(다른 탭·브라우저) 본인이 새로 받아 옛것이 됐으면 재발급 버튼을 보인다.
import { Check, Copy, RefreshCw } from "lucide-react";
import { useState } from "react";
import type { MeetingView, ParticipantView } from "@/domain/view-types";
import type { TabProps } from "../types";
import { meetingPath } from "../../format";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { issuedLinkStale, needsLanNotice, useHostname, useIssuedLinks, useServerSettings } from "../../store";
import { absoluteUrl, useCopy } from "./hooks";
import { RotateLinkDialog } from "./RotateLink";
import styles from "./Overview.module.css";

export const LAN_NOTICE = "이 서버는 이 컴퓨터에서만 열립니다. 팀원에게 보내려면 npm run start:lan으로 다시 실행하고, 그 주소로 연 뒤 링크를 복사하세요.";
export const LINK_ONCE_NOTICE = "링크는 발급할 때 한 번만 보입니다. 잃어버린 링크는 재발급하세요.";

/** 발급 링크 주소(이 서버 기준 절대 URL). 없거나 옛것이면 null. */
export function useIssuedUrl(view: MeetingView): (p: Pick<ParticipantView, "id">) => string | null {
  const issued = useIssuedLinks(view.meeting.id);
  return (p) => {
    const token = issued[p.id];
    if (!token || issuedLinkStale(view.timeline, p.id, view.me.participantId)) return null;
    return absoluteUrl(meetingPath(token));
  };
}

/** LAN 실행이 아닌데 이 컴퓨터 전용 주소로 열었으면 경고. */
export function LanNotice() {
  const settings = useServerSettings();
  const hostname = useHostname();
  if (!needsLanNotice(settings?.lan ?? null, hostname)) return null;
  return <Alert tone="warn" announce={false} title="팀원이 이 링크를 열 수 없습니다">{LAN_NOTICE}</Alert>;
}

export function SendLinks({ view, send }: { view: MeetingView; send: TabProps["send"] }) {
  const { copied, failed, copy } = useCopy();
  const urlOf = useIssuedUrl(view);
  const [rotating, setRotating] = useState<ParticipantView | null>(null);
  const targets = view.participants.filter((p) => !p.isOrganizer && !p.submittedAt);
  if (!view.me.isOrganizer || targets.length === 0) return null;

  const withUrl = targets.map((p) => ({ p, url: urlOf(p), stale: issuedLinkStale(view.timeline, p.id, view.me.participantId) }));
  const ready = withUrl.filter((x) => x.url);
  const missing = withUrl.filter((x) => !x.url);
  const all = ready.map(({ p, url }) => `${p.name}(${p.roleLabel}): ${url}`).join("\n");
  const failedName = targets.find((p) => p.id === failed)?.name;

  return (
    <Card as="section" aria-labelledby="send-links-title" className={styles.send}>
      <div className={styles.sendHead}>
        <h2 id="send-links-title" className={styles.sendTitle}>참석자에게 링크를 보내세요</h2>
        {ready.length > 0 ? (
          <Button size="sm" icon={copied === "all" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />} onClick={() => void copy("all", all)}>
            {copied === "all" ? "모두 복사함" : `${ready.length}개 모두 복사`}
          </Button>
        ) : null}
      </div>
      <LanNotice />
      <p className={styles.muted}>
        링크마다 그 참석자로 행동합니다. 본인에게만 따로 보내세요. 아직 입장을 내지 않은 {targets.length}명입니다.
      </p>
      {ready.length > 0 ? (
        <ul className={styles.linkRows}>
          {ready.map(({ p, url }) => {
            const inputId = `send-link-${p.id}`;
            return (
              <li key={p.id} className={styles.linkRow}>
                <label htmlFor={inputId} className={styles.linkWho}><strong>{p.name}</strong> · {p.roleLabel}</label>
                <input id={inputId} className={styles.linkInput} readOnly value={url!} onFocus={(e) => e.currentTarget.select()} />
                <Button size="sm" onClick={() => void copy(p.id, url!)} aria-label={`${p.name} 링크 복사`}
                  icon={copied === p.id ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}>
                  {copied === p.id ? "복사함" : "복사"}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {missing.length > 0 ? (
        <>
          <p className={styles.muted}>{LINK_ONCE_NOTICE}</p>
          <ul className={styles.linkRows}>
            {missing.map(({ p, stale }) => (
              <li key={p.id} className={styles.linkRow}>
                <span className={styles.linkWho}><strong>{p.name}</strong> · {p.roleLabel}</span>
                <span className={styles.muted}>{stale ? "본인이 링크를 새로 받아 내가 가진 링크는 열리지 않습니다." : "이 탭에 저장된 링크가 없습니다."}</span>
                <Button size="sm" variant="ghost" icon={<RefreshCw size={13} aria-hidden="true" />} onClick={() => setRotating(p)} aria-label={`${p.name} 링크 재발급`}>재발급</Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <LiveRegion>
        {copied ? <span className="sr-only">링크를 복사했습니다.</span> : null}
        {failed ? <Alert tone="warn" announce={false}>{failed === "all" ? "링크를" : `${failedName ?? "참석자"} 링크를`} 복사하지 못했습니다. 칸을 눌러 직접 복사하세요.</Alert> : null}
      </LiveRegion>
      <RotateLinkDialog target={rotating} meetingId={view.meeting.id} send={send} onClose={() => setRotating(null)} />
    </Card>
  );
}
