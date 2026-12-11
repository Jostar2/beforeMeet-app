"use client";
// 후속 작업: 결정권자가 추가·삭제(제안됨만), 담당자가 수락·반영(링크 필수). 담당: B3.
// 화면 규칙: 바깥 테두리 1개 + 행 구분선(List). 행 = 내용 + 담당자 메타, 오른쪽 상태 1개, 그 행의 버튼(수락·반영함 + 승인 뒤 GitHub PR).
// 삭제는 ⋯ 메뉴, 추가 양식은 "후속 작업 추가" 한 줄로 접는다.
import { GitPullRequest, Plus } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { ActionItem, Decision } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import { errorMessage } from "../../api";
import { participantIdFromToken, tokenFromLink } from "../../format";
import { Alert, LiveRegion } from "../../kit/Alert";
import { Button } from "../../kit/Button";
import { Collapsible } from "../../kit/Collapsible";
import { DoneNote } from "../../kit/DoneNote";
import { Select, TextField } from "../../kit/Field";
import { List } from "../../kit/List";
import { Meta } from "../../kit/Meta";
import { Overflow } from "../../kit/Overflow";
import { ReflectionStatus } from "../../kit/StatusLozenge";
import { DECISION_TEXT } from "../../labels";
import { useSavedLinks } from "../../store";
import { noticeStage, useStageNotice } from "../stageNotice";
import type { TabProps } from "../types";
import { isWebLink, type People } from "../brief/shared";
import { GithubPrDialog } from "./GithubPrDialog";
import { precedentCodeOf, reflectLinkError } from "./model";
import styles from "./decisions.module.css";

