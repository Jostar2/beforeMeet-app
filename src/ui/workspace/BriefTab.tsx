"use client";
// 브리프 탭. 담당: B3. 명세: docs/spec/screens.md "브리프" (Linear project update, CodeRabbit plan viewer, Amazon 6-pager)
// 화면 규칙: docs/spec/ui-rules.md 8절. 본문 한 열 문서(머리 경고 → 회의에서 정할 것 → 정보 공유로 풀림 → 아직 안 됨 → 이미 맞음 → 관련 결정 노트)
// → 문서 끝에 여는 사람의 게시(주 버튼 하나 + 문장 하나) → 접힌 "브리프 정보"(게시 판·시각, 준비도 숫자, 여는 사람 메모). E4 6차: 오른쪽 속성 열을 없앴다.
// 내용은 서버가 조립한 BriefContent 그대로다. 화면은 순서만 바꿀 수 있다("나와 관련된 것 먼저", 첫 섹션 제목 줄 오른쪽).
import { AlertTriangle, ArrowDown, CircleCheck, Copy, MessageSquare, Printer, Send, Share2 } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { briefToMarkdown, briefToSlackText, type BriefView } from "@/domain/brief-export";
import type { BriefContent, BriefItem, BriefSection, MeetingView } from "@/domain/view-types";
import type { DivergenceCategory } from "@/domain/types";
import { errorMessage, isApiError } from "../api";
import { formatDateTime } from "../format";
import { Alert, LiveRegion } from "../kit/Alert";
import { Button } from "../kit/Button";
import { Collapsible } from "../kit/Collapsible";
import { Counter } from "../kit/Counter";
import { DocColumn } from "../kit/DocColumn";
import { EmptyState } from "../kit/EmptyState";
import { Overflow, type OverflowItem } from "../kit/Overflow";
import { StageLead } from "../kit/StageLead";
import { Checkbox, TextArea } from "../kit/Field";
import { Meta } from "../kit/Meta";
import { PropertyField, PropertyPanel } from "../kit/PropertyPanel";
import { BRIEF_SECTION_LABEL, BRIEF_TEXT } from "../labels";
import { BriefItemView } from "./brief/BriefItemView";
import { BODY_SECTIONS, isRelevant, leadCounts, mineFirstChangesOrder, ordered } from "./brief/model";
import { PrecedentLinker } from "./brief/PrecedentLinker";
import { PUBLISH_OPEN_ID, PUBLISH_SUBMIT_ID, peopleOf, useFocusTarget, type People } from "./brief/shared";
import { TabLink } from "./brief/TabLink";
import { guideMoveTarget } from "../demo/DemoGuide";
import { liveOpenConcerns } from "./lock";
import { useFocusAfterAction } from "./navFocus";
import { copyText } from "./overview/hooks";
import { noticeStage, useStageNotice } from "./stageNotice";
import { SubmitLock } from "./SubmitLock";
import type { TabProps } from "./types";
import styles from "./brief/brief.module.css";

const CATEGORIES: DivergenceCategory[] = ["term", "constraint", "priority", "goal", "owner"];
/** 비었을 때 한 문장. 없는 섹션은 그리지 않는다(회의에서 정할 것은 비어도 그리므로 본문 첫 섹션은 늘 이것이다). */
const SECTION_EMPTY: Partial<Record<BriefSection, string>> = {
  decide: "회의에서 정할 갈린 지점이 아직 없습니다.",
  inform: "정보 공유로 풀 갈린 지점이 아직 없습니다.",
};

