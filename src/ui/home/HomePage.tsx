"use client";
// "/" 내 회의. 명세: docs/spec/screens.md "/ 내 회의". 서버에 회의 목록 API가 없어 이 브라우저에 저장된 링크로 그린다.
// 처음 방문하면(또는 저장된 것이 체험 회의뿐이면) 소개 면과 시작 행동을, 실제 회의가 저장돼 있으면 현재 상태와 다음 행동을 먼저 보여 준다.
// 서버가 혼자 체험을 켰으면 소개 면의 주 행동은 "혼자 체험해 보기"(이 브라우저에 하던 체험이 있으면 "이어서 하기")다.
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarDays, ChevronDown, ChevronUp, Compass, GitBranch, Link2, ListChecks, LockKeyhole, ShieldCheck, Ticket, Upload, UserCheck, Users } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent } from "react";
import type { MeetingView } from "@/domain/view-types";
import { errorMessage, getJoinPreview, getView, importMeetingJson, isAbortError, isApiError, joinByInviteCode, type JoinPreviewResponse } from "../api";
import { formatDateTime, meetingPath, readinessLabel, tokenFromLink } from "../format";
import { AppShell } from "../kit/AppShell";
import { Alert } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Section } from "../kit/Card";
import { Collapsible } from "../kit/Collapsible";
import { Dialog } from "../kit/Dialog";
import { TextField } from "../kit/Field";
import { Label } from "../kit/Label";
import { Overflow } from "../kit/Overflow";
import { RoleCategoryBar } from "../kit/RoleCategoryBar";
import { getViewSummary, refreshLinkMeta, removeLink, saveLink, useDemoAvailability, useSavedLinks, useServerSettings, type SavedLink } from "../store";
import { BACKUP_TEXT, DEMO_TEXT } from "../labels";
import { savedDemoState } from "../demo/model";
import { openScreenGuide } from "../guide/SpotlightTour";
import buttonStyles from "../kit/Button.module.css";
import { BentoGallery } from "./BentoGallery";
import { DemoActions, useDemoEntry, type DemoEntryState } from "./DemoEntry";
import { ProductPreview } from "./ProductPreview";
import { WorkflowDiagram } from "./WorkflowDiagram";
import styles from "./Home.module.css";

const primaryLink = [buttonStyles.button, buttonStyles.primary].join(" ");
const ghostLink = [buttonStyles.button, buttonStyles.ghost, styles.textAction].join(" ");
// 제목 둘째 줄은 끝 낱말("맞춥니다")만 애플 블루(--cta-text) 강조(E4 3차 진단 4·10번).
const HEADING_SECOND = DEMO_TEXT.homeHeading[1];
const HEADING_CUT = HEADING_SECOND.lastIndexOf(" ");
const headingSecond = HEADING_CUT > 0
  ? <>{HEADING_SECOND.slice(0, HEADING_CUT)}{" "}<span>{HEADING_SECOND.slice(HEADING_CUT + 1)}</span></>
  : HEADING_SECOND;

// 부제 1행의 단절 어구("이제 그만.")를 브랜드 코랄(--coral-text)로 강조하고, 2행(해결책)과 시각 호흡을 나눈다.
const STOP_PHRASE = "이제 그만.";
const STOP_AT = DEMO_TEXT.homeDescription.indexOf(STOP_PHRASE);
const heroDescription = STOP_AT >= 0 ? (
  <>
    <span className={styles.descLead}>
      {DEMO_TEXT.homeDescription.slice(0, STOP_AT)}
      <strong className={styles.stopEmphasis}>{STOP_PHRASE}</strong>
    </span>
    <br className={styles.descBreak} />
    <span className={styles.descSolve}>{DEMO_TEXT.homeDescription.slice(STOP_AT + STOP_PHRASE.length).trim()}</span>
  </>
) : DEMO_TEXT.homeDescription;

const noop = () => () => {};
/** 첫 hydration이 끝났는지. 저장된 링크는 브라우저에만 있어서, 그 전에는 빈 상태 문장을 보이지 않는다. */
const useHydrated = () => useSyncExternalStore(noop, () => true, () => false);

