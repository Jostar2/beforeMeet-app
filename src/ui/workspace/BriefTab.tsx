"use client";
// 브리프 탭. 담당: B3. 명세: docs/spec/screens.md "브리프" (Linear project update, CodeRabbit plan viewer, Amazon 6-pager)
// 화면 규칙: docs/spec/ui-rules.md 8절. 본문 한 열 문서(머리 경고 → 회의에서 정할 것 → 정보 공유로 풀림 → 아직 안 됨 → 이미 맞음 → 관련 판례)
// + 오른쪽 속성 열(게시 판·시각, 준비도 숫자, 메모, 여는 사람의 게시).
// 내용은 서버가 조립한 BriefContent 그대로다. 화면은 순서만 바꿀 수 있다("나와 관련된 것 먼저", 첫 섹션 제목 줄 오른쪽).
import { CircleCheck, Send } from "lucide-react";
import type { ReactNode } from "react";
import { useState, useSyncExternalStore } from "react";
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
import { StageLead } from "../kit/StageLead";
import { Checkbox, TextArea } from "../kit/Field";
import { Meta } from "../kit/Meta";
import { PropertyField, PropertyPanel } from "../kit/PropertyPanel";
import { BRIEF_SECTION_LABEL, BRIEF_TEXT } from "../labels";
import { BriefItemView } from "./brief/BriefItemView";
import { BODY_SECTIONS, isRelevant, leadCounts, mineFirstChangesOrder, ordered } from "./brief/model";
import { PrecedentLinker } from "./brief/PrecedentLinker";
import { peopleOf, useFocusTarget, type People } from "./brief/shared";
import { TabLink } from "./brief/TabLink";
import { guideMoveTarget } from "../demo/DemoGuide";
import { liveOpenConcerns } from "./lock";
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

