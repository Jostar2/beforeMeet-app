"use client";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import type { AgendaItem, Decision, Divergence } from "@/domain/types";
import type { MeetingView } from "@/domain/view-types";
import type { WorkspaceTab } from "../format";
import { RoleToken } from "../kit/RoleToken";
import { rolePerson } from "../role";
import { liveOpenConcerns } from "./lock";
import type { TabProps } from "./types";
import styles from "./WorkspaceInspector.module.css";

export interface WorkspaceInspectorProps {
  view: MeetingView;
  tab: WorkspaceTab;
  send?: TabProps["send"];
  mainRef: RefObject<HTMLElement | null>;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

interface SpyMatch {
  agendaId?: string;
  divergenceId?: string;
  caseId?: string;
  decisionId?: string;
}

const EMPTY_SPY: SpyMatch = {};

function sameSpy(a: SpyMatch, b: SpyMatch): boolean {
  return a.agendaId === b.agendaId
    && a.divergenceId === b.divergenceId
    && a.caseId === b.caseId
    && a.decisionId === b.decisionId;
}

/** mainRef 내부 DOM id 및 data-divergence 속성을 도메인 엔티티에 매핑한다. */
function buildEntityLookup(view: MeetingView): Map<string, SpyMatch> {
  const map = new Map<string, SpyMatch>();

  for (const a of view.agenda) {
    const match: SpyMatch = { agendaId: a.id };
    map.set(a.id, match);
    map.set(`${a.id}-title`, match);
    map.set(`${a.id}-tools`, match);
    map.set(`agenda-${a.id}`, match);
    map.set(`response-body-${a.id}`, match);
    map.set(`decide:${a.id}`, match);
    map.set(`owner:${a.id}`, match);
  }

  for (const c of view.cases) {
    const match: SpyMatch = { caseId: c.id, agendaId: c.agendaId };
    map.set(c.id, match);
    map.set(`${c.id}-answers`, match);
    map.set(`${c.id}-cards`, match);
    map.set(`${c.id}-answer`, match);
    map.set(`aligned:${c.id}`, match);
  }

  for (const d of view.divergences) {
    const match: SpyMatch = { divergenceId: d.id, agendaId: d.agendaId ?? undefined };
    map.set(d.id, match);
    map.set(`${d.id}-q`, match);
    map.set(`${d.id}-title`, match);
    map.set(`inform:${d.id}`, match);
  }

  for (const dec of view.decisions) {
    const match: SpyMatch = { decisionId: dec.id, agendaId: dec.agendaId };
    map.set(dec.id, match);
    map.set(`decision-concerns-${dec.id}`, match);
  }

  for (const aln of view.alignments) {
    map.set(aln.id, { agendaId: aln.agendaId });
    map.set(`aligned:${aln.id}`, { agendaId: aln.agendaId });
  }

  for (const card of view.myCards) {
    if (card.agendaId) map.set(`mycard-${card.id}`, { agendaId: card.agendaId });
  }

  for (const cand of view.candidates) {
    if (cand.agendaId) map.set(`cand-${cand.id}`, { agendaId: cand.agendaId });
  }

  return map;
}

function matchElement(el: HTMLElement, lookup: Map<string, SpyMatch>): SpyMatch | null {
  if (el.id) {
    const direct = lookup.get(el.id);
    if (direct) return direct;
  }
  const divId = el.getAttribute("data-divergence");
  if (divId) {
    const byAttr = lookup.get(divId);
    if (byAttr) return byAttr;
  }
  return null;
}

/** 본문(mainRef)의 포커스·클릭·스크롤 위치를 실시간으로 추적하여 활성 안건·쟁점·사례·결정 ID를 돌려준다. */
function useInspectorSpy(
  mainRef: RefObject<HTMLElement | null>,
  lookup: Map<string, SpyMatch>,
  tab: WorkspaceTab,
  collapsed: boolean,
): SpyMatch {
  const [spy, setSpy] = useState<SpyMatch>(EMPTY_SPY);
  const [seenTab, setSeenTab] = useState<WorkspaceTab>(tab);

  if (seenTab !== tab) {
    setSeenTab(tab);
    if (spy !== EMPTY_SPY) setSpy(EMPTY_SPY);
  }

  useEffect(() => {
    if (collapsed) return;
    const root = mainRef.current;
    if (!root) return;

    let rafId = 0;

    const applyMatch = (next: SpyMatch) => {
      setSpy((prev) => {
        const merged: SpyMatch = {
          agendaId: next.agendaId ?? prev.agendaId,
          divergenceId: next.divergenceId ?? (next.agendaId && next.agendaId !== prev.agendaId ? undefined : prev.divergenceId),
          caseId: next.caseId ?? (next.agendaId && next.agendaId !== prev.agendaId ? undefined : prev.caseId),
          decisionId: next.decisionId ?? (next.agendaId && next.agendaId !== prev.agendaId ? undefined : prev.decisionId),
        };
        return sameSpy(prev, merged) ? prev : merged;
      });
    };

    const onTargetEvent = (event: Event) => {
      let node = event.target instanceof HTMLElement ? event.target : null;
      while (node && node !== root && root.contains(node)) {
        const hit = matchElement(node, lookup);
        if (hit) {
          applyMatch(hit);
          return;
        }
        node = node.parentElement;
      }
    };

    const scanViewport = () => {
      rafId = 0;
      const host = mainRef.current;
      if (!host) return;
      const stickyTop = Number.parseFloat(getComputedStyle(host).getPropertyValue("--sticky-top")) || 52;
      const focalLine = stickyTop + 180;
      const minBottom = stickyTop + 60;

      const nodes = host.querySelectorAll<HTMLElement>("[id], [data-divergence]");
      let bestReading: { match: SpyMatch; dist: number } | null = null;
      let firstBelow: { match: SpyMatch; top: number } | null = null;

      for (const el of nodes) {
        if (el.closest("[hidden]")) continue;
        const hit = matchElement(el, lookup);
        if (!hit) continue;
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0 && rect.width <= 0) continue;

        if (rect.top <= focalLine && rect.bottom > minBottom) {
          const dist = Math.abs(focalLine - rect.top);
          if (!bestReading || dist < bestReading.dist) {
            bestReading = { match: hit, dist };
          }
        } else if (rect.bottom > stickyTop && rect.top > focalLine) {
          if (!firstBelow || rect.top < firstBelow.top) {
            firstBelow = { match: hit, top: rect.top };
          }
        }
      }

      const chosen = bestReading?.match ?? firstBelow?.match ?? null;
      if (chosen) applyMatch(chosen);
    };

    const scheduleScan = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(scanViewport);
    };

    root.addEventListener("focusin", onTargetEvent);
    root.addEventListener("click", onTargetEvent);
    window.addEventListener("scroll", scheduleScan, { passive: true });
    scheduleScan();

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      root.removeEventListener("focusin", onTargetEvent);
      root.removeEventListener("click", onTargetEvent);
      window.removeEventListener("scroll", scheduleScan);
    };
  }, [mainRef, lookup, tab, collapsed]);

  return spy;
}

