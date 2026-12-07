"use client";
// "/p/[token]" 회의 작업공간. 명세: docs/spec/screens.md "/p/[token]". 탭 계약: ./types.ts
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RotateCw } from "lucide-react";
import { useCallback, useEffect, useState, type ComponentType } from "react";
import type { MeetingView } from "@/domain/view-types";
import type { ApiError } from "../api";
import type { WorkspaceTab } from "../format";
import { DEMO_TEXT, TAB_LABEL, TAB_ORDER } from "../labels";
import { AppShell } from "../kit/AppShell";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Card } from "../kit/Card";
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
import { WorkspaceHeader } from "./WorkspaceHeader";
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
    return (
      <AppShell>
        <p className={styles.loading} role="status">회의를 불러오는 중…</p>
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

  const changeTab = useCallback((next: WorkspaceTab, rawTarget: string | null = null) => {
    const targetId = resolveFocusId({ decisions }, next, rawTarget);
    setTab(next);
    setSeenUrlTab(next);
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
  useEffect(() => {
    if (navSeq === 0) return;
    const timer = window.setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      const target = document.querySelector<HTMLElement>("[data-demo-step]") ?? document.getElementById(`ws-panel-${tab}`);
      target?.focus({ preventScroll: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [navSeq, tab]);

  const todoCount = (t: WorkspaceTab) => view.todos.filter((x) => x.tab === t).length;
  const items: TabItem<WorkspaceTab>[] = allowed.map((t) => {
    const count = todoCount(t);
    return { value: t, label: TAB_LABEL[t], count, countLabel: `내 할 일 ${count}개` };
  });

  const Content = TAB_COMPONENT[tab];

  return (
    <>
      <WorkspaceHeader view={view} token={token} send={send} navigate={navigate} activeTab={tab} loadedAt={loadedAt} onReload={() => void reload()} />
      <OwnLinkRotated view={view} token={token} />
      {error ? (
        <Alert tone="warn" title="최신 상태를 불러오지 못했습니다" action={<Button size="sm" icon={<RotateCw size={14} aria-hidden="true" />} onClick={() => void reload()}>다시 불러오기</Button>}>
          {error.message} 화면은 마지막으로 받은 상태입니다.
        </Alert>
      ) : null}
      <div className={styles.tabs}>
        <Tabs items={items} value={tab} onChange={(v) => changeTab(v)} label="회의 작업공간" idPrefix="ws">
          {view.demo ? <DemoGuide view={view} token={token} tab={tab} navigate={navigate} /> : null}
          <Content key={`${tab}:${focus.seq}`} view={view} token={token} send={send} navigate={navigate} focusId={focus.id} />
        </Tabs>
      </div>
      {estimateDialog}
    </>
  );
}

const FATAL_TEXT: Partial<Record<ApiError["code"], { title: string; body: string }>> = {
  unauthorized: { title: "이 링크로는 열 수 없습니다", body: "링크가 잘못됐거나, 재발급되어 더 이상 쓰이지 않거나, 참석자에서 빠졌습니다. 여는 사람에게 새 링크를 받으세요." },
  forbidden: { title: "이 회의를 볼 권한이 없습니다", body: "여는 사람에게 링크를 다시 받으세요." },
  not_found: { title: "회의를 찾을 수 없습니다", body: "회의가 지워졌거나 다른 서버의 링크입니다." },
};

function FatalScreen({ error, token, onRetry }: { error: ApiError; token: string; onRetry: () => Promise<void> }) {
  const fatal = isFatalViewError(error);
  // 이 브라우저에 체험 회의로 저장된 링크면, 링크를 다시 받을 사람이 없다(체험자가 여는 사람). 보관이 끝났다고 알리고 새 체험으로 보낸다.
  const demoLink = useSavedLinks().find((l) => l.token === token && !!l.demoExpiresAt);
  const text = fatal && demoLink
    ? { title: DEMO_TEXT.fatalTitle, body: DEMO_TEXT.fatalBody }
    : FATAL_TEXT[error.code] ?? { title: "회의를 불러오지 못했습니다", body: "잠시 뒤 다시 시도하세요." };
  const [removed, setRemoved] = useState(false);
  return (
    <AppShell>
      <Card tone="alert" className={styles.fatal} role="alert">
        <h1>{text.title}</h1>
        <p>{text.body}</p>
        <p className={styles.fatalDetail}>서버 응답: {error.message}</p>
        <div className={styles.fatalActions}>
          <Link href="/" className={homeLink}>{fatal && demoLink ? DEMO_TEXT.fatalAction : "내 회의로 가기"}</Link>
          {fatal ? (
            <Button onClick={() => { removeLink(token); setRemoved(true); }} disabled={removed}>
              {removed ? "목록에서 지웠습니다" : "이 링크를 내 회의에서 지우기"}
            </Button>
          ) : (
            <Button icon={<RotateCw size={14} aria-hidden="true" />} onClick={() => void onRetry()}>다시 시도</Button>
          )}
        </div>
      </Card>
    </AppShell>
  );
}