export function ActionList({ decision, view, token, precedentCode, send, people, isOwner, folded = false }: {
  decision: Decision & { precedentCode?: string | null };
  view: MeetingView;
  token?: string;
  precedentCode?: string | null;
  send: TabProps["send"];
  people: People;
  isOwner: boolean;
  /** 승인된 결정 아래 조용한 접힘으로 둔다("후속 작업 · 반영 m/n"). 내가 맡아 아직 반영하지 않은 작업이 있으면 펼친 채. */
  folded?: boolean;
}) {
  const pathname = usePathname();
  const savedLinks = useSavedLinks();
  const pathToken = pathname ? tokenFromLink(pathname) : null;
  const effectiveToken =
    token
    ?? (pathToken && participantIdFromToken(pathToken) === view.me.participantId ? pathToken : null)
    ?? savedLinks.find((l) => l.meetingId === view.meeting.id && participantIdFromToken(l.token) === view.me.participantId)?.token
    ?? savedLinks.find((l) => l.meetingId === view.meeting.id)?.token
    ?? pathToken
    ?? "";
  const effectivePrecedentCode = decision.precedentCode ?? precedentCode ?? precedentCodeOf(decision, view.timeline, null);
  const canCreatePrBase = decision.status === "approved" && !view.demo && Boolean(effectivePrecedentCode) && Boolean(effectiveToken);

  const [reflectedLinks, setReflectedLinks] = useState<Record<string, string>>({});
  const [prTarget, setPrTarget] = useState<ActionItem | null>(null);
  const [reflectingId, setReflectingId] = useState<string | null>(null);
  const actions = view.actions
    .filter((a) => a.decisionId === decision.id)
    .map((a) => (reflectedLinks[a.id] && a.status !== "reflected" ? { ...a, status: "reflected" as const, link: reflectedLinks[a.id] } : a));
  const reflected = actions.filter((a) => a.status === "reflected").length;
  const [busy, setBusy] = useState<string | null>(null);
  // 실패는 닫을 수 있는 알림(Alert), 성공은 상자 없는 한 줄(DoneNote)이고 둔 때의 단계가 지나면 사라진다(useStageNotice).
  const [message, setMessage] = useState<{ tone: "error"; text: string } | null>(null);
  const [notice, setNotice] = useStageNotice(noticeStage(view));
  const [assignee, setAssignee] = useState("");
  const [text, setText] = useState("");
  const titleId = `actions-${decision.id}-title`;

  async function act(key: string, command: Parameters<TabProps["send"]>[0], done: string) {
    setBusy(key);
    setMessage(null);
    setNotice(null);
    try {
      await send(command);
      setNotice(done); // 응답 뷰가 반영된 뒤(계약)
      return true;
    } catch (e) {
      setMessage({ tone: "error", text: errorMessage(e) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  // 작업이 없고 결정권자가 아니면 그릴 것이 없다.
  if (actions.length === 0 && !isOwner) return null;
  const myPending = actions.some((a) => a.assigneeId === view.me.participantId && a.status !== "reflected");

  const body = (
    <>
      {actions.length > 0 ? (
        <List labelledBy={folded ? undefined : titleId} label={folded ? DECISION_TEXT.followUps : undefined}>
          {actions.map((a) => {
            const canOpenPr = canCreatePrBase && a.status === "accepted" && (view.me.isOrganizer || isOwner || a.assigneeId === view.me.participantId);
            return (
              <ActionRow
                key={a.id}
                a={a}
                meId={view.me.participantId}
                isOwner={isOwner}
                people={people}
                busy={busy}
                act={act}
                reflecting={reflectingId === a.id}
                onReflectingChange={(open) => setReflectingId(open ? a.id : null)}
                onOpenPr={canOpenPr ? () => setPrTarget(a) : undefined}
              />
            );
          })}
        </List>
      ) : null}

      {isOwner ? (
        <Collapsible title="후속 작업 추가">
          <form
            className={styles.addAction}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!assignee || !text.trim()) return;
              const ok = await act("add", { type: "add-action", decisionId: decision.id, assigneeId: assignee, text: text.trim() }, "후속 작업을 추가했습니다. 담당자가 수락해야 합니다.");
              if (ok) { setText(""); setAssignee(""); }
            }}
          >
            <Select label="담당자" value={assignee} placeholder="고르세요" required options={view.participants.map((p) => ({ value: p.id, label: `${p.name} · ${p.roleLabel}` }))} onValueChange={(nextValue) => setAssignee(nextValue)} />
            <TextField label="할 일" value={text} required maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder="예: 확정된 기준을 안내문에 반영하고 담당 부서에 공유한다" />
            <Button type="submit" icon={<Plus size={14} aria-hidden="true" />} loading={busy === "add"} disabled={!assignee || !text.trim()}>추가</Button>
          </form>
        </Collapsible>
      ) : null}

      {view.demo && decision.status === "approved" ? (
        <p className={styles.muted}>체험 모드에서는 GitHub PR 생성이 비활성화됩니다. 실제 회의에서는 승인된 결정과 수락된 후속 작업을 GitHub PR로 바로 올릴 수 있습니다.</p>
      ) : null}

      <LiveRegion>
        {message ? <Alert tone={message.tone} announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert>
          : notice ? <DoneNote>{notice}</DoneNote> : null}
      </LiveRegion>

      {effectivePrecedentCode && effectiveToken ? (
        <GithubPrDialog
          open={prTarget !== null}
          onClose={() => setPrTarget(null)}
          token={effectiveToken}
          precedentCode={effectivePrecedentCode}
          defaultRepo={view.meeting.githubRepo ?? null}
          defaultBaseBranch={view.meeting.githubBaseBranch ?? "main"}
          defaultDocsPath={view.meeting.githubDocsPath ?? "docs/decisions"}
          defaultTitle={prTarget ? `[${effectivePrecedentCode}] ${prTarget.text}` : `[${effectivePrecedentCode}] 후속 작업 반영`}
          actionId={prTarget?.id ?? null}
          actionText={prTarget?.text ?? null}
          onReflected={(info) => {
            if (prTarget && info?.prUrl) {
              const targetId = prTarget.id;
              setReflectedLinks((prev) => ({ ...prev, [targetId]: info.prUrl }));
            }
            setNotice("GitHub PR을 올리고 후속 작업을 반영함으로 기록했습니다.");
          }}
          onOpenReflect={prTarget && prTarget.assigneeId === view.me.participantId && prTarget.status === "accepted" ? () => setReflectingId(prTarget.id) : undefined}
        />
      ) : null}
    </>
  );

  if (folded) {
    const summary = actions.length > 0
      ? DECISION_TEXT.followUpsSummary(reflected, actions.length)
      : isOwner ? "0건 · 추가 가능" : "없음";
    return (
      <Collapsible title={DECISION_TEXT.followUps} summary={summary} level={4} defaultOpen={myPending}>
        {body}
      </Collapsible>
    );
  }
  // 작업이 아직 없으면 머리 없이 접힌 한 줄("후속 작업 추가")만(E4 6차: 같은 낱말의 머리와 접힘 줄을 겹쳐 두지 않는다)
  if (actions.length === 0) return <section className={styles.actions} aria-label={DECISION_TEXT.followUps}>{body}</section>;
  return (
    <section className={styles.actions} aria-labelledby={titleId}>
      <div className={styles.subHead}>
        <h4 id={titleId} className={styles.subTitle}>후속 작업</h4>
        <ReflectionStatus reflected={reflected} total={actions.length} />
      </div>
      {body}
    </section>
  );
}

function ActionRow({ a, meId, isOwner, people, busy, act, reflecting, onReflectingChange, onOpenPr }: {
  a: ActionItem; meId: string; isOwner: boolean; people: People; busy: string | null;
  act: (key: string, command: Parameters<TabProps["send"]>[0], done: string) => Promise<boolean>;
  reflecting: boolean;
  onReflectingChange: (open: boolean) => void;
  onOpenPr?: () => void;
}) {
  const [link, setLink] = useState("");
  const [touched, setTouched] = useState(false);
  const mine = a.assigneeId === meId;
  const linkError = touched ? reflectLinkError(link) : null;

  // 그 행의 버튼 1개: 담당자의 수락 또는 반영함
  const rowAction = mine && a.status === "proposed" ? (
    <Button size="sm" loading={busy === `accept:${a.id}`} onClick={() => void act(`accept:${a.id}`, { type: "accept-action", actionId: a.id }, "후속 작업을 수락했습니다.")} aria-label={`수락: ${a.text}`}>수락</Button>
  ) : mine && a.status === "accepted" && !reflecting ? (
    <Button size="sm" onClick={() => onReflectingChange(true)} aria-label={`반영함: ${a.text}`}>반영함</Button>
  ) : null;

  return (
    <li id={a.id} tabIndex={-1} className={styles.actionItem}>
      <div className={styles.actionMain}>
        <div className={styles.actionText}>
          <p className={styles.actionTitle}>{a.text}</p>
          <Meta
            items={[
              `담당 ${people.short(a.assigneeId)}${mine ? " · 나" : ""}`,
              a.link ? (
                <>반영 링크 {isWebLink(a.link) ? <a href={a.link} target="_blank" rel="noopener noreferrer nofollow" className={styles.link}>{a.link}</a> : <code className={styles.code}>{a.link}</code>}</>
              ) : null,
            ]}
          />
        </div>
        <span className={styles.actionSide}>
          <ReflectionStatus status={a.status} />
          {rowAction}
          {onOpenPr ? (
            <Button
              size="sm"
              variant="ghost"
              icon={<GitPullRequest size={14} aria-hidden="true" />}
              onClick={onOpenPr}
              aria-label={`GitHub PR: ${a.text}`}
            >
              GitHub PR
            </Button>
          ) : null}
          {isOwner && a.status === "proposed" ? (
            <Overflow
              label={`후속 작업 동작: ${a.text}`}
              items={[{ label: "삭제", tone: "danger", disabled: busy === `remove:${a.id}`, onSelect: () => void act(`remove:${a.id}`, { type: "remove-action", actionId: a.id }, "후속 작업을 지웠습니다.") }]}
            />
          ) : null}
        </span>
      </div>
      {mine && a.status === "accepted" && reflecting ? (
        <form
          className={styles.reflectForm}
          onSubmit={async (e) => {
            e.preventDefault();
            setTouched(true);
            if (reflectLinkError(link)) return;
            const ok = await act(`reflect:${a.id}`, { type: "reflect-action", actionId: a.id, link: link.trim() }, "반영함으로 표시했습니다.");
            if (ok) { onReflectingChange(false); setLink(""); setTouched(false); }
          }}
        >
          <TextField
            label="반영한 작업물 링크"
            hint="관련 문서 주소(https://…) 또는 문서·공문·업무 번호(예: 기안-2026-14, 운영안 v2)"
            value={link}
            required
            maxLength={2000}
            error={linkError}
            onChange={(e) => setLink(e.target.value)}
            onBlur={() => setTouched(true)}
            autoFocus
          />
          <div className={styles.actionsRow}>
            <Button type="submit" size="sm" variant="primary" loading={busy === `reflect:${a.id}`}>반영함으로 표시</Button>
            <Button size="sm" variant="ghost" onClick={() => { onReflectingChange(false); setLink(""); setTouched(false); }}>취소</Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