function divergenceAuthors(view: MeetingView, d: Divergence): string[] {
  const ids: string[] = [];
  for (const ref of d.citations) {
    const rv = view.refIndex[`${ref.type}:${ref.id}`];
    if (rv && !rv.withdrawn && !ids.includes(rv.authorId)) {
      ids.push(rv.authorId);
    }
  }
  for (const pid of d.participantIds) {
    if (!ids.includes(pid)) ids.push(pid);
  }
  return ids.slice(0, 4);
}

export function WorkspaceInspector({
  view,
  tab,
  send,
  mainRef,
  collapsed,
  onToggleCollapsed,
}: WorkspaceInspectorProps): ReactElement {
  const lookup = useMemo(() => buildEntityLookup(view), [view]);
  const spy = useInspectorSpy(mainRef, lookup, tab, collapsed);

  if (collapsed) {
    return (
      <aside className={[styles.inspector, styles.inspectorCollapsed].join(" ")} aria-label="안건 맥락 및 실시간 근거">
        <div className={styles.dockCollapsed}>
          <button
            type="button"
            className={styles.disclosureBtnVertical}
            aria-expanded={false}
            aria-label="맥락 패널 펼치기"
            onClick={onToggleCollapsed}
          >
            <ChevronLeft size={13} aria-hidden="true" />
            <span>맥락</span>
          </button>
        </div>
      </aside>
    );
  }

  const matchedDivergence = spy.divergenceId
    ? view.divergences.find((d) => d.id === spy.divergenceId) ?? null
    : null;
  const firstPendingDivergence = view.divergences.find((d) => d.status === "candidate")
    ?? view.divergences.find((d) => d.status === "snoozed")
    ?? null;
  const activeDivergence = matchedDivergence ?? firstPendingDivergence ?? view.divergences[0] ?? null;

  const resolvedAgendaId = spy.agendaId
    ?? (tab === "triage" ? activeDivergence?.agendaId ?? undefined : undefined);
  const activeAgenda = (resolvedAgendaId ? view.agenda.find((a) => a.id === resolvedAgendaId) : undefined)
    ?? view.agenda[0]
    ?? null;
  const agendaIndex = activeAgenda ? view.agenda.findIndex((a) => a.id === activeAgenda.id) : -1;
  const decisionMaker = activeAgenda?.ownerId
    ? view.participants.find((p) => p.id === activeAgenda.ownerId) ?? null
    : null;
  const activeDecision =
    (spy.decisionId ? view.decisions.find((d) => d.id === spy.decisionId) : undefined)
    ?? (activeAgenda ? view.decisions.find((d) => d.agendaId === activeAgenda.id) : undefined)
    ?? view.decisions[0]
    ?? null;

  return (
    <aside className={styles.inspector} aria-label="안건 맥락 및 실시간 근거">
      <div className={styles.dock}>
        <div className={styles.dockTop}>
          <p className={styles.dockHeading}>안건 맥락</p>
          <button
            type="button"
            className={styles.disclosureBtn}
            aria-expanded={true}
            aria-label="맥락 패널 접기"
            onClick={onToggleCollapsed}
          >
            <span>접기</span>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        </div>

        {/* Card 1 — 활성 안건 맥락 및 결정 목표 */}
        <div className={styles.railCard}>
          {activeAgenda ? (
            <>
              <p className={styles.cardEyebrow}>
                안건 {agendaIndex + 1}{view.agenda.length > 1 ? ` / ${view.agenda.length}` : ""}
              </p>
              <p className={styles.cardTitle}>{activeAgenda.question}</p>
              <div className={styles.kvList}>
                <div className={styles.kvRow}>
                  <span className={styles.kvKey}>결정권자</span>
                  <strong className={styles.kvValue}>
                    {decisionMaker
                      ? `${decisionMaker.name}${decisionMaker.roleLabel ? ` · ${decisionMaker.roleLabel}` : ""}`
                      : "미지정"}
                  </strong>
                </div>
              </div>
              {view.meeting.goal ? (
                <div className={styles.goalBlock}>
                  <p className={styles.goalKey}>공동 목표</p>
                  <p className={styles.goalText}>{view.meeting.goal}</p>
                </div>
              ) : null}
            </>
          ) : (
            <p className={styles.emptyText}>등록된 안건 없음</p>
          )}
        </div>

        {/* Card 2 — 탭별 실시간 근거·현황·점검 */}
        <div className={styles.railCard}>
          <InspectorTabCard
            view={view}
            tab={tab}
            activeAgendaId={activeAgenda?.id ?? null}
            activeDivergence={activeDivergence}
          />
        </div>

        {/* Card 3 — 비동기 보완 의견 · 이의 · 입장 빠른 작성 도크 */}
        {send ? (
          <InspectorComposeCard
            view={view}
            tab={tab}
            send={send}
            activeAgenda={activeAgenda}
            activeDivergence={activeDivergence}
            activeDecision={activeDecision}
          />
        ) : null}
      </div>
    </aside>
  );
}

