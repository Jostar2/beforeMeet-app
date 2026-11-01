// 작업공간 상단 속성줄(Linear project). 명세: docs/spec/screens.md "/p/[token]".
import type { ReactNode } from "react";
import type { MeetingView } from "@/domain/view-types";
import { formatDateTime, readinessLabel } from "../format";
import { Badge } from "../kit/Badge";
import { PageHeader } from "../kit/PageHeader";
import styles from "./Workspace.module.css";
import headerStyles from "../kit/PageHeader.module.css";

export function WorkspaceHeader({ view }: { view: MeetingView }) {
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
