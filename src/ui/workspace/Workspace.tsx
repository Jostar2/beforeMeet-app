"use client";
// "/p/[token]" 회의 작업공간. 명세: docs/spec/screens.md "/p/[token]". 탭 계약: ./types.ts
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RotateCw } from "lucide-react";
import { useCallback, useEffect, useState, type ComponentType } from "react";
import type { MeetingView } from "@/domain/view-types";
import type { ApiError } from "../api";
import type { WorkspaceTab } from "../format";
import { DEMO_TEXT, FRAME_TEXT, TAB_LABEL, TAB_ORDER } from "../labels";
import { AppShell } from "../kit/AppShell";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { FailureNote } from "../kit/FailureNote";
import { Skeleton } from "../kit/Skeleton";
import { Tabs, type TabItem } from "../kit/Tabs";
import buttonStyles from "../kit/Button.module.css";
import { isFatalViewError, removeLink, saveLink, useMeetingView, useSavedLinks } from "../store";
import { BriefTab } from "./BriefTab";
import { CasesTab } from "./CasesTab";
import { DecisionsTab } from "./DecisionsTab";
import { OverviewTab } from "./OverviewTab";
import { AlignTab } from "./AlignTab";
import { StanceTab } from "./StanceTab";
import { TriageTab } from "./TriageTab";
import { StageRail, stageGroups, WorkspaceHeader } from "./WorkspaceHeader";
import { useAiEstimateGate } from "./AiEstimateGate";
import { resolveFocusId } from "./lock";
import { OwnLinkRotated } from "./OwnLink";
import { DemoBanner } from "../demo/DemoBanner";
import { DemoGuide } from "../demo/DemoGuide";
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

export function Workspace({ token }: { token: string }) {
  const state = useMeetingView(token);
  const { view, error, send, reload, loadedAt } = state;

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
    // 불러오는 중: 머리·단계·탭·탭 머리 자리를 같은 높이의 고정 모양으로 잡아 뷰가 온 뒤 배치가 튀지 않게 한다.
    return (
      <AppShell>
        <Skeleton shape="workspace" label={FRAME_TEXT.loadingMeeting} className={styles.loading} />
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
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlTab = searchParams.get("tab");

  // 분류함은 여는 사람만. 체험 회의에는 정렬 탭이 없다(직접 답변 정렬은 재생할 결과가 없어 서버가 거부한다).
  const allowed = TAB_ORDER.filter((t) => (t !== "triage" || view.me.isOrganizer) && (t !== "align" || !view.demo));
  const fromUrl: WorkspaceTab = isTab(urlTab) && allowed.includes(urlTab) ? urlTab : "overview";

  // 화면 상태는 바로 바꾸고 URL은 뒤따라 맞춘다. 뒤로 가기 등으로 URL이 바뀌면 그 값을 따른다.
  const [tab, setTab] = useState<WorkspaceTab>(fromUrl);
  const [seenUrlTab, setSeenUrlTab] = useState(fromUrl);
  if (seenUrlTab !== fromUrl) {
    setSeenUrlTab(fromUrl);
    setTab(fromUrl);
  }
  const [focus, setFocus] = useState<{ id: string | null; seq: number }>({ id: null, seq: 0 });
  const [navSeq, setNavSeq] = useState(0);
  const decisions = view.decisions;

  // seenUrlTab은 URL이 실제로 가진 값만 따른다(여기서 next로 바꾸지 않는다). next로 바꾸면 URL이 아직 옛 탭인 같은 렌더에서
  // 위의 "URL이 바뀌었다" 조정이 탭을 옛 값으로 되돌려, 탭이 router.replace(전환)가 URL을 바꾼 다음 프레임에야 바뀌었다.
  // 그 한 프레임 사이 누른 Tab이 옛 탭 안에서 움직이고, 그 자리가 사라진 뒤 대상 포커스가 따라와 다음 Enter가 엉뚱한 곳에 떨어졌다.
  // 이제 탭은 누른 이벤트의 렌더에서 바로 바뀌고, 뒤따라 URL이 같은 값이 되면 조정은 같은 탭을 다시 고를 뿐이다.
  const changeTab = useCallback((next: WorkspaceTab, rawTarget: string | null = null) => {
    const targetId = resolveFocusId({ decisions }, next, rawTarget);
    setTab(next);
    setNavSeq((n) => n + 1);
    setFocus((f) => ({ id: targetId, seq: targetId ? f.seq + 1 : f.seq }));
    const params = new URLSearchParams(searchParams.toString());
    if (next === "overview") params.delete("tab");
    else params.set("tab", next);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [router, pathname, searchParams, decisions]);

  const navigate = useCallback<TabProps["navigate"]>((next, targetId) => changeTab(next, targetId ?? null), [changeTab]);

  // 화면 안 버튼(다음 행동·체험 안내)으로 탭을 옮기면 누른 버튼이 사라진다. 옮겨 간 탭이 대상에 포커스를 주지 않았으면
  // 키보드 위치를 잃지 않게 체험 안내(있으면) 또는 탭 내용으로 옮긴다. 탭 줄에서 옮길 때는 탭 버튼에 포커스가 남아 있어 건드리지 않는다.
  // 탭을 옮긴 커밋의 효과에서 한 번 본다: 자식(옮겨 간 탭)의 효과가 먼저 돌아 대상 포커스가 이미 끝난 뒤다(navFocus).
  // 고정 시간 뒤에 옮기면 그 사이 Tab·Enter를 누른 사람의 포커스가 잃은 순간(누른 버튼이 처리 중으로 꺼짐) 안내로 끌려갔다.
  useEffect(() => {
    if (navSeq === 0) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const target = document.querySelector<HTMLElement>("[data-demo-step]") ?? document.getElementById(`ws-panel-${tab}`);
    target?.focus({ preventScroll: true });
  }, [navSeq, tab]);

  const todoCount = (t: WorkspaceTab) => view.todos.filter((x) => x.tab === t).length;
  const items: TabItem<WorkspaceTab>[] = allowed.map((t) => {
    const count = todoCount(t);
    return { value: t, label: TAB_LABEL[t], count, countLabel: `내 할 일 ${count}개` };
  });

  const Content = TAB_COMPONENT[tab];

  return (
    <>
      <WorkspaceHeader view={view} token={token} send={send} navigate={navigate} loadedAt={loadedAt} onReload={() => void reload()} />
      <OwnLinkRotated view={view} token={token} />
      {error ? (
        <Alert tone="warn" title={FRAME_TEXT.staleTitle} action={<Button size="sm" icon={<RotateCw size={14} aria-hidden="true" />} onClick={() => void reload()}>{FRAME_TEXT.reload}</Button>}>
          {FRAME_TEXT.staleBody(error.message)}
        </Alert>
      ) : null}
      <div className={styles.tabs}>
        <Tabs items={items} value={tab} onChange={(v) => changeTab(v)} label="회의 작업공간" idPrefix="ws"
          rail={<StageRail groups={stageGroups(view, allowed)} activeTab={tab} allowed={allowed} navigate={navigate} />}>
          {view.demo ? <DemoGuide view={view} token={token} tab={tab} navigate={navigate} /> : null}
          <Content key={`${tab}:${focus.seq}`} view={view} token={token} send={send} navigate={navigate} focusId={focus.id} />
        </Tabs>
      </div>
      {estimateDialog}
    </>
  );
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
