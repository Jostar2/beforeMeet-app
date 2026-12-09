"use client";
// "/" 내 회의. 명세: docs/spec/screens.md "/ 내 회의". 서버에 회의 목록 API가 없어 이 브라우저에 저장된 링크로 그린다.
// 처음 방문하면(또는 저장된 것이 체험 회의뿐이면) 소개 면과 시작 행동을, 실제 회의가 저장돼 있으면 현재 상태와 다음 행동을 먼저 보여 준다.
// 서버가 혼자 체험을 켰으면 소개 면의 주 행동은 "혼자 체험해 보기"(이 브라우저에 하던 체험이 있으면 "이어서 하기")다.
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarDays, Link2, LockKeyhole, Plus, ShieldCheck, Upload, Users } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent } from "react";
import type { MeetingView } from "@/domain/view-types";
import { errorMessage, getView, importMeetingJson, isApiError } from "../api";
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
import { PageHeader } from "../kit/PageHeader";
import { refreshLinkMeta, removeLink, saveLink, useDemoAvailability, useSavedLinks, useServerSettings, type SavedLink } from "../store";
import { BACKUP_TEXT, DEMO_TEXT } from "../labels";
import { savedDemoState } from "../demo/model";
import buttonStyles from "../kit/Button.module.css";
import { DemoActions, DemoHeaderAction, useDemoEntry, type DemoEntryState } from "./DemoEntry";
import { ProductPreview } from "./ProductPreview";
import styles from "./Home.module.css";

const primaryLink = [buttonStyles.button, buttonStyles.primary].join(" ");
const ghostLink = [buttonStyles.button, buttonStyles.ghost, styles.textAction].join(" ");
// 제목 둘째 줄은 끝 낱말("맞춥니다")만 코랄(E4 3차 진단 4·10번). 문장은 labels.ts 그대로, 마지막 띄어쓰기에서 나눈다.
// 자를 곳(띄어쓰기)이 없으면 줄 전체를 강조 없이 그린다.
const HEADING_SECOND = DEMO_TEXT.homeHeading[1];
const HEADING_CUT = HEADING_SECOND.lastIndexOf(" ");
const headingSecond = HEADING_CUT > 0
  ? <>{HEADING_SECOND.slice(0, HEADING_CUT)}{" "}<span>{HEADING_SECOND.slice(HEADING_CUT + 1)}</span></>
  : HEADING_SECOND;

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
  // 체험 회의만 저장돼 있으면(처음 방문 포함) 아직 실제 회의가 없는 사람이다: 소개 면이 화면의 첫 제목(h1)이고, 그 아래에 저장된 체험을 보인다.
  // 서버 렌더에서는 저장된 링크를 모르므로 처음 방문으로 그린다(소개 문장·미리보기·세 단계·초대 링크·AI 안내는 바로 보이고, 주 행동 자리만 응답을 기다린다).
  const demoOnly = links.every((link) => !!link.demoExpiresAt);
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
      {demoOnly ? null : (
        <PageHeader
          title={<span ref={(el) => { headingRef.current = el?.closest("h1") ?? null; }}>내 회의</span>}
          eyebrow="나의 워크스페이스"
          meta={<p className={styles.headerNote}>각자의 생각을 모아, 함께 결정할 일을 준비하세요.</p>}
          divider={false}
          actions={(
            <div className={styles.headerActions}>
              <DemoHeaderAction state={demo} />
              {admin ? <Link href="/new" className={primaryLink}><Plus size={18} aria-hidden="true" />새 회의 만들기</Link> : null}
            </div>
          )}
        />
      )}

      <div className={styles.body}>
        {demoOnly ? <WelcomeHero demo={demo} admin={admin} settingsKnown={settings !== null} ready={hydrated && availability !== "loading" && !demo.checking} joinOpen={links.length === 0} headingRef={headingRef} /> : null}
        {/* 서버 렌더는 첫 방문 배치를 온전히 그린다(소개 면 → 세 단계 → 초대 링크 → AI 안내. 처음 여는 사람이 가장 중요하고,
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
        {demoOnly ? <Workflow /> : null}
        <OpenByLink folded={links.length > 0} />
        {/* 비공개 안내 한 줄(E4 6차: 사이드바에서 옮김). AI 안내는 화면 맨 아래 한 줄(AppShell 바닥)이 늘 말한다. */}
        <p className={styles.privacyNote}><LockKeyhole size={14} aria-hidden="true" />공유는 내 손으로. 내 자료는 비공개로 보관해요.</p>
        {/* 관리자 여부는 설정 응답 뒤에 알아, 백업 복원은 맨 끝에 붙인다(먼저 그린 안내 줄을 밀지 않게). */}
        {admin ? <RestoreMeetingJson /> : null}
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
 * 첫 방문 소개 면: 핵심 문장(화면의 h1) → 주 행동(혼자 체험, 서버가 껐으면 새 회의 만들기 또는 초대 링크로 참여) → 보조 행동 → 한 줄 안내 | 제품 미리보기(합성 예시).
 * 문장과 미리보기는 서버 렌더부터 그린다. 주 행동은 저장된 링크·체험 상태를 안 뒤에 채우고, 그 전에는 같은 높이의 자리만 잡아 둔다.
 * joinOpen: 아래 "초대 링크로 참여" 입력이 펼쳐져 있는지(그때만 이 면의 참여 버튼이 그 입력으로 옮긴다).
 */
