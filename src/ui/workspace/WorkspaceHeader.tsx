"use client";
// 작업공간 머리(문서 머리처럼 낮게): 경로·회의 제목(20/700, 문서 제목 역할)·주 상태 1개 → 메타 한 줄(나 · 일시 · 여는 사람 · 갱신 · AI 안내)
// → 목적 한 줄(없으면 coral "목적 미정"). 그 아래 단계(준비→비교→결정)와 탭은 한 덩어리(StageRail + Tabs)로 Workspace가 그린다.
// 명세: docs/spec/screens.md "/p/[token]", 규칙: docs/spec/ui-rules.md 5·7·8·11절.
// 지금 새로 고침, 회의 편집(여는 사람), 내 링크 새로 받기(참석자)는 제목 줄 오른쪽 ⋯ 메뉴("회의 동작") 하나에 둔다.
import Link from "next/link";
import { Check, ChevronRight, Download, RotateCw } from "lucide-react";
import { useId, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { MeetingView } from "@/domain/view-types";
import { errorMessage, exportMeetingJson } from "../api";
import { downloadText } from "../casebook/access";
import { formatDateTime, formatRefreshedAgo } from "../format";
import type { WorkspaceTab } from "../format";
import { FRAME_TEXT, PHASE_LABEL } from "../labels";
import { Alert } from "../kit/Alert";
import { StateLabel, type StateTone } from "../kit/Label";
import { Meta } from "../kit/Meta";
import { Overflow, type OverflowItem } from "../kit/Overflow";
import { TooltipText } from "../kit/Tooltip";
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
  const [exportError, setExportError] = useState<string | null>(null);
  const organizer = view.participants.find((p) => p.isOrganizer);
  const goal = meeting.goal?.trim() ?? "";
  // 좁은 화면(540px 이하)에서는 메타·목적을 "회의 정보" 한 줄로 접는다(누르면 펼침, 정보는 그대로). 넓으면 늘 펼쳐 있다.
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();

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
      <header className={styles.head}>
        {exportError ? <Alert tone="error" onDismiss={() => setExportError(null)}>{exportError}</Alert> : null}
        <div className={styles.titleRow}>
          <div className={styles.titleFlow}>
            {/* 좁은 화면에서는 바로 위 주 메뉴의 "내 회의"가 같은 일을 해서 경로를 숨긴다 */}
            <span className={styles.breadcrumb}><Link href="/">내 회의</Link><ChevronRight size={12} aria-hidden="true" /></span>
            <h1 className={styles.title}>{meeting.title}</h1>
            <StateLabel tone={phaseTone(view.readiness.phase)} title="회의 단계">{PHASE_LABEL[view.readiness.phase]}</StateLabel>
            <button type="button" className={styles.detailsToggle} aria-expanded={detailsOpen} aria-controls={detailsId} onClick={() => setDetailsOpen((v) => !v)}>
              <ChevronRight size={14} className={styles.detailsChevron} aria-hidden="true" />{FRAME_TEXT.headDetails}
            </button>
          </div>
          <div className={styles.headActions}><Overflow label="회의 동작" items={items} size="md" /></div>
        </div>
        <div id={detailsId} className={styles.headDetails} data-open={detailsOpen || undefined}>
          <Meta
            className={styles.headMeta}
            items={[
              // 여는 사람이 나면 한 번만 적는다("체험자 · 기획(PM) · 여는 사람").
              <span key="me">{me.name} · {me.roleLabel}{organizer && organizer.id === me.participantId ? " · 여는 사람" : ""}</span>,
              organizer && organizer.id !== me.participantId ? <span key="org">여는 사람 {organizer.name}</span> : null,
              meeting.scheduledAt ? <span key="when"><span className="sr-only">일시 </span>{formatDateTime(meeting.scheduledAt)}</span> : null,
              onReload ? <Refreshed key="refresh" loadedAt={loadedAt} /> : null,
              <span key="ai-law" className={styles.aiLawWide}>{FRAME_TEXT.aiLaw}</span>,
            ]}
          />
          {goal
            ? <p className={styles.goalText}><TooltipText title={goal} describe={false}><span className={styles.goalKey}>목적</span> {goal}</TooltipText></p>
            : <p className={styles.noGoal}>목적 미정</p>}
        </div>
        {/* AI 기본법 안내는 좁은 화면에서도 접지 않는다(넓은 화면에서는 메타 줄 끝, 둘 중 하나만 그려진다) */}
        <p className={styles.aiLawNarrow}>{FRAME_TEXT.aiLaw}</p>
      </header>
      {me.isOrganizer ? null : <OwnLinkRotateDialog open={rotating} view={view} token={token} send={send} onClose={() => setRotating(false)} />}
    </>
  );
}

