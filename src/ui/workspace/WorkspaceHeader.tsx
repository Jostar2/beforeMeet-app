"use client";
// 작업공간 머리(GitHub PR 머리): 제목 → 주 상태 1개 + 메타 한 줄(일시 · 여는 사람 · 갱신) → 목적 한 줄(없으면 coral "목적 미정") → 탭.
// 명세: docs/spec/screens.md "/p/[token]", 규칙: docs/spec/ui-rules.md 5·7절.
// 지금 새로 고침, 회의 편집(여는 사람), 내 링크 새로 받기(참석자)는 제목 줄 오른쪽 ⋯ 메뉴("회의 동작") 하나에 둔다.
import Link from "next/link";
import { Check, ChevronRight, Download, RotateCw } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import type { MeetingView } from "@/domain/view-types";
import { errorMessage, exportMeetingJson } from "../api";
import { downloadText } from "../casebook/access";
import { formatDateTime, formatRefreshedAgo } from "../format";
import type { WorkspaceTab } from "../format";
import { PHASE_LABEL } from "../labels";
import { Alert } from "../kit/Alert";
import { StateLabel, type StateTone } from "../kit/Label";
import { Meta } from "../kit/Meta";
import { Overflow, type OverflowItem } from "../kit/Overflow";
import { TooltipText } from "../kit/Tooltip";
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
  activeTab?: WorkspaceTab;
}

export function WorkspaceHeader({ view, token, send, navigate, loadedAt = null, onReload, activeTab = "overview" }: WorkspaceHeaderProps) {
  const { meeting, me } = view;
  const [rotating, setRotating] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const organizer = view.participants.find((p) => p.isOrganizer);
  const goal = meeting.goal?.trim() ?? "";
  const completed = view.decisions.filter((d) => d.status === "approved").length;
  const activeStep = activeTab === "decisions" ? 2 : ["align", "cases", "triage", "brief"].includes(activeTab) ? 1 : 0;
  const compareTab: WorkspaceTab = view.readiness.submitted > 0 && view.collection.agendas.some((a) => a.submitterCount < view.readiness.submitted) ? "cases" : "align";
  const steps: { title: string; detail: string; tab: WorkspaceTab; done: boolean }[] = [
    { title: "준비", detail: `${view.readiness.submitted} / ${view.participants.length}명 입장 제출`, tab: "stance", done: view.me.submitted },
    { title: "비교", detail: "같은 생각과 갈린 지점 확인", tab: compareTab, done: Boolean(view.brief.published) },
    { title: "결정", detail: `${completed} / ${view.agenda.length}개 안건 결정`, tab: "decisions", done: view.agenda.length > 0 && completed === view.agenda.length },
  ];

  async function handleExportJson() {
    setExportError(null);
    try {
      const bundle = await exportMeetingJson(token);
      const safeName = meeting.title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "meeting";
      downloadText(`${safeName}.beforemeet.json`, `${JSON.stringify(bundle, null, 2)}\n`, "application/json;charset=utf-8");
    } catch (e) {
      setExportError(errorMessage(e));
    }
  }

  const items: OverflowItem[] = [
    ...(onReload ? [{ label: "지금 새로 고침", icon: <RotateCw size={14} />, onSelect: onReload, hint: "10초마다 저절로 다시 불러옵니다" }] : []),
    ...(me.isOrganizer
      ? [
        { label: "회의 정보 고치기", onSelect: () => navigate("overview", INTENT_EDIT_MEETING) },
        // 체험 회의에서는 안건·참석자 바꾸기와 내보내기를 서버가 거부한다(product.md "혼자 체험"). 누를 수 없게 메뉴에서 뺀다.
        ...(view.demo ? [] : [
          { label: "안건 추가", onSelect: () => navigate("overview", INTENT_ADD_AGENDA) },
          { label: "참석자 추가", onSelect: () => navigate("overview", INTENT_ADD_PERSON) },
          { label: "회의 JSON 내보내기", icon: <Download size={14} />, onSelect: () => void handleExportJson(), hint: "공유 산출물만 담아 복원용 파일로 저장합니다" },
        ]),
      ]
      : [{ label: OWN_LINK_BUTTON, onSelect: () => setRotating(true), hint: "여는 사람이 가진 사본은 열리지 않게 됩니다" }]),
  ];

  return (
    <>
      <div className={styles.workspaceHero}>
      {exportError ? <Alert tone="error" onDismiss={() => setExportError(null)}>{exportError}</Alert> : null}
      <div className={styles.breadcrumb}><Link href="/">내 회의</Link><ChevronRight size={12} aria-hidden="true" /><span>회의 작업공간</span></div>
      <PageHeader
        className={styles.meetingHeader}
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
                  // 여는 사람이 나면 한 번만 적는다("체험자 · 기획(PM) · 여는 사람").
                  organizer && organizer.id !== me.participantId ? <span key="org">여는 사람 {organizer.name}</span> : null,
                  <span key="me">{me.name} · {me.roleLabel}{organizer && organizer.id === me.participantId ? " · 여는 사람" : ""}</span>,
                  onReload ? <Refreshed key="refresh" loadedAt={loadedAt} /> : null,
                  <span key="ai-law">생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다</span>,
                ]}
              />
            </div>
            {goal
              ? <p className={styles.goalText}><TooltipText title={goal} describe={false}><span className="sr-only">목적: </span>{goal}</TooltipText></p>
              : <p className={styles.noGoal}>목적 미정</p>}
          </div>
        }
      />
      <nav className={styles.journey} aria-label="회의 진행 단계">
        {steps.map((step, index) => (
          <button key={step.tab} type="button" className={styles.journeyStep} data-complete={step.done || undefined} aria-current={index === activeStep ? "step" : undefined} onClick={() => navigate(step.tab)}>
            <span className={styles.journeyNumber}>{step.done ? <Check size={16} aria-hidden="true" /> : `0${index + 1}`}</span>
            <span className={styles.journeyCopy}><strong>{step.title}</strong><small>{step.detail}</small></span>
            {index < steps.length - 1 ? <span className={styles.journeyConnector} aria-hidden="true"><ChevronRight size={14} /></span> : null}
          </button>
        ))}
      </nav>
      </div>
      {me.isOrganizer ? null : <OwnLinkRotateDialog open={rotating} view={view} token={token} send={send} onClose={() => setRotating(false)} />}
    </>
  );
}