export function BriefTab({ view, token, send, navigate, focusId }: TabProps) {
  const isOrganizer = view.me.isOrganizer;
  const { published, draft, draftDiffersFromPublished } = view.brief;
  const [mode, setMode] = useState<"draft" | "published">(isOrganizer && draft ? "draft" : "published");
  const [mineFirst, setMineFirst] = useState(false);
  // 게시 성공 알림: 탭 머리 설명 줄 자리에 한 줄(본문을 밀지 않는다). 게시로 바뀐 단계(체험 5/5, 회의 단계 "브리프 게시")가 다시 바뀌면 그리지 않는다.
  const [publishedNotice, setPublishedNotice] = useStageNotice(noticeStage(view));
  const [shareNotice, setShareNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const shareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
  }, []);
  useFocusTarget(focusId);
  // 게시하면 양식(누른 "게시")이 사라진다: 양식이 있던 자리의 "새 판 게시"로 포커스를 옮긴다(스크롤하지 않는다. 읽던 자리를 당기지 않게).
  // 게시 결과 문장은 탭 머리 설명 자리의 role="status"가 읽는다. 포커스를 잃었을 때만(기다리는 동안 다른 칸으로 옮겼으면 빼앗지 않는다).
  const focusAfter = useFocusAfterAction();

  if (!view.me.submitted) return <SubmitLock view={view} tab="brief" navigate={navigate} />;

  // 초안이 게시본과 같으면 고를 것이 없으므로 게시본을 보인다.
  const canSwitch = isOrganizer && !!draft && !!published && draftDiffersFromPublished;
  const showing: "draft" | "published" | null =
    published && (!canSwitch || mode === "published") ? "published" : draft && isOrganizer ? "draft" : published ? "published" : null;
  const content: BriefContent | null = showing === "draft" ? draft : showing === "published" ? published!.content : null;
  const people = peopleOf(view);
  const panel = (
    <PropertyPanel>
      <VersionField view={view} showing={showing} people={people} />
      {content ? <ReadinessField content={content} view={view} showing={showing!} /> : null}
    </PropertyPanel>
  );
  // 여는 사람 메모는 참석자에게 하는 말이라 접지 않고 문서 맨 위에 둔다(E4 6차에 속성 열이 접기 줄로 가며 옮겼다)
  const memo = showing === "published" && published?.organizerNote ? (
    <div className={styles.memoSheet}>
      <PropertyPanel>
        <PropertyField name="여는 사람 메모"><p className={styles.body}>{published.organizerNote}</p></PropertyField>
      </PropertyPanel>
    </div>
  ) : null;
  const publishArea = isOrganizer && draft ? (
    <PublishField view={view} token={token} send={send} navigate={navigate}
      onPublished={(version) => {
        setMode("published");
        setShareNotice(null);
        setPublishedNotice(BRIEF_TEXT.published(version));
        focusAfter(PUBLISH_OPEN_ID);
      }} onStart={() => { setPublishedNotice(null); setShareNotice(null); }} />
  ) : null;
  const announceShare = (ok: boolean, text: string) => {
    if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
    setPublishedNotice(null);
    setShareNotice({ ok, text });
    shareTimerRef.current = setTimeout(() => {
      shareTimerRef.current = null;
      setShareNotice(null);
    }, 3000);
  };
  const exportBrief: BriefView = showing === "draft"
    ? { published: null, draft: view.brief.draft, draftDiffersFromPublished: false }
    : view.brief;
  const shareItems: OverflowItem[] = content ? [
    {
      label: "인쇄 / PDF 저장",
      icon: <Printer size={16} aria-hidden="true" />,
      onSelect: () => {
        if (typeof window === "undefined") return;
        setTimeout(() => window.print(), 0);
      },
    },
    {
      label: "Markdown 복사",
      icon: <Copy size={16} aria-hidden="true" />,
      onSelect: () => {
        const md = briefToMarkdown(exportBrief, view.meeting.title, view.meeting.scheduledAt);
        void copyText(md).then((ok) => {
          announceShare(ok, ok ? "브리프 Markdown을 복사했습니다." : "복사하지 못했습니다. 브라우저 클립보드 권한을 확인하세요.");
        });
      },
    },
    {
      label: "Slack 요약 복사",
      icon: <MessageSquare size={16} aria-hidden="true" />,
      onSelect: () => {
        const slack = briefToSlackText(exportBrief, view.meeting.title, view.meeting.scheduledAt);
        void copyText(slack).then((ok) => {
          announceShare(ok, ok ? "Slack 요약을 복사했습니다." : "복사하지 못했습니다. 브라우저 클립보드 권한을 확인하세요.");
        });
      },
    },
  ] : [];
  // 접힌 한 줄(메타 2개까지, E4 6차): 보는 판 · 열린 이의(있을 때, 없으면 입장 제출). 게시 시각은 펼친 안
  const openNow = liveOpenConcerns(view.concerns);
  const panelSummary = [
    showing === "draft" ? "초안을 보는 중" : published ? `게시본 v${published.version}` : "아직 게시 전",
    openNow > 0 ? `열린 이의 ${openNow}` : content ? `입장 ${content.metrics.submitted}/${content.metrics.participants}` : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className={styles.tab}>
      {content ? (
        <BriefLead content={content} showing={showing!}
          notice={publishedNotice ? { ok: true, text: publishedNotice } : shareNotice}
          hasPublished={!!published}
          // 게시 자리는 문서 끝(E4 6차): 게시할 것이 있으면 머리에서 그 자리로 옮기는 조용한 버튼(주 버튼이 아니다. 체험은 안내가 같은 이동을 든다)
          publishTarget={isOrganizer && draft && (!published || draftDiffersFromPublished) && !view.demo
            ? (published ? PUBLISH_OPEN_ID : PUBLISH_SUBMIT_ID) : null}
          shareMenu={(
            <Overflow label="브리프 공유 및 인쇄" size="sm" items={shareItems}>
              <Share2 size={14} aria-hidden="true" />
              <span>공유 · 인쇄</span>
            </Overflow>
          )} />
      ) : null}
      <DocColumn className={styles.doc} as="div">
        {canSwitch && showing ? <VersionSwitch view={view} showing={showing} onMode={setMode} /> : null}
        {memo}
        {!content ? (
          <EmptyState title="아직 게시된 브리프가 없습니다" message="여는 사람이 갈린 지점을 분류하고 게시하면 여기에 나옵니다." />
        ) : (
          <BriefBody content={content} view={view} token={token} send={send} navigate={navigate} people={people} mineFirst={mineFirst}
            toggle={mineFirstChangesOrder(content, view.me.participantId) ? (
              <Checkbox label="나와 관련된 것 먼저" title="내가 관련 참석자이거나 결정권자인 항목을 각 섹션 위로 올립니다. 순서만 바꿉니다." checked={mineFirst} onChange={(e) => setMineFirst(e.target.checked)} />
            ) : null} />
        )}
        {/* 문서를 다 읽은 자리에 게시(여는 사람), 그 아래 접힌 브리프 정보 */}
        {publishArea}
        <aside aria-label="브리프 정보">
          <Collapsible title="브리프 정보" summary={panelSummary}>{panel}</Collapsible>
        </aside>
      </DocColumn>
    </div>
  );
}


