"use client";
// 작업공간 머리(한 줄): 경로·회의 제목(20/700, 문서 제목 역할)·주 상태 1개 | AI 기본법 안내 | "회의 정보" 펼침 | ⋯.
// 메타(나 · 여는 사람 · 일시 · 갱신)와 목적은 모든 폭에서 "회의 정보"를 누르면 펼친다. 목적이 없으면 coral "목적 미정"은 늘 보인다.
// AI 기본법 안내는 접지 않는다(넓으면 제목 줄 오른쪽, 좁으면 제목 줄 아래 한 줄). 그 아래 탭 한 줄을 Workspace가 그린다(단계 줄 없음: 회의 단계는 주 상태 하나).
// 명세: docs/spec/screens.md "/p/[token]", 규칙: docs/spec/ui-rules.md 5·7·8·11절.
// 지금 새로 고침, 회의 편집(여는 사람), 내 링크 새로 받기(참석자)는 제목 줄 오른쪽 ⋯ 메뉴("회의 동작") 하나에 둔다.
import Link from "next/link";
import { ChevronDown, ChevronRight, Download, RotateCw } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";
import type { MeetingView } from "@/domain/view-types";
import { errorMessage, exportMeetingJson } from "../api";
import { downloadText } from "../casebook/access";
import { formatDateTime, formatRefreshedAgo, headPhase } from "../format";
import { BACKUP_TEXT, FRAME_TEXT } from "../labels";
import { Alert } from "../kit/Alert";
import { Label } from "../kit/Label";
import { Meta } from "../kit/Meta";
import { Overflow, type OverflowItem } from "../kit/Overflow";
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

/** 주 상태(회의 단계) 1개: 테두리형 중립 Label(ink 글자). 끝났을 때만 성공색. 코랄은 행동·갈림에만 쓴다. 글자는 format.headPhase. */
function PhaseLabel({ view }: { view: MeetingView }) {
  const { label, done } = headPhase(view.readiness, !!view.brief.published, view.alignments);
  return <Label tone={done ? "success" : "neutral"} title="회의 단계" className={done ? styles.phaseSlot : `${styles.phaseSlot} ${styles.phase}`}>{label}</Label>;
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
  // 메타·목적은 "회의 정보"로 접는다(누르면 펼침, 정보는 그대로). 머리를 한 줄로 두어 탭 내용이 화면 위쪽에서 시작하게 한다.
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
          { label: BACKUP_TEXT.meetingExport, icon: <Download size={14} />, onSelect: () => void handleExportJson(), hint: "공유 산출물만 담아 복원용 파일로 저장합니다" },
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
            <PhaseLabel view={view} />
            {/* 목적은 "회의 정보" 안(전문). 없으면 접지 않고 여기 늘 보인다. */}
            {goal ? null : <p className={styles.noGoal}>목적 미정</p>}
          </div>
          {/* AI 기본법 안내는 어느 폭에서도 첫 화면에 보인다(넓으면 이 줄 오른쪽, 좁으면 제목 줄 아래) */}
          <p className={styles.aiLaw}>{FRAME_TEXT.aiLaw}</p>
          {/* "회의 정보"는 경로의 다음 칸이 아니라 펼침이라 경로 줄에서 떼어 ⋯ 왼쪽에 둔다(아래 화살표, 경로의 › 와 다른 글리프) */}
          <button type="button" className={styles.detailsToggle} aria-expanded={detailsOpen} aria-controls={detailsId} onClick={() => setDetailsOpen((v) => !v)}>
            {FRAME_TEXT.headDetails}<ChevronDown size={14} className={styles.detailsChevron} aria-hidden="true" />
          </button>
          <div className={styles.headActions}><Overflow label="회의 동작" items={items} size="md" /></div>
        </div>
        <div id={detailsId} className={styles.headDetails} hidden={!detailsOpen}>
          <Meta
            className={styles.headMeta}
            items={[
              // 여는 사람이 나면 한 번만 적는다("체험자 · 기획(PM) · 여는 사람").
              <span key="me">{me.name} · {me.roleLabel}{organizer && organizer.id === me.participantId ? " · 여는 사람" : ""}</span>,
              organizer && organizer.id !== me.participantId ? <span key="org">여는 사람 {organizer.name}</span> : null,
              meeting.scheduledAt ? <span key="when"><span className="sr-only">일시 </span>{formatDateTime(meeting.scheduledAt)}</span> : null,
              onReload ? <Refreshed key="refresh" loadedAt={loadedAt} /> : null,
            ]}
          />
          {goal ? <p className={styles.goalText}><span className={styles.goalKey}>목적</span> {goal}</p> : null}
        </div>
      </header>
      {me.isOrganizer ? null : <OwnLinkRotateDialog open={rotating} view={view} token={token} send={send} onClose={() => setRotating(false)} />}
    </>
  );
}
