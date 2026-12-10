"use client";
// "/p/[token]" 회의 작업공간. 명세: docs/spec/screens.md "/p/[token]". 탭 계약: ./types.ts
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { RotateCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { FrameHint, MeetingView } from "@/domain/view-types";
import type { ApiError } from "../api";
import { headPhase, type WorkspaceTab } from "../format";
import { DEMO_TEXT, FRAME_TEXT, TAB_LABEL, TAB_ORDER } from "../labels";
import { AppShell } from "../kit/AppShell";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { FailureNote } from "../kit/FailureNote";
import { RoleToken } from "../kit/RoleToken";
import { Skeleton } from "../kit/Skeleton";
import { StageArtProvider, type StageArtSpec } from "../kit/StageArt";
import { Tabs, type TabItem } from "../kit/Tabs";
import buttonStyles from "../kit/Button.module.css";
import { roleAvatarSrc, rolePerson } from "../role";
import { isFatalViewError, removeLink, saveLink, useMeetingView, useSavedLinks } from "../store";
import { BriefTab } from "./BriefTab";
import { CasesTab } from "./CasesTab";
import { DecisionsTab } from "./DecisionsTab";
import { OverviewTab } from "./OverviewTab";
import { AlignTab } from "./AlignTab";
import { StanceTab } from "./StanceTab";
import { TriageTab } from "./TriageTab";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { INSPECTOR_TOGGLE_ID, InspectorMobileToggle, useWideInspector, WorkspaceInspector } from "./WorkspaceInspector";
import { useAiEstimateGate } from "./AiEstimateGate";
import { resolveFocusId } from "./lock";
import { searchWithTab, shouldFollowUrlTab, tabOfSearch, targetScroll, useFallbackFocus } from "./navFocus";
import { FocusSeqContext } from "./overview/hooks";
import { OwnLinkRotated } from "./OwnLink";
import { DemoBanner } from "../demo/DemoBanner";
import { DemoGuide } from "../demo/DemoGuide";
import { demoProgress } from "../demo/model";
import { LeadSlotProvider } from "../kit/LeadSlot";
import type { TabProps } from "./types";
import styles from "./Workspace.module.css";

const TAB_COMPONENT: Record<WorkspaceTab, ComponentType<TabProps>> = {
  overview: OverviewTab,
  stance: StanceTab,
  cases: CasesTab,
  triage: TriageTab,
  align: AlignTab,
  brief: BriefTab,
  decisions: DecisionsTab,
};

const isTab = (v: string | null): v is WorkspaceTab => v !== null && (TAB_ORDER as readonly string[]).includes(v);
const homeLink = [buttonStyles.button, buttonStyles.primary].join(" ");

/**
 * frame: 페이지가 서버에서 링크로 정한 띠(테스트 모드·체험). 첫 그림(서버가 보낸 HTML)부터 띠를 그려 뷰를 받은 뒤 화면이 밀리지 않게 한다.
 * 없으면(서버가 정하지 못함) 이 브라우저에 체험 회의로 저장된 링크인지로 정한다.
 */
export function Workspace({ token, frame }: { token: string; frame?: FrameHint }) {
  const state = useMeetingView(token);
  const { view, error, send, reload, loadedAt } = state;
  const savedDemo = useSavedLinks().find((l) => l.token === token && !!l.demoExpiresAt) ?? null;

  // 뷰가 오면 이 브라우저의 "내 회의"에 저장(처음 연 참석자 링크도 저장된다). 제목·역할이 바뀌면 메타를 고친다.
  // 체험 회의면 보관 기한도 함께 저장한다(홈의 "이어서 하기"와 목록의 "체험" 표시).
  const meetingId = view?.meeting.id;
  const title = view?.meeting.title;
  const roleLabel = view?.me.roleLabel;
  const demoExpiresAt = view?.demo?.expiresAt;
  useEffect(() => {
    if (meetingId && title !== undefined && roleLabel !== undefined) saveLink({ token, meetingId, title, roleLabel, ...(demoExpiresAt ? { demoExpiresAt } : {}) });
  }, [token, meetingId, title, roleLabel, demoExpiresAt]);

  useEffect(() => {
    if (title) document.title = `${title} — beforeMeet`;
  }, [title]);

  if (!view) {
    if (error) return <FatalScreen error={error} token={token} onRetry={reload} />;
    // 불러오는 중: 머리·단계·탭·(체험이면 체험 안내)·탭 머리 자리를 같은 높이의 고정 모양으로 잡아 뷰가 온 뒤 배치가 튀지 않게 한다.
    // 체험 띠는 서버가 정한 값으로 받은 뒤와 같은 문장을 그린다. 저장된 링크로만 알면 참석자 수를 몰라 그 자리만 짧은 문장.
    const demo = frame ? frame.demo : savedDemo ? { expiresAt: savedDemo.demoExpiresAt ?? null, syntheticCount: null } : null;
    return (
      <AppShell testMode={frame?.testMode}
        demoBanner={demo ? <DemoBanner expiresAt={demo.expiresAt} detail={demo.syntheticCount === null ? DEMO_TEXT.bannerDetailPending : DEMO_TEXT.bannerDetail(demo.syntheticCount)} /> : null}>
        <div className={styles.workspaceBand}>
          <div className={styles.appFrame}>
            <div className={styles.wsSidebarStub} aria-hidden="true" />
            <div className={styles.wsMain}>
              <Skeleton shape="workspace" guide={!!demo} label={FRAME_TEXT.loadingMeeting} className={styles.loading} />
            </div>
            <div className={styles.wsInspectorStub} aria-hidden="true" />
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell testMode={view.testMode} demoBanner={view.demo ? <DemoBanner expiresAt={view.demo.expiresAt} detail={DEMO_TEXT.bannerDetail(view.demo.syntheticParticipantIds.length)} /> : null}>
      <LoadedWorkspace view={view} token={token} send={send} reload={reload} error={error} loadedAt={loadedAt} />
    </AppShell>
  );
}

function LoadedWorkspace({ view, token, send: rawSend, reload, error, loadedAt }: {
  view: MeetingView; token: string; send: TabProps["send"]; reload: () => Promise<void>; error: ApiError | null; loadedAt: number | null;
}) {
  // AI 명령은 처리량 예상을 보여 주고 확인을 받은 뒤 보낸다. 체험 회의는 AI를 부르지 않고 계량하지 않으므로(재생) 확인 창 없이 보낸다.
  const { send, dialog: estimateDialog } = useAiEstimateGate(token, rawSend, { skip: !!view.demo });
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlTab = searchParams.get("tab");

  // 분류함은 여는 사람만. 체험 회의에는 정렬 탭이 없다(직접 답변 정렬은 재생할 결과가 없어 서버가 거부한다).
  const isOrganizer = view.me.isOrganizer;
  const demo = !!view.demo;
  const allowed = useMemo(() => TAB_ORDER.filter((t) => (t !== "triage" || isOrganizer) && (t !== "align" || !demo)), [isOrganizer, demo]);
  const fromUrl: WorkspaceTab = isTab(urlTab) && allowed.includes(urlTab) ? urlTab : "overview";

  // 탭의 정본은 화면 상태(사람이 고른 탭)이고 주소는 그것을 따라간다(navFocus.shouldFollowUrlTab).
  // 주소의 탭 값이 바뀌면(뒤로·앞으로 가기, 주소 고침) 그 값이 지금 주소창의 값일 때만 따른다. 내가 쓴 주소가 늦게 돌아온 것
  // (그 사이 더 새 탭을 골라 주소창은 이미 다른 값)은 따르지 않는다: 따르면 떠난 탭으로 되돌아갔다 오며 탭 내용이 다시 붙어 쓰던 글이 사라진다.
  const [tab, setTab] = useState<WorkspaceTab>(fromUrl);
  const [seenUrlTab, setSeenUrlTab] = useState(fromUrl);
  if (seenUrlTab !== fromUrl) {
    setSeenUrlTab(fromUrl);
    const live = typeof window === "undefined" ? fromUrl : tabOfSearch(window.location.search, allowed);
    if (shouldFollowUrlTab(fromUrl, live)) setTab(fromUrl);
  }
  // 홈 "다음 할 일" 등에서 `?tab=…&target=<id>`로 들어오면 처음 그림에서 그 안건·사례·결정으로 포커스한다(탭의 useNavigationFocus가 받는다).
  const [focus, setFocus] = useState<{ id: string | null; seq: number; sameTab: boolean }>(() => {
    const raw = searchParams.get("target");
    const id = raw ? resolveFocusId({ decisions: view.decisions }, fromUrl, raw) : null;
    return { id, seq: id ? 1 : 0, sameTab: false };
  });
  const [navSeq, setNavSeq] = useState(0);
  const decisions = view.decisions;

  // 탭은 누른 이벤트의 렌더에서 바로 바꾸고, 주소는 history.replaceState로 그 자리에서 맞춘다(서버 왕복 없음, Next가 useSearchParams와 맞춘다).
  // 주소 값은 지금 주소창에서 만든다(연달아 바꾸면 useSearchParams는 아직 옛 값일 수 있다). 허용되지 않은 탭으로는 옮기지 않는다.
  // 처음 들어올 때 쓴 target은 한 번만 쓴다: 탭을 옮기면 주소에서 지운다(새로 고침해도 옛 대상으로 끌려가지 않게).
  const changeTab = useCallback((next: WorkspaceTab, rawTarget: string | null = null) => {
    if (!allowed.includes(next)) return;
    const targetId = resolveFocusId({ decisions }, next, rawTarget);
    const sameTab = tab === next;
    setTab(next);
    setNavSeq((n) => n + 1);
    setFocus((f) => ({ id: targetId, seq: targetId ? f.seq + 1 : f.seq, sameTab: sameTab && !!targetId }));
    const params = new URLSearchParams(window.location.search);
    params.delete("target");
    window.history.replaceState(null, "", `${pathname}${searchWithTab(params.toString(), next)}`);
  }, [allowed, pathname, decisions, tab]);

  const navigate = useCallback<TabProps["navigate"]>((next, targetId) => changeTab(next, targetId ?? null), [changeTab]);

  // 같은 탭 안에서 같은 focusId로 다시 navigate할 때(언마운트 없이 key={tab} 유지), 자식 탭 효과가 건너뛰었으면 여기서 대상으로 옮긴다.
  useEffect(() => {
    if (!focus.sameTab || !focus.id) return;
    const el = document.getElementById(focus.id);
    if (!el) return;
    const active = document.activeElement;
    if (active === el || (active && el.contains(active))) return;
    const inset = Number.parseFloat(getComputedStyle(el).getPropertyValue("--sticky-top")) || 0;
    const r = el.getBoundingClientRect();
    const how = targetScroll(r.top, r.bottom, inset, window.innerHeight);
    if (how === "top") window.scrollBy({ top: r.top - inset });
    else if (how === "into") el.scrollIntoView({ block: "center" });
    if (!el.hasAttribute("tabindex") && el.tabIndex < 0) el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
  }, [focus.seq, focus.sameTab, focus.id]);

  // 화면 안 버튼(다음 행동·체험 안내)으로 탭을 옮기면 누른 버튼이 사라진다. 대상이 지정되지 않은 이동에서 포커스를 잃었으면
  // 그 커밋에서 체험 안내(있으면) 또는 탭 내용으로 한 번 옮긴다. 대상이 지정된 이동은 대상 탭이 맡는다(navFocus). 탭 줄에서 옮기면 탭 버튼에 남는다.
  useFallbackFocus(navSeq, tab, focus.id);

  const todoCount = (t: WorkspaceTab) => view.todos.filter((x) => x.tab === t).length;
  const items: TabItem<WorkspaceTab>[] = allowed.map((t) => {
    const count = todoCount(t);
    return { value: t, label: TAB_LABEL[t], count, countLabel: `내 할 일 ${count}개` };
  });

  const Content = TAB_COMPONENT[tab];

  // 좁은 화면에서 탭 줄이 넘칠 때만(글자 확대 등) 가려진 쪽 끝을 흐린다: 오른쪽에 더 있으면 data-more, 왼쪽에 더 있으면 data-before. 숫자가 바뀌어도 다시 잰다.
  const tabsRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  // 1259px 이하에서 사용자가 연 인스펙터 시트. 1260px 이상이 되면(창을 넓히면) 닫힌 것으로 본다(세 번째 단으로 보인다).
  const wideInspector = useWideInspector();
  const [inspectorSheet, setInspectorSheet] = useState(false);
  const inspectorMobileOpen = inspectorSheet && !wideInspector;
  const closeInspectorSheet = useCallback(() => {
    setInspectorSheet(false);
    window.requestAnimationFrame(() => document.getElementById(INSPECTOR_TOGGLE_ID)?.focus({ preventScroll: true }));
  }, [setInspectorSheet]);
  const countsKey = items.map((x) => x.count).join(",");
  useEffect(() => {
    const list = tabsRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    if (!list) return;
    const update = () => {
      list.toggleAttribute("data-more", list.scrollLeft + list.clientWidth < list.scrollWidth - 1);
      list.toggleAttribute("data-before", list.scrollLeft > 1);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(list);
    list.addEventListener("scroll", update, { passive: true });
    return () => { observer.disconnect(); list.removeEventListener("scroll", update); };
  }, [countsKey]);

  const demoStep = view.demo ? demoProgress(view) : null;
  // 진행 중 체험 안내를 탭 머리 받침 줄로 넣는 탭. 분류함·브리프는 받침 줄이 방금 한 일의 결과라(StageLead slot={false}) 따로,
  // 입장 비교·결정은 제출 전 잠금 화면(탭 머리 없음)이면 따로 둔다. 탭의 StageLead가 그려지는 조건과 맞춘다.
  const guideInLead = !!demoStep && !demoStep.done && leadTakesGuide(tab, view);

  return (
    <div className={styles.workspaceBand}>
      <div className={styles.appFrame} data-inspector={inspectorCollapsed ? "collapsed" : "open"}>
        <WorkspaceSidebar view={view} />
        <div ref={mainRef} className={styles.wsMain}>
          <WorkspaceHeader view={view} token={token} send={send} navigate={navigate} loadedAt={loadedAt} onReload={() => void reload()} />
          <OwnLinkRotated view={view} token={token} />
          {error ? (
            <Alert tone="warn" title={FRAME_TEXT.staleTitle} action={<Button size="sm" icon={<RotateCw size={14} aria-hidden="true" />} onClick={() => void reload()}>{FRAME_TEXT.reload}</Button>}>
              {FRAME_TEXT.staleBody(error.message)}
            </Alert>
          ) : null}
          <div ref={tabsRef} className={styles.tabs}>
            {/* 탐색은 탭 한 줄. 회의 단계는 머리의 상태 하나가 말한다(단계 줄을 두지 않는다). */}
            <Tabs items={items} value={tab} onChange={(v) => changeTab(v)} label="회의 작업공간" idPrefix="ws">
              <StageArtProvider art={stageArtFor(tab, view)}>
                {/* 체험 안내(진행 중)는 그 탭 머리(StageLead)의 받침 줄 자리로 들어간다. 받는 머리가 없는 화면이면 탭 내용 맨 위에 따로 둔다. 마친 띠는 늘 따로. */}
                <LeadSlotProvider node={guideInLead ? <DemoGuide view={view} token={token} tab={tab} navigate={navigate} /> : null}>
                  {view.demo && !guideInLead ? <DemoGuide view={view} token={token} tab={tab} navigate={navigate} /> : null}
                  <FocusSeqContext.Provider value={focus.seq}>
                    <Content key={tab} view={view} token={token} send={send} navigate={navigate} focusId={focus.id} />
                  </FocusSeqContext.Provider>
                </LeadSlotProvider>
              </StageArtProvider>
            </Tabs>
          </div>
          {/* 1259px 이하에서만 보이는 시트 열기 줄(1260px 이상은 CSS로 숨김: 첫 화면 버튼 수에 들지 않는다) */}
          <InspectorMobileToggle open={inspectorMobileOpen} onToggle={() => (inspectorMobileOpen ? closeInspectorSheet() : setInspectorSheet(true))} />
        </div>
        <WorkspaceInspector
          view={view}
          tab={tab}
          send={send}
          navigate={(next, targetId) => {
            if (inspectorMobileOpen) setInspectorSheet(false);
            navigate(next, targetId);
          }}
          mainRef={mainRef}
          collapsed={inspectorCollapsed}
          onToggleCollapsed={() => setInspectorCollapsed((v) => !v)}
          mobileOpen={inspectorMobileOpen}
          onCloseMobile={closeInspectorSheet}
        />
      </div>
      {estimateDialog}
    </div>
  );
}

function stageArtFor(tab: WorkspaceTab, view: MeetingView): StageArtSpec {
  switch (tab) {
    case "overview":
      return { src: "/images/3d/privacy_shield.webp" };
    case "stance":
      return { src: "/images/3d/document.webp" };
    case "cases":
      // 잠긴(열린) 사례가 있으면 닫힌 자물쇠, 공개된 사례만 있으면 열린 자물쇠, 사례가 없으면(초안만 포함) 문서
      if (view.cases.some((c) => c.status === "open")) return { src: "/images/3d/lock_closed.webp" };
      if (view.cases.some((c) => c.status === "revealed")) return { src: "/images/3d/lock_open.webp" };
      return { src: "/images/3d/document.webp" };
    case "triage":
    case "align":
      return { src: "/images/3d/split_bridge.webp" };
    case "brief":
      return { src: "/images/3d/brief_sheet.webp" };
    case "decisions":
      return { src: "/images/3d/stamp.webp" };
  }
}

/** 1100px 이상 와이드 데스크톱 전용 좌측 요약·참석자 스티키 도크. 버튼·상태 칩(Label) 없이 정적 지표와 제출 점만 그린다. */
function WorkspaceSidebar({ view }: { view: MeetingView }) {
  // 현재 단계는 보고 있는 탭이 아니라 회의 단계(머리 상태 칩과 같은 format.headPhase)
  const phase = headPhase(view.readiness, !!view.brief.published, view.alignments).label;
  const preResolved =
    view.divergences.filter((d) => d.status === "accepted" && d.route !== "decide").length
    + view.alignments.filter((a) => a.status === "accepted" && a.bucket === "agreed").length;
  const decideCount = view.divergences.filter((d) => d.status === "accepted" && d.route === "decide").length;
  const agendaCount = view.agenda.length;
  const submitted = view.readiness.submitted;
  const total = view.readiness.participants;
  const submitPct = total > 0 ? Math.min(100, Math.round((submitted / total) * 100)) : 0;

  return (
    <aside className={styles.wsSidebar} aria-label="회의 요약 현황">
      <div className={styles.railDock}>
        <div className={styles.dietBox}>
          <p className={styles.sidebarHeading}>회의 요약</p>
          <div className={styles.dietRows}>
            <div className={styles.dietRow}>
              <p className={styles.dietKey}>현재 단계</p>
              <strong className={styles.dietVal}>{phase}</strong>
            </div>
            <div className={styles.dietRow}>
              <p className={styles.dietKey}>사전 공유</p>
              <strong className={styles.dietVal}>{preResolved}건</strong>
            </div>
            <div className={styles.dietRow}>
              <p className={styles.dietKey}>회의에서 정할 것</p>
              <strong className={styles.dietVal}>{decideCount > 0 ? `${decideCount}건` : `안건 ${agendaCount}개`}</strong>
            </div>
          </div>
          <div className={styles.dietProgress}>
            <p className={styles.dietMeta}>{submitted}/{total}명 제출</p>
            <div className={styles.progressTrack} aria-hidden="true">
              <div className={styles.progressFill} style={{ width: `${submitPct}%` }} />
            </div>
          </div>
        </div>

        <div className={styles.rosterBox}>
          <p className={styles.sidebarHeading}>참석자 ({view.participants.length})</p>
          <div className={styles.rosterList}>
            {view.participants.map((p) => {
              const who = rolePerson(view, p.id);
              return (
                <div key={p.id} className={styles.rosterRow}>
                  <RoleToken tone={who.tone} initial={who.initial} avatarSrc={roleAvatarSrc(who.tone)} size="sm" hollow={!p.submittedAt} />
                  <p className={styles.rosterPerson}>
                    {p.name}{p.roleLabel ? ` · ${p.roleLabel}` : ""}
                    <span className="sr-only">{p.submittedAt ? " (제출 완료)" : " (미제출)"}</span>
                  </p>
                  <i aria-hidden="true" className={p.submittedAt ? styles.dotDone : styles.dotWait} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
}

/** 이 탭의 첫 그림에 체험 안내를 받는 탭 머리(StageLead)가 있는지. 탭 컴포넌트의 이른 반환(제출 전 잠금·안건 없음)과 맞춘다. */
function leadTakesGuide(tab: WorkspaceTab, view: MeetingView): boolean {
  switch (tab) {
    case "overview": case "stance": return true;
    case "cases": return view.me.submitted && view.agenda.length > 0;
    case "align": return view.me.submitted;
    case "decisions": return view.me.submitted && view.agenda.length > 0;
    default: return false; // 분류함·브리프: 받침 줄이 결과 문장(slot={false})
  }
}

/** 다시 시도할 수 있는 실패의 제목: 연결 실패(응답 없음·형식 오류) / 요청 과다(429) / 그 밖의 서버 오류(5xx 등). */
function retryableTitle(error: ApiError): string {
  if (error.code === "network") return FRAME_TEXT.fatalTitle.network;
  if (error.code === "rate_limited") return FRAME_TEXT.fatalTitle.rate_limited;
  return FRAME_TEXT.fatalTitle.server;
}

/**
 * 뷰를 받지 못한 화면(실패). 링크·권한·회의 없음은 다시 시도로 풀리지 않아 다시 시도 없이 다음 행동(내 회의, 링크 지우기)만,
 * 그 밖(연결 실패·요청 과다·서버 오류)은 종류별 제목 + 서버·연결 단계가 준 문장을 원인으로 그대로 쓰고 다시 시도.
 * 이 브라우저에 체험 회의로 저장된 링크면 체험 보관이 끝났다고 알리고 새 체험으로 보낸다.
 */
function FatalScreen({ error, token, onRetry }: { error: ApiError; token: string; onRetry: () => Promise<void> }) {
  const fatal = isFatalViewError(error);
  // 체험 회의 링크는 다시 받을 사람이 없다(체험자가 여는 사람).
  const demoLink = useSavedLinks().find((l) => l.token === token && !!l.demoExpiresAt);
  const known = error.code === "unauthorized" || error.code === "forbidden" || error.code === "not_found" ? FRAME_TEXT.fatal[error.code] : null;
  // 정해진 원인 문장이 있을 때만 서버 문장을 회색 줄로 덧붙인다(같은 문장을 두 번 쓰지 않는다).
  const text: { title: string; cause: string; detail: string | null } = fatal && demoLink
    ? { title: DEMO_TEXT.fatalTitle, cause: DEMO_TEXT.fatalBody, detail: FRAME_TEXT.fatalDetail(error.message) }
    : known ? { ...known, detail: FRAME_TEXT.fatalDetail(error.message) }
    : { title: retryableTitle(error), cause: error.message, detail: null };
  const [removed, setRemoved] = useState(false);
  const [retrying, setRetrying] = useState(false);
  return (
    <AppShell>
      <FailureNote
        size="page"
        headingLevel={1}
        title={text.title}
        cause={text.cause}
        detail={text.detail}
        retryable={!fatal}
        retrying={retrying}
        onRetry={() => { setRetrying(true); void onRetry().finally(() => setRetrying(false)); }}
        action={(
          <>
            <Link href="/" className={homeLink}>{fatal && demoLink ? DEMO_TEXT.fatalAction : FRAME_TEXT.goHome}</Link>
            {fatal ? (
              <Button onClick={() => { removeLink(token); setRemoved(true); }} disabled={removed}>
                {removed ? FRAME_TEXT.removedLink : FRAME_TEXT.removeLink}
              </Button>
            ) : null}
          </>
        )}
      />
    </AppShell>
  );
}