function InspectorTabCard({
  view,
  tab,
  activeAgendaId,
  activeDivergence,
}: {
  view: MeetingView;
  tab: WorkspaceTab;
  activeAgendaId: string | null;
  activeDivergence: Divergence | null;
}): ReactElement {
  if (tab === "triage") {
    const pendingCount = view.divergences.filter((d) => d.status === "candidate" || d.status === "snoozed").length;
    const authors = activeDivergence ? divergenceAuthors(view, activeDivergence) : [];
    return (
      <>
        <p className={styles.sectionLabel}>선택된 쟁점 근거</p>
        {activeDivergence ? (
          <>
            {authors.length > 0 ? (
              <div className={styles.peopleList}>
                {authors.map((pid) => {
                  const who = rolePerson(view, pid);
                  return (
                    <div key={pid} className={styles.personEntry}>
                      <RoleToken size="sm" tone={who.tone} initial={who.initial} />
                      <span className={styles.personRole}>{who.roleLabel || who.name}</span>
                    </div>
                  );
                })}
              </div>
            ) : null}
            <div className={styles.kvList}>
              <div className={styles.kvRow}>
                <span className={styles.kvKey}>연결 근거</span>
                <strong className={styles.kvValue}>{activeDivergence.citations.length}건</strong>
              </div>
              <div className={styles.kvRow}>
                <span className={styles.kvKey}>권장 경로</span>
                <strong className={styles.kvValue}>
                  {activeDivergence.route === "decide" ? "회의 안건" : "사전 공유"}
                </strong>
              </div>
              <div className={styles.kvRow}>
                <span className={styles.kvKey}>남은 분류</span>
                <strong className={styles.kvValue}>{pendingCount}건</strong>
              </div>
            </div>
          </>
        ) : (
          <div className={styles.kvList}>
            <div className={styles.kvRow}>
              <span className={styles.kvKey}>남은 분류</span>
              <strong className={styles.kvValue}>{pendingCount}건</strong>
            </div>
          </div>
        )}
        <p className={styles.shortcutNote}>단축키 · J/K 이동 · A 수락 · D 기각</p>
      </>
    );
  }

  if (tab === "cases" || tab === "align") {
    const agendaCases = activeAgendaId
      ? view.cases.filter((c) => c.agendaId === activeAgendaId)
      : view.cases;
    const revealedCases = agendaCases.filter((c) => c.status === "revealed");
    return (
      <>
        <p className={styles.sectionLabel}>안건별 응답 현황</p>
        <div className={styles.kvList}>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>등록 질문</span>
            <strong className={styles.kvValue}>{agendaCases.length}건</strong>
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>공개 완료</span>
            <strong className={styles.kvValue}>{revealedCases.length}건</strong>
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>제출 인원</span>
            <strong className={styles.kvValue}>
              {view.readiness.submitted}/{view.readiness.participants}명
            </strong>
          </div>
        </div>
      </>
    );
  }

  if (tab === "brief" || tab === "decisions") {
    const approvedCount = view.agenda.filter((a) =>
      view.decisions.some((d) => d.agendaId === a.id && d.status === "approved"),
    ).length;
    const openConcerns = liveOpenConcerns(view.concerns);
    const actionCount = view.actions.length;
    return (
      <>
        <p className={styles.sectionLabel}>결정 · 안전 점검</p>
        <div className={styles.kvList}>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>승인 완료</span>
            <strong className={styles.kvValue}>
              {approvedCount}/{view.agenda.length}건
            </strong>
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>열린 이의</span>
            <strong className={openConcerns === 0 ? styles.kvValueOk : styles.kvValue}>
              {openConcerns}건
            </strong>
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>연결 할 일</span>
            <strong className={styles.kvValue}>{actionCount}건</strong>
          </div>
          {view.precedentLinks.length > 0 ? (
            <div className={styles.kvRow}>
              <span className={styles.kvKey}>연결 결정 노트</span>
              <div className={styles.kvLinks}>
                {view.precedentLinks.map((p) => (
                  <Link
                    key={p.precedentId}
                    href={`/casebook/${encodeURIComponent(p.code)}`}
                    className={styles.precedentLink}
                  >
                    {p.code}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </>
    );
  }

  // tab === "overview" || tab === "stance"
  const activeMyCards = view.myCards.filter((c) => c.status !== "withdrawn").length;
  const submittedResponses = view.myResponses.filter((r) => r.state === "submitted").length;
  const confirmedStanceCount = activeMyCards > 0 ? activeMyCards : submittedResponses;

  return (
    <>
      <p className={styles.sectionLabel}>비공개 보호 · 할 일</p>
      <div className={styles.kvList}>
        <div className={styles.kvRow}>
          <span className={styles.kvKey}>남은 할 일</span>
          <strong className={styles.kvValue}>{view.todos.length}건</strong>
        </div>
        <div className={styles.kvRow}>
          <span className={styles.kvKey}>확정 입장</span>
          <strong className={styles.kvValue}>{confirmedStanceCount}장</strong>
        </div>
        <div className={styles.kvRow}>
          <span className={styles.kvKey}>제출 상태</span>
          <strong className={styles.kvValue}>
            {view.me.submitted ? "제출 완료" : "작성 중"}
          </strong>
        </div>
      </div>
      <p className={styles.privacyHint}>원본 자료는 본인만 보며 제출 시 비워집니다.</p>
    </>
  );
}

type ComposeTarget =
  | {
      mode: "concern";
      targetType: "decision" | "divergence";
      targetId: string;
      title: string;
      placeholder: string;
      hint: string;
    }
  | {
      mode: "card";
      agendaId: string | null;
      title: string;
      placeholder: string;
      hint: string;
    };

function resolveComposeTarget(
  view: MeetingView,
  activeAgenda: AgendaItem | null,
  activeDivergence: Divergence | null,
  activeDecision: Decision | null,
): ComposeTarget {
  if (view.me.submitted) {
    const draftDecision =
      (activeDecision && activeDecision.status !== "approved" ? activeDecision : null)
      ?? view.decisions.find((d) => activeAgenda && d.agendaId === activeAgenda.id && d.status !== "approved")
      ?? view.decisions.find((d) => d.status !== "approved")
      ?? null;
    if (draftDecision) {
      return {
        mode: "concern",
        targetType: "decision",
        targetId: draftDecision.id,
        title: "보완 의견 · 이의 남기기",
        placeholder: "예: 의견·보완 조건 입력",
        hint: "비동기 의견 남기기",
      };
    }

    const acceptedDiv =
      (activeDivergence && activeDivergence.status === "accepted" ? activeDivergence : null)
      ?? view.divergences.find((d) => activeAgenda && d.agendaId === activeAgenda.id && d.status === "accepted")
      ?? view.divergences.find((d) => d.status === "accepted")
      ?? null;
    if (acceptedDiv) {
      return {
        mode: "concern",
        targetType: "divergence",
        targetId: acceptedDiv.id,
        title: "보완 의견 · 이의 남기기",
        placeholder: "예: 절충안·예외 조건 입력",
        hint: "비동기 의견 남기기",
      };
    }

    return {
      mode: "card",
      agendaId: activeAgenda?.id ?? view.agenda[0]?.id ?? null,
      title: "보완 의견 · 이의 남기기",
      placeholder: "예: 의견·합의 조건 입력",
      hint: "비동기 의견 남기기",
    };
  }

  return {
    mode: "card",
    agendaId: activeAgenda?.id ?? view.agenda[0]?.id ?? null,
    title: "보완 의견 · 입장 남기기",
    placeholder: "예: 입장·조건 메모 입력",
    hint: "제출 전 본인만 보임",
  };
}

function InspectorComposeCard({
  view,
  tab,
  send,
  activeAgenda,
  activeDivergence,
  activeDecision,
}: {
  view: MeetingView;
  tab: WorkspaceTab;
  send: TabProps["send"];
  activeAgenda: AgendaItem | null;
  activeDivergence: Divergence | null;
  activeDecision: Decision | null;
}): ReactElement {
  const inputId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; msg: string } | null>(null);

  const target = useMemo(
    () => resolveComposeTarget(view, activeAgenda, activeDivergence, activeDecision),
    [view, activeAgenda, activeDivergence, activeDecision],
  );

  // org-created-stance(실제 회의·제출 전 내 입장 탭)만 본문 첫 화면 버튼이 6개이므로 입력 전에는 단축키 안내를 보이고 입력 즉시 버튼을 노출한다.
  const hideIdleSubmit = !view.demo && tab === "stance" && !view.me.submitted && text.trim().length === 0;

  function syncHeight(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 100), 260)}px`;
  }

  async function submitNote() {
    const trimmed = text.trim();
    if (!trimmed) {
      inputRef.current?.focus();
      return;
    }
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      if (target.mode === "concern") {
        await send({
          type: "raise-concern",
          targetType: target.targetType,
          targetId: target.targetId,
          text: trimmed,
        });
      } else {
        await send({
          type: "create-card",
          agendaId: target.agendaId,
          kind: target.agendaId ? "requirement" : "goal",
          text: trimmed,
        });
      }
      setText("");
      if (inputRef.current) inputRef.current.style.height = "";
      setFeedback({
        tone: "ok",
        msg: target.mode === "concern" ? "의견을 등록했습니다" : "입장 카드에 추가했습니다",
      });
    } catch (err) {
      const msg = err && typeof err === "object" && "message" in err && typeof err.message === "string"
        ? err.message
        : "저장에 실패했습니다";
      setFeedback({ tone: "err", msg });
    } finally {
      setSaving(false);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submitNote();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitNote();
    }
  }

  return (
    <form className={styles.railCard} onSubmit={onSubmit}>
      <label htmlFor={inputId} className={styles.composeLabel}>
        {target.title}
      </label>
      <textarea
        ref={inputRef}
        id={inputId}
        rows={4}
        value={text}
        maxLength={1000}
        placeholder={target.placeholder}
        className={styles.composeTextarea}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          setText(e.target.value);
          syncHeight(e.currentTarget);
          if (feedback) setFeedback(null);
        }}
      />
      <div className={styles.composeFoot}>
        <p
          className={
            feedback?.tone === "ok"
              ? styles.composeHintOk
              : feedback?.tone === "err"
                ? styles.composeHintErr
                : styles.composeHint
          }
          role={feedback ? "status" : undefined}
        >
          {feedback ? feedback.msg : hideIdleSubmit ? "⌘+Enter로 바로 저장" : target.hint}
        </p>
        {!hideIdleSubmit ? (
          <button type="submit" className={styles.composeSubmit} disabled={saving}>
            {saving ? "저장 중" : "남기기"}
          </button>
        ) : null}
      </div>
    </form>
  );
}