/** 단계 한 묶음: 이름, 진행 사실 한 줄, 이 단계에 속한 탭들, 단계 버튼이 여는 탭. */
export interface StageGroup {
  key: "prepare" | "compare" | "decide";
  title: string;
  detail: string;
  /** 이 단계에 속한 탭(탭 줄의 순서대로) */
  tabs: WorkspaceTab[];
  /** 단계 버튼을 누르면 여는 탭 */
  tab: WorkspaceTab;
  done: boolean;
}

/** 탭 → 단계. 개요는 준비 단계로 묶는다(예전 진행 안내도 개요에서 준비를 현재 단계로 보였다). */
const STAGE_OF: Partial<Record<WorkspaceTab, StageGroup["key"]>> = {
  overview: "prepare",
  stance: "prepare",
  cases: "compare",
  triage: "compare",
  align: "compare",
  brief: "compare",
  decisions: "decide",
};

export function stageOfTab(tab: WorkspaceTab): StageGroup["key"] | null {
  return STAGE_OF[tab] ?? null;
}

/** 지금 보이는 탭(allowed, 순서대로)으로 단계 묶음을 만든다. 단계 버튼의 목적지와 완료 판정은 예전 진행 안내와 같다. */
export function stageGroups(view: MeetingView, allowed: readonly WorkspaceTab[]): StageGroup[] {
  const completed = view.decisions.filter((d) => d.status === "approved").length;
  const compareTab: WorkspaceTab = view.readiness.submitted > 0 && view.collection.agendas.some((a) => a.submitterCount < view.readiness.submitted) ? "cases" : "align";
  const of = (key: StageGroup["key"]) => allowed.filter((t) => STAGE_OF[t] === key);
  const groups: StageGroup[] = [
    { key: "prepare", title: "준비", detail: FRAME_TEXT.stagePrepare(view.readiness.submitted, view.participants.length), tabs: of("prepare"), tab: "stance", done: view.me.submitted },
    { key: "compare", title: "비교", detail: FRAME_TEXT.stageCompare(view.brief.published?.version ?? null), tabs: of("compare"), tab: allowed.includes(compareTab) ? compareTab : "cases", done: Boolean(view.brief.published) },
    { key: "decide", title: "결정", detail: FRAME_TEXT.stageDecide(completed, view.agenda.length), tabs: of("decide"), tab: "decisions", done: view.agenda.length > 0 && completed === view.agenda.length },
  ];
  return groups.filter((g) => g.tabs.length > 0);
}

/**
 * 단계(준비 → 비교 → 결정) 탐색. 탭 줄 바로 위에 붙어 한 덩어리로 읽힌다: 넓은 화면(≥1100px)에서는 각 단계가 자기 탭들 위에
 * 걸쳐 놓인다(같은 격자. 단계 칸은 탭 칸 폭을 늘리지 않으므로 탭 간격·선택 표시는 글자 폭 그대로이고 단계 표시가 탭 위치를 따라간다).
 * 좁으면 탭 위의 한 줄 단계 표시가 된다. 현재 탭이 속한 단계는 코랄 글자와 선, 끝난 단계는 확인 아이콘.
 * 버튼은 그 단계의 대표 탭을 연다(탭 이름·주소·수는 그대로).
 */
export function StageRail({ groups, activeTab, allowed, navigate }: {
  groups: StageGroup[]; activeTab: WorkspaceTab; allowed: readonly WorkspaceTab[]; navigate: TabProps["navigate"];
}) {
  const active = stageOfTab(activeTab);
  return (
    <nav className={styles.stages} aria-label="회의 진행 단계">
      {groups.map((g, index) => {
        const start = allowed.indexOf(g.tabs[0]) + 1;
        const place = { gridColumn: `${start} / span ${g.tabs.length}` } as CSSProperties;
        return (
          <button key={g.key} type="button" className={styles.stage} style={place} data-complete={g.done || undefined}
            aria-current={g.key === active ? "step" : undefined} onClick={() => navigate(g.tab)}>
            <span className={styles.stageMark} aria-hidden="true">{g.done ? <Check size={12} strokeWidth={2.5} /> : index + 1}</span>
            <span className={styles.stageName}>{g.title}</span>
            <span className={styles.stageDetail}>{g.detail}</span>
            {g.done ? <span className="sr-only"> (완료)</span> : null}
          </button>
        );
      })}
    </nav>
  );
}