/**
 * 탭 머리(StageLead): 큰 문장 = 회의에서 정할 것의 수(브리프의 한 메시지), 한 줄 설명 = 나머지 섹션의 수(0은 쓰지 않는다).
 * 분류를 기다리는 후보나 "아직 안 된 것"이 남았으면 큰 문장은 단정하지 않는다(BRIEF_TEXT.lead).
 * 수는 보고 있는 판(초안·게시본)의 내용 그대로다. 게시는 속성 열의 양식에서 한다(머리에 같은 버튼을 두지 않는다).
 * 게시 성공 알림은 한 줄 설명 자리에 바뀌어 든다(성공색·600, role="status"). 본문을 밀지 않고, 단계가 바뀌어 사라질 때도 당기지 않는다.
 */
function BriefLead({ content, showing, notice, hasPublished, publishTarget, shareMenu }: {
  content: BriefContent;
  showing: "draft" | "published";
  notice: { ok: boolean; text: string } | null;
  hasPublished: boolean;
  publishTarget: string | null;
  shareMenu?: ReactNode;
}) {
  const { decide, settled } = leadCounts(content);
  const goPublish = () => {
    const el = publishTarget ? document.getElementById(publishTarget) : null;
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
  };
  return (
    <StageLead
      id="brief-lead"
      // 설명 줄이 게시 결과(role="status")라 체험 안내를 받침 줄로 받지 않는다(안내는 틀이 위에 따로)
      slot={false}
      title={BRIEF_TEXT.lead(decide, settled)}
      // E4 6차: 맥락 줄("사전 브리프")과 나머지 섹션 수 줄은 뺐다(탭 이름·각 섹션 제목의 수가 말한다). 받침 한 줄은 게시 결과 문장,
      // 없으면 초안을 보는 여는 사람에게 "게시 전 초안", 게시본이 있으면 "게시 뒤 바뀐 초안"(참석자는 게시본만 본다). 낭독 자리(role="status")는 늘 둔다.
      description={(
        <span role="status" className={styles.leadStatus}>
          {notice ? (
            notice.ok ? (
              <><CircleCheck size={14} className={styles.noticeIcon} aria-hidden="true" /><span className={styles.noticeText}>{notice.text}</span></>
            ) : (
              <><AlertTriangle size={14} className={styles.noticeErrorIcon} aria-hidden="true" /><span className={styles.noticeErrorText}>{notice.text}</span></>
            )
          ) : showing === "draft" ? (hasPublished ? "게시 뒤 바뀐 초안" : "게시 전 초안") : null}
        </span>
      )}
      action={publishTarget || shareMenu ? (
        <>
          {publishTarget ? <Button size="sm" variant="ghost" icon={<ArrowDown size={14} aria-hidden="true" />} onClick={goPublish}>게시하러 가기</Button> : null}
          {shareMenu}
        </>
      ) : undefined}
    />
  );
}