function WelcomeHero({ demo, admin, settingsKnown, ready, joinOpen, headingRef }: {
  demo: DemoEntryState; admin: boolean; settingsKnown: boolean; ready: boolean; joinOpen: boolean; headingRef: { current: HTMLHeadingElement | null };
}) {
  const withDemo = demo.action !== null;
  const newMeeting = admin ? <Link href="/new" className={withDemo ? ghostLink : primaryLink}>새 회의 만들기{withDemo ? null : <ArrowRight size={18} aria-hidden="true" />}</Link> : null;
  // 체험도 새 회의도 없으면(체험 꺼짐 + 관리자 아님) 초대 링크로 참여가 주 행동이다.
  const joinPrimary = !withDemo && !admin;
  const join = joinOpen
    ? <Button variant={joinPrimary ? "primary" : "ghost"} className={joinPrimary ? undefined : styles.textAction} icon={<Link2 size={17} aria-hidden="true" />} onClick={() => document.getElementById("join-link")?.focus()}>초대 링크로 참여</Button>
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
      <div className={styles.welcomeMain}>
        <p className={styles.welcomeEyebrow}><span aria-hidden="true" />{DEMO_TEXT.homeEyebrow}</p>
        <h1 id="welcome-heading" ref={headingRef}>{DEMO_TEXT.homeHeading[0]}<br />{headingSecond}</h1>
        <p className={styles.welcomeDescription}>{DEMO_TEXT.homeDescription}</p>
        {/* 주 행동 자리는 채우기 전·후 같은 최소 높이(가장 긴 상태 기준)라, 채워져도 가운데 맞춤된 제목·미리보기가 움직이지 않는다. */}
        <div className={styles.actionArea}>{actions}</div>
      </div>
      <ProductPreview />
    </section>
  );
}

function Workflow() {
  return (
    <section className={styles.workflow} aria-labelledby="workflow-heading">
      <div className={styles.workflowHeading}>
        <h2 id="workflow-heading">좋은 결정을 위한 세 단계</h2>
      </div>
      <ol className={styles.steps}>
        {/* 3D 아이콘은 장식(alt=""). 파일이 없어도 자리(96)만 비고 글은 그대로 읽힌다. */}
        <li><div className={styles.stepTop}><span className={styles.stepArt}><Image src="/images/3d/privacy_shield.webp" alt="" width={96} height={96} unoptimized /></span><span>01</span></div><h3>자료에서 맥락을 찾고</h3><p>자료를 넣어 안건 초안을 만들고,<br />{" "}공유할 내 입장을 직접 확인합니다.</p><span className={styles.stepLabel}>준비</span></li>
        <li><div className={styles.stepTop}><span className={styles.stepArt}><Image src="/images/3d/split_bridge.webp" alt="" width={96} height={96} unoptimized /></span><span>02</span></div><h3>서로의 생각을 비교하고</h3><p>같은 생각과 갈린 지점을 모아,<br />{" "}회의에서 정할 일을 분명히 합니다.</p><span className={styles.stepLabel}>비교</span></li>
        <li><div className={styles.stepTop}><span className={styles.stepArt}><Image src="/images/3d/brief_sheet.webp" alt="" width={96} height={96} unoptimized /></span><span>03</span></div><h3>결정의 이유를 남깁니다</h3><p>함께 내린 결정과 이유가<br />{" "}다음 작업의 기준으로 이어집니다.</p><span className={styles.stepLabel}>결정</span></li>
      </ol>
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
    getView(link.token, ac.signal).then(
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
  const nextHref = `${meetingPath(link.token)}${next ? `?tab=${next.tab}` : "?tab=overview"}`;

  return (
    <li className={styles.meetingCard}>
      <div className={styles.meetingMain}>
        <span className={styles.meetingIcon} aria-hidden="true"><CalendarDays size={21} strokeWidth={1.6} /></span>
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

/** 받은 링크를 붙여 넣어 연다. 서버가 링크를 받아 줘야(getView 성공) 저장한다. */
/** folded: 저장된 회의가 있으면 한 줄로 접어 둔다(보조 진입). 없으면 바로 보인다. */
function OpenByLink({ folded }: { folded: boolean }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    const token = tokenFromLink(value);
    if (!token) {
      setFieldError(value.trim() ? "회의 링크 형식이 아닙니다. 받은 링크 전체(…/p/…)를 붙여 넣으세요." : "받은 링크를 붙여 넣으세요.");
      inputRef.current?.focus();
      return;
    }
    setFieldError(null);
    setPending(true);
    try {
      const view = await getView(token);
      saveLink({ token, meetingId: view.meeting.id, title: view.meeting.title, roleLabel: view.me.roleLabel });
      router.push(meetingPath(token));
    } catch (err) {
      setServerError(errorMessage(err));
      setPending(false);
    }
  }

  const form = (
    <>
      <form className={styles.openForm} onSubmit={onSubmit} noValidate>
        <TextField
          ref={inputRef}
          id="join-link"
          label="받은 링크"
          name="link"
          value={value}
          onChange={(e) => { setValue(e.target.value); setFieldError(null); }}
          placeholder="http://…/p/…"
          autoComplete="off"
          spellCheck={false}
          error={fieldError}
          className={styles.openField}
        />
        <Button type="submit" loading={pending} loadingLabel="확인 중…">열기</Button>
      </form>
      {serverError ? <Alert tone="error">{serverError}</Alert> : null}
    </>
  );
  const desc = "받은 개인 링크를 붙여 넣으면 바로 이어서 준비할 수 있습니다.";
  if (folded) {
    return (
      <Collapsible level={2} title="초대 링크로 참여" summary="받은 개인 링크로 회의를 엽니다" className={styles.openFold}>
        <p className={styles.note}>{desc}</p>
        {form}
      </Collapsible>
    );
  }
  return <Section title="초대 링크로 참여" description={<span className={styles.joinDesc}>{desc}</span>} className={styles.joinSection}>{form}</Section>;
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
