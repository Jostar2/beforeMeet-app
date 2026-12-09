"use client";
// 여는 사람: 아직 제출하지 않은 참석자에게 보낼 링크. 개요 맨 위 보조 알림 한 개(내 링크 안내와 같은 모양, 상자 없음).
// 한 줄 요약 + "모두 복사"만 늘 보이고, 참석자별 줄(복사 칸·재발급)은 접어 둔다. 이 탭에 발급 링크가 있으면(방금 만든 직후) 펼쳐서 연다.
// 재발급은 참석자 목록 행의 ⋯ 메뉴에도 있다.
// 서버는 링크를 뷰로 내려주지 않는다. 회의 생성·추가·재발급 응답의 토큰을 이 탭의 sessionStorage에 두고 거기서 읽는다.
// 저장된 것이 없거나(다른 탭·브라우저) 본인이 새로 받아 옛것이 됐으면 재발급 버튼을 보인다.
import { Check, Copy, MessageSquareText, Send, Share2, TriangleAlert } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import type { MeetingView, ParticipantView } from "@/domain/view-types";
import type { TabProps } from "../types";
import { meetingPath } from "../../format";
import { LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { RoleToken } from "../../kit/RoleToken";
import { rolePerson } from "../../role";
import { issuedLinkStale, needsLanNotice, useHostname, useIssuedLinks, useServerSettings } from "../../store";
import { absoluteUrl, useCopy } from "./hooks";
import { RotateLinkDialog } from "./RotateLink";
import { useFocusAfterAction } from "../navFocus";
import notice from "../Workspace.module.css";
import styles from "./Overview.module.css";

// 사용자 말로(E4 4차 일반 회의 비평 5번): 실행 명령 대신 무엇을 해야 하는지. 팀에 여는 방법(npm run start:lan)은 docs/spec/architecture.md
export const LAN_NOTICE = "이 주소는 이 컴퓨터에서만 열립니다. 팀원과 쓰려면 서버를 팀에 연 주소로 다시 열고, 그 주소에서 링크를 복사하세요.";
export const LINK_ONCE_NOTICE = "링크는 발급할 때 한 번만 보입니다. 잃어버린 링크는 재발급하세요.";

const noopSub = () => () => {};
function supportsMobileShare(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  return window.matchMedia?.("(pointer: coarse)").matches ?? false;
}

/** 메신저(Slack·카카오톡·이메일)에 바로 붙여넣을 1:1 개인 초대 문구. */
export function buildInviteMessage(
  meetingTitle: string,
  p: Pick<ParticipantView, "name" | "roleLabel">,
  url: string,
): string {
  return [
    `[${meetingTitle}] 사전 입장 조율 초대`,
    `${p.name}(${p.roleLabel}) 님 전용 링크입니다. 제출 전까지 작성 내용은 본인만 볼 수 있으며, 모두 제출한 뒤 갈린 지점만 추려 회의합니다.`,
    url,
  ].join("\n");
}

/** 발급 링크 주소(이 서버 기준 절대 URL). 없거나 옛것이면 null. */
export function useIssuedUrl(view: MeetingView): (p: Pick<ParticipantView, "id">) => string | null {
  const issued = useIssuedLinks(view.meeting.id);
  return (p) => {
    const token = issued[p.id];
    if (!token || issuedLinkStale(view.timeline, p.id, view.me.participantId)) return null;
    return absoluteUrl(meetingPath(token));
  };
}

/** LAN 실행이 아닌데 이 컴퓨터 전용 주소로 열었으면 경고 한 줄(상자 없이 주의색 글자). */
export function LanNotice() {
  const settings = useServerSettings();
  const hostname = useHostname();
  if (!needsLanNotice(settings?.lan ?? null, hostname)) return null;
  return (
    <p className={[notice.noticeWarn, styles.lan, styles.sentence].join(" ")}>
      <TriangleAlert size={14} aria-hidden="true" />
      <span><span className={styles.strong}>팀원이 이 링크를 열 수 없습니다.</span> {LAN_NOTICE}</span>
    </p>
  );
}

export function SendLinks({ view, send }: { view: MeetingView; send: TabProps["send"] }) {
  const { copied, failed, copy } = useCopy();
  const canShare = useSyncExternalStore(noopSub, supportsMobileShare, () => false);
  const urlOf = useIssuedUrl(view);
  const [rotating, setRotating] = useState<ParticipantView | null>(null);
  // 재발급하면 누른 "재발급" 버튼이 새 링크 칸으로 바뀌어 사라진다: 포커스를 잃었으면 그 사람의 새 링크 칸으로(E4 6차 확인 중 발견, main에도 있던 결함)
  const focusAfter = useFocusAfterAction();
  const targets = view.participants.filter((p) => !p.isOrganizer && !p.submittedAt);
  if (!view.me.isOrganizer || targets.length === 0) return null;

  const withUrl = targets.map((p) => ({ p, url: urlOf(p), stale: issuedLinkStale(view.timeline, p.id, view.me.participantId) }));
  const ready = withUrl.filter((x) => x.url);
  const missing = withUrl.filter((x) => !x.url);
  const all = ready.map(({ p, url }) => `${p.name}(${p.roleLabel}): ${url}`).join("\n");
  const failedId = failed?.startsWith("invite:") ? failed.slice("invite:".length) : failed;
  const failedName = targets.find((p) => p.id === failedId)?.name;

  async function shareInvite(p: ParticipantView, url: string) {
    const text = buildInviteMessage(view.meeting.title, p, url);
    try {
      await navigator.share({ title: `${view.meeting.title} — ${p.name} 님 초대`, text, url });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      await copy(`invite:${p.id}`, text);
    }
  }

  const summary = [
    ready.length > 0 ? `복사할 링크 ${ready.length}` : null,
    missing.length > 0 ? `재발급 필요 ${missing.length}` : null,
  ].filter(Boolean).join(" · ");

  return (
    <section aria-labelledby="send-links-title" className={[notice.notice, styles.send].join(" ")}>
      <Send size={16} className={notice.noticeIcon} aria-hidden="true" />
      <div className={notice.noticeText}>
        <div className={notice.noticeLine}>
          <h2 id="send-links-title" className={notice.noticeTitle}>참석자에게 링크를 보내세요</h2>
          <p className={[notice.noticeBody, styles.sentence].join(" ")}>아직 입장을 내지 않은 {targets.length}명. 링크마다 그 참석자로 행동하니 본인에게만 따로 보내세요.</p>
        </div>
        <LanNotice />
      </div>
      {ready.length > 0 ? (
        <div className={notice.noticeActions}>
          <Button size="sm" icon={copied === "all" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} onClick={() => void copy("all", all)}>
            {copied === "all" ? "모두 복사함" : `${ready.length}개 모두 복사`}
          </Button>
        </div>
      ) : null}
      <Collapsible title="참석자별 링크" summary={summary} defaultOpen={ready.length > 0} className={styles.linkFold}>
        {missing.length > 0 ? <p className={[notice.noticeBody, styles.sentence].join(" ")}>{LINK_ONCE_NOTICE}</p> : null}
        <ul className={styles.linkRows}>
          {ready.map(({ p, url }) => {
            const inputId = `send-link-${p.id}`;
            const inviteKey = `invite:${p.id}`;
            const inviteCopied = copied === inviteKey;
            const linkCopied = copied === p.id;
            const who = rolePerson(view, p.id);
            return (
              <li key={p.id} className={styles.linkRow}>
                <div className={styles.linkPassHead}>
                  <RoleToken tone={who.tone} initial={who.initial} size="sm" hollow />
                  <label htmlFor={inputId} className={styles.linkWho}>{p.name} · {p.roleLabel}</label>
                </div>
                <input id={inputId} className={styles.linkInput} readOnly value={url!} onFocus={(e) => e.currentTarget.select()} />
                <div className={styles.linkActions}>
                  <Button size="sm" variant="ghost" onClick={() => void copy(inviteKey, buildInviteMessage(view.meeting.title, p, url!))}
                    aria-label={inviteCopied ? `${p.name} 초대 문구 복사함` : `${p.name} 초대 문구 복사`}
                    icon={inviteCopied ? <Check size={14} aria-hidden="true" /> : <MessageSquareText size={14} aria-hidden="true" />}>
                    {inviteCopied ? "문구 복사함" : "초대 문구 복사"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void copy(p.id, url!)}
                    aria-label={linkCopied ? `${p.name} 링크 복사함` : `${p.name} 링크 복사`}
                    icon={linkCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}>
                    {linkCopied ? "복사함" : "링크 복사"}
                  </Button>
                  {canShare ? (
                    <Button size="sm" variant="ghost" onClick={() => void shareInvite(p, url!)} aria-label={`${p.name} 초대 공유`}
                      icon={<Share2 size={14} aria-hidden="true" />}>
                      공유
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
          {missing.map(({ p, stale }) => {
            const who = rolePerson(view, p.id);
            return (
              <li key={p.id} className={styles.linkRow}>
                <div className={styles.linkPassHead}>
                  <RoleToken tone={who.tone} initial={who.initial} size="sm" hollow />
                  <span className={styles.linkWho}>{p.name} · {p.roleLabel}</span>
                </div>
                <span className={styles.linkState}>{stale ? "본인이 링크를 새로 받아 내가 가진 링크는 열리지 않습니다." : "이 탭에 저장된 링크가 없습니다."}</span>
                <div className={styles.linkActions}>
                  <Button size="sm" variant="ghost" onClick={() => setRotating(p)} aria-label={`${p.name} 링크 재발급`}>재발급</Button>
                </div>
              </li>
            );
          })}
        </ul>
      </Collapsible>
      <LiveRegion>
        {copied ? <span className="sr-only">{copied.startsWith("invite:") ? "초대 문구를 복사했습니다." : "링크를 복사했습니다."}</span> : null}
        {failed ? <p className={notice.noticeError}>{failed === "all" ? "링크를" : `${failedName ?? "참석자"} 링크를`} 복사하지 못했습니다. 칸을 눌러 직접 복사하세요.</p> : null}
      </LiveRegion>
      <RotateLinkDialog target={rotating} meetingId={view.meeting.id} send={send} onClose={() => setRotating(null)} onRotated={(p) => focusAfter(`send-link-${p.id}`)} />
    </section>
  );
}