function VersionField({ view, showing, people }: { view: MeetingView; showing: "draft" | "published" | null; people: People }) {
  const { published } = view.brief;
  return (
    <PropertyField name="브리프">
      <div className={styles.version}>
        {showing === "draft" ? (
          <span className={styles.versionName}>초안을 보는 중</span>
        ) : published ? (
          <span className={styles.versionName}>{`게시본 v${published.version}`}</span>
        ) : (
          <span className={styles.versionName}>아직 게시 전</span>
        )}
        {published ? (
          <Meta items={[showing === "draft" ? `게시본 v${published.version}` : null, formatDateTime(published.publishedAt), `${people.name(published.publishedBy)} 게시`]} />
        ) : null}
      </div>
    </PropertyField>
  );
}

/**
 * 여는 사람의 초안·게시본 바꿔 보기(게시 뒤 초안이 바뀐 때만). 지금 보는 판을 가르는 것이라 접지 않고 문서 맨 위에 둔다(E4 6차 검토 L2).
 */
function VersionSwitch({ view, showing, onMode }: { view: MeetingView; showing: "draft" | "published"; onMode: (m: "draft" | "published") => void }) {
  const { published } = view.brief;
  if (!published) return null;
  return (
    <div className={styles.versionSwitch}>
      <p className={styles.muted}>{showing === "draft" ? "게시 후 바뀐 것이 있습니다. 참석자는 게시본을 봅니다." : "게시 후 바뀐 초안이 있습니다."}</p>
      <button type="button" className={styles.switch} onClick={() => onMode(showing === "draft" ? "published" : "draft")}>
        {showing === "draft" ? `게시본 v${published.version} 보기` : "초안 보기"}
      </button>
    </div>
  );
}

function ReadinessField({ content, view, showing }: { content: BriefContent; view: MeetingView; showing: "draft" | "published" }) {
  const m = content.metrics;
  const divergences = CATEGORIES.reduce((n, c) => n + (m.divergencesByCategory[c] ?? 0), 0);
  const open = liveOpenConcerns(view.concerns);
  // 0·없음은 줄을 그리지 않는다(ui-rules 5절). 입장 제출은 비율이라 늘 둔다.
  const rows: { name: string; value: string; tone?: "human" }[] = [
    { name: "입장 제출", value: `${m.submitted}/${m.participants}` },
    divergences > 0 ? { name: "갈린 지점", value: String(divergences) } : null,
    m.agendasWithoutOwner > 0 ? { name: "결정권자 없음", value: String(m.agendasWithoutOwner), tone: "human" as const } : null,
    open > 0 ? { name: showing === "published" ? "열린 이의(지금)" : "열린 이의", value: String(open) } : null,
  ].filter((r): r is { name: string; value: string; tone?: "human" } => r !== null);
  return (
    <PropertyField name={showing === "published" ? "준비도(게시 시점)" : "준비도"}>
      <ul className={styles.metrics} aria-label="준비도 지표">
        {rows.map((r) => (
          <li key={r.name}>
            <span className={styles.metricName}>{r.name}</span>
            <span className={[styles.metricValue, r.tone ? styles[r.tone] : ""].filter(Boolean).join(" ")}>{r.value}</span>
          </li>
        ))}
      </ul>
    </PropertyField>
  );
}