export function HomePage({ testMode }: { testMode?: boolean } = {}) {
  const links = useSavedLinks();
  const hydrated = useHydrated();
  const availability = useDemoAvailability();
  const settings = useServerSettings();
  // 새 회의는 관리자만 만든다(관리자 토큰 또는 이 컴퓨터 전용 관리자 실행). 관리자가 아니면 새 회의 버튼을 두지 않는다(관리자 토큰 화면으로 보내지 않는다).
  const admin = settings?.admin === true;
  const demo = useDemoEntry(availability, links);
  const [removing, setRemoving] = useState<SavedLink | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const meetingLinks = useRef(new Map<string, HTMLAnchorElement>());
  const focusAfterRemoval = useRef<{ token: string | null } | null>(null);

  useEffect(() => {
    if (removing || !focusAfterRemoval.current) return;
    // Dialog가 닫히고 삭제된 행이 사라진 다음, 아직 남아 있는 위치로 돌아간다.
    const frame = requestAnimationFrame(() => {
      const target = focusAfterRemoval.current;
      focusAfterRemoval.current = null;
      if (!target) return;
      const link = target.token ? meetingLinks.current.get(target.token) : undefined;
      if (link) link.focus();
      else {
        const heading = headingRef.current ?? document.querySelector<HTMLElement>("main h1");
        if (heading) { heading.tabIndex = -1; heading.focus(); }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [links, removing]);

  function confirmRemoval() {
    if (!removing) return;
    const index = links.findIndex((link) => link.token === removing.token);
    focusAfterRemoval.current = { token: (links[index + 1] ?? links[index - 1])?.token ?? null };
    removeLink(removing.token);
    setRemoving(null);
  }

  return (
    <AppShell testMode={testMode}>
      <div className={styles.body}>
        <WelcomeHero
          demo={demo}
          admin={admin}
          settingsKnown={settings !== null}
          ready={hydrated && availability !== "loading" && !demo.checking}
          joinOpen={links.length === 0}
          headingRef={headingRef}
        />
        {/* 서버 렌더는 첫 방문 배치를 온전히 그린다(소개 면 → 세 단계 벤토 → 초대 링크 → AI 안내. 처음 여는 사람이 가장 중요하고,
            AI 안내는 어떤 경우에도 서버 렌더에 있다). 저장된 링크는 브라우저에만 있어, 재방문자는 hydration 뒤 저장 목록이 붙으며
            배치가 바뀐다(새로고침 때만. E4 4차 검토 판정). */}
        {hydrated && links.length > 0 ? (
          <section aria-labelledby="saved-meetings-heading" className={styles.meetings}>
            <div className={styles.sectionHeading}>
              <h2 id="saved-meetings-heading">이어서 준비하기 <span className={styles.count}>{links.length}</span></h2>
              <p>이 브라우저에 저장된 회의</p>
            </div>
            <ul className={styles.meetingList} aria-label="이 브라우저에 저장된 회의">
              {links.map((link, i) => <SavedRow key={link.token} link={link} index={i} onRemove={() => setRemoving(link)} titleElement={(element) => {
                if (element) meetingLinks.current.set(link.token, element);
                else meetingLinks.current.delete(link.token);
              }} />)}
            </ul>
          </section>
        ) : null}

        <WorkflowDiagram />

        <BentoGallery />

        <div className={styles.closingBand}>
          <div className={styles.closingArt} aria-hidden="true">
            <Image src="/images/3d/quotes_align.webp" alt="" width={84} height={84} unoptimized />
          </div>
          {hydrated && links.length > 0 ? (
            <div className={styles.utilityCard}>
              <OpenByLink folded />
              {admin ? <RestoreMeetingJson /> : null}
            </div>
          ) : (
            <>
              <OpenByLink folded={false} />
              {admin ? (
                <div className={styles.utilityCard}>
                  <RestoreMeetingJson />
                </div>
              ) : null}
            </>
          )}
          {/* 비공개 안내 + 화면 가이드 입구: 도구 카드 아래 가운데 정렬로 깔끔히 마무리 */}
          <div className={styles.closingFoot}>
            <p className={styles.privacyNote}><LockKeyhole size={14} aria-hidden="true" />공유는 내 손으로. 내 자료는 비공개로 보관해요.</p>
            <p className={styles.privacyNote}>
              <Compass size={14} aria-hidden="true" />
              <a href="#screen-guide" aria-haspopup="dialog" onClick={(e) => { e.preventDefault(); openScreenGuide(); }} onKeyDown={(e) => { if (e.key === " ") { e.preventDefault(); openScreenGuide(); } }}>처음이라면 화면 가이드로 둘러보기</a>
            </p>
          </div>
        </div>
      </div>

      <Dialog
        open={removing !== null}
        title="저장된 링크 지우기"
        tone="danger"
        description={
          <>
            <p>&ldquo;{removing?.title}&rdquo; 링크를 이 브라우저 목록에서 지웁니다. 회의와 내 입장은 그대로 남습니다.</p>
            <p>링크를 따로 적어 두지 않았다면 다시 열 수 없습니다. 여는 사람에게 다시 받아야 합니다.</p>
          </>
        }
        confirmLabel="지우기"
        onConfirm={confirmRemoval}
        onCancel={() => setRemoving(null)}
      />
    </AppShell>
  );
}

/**
 * 첫 방문 소개 면: 핵심 문장(화면의 h1) → 주 행동(혼자 체험, 서버가 껐으면 새 회의 만들기 또는 초대 링크로 참여) → 보조 행동 → 한 줄 안내 → 1040px 제품 미리보기 윈도우.
 * 문장과 미리보기는 서버 렌더부터 그린다. 주 행동은 저장된 링크·체험 상태를 안 뒤에 채우고, 그 전에는 같은 높이의 자리만 잡아 둔다.
 * joinOpen: 아래 "초대 링크로 참여" 입력이 펼쳐져 있는지(그때만 이 면의 참여 버튼이 그 입력으로 옮긴다).
 */
function WelcomeHero({ demo, admin, settingsKnown, ready, joinOpen, headingRef }: {
  demo: DemoEntryState; admin: boolean; settingsKnown: boolean; ready: boolean; joinOpen: boolean; headingRef: { current: HTMLHeadingElement | null };
}) {
  const withDemo = demo.action !== null;
  const newMeeting = admin ? <Link href="/new" className={withDemo ? ghostLink : [primaryLink, styles.primaryAction].join(" ")}>새 회의 만들기{withDemo ? null : <ArrowRight size={18} aria-hidden="true" />}</Link> : null;
  // 체험도 새 회의도 없으면(체험 꺼짐 + 관리자 아님) 초대 링크로 참여가 주 행동이다.
  const joinPrimary = !withDemo && !admin;
  const join = joinOpen
    ? <Button variant={joinPrimary ? "primary" : "ghost"} className={joinPrimary ? styles.primaryAction : styles.textAction} icon={<Link2 size={17} aria-hidden="true" />} onClick={() => document.getElementById("join-link")?.focus()}>초대 링크로 참여</Button>
    : null;
  let actions;
  if (!ready || (!withDemo && !settingsKnown)) {
    actions = null;
  } else if (withDemo) {
    actions = <DemoActions state={demo} secondary={<>{newMeeting}{join}</>} />;
  } else {
    actions = (
      <>
        <div className={styles.welcomeActions}>{newMeeting}{join}</div>
        <p className={styles.welcomeHint}><ShieldCheck size={14} aria-hidden="true" />{admin ? "내 자료는 비공개, 확인한 내용만 공유" : DEMO_TEXT.newMeetingAdminOnly}</p>
      </>
    );
  }
  return (
    <section className={styles.welcome} aria-labelledby="welcome-heading">
      <div className={styles.welcomeMain} data-tour="home-hero">
        <div className={styles.welcomeMessage}>
          <p className={styles.welcomeEyebrow}>{DEMO_TEXT.homeEyebrow}</p>
          <h1 id="welcome-heading" ref={headingRef}>{DEMO_TEXT.homeHeading[0]}<br />{headingSecond}</h1>
          <p className={styles.welcomeDescription}>{heroDescription}</p>
        </div>
        {/* 주 행동 클러스터(메시지 묶음과 28px 분리, 아래 쇼케이스와 44px 분리): 채우기 전·후 같은 최소 높이로 위치를 고정한다. */}
        <div className={styles.actionArea}>{actions}</div>
      </div>
      <ProductPreview />
    </section>
  );
}

type RowState = { status: "loading" } | { status: "ok"; view: MeetingView } | { status: "error"; message: string; dead: boolean };

/** 저장된 링크 한 줄. 저장해 둔 제목·역할은 낡았을 수 있어 뷰를 불러와 고쳐 쓴다. */
function SavedRow({ link, index, onRemove, titleElement }: { link: SavedLink; index: number; onRemove: () => void; titleElement: (element: HTMLAnchorElement | null) => void }) {
  const [state, setState] = useState<RowState>({ status: "loading" });
  const [retry, setRetry] = useState(0);
  const titleRef = useRef<HTMLAnchorElement>(null);
  // 같은 해면 연도를 뺀다. 기준 시각은 처음 그릴 때 한 번.
  const [now] = useState(() => Date.now());

  useEffect(() => {
    const ac = new AbortController();
    getViewSummary(link.token, ac.signal).then(
      (view) => {
        if (ac.signal.aborted) return;
        setState({ status: "ok", view });
        refreshLinkMeta(link.token, { meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel });
      },
      (e: unknown) => {
        if (ac.signal.aborted) return;
        const dead = isApiError(e) && (e.code === "unauthorized" || e.code === "forbidden" || e.code === "not_found");
        setState({ status: "error", message: errorMessage(e), dead });
      },
    );
    return () => ac.abort();
  }, [link.token, retry]);

  const view = state.status === "ok" ? state.view : null;
  const title = view?.meeting.title ?? link.title;
  const todoCount = view?.todos.length ?? 0;
  // 체험 회의: 보관 기한이 지났거나 서버가 정리했으면 이어서 할 수 없다. 목록에서 지우도록 안내한다.
  const demoState = savedDemoState(link, now);
  const demoClosed = demoState === "expired" || (demoState === "valid" && state.status === "error" && state.dead);

  // 오른쪽 한 칸: 내 할 일 수(중립 Label, 사람의 행동이 필요할 때만) 또는 회의 단계 글자. 빨강은 열 수 없는 링크에만.
  let status = null;
  if (state.status === "loading") status = <span>상태 확인 중…</span>;
  else if (state.status === "error") status = <Label tone="danger" title={state.message}>{state.dead ? "열 수 없는 링크" : "불러오지 못함"}</Label>;
  else if (view) status = todoCount > 0
    ? <Label>내 할 일 {todoCount}</Label>
    : <span>{readinessLabel(view.readiness, view.brief.published, view.alignments)}</span>;

  const next = view?.todos[0];
  // 다음 할 일의 대상(안건·사례·결정 카드)이 있으면 작업공간이 그 자리로 바로 옮기도록 target을 함께 넘긴다.
  const nextHref = `${meetingPath(link.token)}${next ? `?tab=${next.tab}${next.targetId ? `&target=${encodeURIComponent(next.targetId)}` : ""}` : "?tab=overview"}`;

  return (
    <li className={styles.meetingCard}>
      <div className={styles.meetingMain}>
        <span className={styles.meetingIcon} aria-hidden="true"><CalendarDays size={18} strokeWidth={1.7} /></span>
        <div className={styles.meetingCopy}>
          <Link ref={(element) => { titleRef.current = element; titleElement(element); }} href={meetingPath(link.token)} className={styles.meetingTitle}>{title}</Link>
          <div className={styles.meetingMeta}>
            {demoState !== "not-demo" ? <Label>{DEMO_TEXT.savedTag}</Label> : null}
            {view?.meeting.scheduledAt ? <span className={styles.meetingWhen}>{formatDateTime(view.meeting.scheduledAt, now)}</span> : demoState === "not-demo" ? <span className={styles.meetingWhen}>일시 미정</span> : null}
            <span>내 역할 {view?.me.roleLabel ?? link.roleLabel}</span>
            {view ? <span><Users size={13} aria-hidden="true" />{view.participants.length}명</span> : null}
          </div>
        </div>
        <span className={styles.meetingStatus}>{status}</span>
        <Overflow label={`${index + 1}번째 회의 동작: ${title}`} items={[{ label: "이 브라우저 목록에서 지우기", tone: "danger", onSelect: onRemove }]} />
      </div>
      {demoClosed ? (
        <div className={styles.meetingError}>
          <p>{demoState === "expired" ? DEMO_TEXT.savedExpired : DEMO_TEXT.savedGone}</p>
          <Button variant="ghost" size="sm" onClick={onRemove}>목록에서 지우기<span className="sr-only">: {title}</span></Button>
        </div>
      ) : state.status === "error" ? <div className={styles.meetingError}>
        <p role="alert">{state.message}</p>
        {state.dead ? <p>받은 최신 개인 링크로 다시 참여해 주세요.</p> : <Button variant="ghost" size="sm" onClick={() => {
          // 재시도 버튼이 사라져도 같은 회의 안에서 키보드 위치를 유지한다.
          titleRef.current?.focus();
          setState({ status: "loading" });
          setRetry((n) => n + 1);
        }}>다시 불러오기<span className="sr-only">: {title}</span></Button>}
      </div> : state.status === "loading" ? (
        // 불러오는 동안 바닥 줄 자리(같은 칸·한 줄 높이)를 비워 둔다: 뷰가 와서 진행 막대·다음 할 일이 붙어도 아래 묶음이 밀리지 않는다.
        <div className={styles.meetingFooter} aria-hidden="true"><span className={styles.progress}>&nbsp;</span><span className={styles.nextLink}>&nbsp;</span></div>
      ) : view ? (
        <div className={styles.meetingFooter}>
          <span className={styles.progress}><span className={styles.progressTrack} aria-hidden="true" data-full={view.readiness.participants > 0 && view.readiness.submitted >= view.readiness.participants ? "" : undefined}><span style={{ width: `${view.readiness.participants ? view.readiness.submitted / view.readiness.participants * 100 : 0}%` }} /></span>{view.readiness.submitted}/{view.readiness.participants}명 입장 제출</span>
          <Link href={nextHref} className={styles.nextLink}>
            {next ? <><span className={styles.nextLabel}>다음 할 일</span>{next.label}</> : "회의 살펴보기"}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      ) : null}
    </li>
  );
}

/** 공백·하이픈을 빼고 초대코드(6자 또는 BM+6자)나 /?code=... URL에서 "BM-XXXXXX"를 꺼낸다. */
function inviteCodeFromInput(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate) return null;
  if (/^https?:\/\//i.test(candidate) || candidate.includes("?code=") || candidate.includes("&code=")) {
    try {
      const parsed = new URL(candidate, "http://beforemeet.local");
      const q = parsed.searchParams.get("code");
      if (!q) return null;
      candidate = q.trim();
    } catch {
      return null;
    }
  }
  const prefixMatch = /^\s*bm[\s-]+(.*)$/i.exec(candidate);
  if (prefixMatch) {
    const body = prefixMatch[1].replace(/[\s-]+/g, "").toUpperCase();
    return /^[A-Z0-9]{6}$/.test(body) ? `BM-${body}` : null;
  }
  const compact = candidate.replace(/[\s-]+/g, "").toUpperCase();
  if (/^[A-Z0-9]{6}$/.test(compact)) return `BM-${compact}`;
  if (/^BM[A-Z0-9]{6}$/.test(compact)) return `BM-${compact.slice(2)}`;
  return null;
}

/** 받은 개인 링크 또는 공유된 초대코드로 참여한다. ?code= 쿼리가 있으면 자동으로 회의 미리보기를 연다. */
/** folded: 저장된 회의가 있으면 한 줄로 접어 둔다(보조 진입). 없으면 바로 보인다. */
function OpenByLink({ folded }: { folded: boolean }) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const roleRef = useRef<HTMLInputElement>(null);
  const [foldOpen, setFoldOpen] = useState(false);
  const [value, setValue] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const [preview, setPreview] = useState<JoinPreviewResponse | null>(null);
  const [agendaExpanded, setAgendaExpanded] = useState(false);
  const [name, setName] = useState("");
  const [roleLabel, setRoleLabel] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("code")?.trim();
    if (!raw) return;
    const normalized = inviteCodeFromInput(raw) ?? raw;
    const ac = new AbortController();
    let settled = false;
    void Promise.resolve().then(() => {
      if (ac.signal.aborted || settled) return;
      setValue(normalized);
      setFoldOpen(true);
      setFieldError(null);
      setServerError(null);
      setJoinError(null);
      setPreview(null);
      setPending(true);
    });
    getJoinPreview(normalized, ac.signal).then(
      (data) => {
        if (ac.signal.aborted) return;
        settled = true;
        setValue(data.code);
        setFoldOpen(true);
        setFieldError(null);
        setServerError(null);
        setPreview(data);
        setAgendaExpanded(false);
        setPending(false);
        requestAnimationFrame(() => {
          const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          containerRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
          if (!data.plan.limitReached) nameRef.current?.focus({ preventScroll: true });
        });
      },
      (err: unknown) => {
        if (ac.signal.aborted || isAbortError(err)) return;
        settled = true;
        setValue(normalized);
        setFoldOpen(true);
        setServerError(errorMessage(err));
        setPending(false);
        requestAnimationFrame(() => {
          const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          containerRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
        });
      },
    );
    return () => ac.abort();
  }, []);

  function resetPreview() {
    setPreview(null);
    setAgendaExpanded(false);
    setValue("");
    setFieldError(null);
    setServerError(null);
    setNameError(null);
    setRoleError(null);
    setJoinError(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    setJoinError(null);
    const trimmed = value.trim();
    if (!trimmed) {
      setFieldError("받은 링크를 붙여 넣으세요.");
      inputRef.current?.focus();
      return;
    }

    const token = tokenFromLink(trimmed);
    if (token) {
      setFieldError(null);
      setPreview(null);
      setPending(true);
      try {
        const view = await getView(token);
        saveLink({ token, meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel });
        router.push(meetingPath(token));
      } catch (err) {
        setServerError(errorMessage(err));
        setPending(false);
      }
      return;
    }

    const code = inviteCodeFromInput(trimmed);
    if (!code) {
      setFieldError("초대코드(예: BM-7K2P9M)나 받은 개인 링크(…/p/…) 형식이 아닙니다.");
      inputRef.current?.focus();
      return;
    }

    setFieldError(null);
    setPreview(null);
    setPending(true);
    try {
      const data = await getJoinPreview(code);
      setValue(data.code);
      setPreview(data);
      setAgendaExpanded(false);
      setNameError(null);
      setRoleError(null);
      setPending(false);
      if (!data.plan.limitReached) {
        requestAnimationFrame(() => nameRef.current?.focus());
      }
    } catch (err) {
      setServerError(errorMessage(err));
      setPending(false);
    }
  }

  async function onJoinSubmit(e: FormEvent) {
    e.preventDefault();
    if (!preview || preview.plan.limitReached) return;
    setJoinError(null);
    const trimmedName = name.trim();
    const trimmedRole = roleLabel.trim();
    const nextNameError = !trimmedName ? "이름을 입력하세요." : trimmedName.length > 60 ? "이름은 60자 이내로 입력하세요." : null;
    const nextRoleError = !trimmedRole ? "역할을 입력하세요." : trimmedRole.length > 40 ? "역할은 40자 이내로 입력하세요." : null;
    setNameError(nextNameError);
    setRoleError(nextRoleError);
    if (nextNameError) { nameRef.current?.focus(); return; }
    if (nextRoleError) { roleRef.current?.focus(); return; }

    setJoining(true);
    try {
      const joined = await joinByInviteCode({ code: preview.code, name: trimmedName, roleLabel: trimmedRole });
      saveLink({
        token: joined.token,
        meetingId: joined.meetingId,
        title: joined.title,
        roleLabel: joined.roleLabel,
      });
      router.push(meetingPath(joined.token));
    } catch (err) {
      setJoinError(errorMessage(err));
      setJoining(false);
    }
  }

  const form = (
    <div ref={containerRef} className={styles.joinStack}>
      <form className={styles.openForm} onSubmit={onSubmit} noValidate>
        <TextField
          ref={inputRef}
          id="join-link"
          label="받은 링크"
          name="link"
          value={value}
          onChange={(e) => {
            const next = e.target.value;
            setValue(next);
            setFieldError(null);
            setServerError(null);
            if (!next.trim()) {
              setPreview(null);
              setAgendaExpanded(false);
            }
          }}
          placeholder="초대코드(BM-7K2P9M) 또는 http://…/p/…"
          autoComplete="off"
          spellCheck={false}
          error={fieldError}
          className={styles.openField}
        />
        <Button type="submit" loading={pending} loadingLabel="확인 중…">열기</Button>
      </form>
      {serverError ? <Alert tone="error">{serverError}</Alert> : null}

      {preview ? (
        <>
          <div className={styles.previewTray} aria-label="초대받은 회의 미리보기">
            <div className={styles.previewHead}>
              <span className={styles.previewCode}>
                <Ticket size={14} aria-hidden="true" className={styles.previewIcon} />
                초대코드 {preview.code}
              </span>
              <Button type="button" size="sm" variant="ghost" onClick={resetPreview} disabled={joining}>다른 코드 입력</Button>
            </div>
            <h3 className={styles.previewTitle}>{preview.meeting.title}</h3>
            {preview.meeting.goal ? <p className={styles.previewGoal}>{preview.meeting.goal}</p> : null}
            <div className={styles.previewMeta}>
              {preview.meeting.organizerName ? (
                <span><UserCheck size={14} aria-hidden="true" />여는 사람 {preview.meeting.organizerName}</span>
              ) : null}
              <span>
                <Users size={14} aria-hidden="true" />
                현재 참여 {preview.participantCount}명
                {preview.plan.maxParticipants !== null ? ` / 최대 ${preview.plan.maxParticipants}명` : ""}
              </span>
              {preview.meeting.scheduledAt ? (
                <span><CalendarDays size={14} aria-hidden="true" />{formatDateTime(preview.meeting.scheduledAt, now)}</span>
              ) : null}
              {preview.meeting.githubRepo ? (
                <span><GitBranch size={14} aria-hidden="true" />GitHub {preview.meeting.githubRepo}</span>
              ) : null}
            </div>
            {preview.agenda.length > 0 ? (
              <div className={styles.previewAgenda}>
                <p className={styles.previewAgendaLabel}>
                  <ListChecks size={14} aria-hidden="true" className={styles.previewIcon} />
                  <span>안건 {preview.agenda.length}개</span>
                </p>
                <ol className={styles.previewAgendaList}>
                  {(agendaExpanded ? preview.agenda : preview.agenda.slice(0, 3)).map((item, idx) => (
                    <li key={`${idx}-${item.question}`} className={styles.previewAgendaItem}>
                      <span className={styles.previewAgendaNo}>{idx + 1}</span>
                      <span className={styles.previewAgendaQuestion}>{item.question}</span>
                    </li>
                  ))}
                </ol>
                {preview.agenda.length > 3 ? (
                  <button
                    type="button"
                    className={styles.previewAgendaToggle}
                    aria-expanded={agendaExpanded}
                    onClick={() => setAgendaExpanded((open) => !open)}
                  >
                    {agendaExpanded ? (
                      <>
                        <ChevronUp size={14} aria-hidden="true" />
                        <span>안건 접기</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown size={14} aria-hidden="true" />
                        <span>안건 {preview.agenda.length - 3}개 더 보기</span>
                      </>
                    )}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className={styles.joinPanel}>
            {preview.plan.limitReached ? (
              <Alert tone="warn" title="참석자 인원 상한에 도달했습니다">
                {preview.plan.label} 요금제의 참석자 상한({preview.plan.maxParticipants ?? preview.participantCount}명)에 도달해 새 참석자로 합류할 수 없습니다. 회의를 연 사람에게 문의해 주세요.
              </Alert>
            ) : null}

            <form className={styles.joinForm} onSubmit={onJoinSubmit} noValidate aria-label="초대코드로 회의 합류">
              <div className={styles.joinFields}>
                <TextField
                  ref={nameRef}
                  id="join-name"
                  label="이름"
                  name="name"
                  required
                  value={name}
                  onChange={(e) => { setName(e.target.value); setNameError(null); }}
                  placeholder="예: 김서진"
                  maxLength={60}
                  autoComplete="name"
                  disabled={preview.plan.limitReached || joining}
                  error={nameError}
                />
                <TextField
                  ref={roleRef}
                  id="join-role"
                  label="역할"
                  name="roleLabel"
                  required
                  value={roleLabel}
                  onChange={(e) => { setRoleLabel(e.target.value); setRoleError(null); }}
                  placeholder="예: 기획, 운영, 재무, 고객지원, 연구, 개발"
                  maxLength={40}
                  autoComplete="organization-title"
                  disabled={preview.plan.limitReached || joining}
                  error={roleError}
                />
              </div>
              <RoleCategoryBar
                compact
                selectedRole={roleLabel}
                onSelectRole={(picked) => {
                  if (preview.plan.limitReached || joining) return;
                  setRoleLabel(picked);
                  setRoleError(null);
                }}
              />
              {joinError ? <Alert tone="error" onDismiss={() => setJoinError(null)}>{joinError}</Alert> : null}
              <div className={styles.joinFooter}>
                <p className={styles.joinTrustCue}>
                  <LockKeyhole size={14} aria-hidden="true" />
                  <span>로그인 없이 본인 전용 링크로 합류하며, 제출 전 내 자료는 비공개입니다.</span>
                </p>
                <div className={styles.joinSubmitRow}>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={preview.plan.limitReached}
                    loading={joining}
                    loadingLabel="합류하는 중…"
                  >
                    회의 합류하고 내 입장 준비하기
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </>
      ) : null}
    </div>
  );
  const desc = "받은 개인 링크를 붙여 넣으면 바로 이어서 준비할 수 있고, 공유된 초대코드(예: BM-7K2P9M)를 입력하면 새 참석자로 합류합니다.";
  if (folded) {
    return (
      <Collapsible
        level={2}
        open={foldOpen}
        onOpenChange={setFoldOpen}
        title="초대 코드·링크로 참여"
        summary="초대코드(BM-XXXXXX) 또는 받은 개인 링크로 회의를 엽니다"
        className={styles.openFold}
      >
        <p className={styles.note}>{desc}</p>
        {form}
      </Collapsible>
    );
  }
  return <Section title="초대 코드·링크로 참여" description={<span className={styles.joinDesc}>{desc}</span>} className={styles.joinSection}>{form}</Section>;
}

/** 내보낸 회의 JSON 번들을 불러와 새 회의와 개인 링크로 복원한다. */
function RestoreMeetingJson() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onPickFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const created = await importMeetingJson(parsed);
      const org = created.participants.find((p) => p.isOrganizer) ?? created.participants[0];
      if (!org) throw new Error("복원된 참석자 링크가 없습니다.");
      const view = await getView(org.token);
      saveLink({ token: org.token, meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel });
      router.push(meetingPath(org.token));
    } catch (err) {
      setError(err instanceof SyntaxError ? BACKUP_TEXT.meetingBadFile : errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Collapsible level={2} title={BACKUP_TEXT.meetingRestoreTitle} summary={BACKUP_TEXT.meetingRestoreSummary} className={styles.openFold}>
      <p className={styles.note}>{BACKUP_TEXT.meetingRestoreNote}</p>
      <input ref={fileRef} type="file" accept=".json,application/json" className="sr-only" aria-label={BACKUP_TEXT.meetingPick} onChange={(e) => void onPickFile(e)} />
      <div>
        <Button icon={<Upload size={15} aria-hidden="true" />} loading={busy} loadingLabel={BACKUP_TEXT.meetingImporting} onClick={() => fileRef.current?.click()}>
          {BACKUP_TEXT.meetingImport}
        </Button>
      </div>
      {error ? <Alert tone="error" onDismiss={() => setError(null)}>{error}</Alert> : null}
    </Collapsible>
  );
}