// 속성 열이 본문 옆에 서는 폭(brief.module.css의 1200px와 같다). 좁으면 본문 위에 한 줄로 접는다.
const WIDE = "(min-width: 1200px)";
function useWide(): boolean {
  return useSyncExternalStore(
    (fn) => { const mq = window.matchMedia(WIDE); mq.addEventListener("change", fn); return () => mq.removeEventListener("change", fn); },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

export function BriefTab({ view, token, send, navigate, focusId }: TabProps) {
  const isOrganizer = view.me.isOrganizer;
  const { published, draft, draftDiffersFromPublished } = view.brief;
  const [mode, setMode] = useState<"draft" | "published">(isOrganizer && draft ? "draft" : "published");
  const [mineFirst, setMineFirst] = useState(false);
  // 게시 성공 알림: 탭 머리 설명 줄 자리에 한 줄(본문을 밀지 않는다). 게시로 바뀐 단계(체험 5/5, 회의 단계 "브리프 게시")가 다시 바뀌면 그리지 않는다.
  const [publishedNotice, setPublishedNotice] = useStageNotice(noticeStage(view));
  const wide = useWide();
  useFocusTarget(focusId);
  // 게시하면 양식(누른 "게시")이 사라진다: 탭 머리 큰 문장으로 포커스를 옮긴다(바로 아래 설명 줄에 게시 결과가 든다).
  // 머리 제목 id는 보는 판마다 달라 다시 게시해도 새 대상으로 한 번 옮긴다(navFocus 규칙).
  const [focusLead, setFocusLead] = useState<string | null>(null);
  useFocusTarget(focusLead);

  if (!view.me.submitted) return <SubmitLock view={view} tab="brief" navigate={navigate} />;

  // 초안이 게시본과 같으면 고를 것이 없으므로 게시본을 보인다.
  const canSwitch = isOrganizer && !!draft && !!published && draftDiffersFromPublished;
  const showing: "draft" | "published" | null =
    published && (!canSwitch || mode === "published") ? "published" : draft && isOrganizer ? "draft" : published ? "published" : null;
  const content: BriefContent | null = showing === "draft" ? draft : showing === "published" ? published!.content : null;
  const people = peopleOf(view);
  const panel = (
    <PropertyPanel>
      <VersionField view={view} showing={showing} canSwitch={canSwitch} onMode={setMode} people={people} />
      {content ? <ReadinessField content={content} view={view} showing={showing!} /> : null}
      {showing === "published" && published?.organizerNote ? (
        <PropertyField name="여는 사람 메모"><p className={styles.body}>{published.organizerNote}</p></PropertyField>
      ) : null}
      {isOrganizer && draft ? (
        <PublishField view={view} token={token} send={send} navigate={navigate}
          onPublished={(version) => {
            setMode("published"); setPublishedNotice(BRIEF_TEXT.published(version));
            setFocusLead(leadHeadingId("published", version ?? view.brief.published?.version ?? null));
          }} onStart={() => setPublishedNotice(null)} />
      ) : null}
    </PropertyPanel>
  );
  // 좁은 화면에서 접혔을 때 한 줄: 보는 판 · 게시 시각 · 입장 제출 · 열린 이의(있을 때)
  const openNow = liveOpenConcerns(view.concerns);
  const panelSummary = [
    showing === "draft" ? "초안을 보는 중" : published ? `게시본 v${published.version}` : "아직 게시 전",
    published ? formatDateTime(published.publishedAt) : null,
    content ? `입장 ${content.metrics.submitted}/${content.metrics.participants}` : null,
    openNow > 0 ? `열린 이의 ${openNow}` : null,
    published?.organizerNote && showing === "published" ? "메모 있음" : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className={[styles.tab, content ? styles.withLead : ""].filter(Boolean).join(" ")}>
      {content ? <BriefLead content={content} showing={showing!} notice={publishedNotice} headingId={leadHeadingId(showing!, published?.version ?? null)} /> : null}
      <aside className={styles.aside} aria-label="브리프 정보">
        {wide ? panel : (
          // 체험 회의에서 아직 게시 전이면 게시가 다음 행동이라 좁은 화면에서도 펼쳐 둔다.
          <Collapsible title="브리프 정보" summary={panelSummary} defaultOpen={!!view.demo && isOrganizer && !!draft && (!published || view.brief.draftDiffersFromPublished)}>
            {panel}
          </Collapsible>
        )}
      </aside>

      <DocColumn className={styles.doc} as="div">
        {!content ? (
          <EmptyState title="아직 게시된 브리프가 없습니다" message="여는 사람이 갈린 지점을 분류하고 게시하면 여기에 나옵니다." />
        ) : (
          <BriefBody content={content} view={view} token={token} send={send} navigate={navigate} people={people} mineFirst={mineFirst}
            toggle={mineFirstChangesOrder(content, view.me.participantId) ? (
              <Checkbox label="나와 관련된 것 먼저" title="내가 관련 참석자이거나 결정권자인 항목을 각 섹션 위로 올립니다. 순서만 바꿉니다." checked={mineFirst} onChange={(e) => setMineFirst(e.target.checked)} />
            ) : null} />
        )}
      </DocColumn>
    </div>
  );
}

/** 탭 머리 큰 문장(h2)의 id: 보는 판마다 다르다(게시본이면 판 번호). 게시 뒤 포커스 대상. */
const leadHeadingId = (showing: "draft" | "published", version: number | null) => (showing === "draft" ? "brief-lead-draft" : `brief-lead-v${version ?? 0}`);

/**
 * 탭 머리(StageLead): 큰 문장 = 회의에서 정할 것의 수(브리프의 한 메시지), 한 줄 설명 = 나머지 섹션의 수(0은 쓰지 않는다).
 * 분류를 기다리는 후보나 "아직 안 된 것"이 남았으면 큰 문장은 단정하지 않는다(BRIEF_TEXT.lead).
 * 수는 보고 있는 판(초안·게시본)의 내용 그대로다. 게시는 속성 열의 양식에서 한다(머리에 같은 버튼을 두지 않는다).
 * 게시 성공 알림은 한 줄 설명 자리에 바뀌어 든다(성공색·600, role="status"). 본문을 밀지 않고, 단계가 바뀌어 사라질 때도 당기지 않는다.
 */
function BriefLead({ content, showing, notice, headingId }: { content: BriefContent; showing: "draft" | "published"; notice: string | null; headingId: string }) {
  const n = (section: BriefSection) => content.sections[section]?.length ?? 0;
  const { decide, settled } = leadCounts(content);
  const rest = [
    n("inform") > 0 ? `${BRIEF_SECTION_LABEL.inform} ${n("inform")}` : null,
    n("pending") > 0 ? `${BRIEF_SECTION_LABEL.pending} ${n("pending")}` : null,
    n("aligned") > 0 ? `${BRIEF_SECTION_LABEL.aligned} ${n("aligned")}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <StageLead
      id="brief-lead"
      headingId={headingId}
      eyebrow={showing === "draft" ? "사전 브리프 · 게시 전 초안" : "사전 브리프"}
      title={BRIEF_TEXT.lead(decide, settled)}
      // 나머지 섹션이 모두 0이고 알림도 없으면 설명 줄을 두지 않는다(머리글 뒤에 구분점만 남지 않게).
      description={notice || rest ? (
        <span role="status" className={styles.leadStatus}>
          {notice ? <><CircleCheck size={14} className={styles.noticeIcon} aria-hidden="true" /><span className={styles.noticeText}>{notice}</span></> : `나머지: ${rest}`}
        </span>
      ) : undefined}
    />
  );
}

function VersionField({ view, showing, canSwitch, onMode, people }: {
  view: MeetingView; showing: "draft" | "published" | null; canSwitch: boolean; onMode: (m: "draft" | "published") => void; people: People;
}) {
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
        {canSwitch ? (
          <>
            <p className={styles.muted}>{showing === "draft" ? "게시 후 바뀐 것이 있습니다. 참석자는 게시본을 봅니다." : "게시 후 바뀐 초안이 있습니다."}</p>
            <button type="button" className={styles.switch} onClick={() => onMode(showing === "draft" ? "published" : "draft")}>
              {showing === "draft" ? `게시본 v${published!.version} 보기` : "초안 보기"}
            </button>
          </>
        ) : null}
      </div>
    </PropertyField>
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
  return (
    <PropertyField name="게시 · 여는 사람">
      {/* 체험 안내가 이미 "후보 n개를 분류하세요 + 분류함 탭으로 가기"를 들고 있으면 같은 사실·같은 이동을 두 번 말하지 않는다 */}
      {pending > 0 && guideMoveTarget(view, "brief") !== "triage" ? (
        <p className={styles.muted}>
          분류함에 남은 후보 {pending}개는 브리프에 들어가지 않습니다.{" "}
          <TabLink token={token} tab="triage" navigate={navigate}>분류함으로</TabLink>
        </p>
      ) : null}
      {published && !formOpen ? (
        <>
          <p className={styles.muted}>{same ? "초안이 게시본과 같습니다." : "게시 후 바뀐 초안이 있습니다."}</p>
          <Button id="brief-publish-open" size="sm" className={styles.publishOpen} aria-expanded={false} onClick={() => setFormOpen(true)}>새 판 게시</Button>
        </>
      ) : null}
      {showForm ? (
        <form id="brief-publish" className={styles.publishForm} onSubmit={(e) => { e.preventDefault(); void publish(); }}>
          <TextArea label="메모" optional hint="게시본에 참석자 모두에게 보입니다." rows={2} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus={formOpen} />
          <div className={styles.publishRow}>
            {/* 체험 안내가 다른 탭으로 옮기는 주 버튼을 들고 있으면(분류 전 등) 게시는 보조로 둔다(첫 화면 주 버튼 하나) */}
            <Button type="submit" variant={guideMoveTarget(view, "brief") ? "secondary" : "primary"} icon={<Send size={14} aria-hidden="true" />} loading={busy} loadingLabel="게시 중">
              {published ? `v${published.version + 1}로 게시` : "게시"}
            </Button>
            {published ? <Button variant="ghost" onClick={() => { setFormOpen(false); setNote(""); }}>취소</Button> : null}
          </div>
          <p className={styles.muted}>{same ? "메모만 바꾸려면 다시 게시하세요. 게시한 판은 고칠 수 없습니다." : "게시한 판은 고칠 수 없습니다."}</p>
        </form>
      ) : null}
      <LiveRegion>
        {message ? <Alert tone={message.tone} title={message.title} announce={false} onDismiss={() => setMessage(null)}>{message.text}</Alert> : null}
      </LiveRegion>
    </PropertyField>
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
  // 체험 회의의 판례는 다른 회의와 연결할 수 없다(서버가 거부한다). 체험에서는 판례 연결 칸을 두지 않는다.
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
            <Collapsible title="판례 연결" summary={view.precedentLinks.length > 0 ? `연결 ${view.precedentLinks.length}` : "판례집에서 골라 회의 전에 함께 읽게 합니다"}>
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