function PublishField({ view, token, send, navigate, onPublished, onStart }: {
  view: MeetingView; token: string; send: TabProps["send"]; navigate: TabProps["navigate"]; onPublished: (version: number | null) => void; onStart: () => void;
}) {
  const { draft, published, draftDiffersFromPublished } = view.brief;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // 처음 게시는 바로 양식, 다시 게시는 "새 판 게시"를 눌렀을 때만 연다(읽기 화면에 관리 양식을 펼쳐 두지 않는다).
  const [formOpen, setFormOpen] = useState(false);
  // 실패·충돌만 여기(속성 열의 양식 자리). 성공은 탭 머리 아래 한 줄(onPublished).
  const [message, setMessage] = useState<{ tone: "error" | "warn"; title?: string; text: string } | null>(null);
  if (!draft) return null;
  const pending = draft.metrics.pendingCandidates;
  const same = !!published && !draftDiffersFromPublished;

  async function publish() {
    if (!draft) return;
    setBusy(true);
    setMessage(null);
    onStart();
    try {
      const result = await send<{ version?: number }>({ type: "publish-brief", organizerNote: note.trim() || null, expectedInputHash: draft.inputHash });
      setNote("");
      setFormOpen(false);
      onPublished(result?.version ?? null);
    } catch (e) {
      if (isApiError(e) && e.code === "conflict") {
        setMessage({ tone: "warn", title: "게시하지 않았습니다", text: `${e.message} 최신 초안을 불러왔습니다. 내용을 확인한 뒤 다시 게시하세요.` });
      } else {
        setMessage({ tone: "error", title: "게시하지 못했습니다", text: errorMessage(e) });
      }
    } finally {
      setBusy(false);
    }
  }

  const showForm = !published || formOpen;
  // E4 6차: 게시 자리는 문서 끝, 주 버튼 하나 + 회색 문장 하나. 문장은 남은 후보가 있으면 그 사실(게시하면 빠진다), 없으면 판 상태.
  // "게시한 판은 고칠 수 없다"와 "메모는 참석자 모두에게 보인다"는 메모 칸 도움말이 말한다.
  const sentence = pending > 0 ? (
    <p className={styles.muted}>
      분류함에 남은 후보 {pending}개는 브리프에 들어가지 않습니다.
      {/* 체험 안내가 이미 "분류함 탭으로 가기"를 들고 있으면 같은 이동(링크)만 두지 않는다 */}
      {guideMoveTarget(view, "brief") !== "triage" ? <>{" "}<TabLink token={token} tab="triage" navigate={navigate}>분류함으로</TabLink></> : null}
    </p>
  ) : published && !formOpen ? <p className={styles.muted}>{same ? "초안이 게시본과 같습니다." : "게시 후 바뀐 초안이 있습니다."}</p> : null;
  return (
    <div className={styles.publishSheet} role="group" aria-label="브리프 게시">
      {sentence}
      {published && !formOpen ? (
        <Button id={PUBLISH_OPEN_ID} size="sm" className={styles.publishOpen} aria-expanded={false} onClick={() => setFormOpen(true)}>새 판 게시</Button>
      ) : null}
      {showForm ? (
        <form id="brief-publish" className={styles.publishForm} onSubmit={(e) => { e.preventDefault(); void publish(); }}>
          <TextArea label="메모" optional hint={same ? "참석자 모두에게 보입니다. 메모만 바꾸려면 다시 게시하세요. 게시한 판은 고칠 수 없습니다." : "참석자 모두에게 보입니다. 게시한 판은 고칠 수 없습니다."}
            rows={2} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus={formOpen} />
          <div className={styles.publishRow}>
            {/* 체험 안내가 다른 탭으로 옮기는 주 버튼을 들고 있으면(분류 전 등) 게시는 보조로 둔다(첫 화면 주 버튼 하나) */}
            <Button id={PUBLISH_SUBMIT_ID} type="submit" variant={guideMoveTarget(view, "brief") ? "secondary" : "primary"} icon={<Send size={14} aria-hidden="true" />} loading={busy} loadingLabel="게시 중">
              {published ? `v${published.version + 1}로 게시` : "게시"}
            </Button>
            {published ? <Button variant="ghost" onClick={() => { setFormOpen(false); setNote(""); }}>취소</Button> : null}
          </div>
        </form>
      ) : null}
      <LiveRegion>
        {message ? <Alert tone={message.tone} title={message.title} announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert> : null}
      </LiveRegion>
    </div>
  );
}

