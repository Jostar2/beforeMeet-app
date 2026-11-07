"use client";
// 작업공간 머리(GitHub PR 머리): 제목 → 주 상태 1개 + 메타 한 줄(일시 · 여는 사람 · 갱신) → 목적 한 줄(없으면 coral "목적 미정") → 탭.
// 명세: docs/spec/screens.md "/p/[token]", 규칙: docs/spec/ui-rules.md 5·7절.
// 지금 새로 고침, 회의 편집(여는 사람), 내 링크 새로 받기(참석자)는 제목 줄 오른쪽 ⋯ 메뉴("회의 동작") 하나에 둔다.
import { RotateCw } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import type { MeetingView } from "@/domain/view-types";
import { formatDateTime, formatRefreshedAgo } from "../format";
import { PHASE_LABEL } from "../labels";
import { StateLabel, type StateTone } from "../kit/Label";
import { Meta } from "../kit/Meta";
import { Overflow, type OverflowItem } from "../kit/Overflow";
import { PageHeader } from "../kit/PageHeader";
import { OWN_LINK_BUTTON, OwnLinkRotateDialog } from "./OwnLink";
import { INTENT_ADD_AGENDA, INTENT_ADD_PERSON, INTENT_EDIT_MEETING } from "./overview/intents";
import type { TabProps } from "./types";
import styles from "./Workspace.module.css";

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

/** "갱신 n초 전". 뷰는 탭이 보이는 동안 10초마다(AI 실행 중이면 1.5초마다) 다시 불러온다. 바로 다시 불러오기는 ⋯ 메뉴의 "지금 새로 고침". */
function Refreshed({ loadedAt }: { loadedAt: number | null }) {
  const now = useSyncExternalStore(subscribeTick, () => tickNow || Date.now(), () => 0);
  // 시계는 5초 간격이라 방금 받은 뷰가 시계보다 늦을 수 있다. 그때는 "방금".
  const label = loadedAt === null || now === 0 ? "" : formatRefreshedAgo(loadedAt, Math.max(now, loadedAt));
  return label ? <span className={styles.refreshAgo}>{label}</span> : null;
}

/** 주 상태(회의 단계) 1개. 끝났으면 성공색, 진행 중이면 accent, 준비 중이면 중립. */
function phaseTone(phase: MeetingView["readiness"]["phase"]): StateTone {
  if (phase === "done") return "success";
  if (phase === "setup") return "neutral";
  return "accent";
}

export interface WorkspaceHeaderProps {
  view: MeetingView;
  token: string;
  send: TabProps["send"];
  navigate: TabProps["navigate"];
  loadedAt?: number | null;
  onReload?: () => void;
}

export function WorkspaceHeader({ view, token, send, navigate, loadedAt = null, onReload }: WorkspaceHeaderProps) {
  const { meeting, me } = view;
  const [rotating, setRotating] = useState(false);
  const organizer = view.participants.find((p) => p.isOrganizer);
  const goal = meeting.goal?.trim() ?? "";

  const items: OverflowItem[] = [
    ...(onReload ? [{ label: "지금 새로 고침", icon: <RotateCw size={14} />, onSelect: onReload, hint: "10초마다 저절로 다시 불러옵니다" }] : []),
    ...(me.isOrganizer
      ? [
        { label: "회의 정보 고치기", onSelect: () => navigate("overview", INTENT_EDIT_MEETING) },
        { label: "안건 추가", onSelect: () => navigate("overview", INTENT_ADD_AGENDA) },
        { label: "참석자 추가", onSelect: () => navigate("overview", INTENT_ADD_PERSON) },
      ]
      : [{ label: OWN_LINK_BUTTON, onSelect: () => setRotating(true), hint: "여는 사람이 가진 사본은 열리지 않게 됩니다" }]),
  ];

  return (
    <>
      <PageHeader
        title={meeting.title}
        divider={false}
        actions={<Overflow label="회의 동작" items={items} size="md" />}
        meta={
          <div className={styles.headMetaBlock}>
            <div className={styles.headStatus}>
              <StateLabel tone={phaseTone(view.readiness.phase)} title="회의 단계">{PHASE_LABEL[view.readiness.phase]}</StateLabel>
              <Meta
                className={styles.headMeta}
                items={[
                  meeting.scheduledAt ? <span key="when"><span className="sr-only">일시 </span>{formatDateTime(meeting.scheduledAt)}</span> : null,
                  organizer ? <span key="org">여는 사람 {organizer.name}</span> : null,
                  onReload ? <Refreshed key="refresh" loadedAt={loadedAt} /> : null,
                ]}
              />
            </div>
            {goal
              ? <p className={styles.goalText} title={goal}><span className="sr-only">목적: </span>{goal}</p>
              : <p className={styles.noGoal}>목적 미정</p>}
          </div>
        }
      />
      {me.isOrganizer ? null : <OwnLinkRotateDialog open={rotating} view={view} token={token} send={send} onClose={() => setRotating(false)} />}
    </>
  );
}
