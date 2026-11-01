"use client";
// 작업공간 상단 속성줄(Linear project). 명세: docs/spec/screens.md "/p/[token]".
import { RotateCw } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import type { MeetingView } from "@/domain/view-types";
import { formatDateTime, formatRefreshedAgo, readinessLabel } from "../format";
import { Badge } from "../kit/Badge";
import { Button } from "../kit/Button";
import { PageHeader } from "../kit/PageHeader";
import styles from "./Workspace.module.css";
import headerStyles from "../kit/PageHeader.module.css";

// 5초마다 바뀌는 시계("갱신 n초 전"용). 구독자가 없으면 멈춘다. 서버 렌더에서는 0.
let tickNow = 0;
let tickTimer: ReturnType<typeof setInterval> | null = null;
const tickListeners = new Set<() => void>();
function subscribeTick(fn: () => void) {
  tickListeners.add(fn);
  if (!tickTimer) {
    tickNow = Date.now();
    tickTimer = setInterval(() => { tickNow = Date.now(); for (const l of tickListeners) l(); }, 5000);
  }
  return () => {
    tickListeners.delete(fn);
    if (tickListeners.size === 0 && tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  };
}

/** "갱신 n초 전" + 새로 고침. 뷰는 탭이 보이는 동안 10초마다(AI 실행 중이면 1.5초마다) 다시 불러온다. */
function Refreshed({ loadedAt, onReload }: { loadedAt: number | null; onReload: () => void }) {
  const now = useSyncExternalStore(subscribeTick, () => tickNow || Date.now(), () => 0);
  // 시계는 5초 간격이라 방금 받은 뷰가 시계보다 늦을 수 있다. 그때는 "방금".
  const label = loadedAt === null || now === 0 ? "" : formatRefreshedAgo(loadedAt, Math.max(now, loadedAt));
  return (
    <span className={styles.refresh}>
      {label ? <span className={styles.refreshAgo}>{label}</span> : null}
      <Button size="sm" variant="ghost" icon={<RotateCw size={13} aria-hidden="true" />} onClick={onReload} aria-label="새로 고침: 최신 상태 다시 불러오기">새로 고침</Button>
    </span>
  );
}

export function WorkspaceHeader({ view, loadedAt = null, onReload }: { view: MeetingView; loadedAt?: number | null; onReload?: () => void }) {
  const { meeting, me } = view;
  const organizer = view.participants.find((p) => p.isOrganizer);
  const goal = meeting.goal?.trim() ?? "";
  return (
    <PageHeader
      eyebrow="회의"
      title={meeting.title}
      actions={<Badge tone="info" title="준비도">{readinessLabel(view.readiness, view.brief.published)}</Badge>}
      meta={
        <dl className={[headerStyles.props, styles.props].join(" ")} aria-label="회의 속성">
          <Prop label="일시">{meeting.scheduledAt ? formatDateTime(meeting.scheduledAt) : "정하지 않음"}</Prop>
          <Prop label="여는 사람">{organizer ? `${organizer.name} · ${organizer.roleLabel}` : "없음"}</Prop>
          <Prop label="나">{`${me.name} · ${me.roleLabel}${me.isOrganizer ? " (여는 사람)" : ""}`}</Prop>
          {onReload ? <Prop label="상태"><Refreshed loadedAt={loadedAt} onReload={onReload} /></Prop> : null}
          <Prop label="목적" className={styles.goalProp}>
            {goal ? <span className={styles.goalText} title={goal}>{goal}</span> : <span className={styles.noGoal}>목적 미정</span>}
          </Prop>
        </dl>
      }
    />
  );
}

function Prop({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={[headerStyles.prop, className ?? ""].filter(Boolean).join(" ")}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