function BriefBody({ content, view, token, send, navigate, people, mineFirst, toggle }: {
  content: BriefContent; view: MeetingView; token: string; send: TabProps["send"]; navigate: TabProps["navigate"]; people: People; mineFirst: boolean;
  /** "나와 관련된 것 먼저"(둘 때만). 본문 첫 섹션("회의에서 정할 것", 비어도 그린다) 제목 줄 오른쪽에 둔다. */
  toggle: ReactNode;
}) {
  const meId = view.me.participantId;
  const s = content.sections;
  // 이의 처리 성공 알림은 브리프 전체에 하나: 마지막으로 처리한 항목에만 그린다(한 화면에 같은 뜻의 성공 문장 하나). 단계가 바뀌면 그리지 않는다.
  const [concernNotice, setConcernNotice] = useStageNotice<{ key: string; text: string }>(noticeStage(view));
  const item = (it: BriefItem, level: 2 | 3) => (
    <BriefItemView key={it.key} item={it} view={view} token={token} people={people} send={send} navigate={navigate} markRelevant={mineFirst && isRelevant(it, meId)} level={level}
      concernNotice={{ text: concernNotice?.key === it.key ? concernNotice.text : null, set: (text) => setConcernNotice(text ? { key: it.key, text } : null) }} />
  );
  const warnings = [...ordered(s.goal, meId, mineFirst), ...ordered(s.owner, meId, mineFirst)];
  // 체험 회의의 결정 노트는 다른 회의와 연결할 수 없다(서버가 거부한다). 체험에서는 연결 칸을 두지 않는다.
  const canLink = view.me.isOrganizer && !view.demo;
  const showPrecedents = s.precedents.length > 0 || canLink;

  return (
    <>
      {warnings.length > 0 ? (
        <div className={styles.warnings} role="group" aria-label="먼저 풀어야 할 것">
          {warnings.map((it) => item(it, 2))}
        </div>
      ) : null}

      {BODY_SECTIONS.map((sec) => {
        const items = ordered(s[sec], meId, mineFirst);
        if (items.length === 0 && !SECTION_EMPTY[sec]) return null;
        return (
          <DocSection key={sec} section={sec} count={items.length} aside={sec === "decide" ? toggle : null}>
            {items.length > 0 ? <ul className={styles.items}>{items.map((it) => <li key={it.key}>{item(it, 3)}</li>)}</ul> : <p className={styles.muted}>{SECTION_EMPTY[sec]}</p>}
          </DocSection>
        );
      })}

      {showPrecedents ? (
        <DocSection section="precedents" count={s.precedents.length}>
          {s.precedents.length > 0 ? <ul className={styles.items}>{ordered(s.precedents, meId, mineFirst).map((it) => <li key={it.key}>{item(it, 3)}</li>)}</ul> : null}
          {canLink ? (
            <Collapsible title="결정 노트 연결" summary={view.precedentLinks.length > 0 ? `연결 ${view.precedentLinks.length}` : "결정 노트에서 골라 회의 전에 함께 읽게 합니다"}>
              <PrecedentLinker view={view} token={token} send={send} />
            </Collapsible>
          ) : null}
        </DocSection>
      ) : null}
    </>
  );
}

function DocSection({ section, count, aside, children }: { section: BriefSection; count: number; aside?: ReactNode; children: ReactNode }) {
  const title = (
    <h2 id={`brief-${section}-title`} className={styles.sectionTitle}>
      {BRIEF_SECTION_LABEL[section]}
      <Counter count={count} label={`${count}개`} />
    </h2>
  );
  return (
    <section className={styles.section} aria-labelledby={`brief-${section}-title`}>
      {aside ? <div className={styles.sectionHead}>{title}<div className={styles.sectionAside}>{aside}</div></div> : title}
      {children}
    </section>
  );
}
