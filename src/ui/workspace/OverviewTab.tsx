"use client";
// 개요 탭(Linear overview, Range). 명세: docs/spec/screens.md "개요". 담당: B1.
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { formatDateTime, formatRelative } from "../format";
import { TAB_LABEL } from "../labels";
import { Section } from "../kit/Card";
import { EmptyState } from "../kit/EmptyState";
import { AgendaSection } from "./overview/AgendaSection";
import { MeetingInfo } from "./overview/MeetingInfo";
import { ParticipantsSection } from "./overview/ParticipantsSection";
import { SendLinks } from "./overview/SendLinks";
import { OwnLinkSection } from "./OwnLink";
import { useFocusTarget } from "./overview/hooks";
import { timelineLines } from "./overview/timeline";
import type { TabProps } from "./types";
import styles from "./overview/Overview.module.css";

export function OverviewTab({ view, token, send, navigate, focusId }: TabProps) {
  useFocusTarget(focusId);
  return (
    <div className={styles.overview}>
      <SendLinks view={view} send={send} />
      <div className={styles.cols}>
        <div className={styles.col}>
          <TodoSection view={view} navigate={navigate} />
          <AgendaSection view={view} send={send} />
          <ParticipantsSection view={view} send={send} />
        </div>
        <div className={styles.col}>
          <MeetingInfo view={view} send={send} />
          <OwnLinkSection view={view} token={token} send={send} />
          <Timeline view={view} />
        </div>
      </div>
    </div>
  );
}

function TodoSection({ view, navigate }: Pick<TabProps, "view" | "navigate">) {
  return (
    <Section id="overview-todos" title={<>내 할 일 <span className={styles.count}>{view.todos.length}</span></>}>
      {view.todos.length === 0 ? (
        <EmptyState message={view.me.submitted ? "지금 할 일이 없습니다. 다른 사람이 움직이면 여기에 생깁니다." : "지금 할 일이 없습니다."} />
      ) : (
        <ul className={[styles.box, styles.todoList].join(" ")}>
          {view.todos.map((t, i) => (
            <li key={`${t.kind}:${t.targetId ?? i}`}>
              <button type="button" className={styles.todo} onClick={() => navigate(t.tab, t.targetId)}>
                <span>{t.label}</span>
                <span className={styles.todoTab}>{TAB_LABEL[t.tab]}<ArrowRight size={12} aria-hidden="true" /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Timeline({ view }: Pick<TabProps, "view">) {
  // 상대 시각의 기준. 렌더마다 바뀌지 않게 처음 그릴 때 한 번 잡는다(뷰가 바뀌면 탭이 다시 그려진다).
  const [now] = useState(() => Date.now());
  const lines = timelineLines(view, 20);
  return (
    <Section id="overview-timeline" title="타임라인" description="최근 20개">
      {lines.length === 0 ? (
        <EmptyState message="아직 기록이 없습니다." />
      ) : (
        <ol className={styles.timeline}>
          {lines.map((l) => (
            <li key={l.id}>
              <span><span className={styles.tlActor}>{l.actor}</span> · {l.text}</span>
              <span className={styles.tlMeta}>
                <time dateTime={l.at} title={formatDateTime(l.at)}>{formatRelative(l.at, now)}</time>
                {l.private ? <span className={styles.tlPrivate}>나만 보임</span> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
