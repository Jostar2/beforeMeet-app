"use client";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ChevronUp, X } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
} from "react";
import type { AgendaItem, Decision, Divergence } from "@/domain/types";
import type { BriefItem, MeetingView } from "@/domain/view-types";
import type { WorkspaceTab } from "../format";
import { RoleToken } from "../kit/RoleToken";
import { roleAvatarSrc, rolePerson } from "../role";
import { liveOpenConcerns } from "./lock";
import type { TabProps } from "./types";
import styles from "./WorkspaceInspector.module.css";

/** 인스펙터 도크가 본문 옆 세 번째 단으로 보이는 폭(Workspace.module.css의 3단 그리드와 같은 값). */
const WIDE_QUERY = "(min-width: 1260px)";
export const INSPECTOR_ID = "ws-inspector";
export const INSPECTOR_TOGGLE_ID = "ws-inspector-toggle";

function subscribeWide(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const wideSnapshot = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(WIDE_QUERY).matches;

/** 1260px 이상이면 true. 서버 그림과 첫 수화는 false(좁은 쪽)로 맞춘다. */
export function useWideInspector(): boolean {
  return useSyncExternalStore(subscribeWide, wideSnapshot, () => false);
}

export interface WorkspaceInspectorProps {
  view: MeetingView;
  tab: WorkspaceTab;
  send?: TabProps["send"];
  /** 의견을 남긴 뒤 "확인하기"로 그 대상(결정·브리프 항목·내 입장 카드)으로 옮긴다. */
  navigate?: TabProps["navigate"];
  mainRef: RefObject<HTMLElement | null>;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** 1259px 이하에서 사용자가 연 아래 시트(오버레이). 1260px 이상에서는 늘 false로 준다. */
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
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

/**
 * 본문(mainRef)의 포커스·클릭·스크롤 위치를 실시간으로 추적하여 활성 안건·갈린 지점·사례·결정 ID를 돌려준다.
 * disabled(1260px 미만에서 시트를 열지 않았거나, 넓은 화면에서 접었을 때)면 스크롤·포커스 리스너를 걸지 않는다.
 */
function useInspectorSpy(
  mainRef: RefObject<HTMLElement | null>,
  lookup: Map<string, SpyMatch>,
  tab: WorkspaceTab,
  disabled: boolean,
): SpyMatch {
  const [spy, setSpy] = useState<SpyMatch>(EMPTY_SPY);
  const [seenTab, setSeenTab] = useState<WorkspaceTab>(tab);

  if (seenTab !== tab) {
    setSeenTab(tab);
    if (spy !== EMPTY_SPY) setSpy(EMPTY_SPY);
  }

  useEffect(() => {
    if (disabled) return;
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
  }, [mainRef, lookup, tab, disabled]);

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

/** 1259px 이하에서 인스펙터(안건 맥락·의견 남기기)를 아래 시트로 여는 줄. 1260px 이상에서는 CSS로 숨겨 첫 화면 버튼 수에 들지 않는다. */
export function InspectorMobileToggle({ open, onToggle }: { open: boolean; onToggle: () => void }): ReactElement {
  return (
    <div className={styles.mobileToggleRow}>
      <button
        type="button"
        id={INSPECTOR_TOGGLE_ID}
        className={styles.mobileToggle}
        aria-expanded={open}
        aria-controls={INSPECTOR_ID}
        onClick={onToggle}
      >
        <span>안건 맥락 · 의견 남기기</span>
        <ChevronUp size={13} aria-hidden="true" />
      </button>
    </div>
  );
}

export function WorkspaceInspector({
  view,
  tab,
  send,
  navigate,
  mainRef,
  collapsed,
  onToggleCollapsed,
  mobileOpen = false,
  onCloseMobile,
}: WorkspaceInspectorProps): ReactElement {
  const lookup = useMemo(() => buildEntityLookup(view), [view]);
  const wide = useWideInspector();
  // 넓은 화면은 펼쳐 있을 때만, 좁은 화면은 시트를 열었을 때만 본문을 따라간다(성능).
  const spyActive = wide ? !collapsed : mobileOpen;
  const spy = useInspectorSpy(mainRef, lookup, tab, !spyActive);
  const closeRef = useRef<HTMLButtonElement>(null);

  // 시트를 열면 닫기 버튼으로 포커스(키보드 사용자가 시트 안에서 시작한다).
  useEffect(() => {
    if (mobileOpen) closeRef.current?.focus({ preventScroll: true });
  }, [mobileOpen]);

  // 1259px 이하 시트에서는 접힘 상태와 상관없이 펼친 도크를 보인다.
  const showCollapsed = collapsed && !mobileOpen;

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
    ?? null;

  // 체험 회의(재생)와 모든 안건의 결정이 승인된 회의에는 남길 대상이 없다: 작성칸을 두지 않는다.
  const everyAgendaApproved = view.readiness.agendas.length > 0 && view.readiness.agendas.every((a) => a.decision === "approved");
  const composeOff = !!view.demo || everyAgendaApproved;

  const asideClass = [
    styles.inspector,
    showCollapsed ? styles.inspectorCollapsed : "",
    mobileOpen ? styles.inspectorMobileOpen : "",
  ].filter(Boolean).join(" ");

  return (
    <aside
      id={INSPECTOR_ID}
      className={asideClass}
      aria-label="안건 맥락 및 실시간 근거"
      onKeyDown={mobileOpen ? (e) => { if (e.key === "Escape") onCloseMobile?.(); } : undefined}
    >
      {showCollapsed ? (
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
      ) : null}

      {/* 접어도 언마운트하지 않는다(hidden): 쓰던 의견 초안이 남는다. */}
      <div className={styles.dock} hidden={showCollapsed}>
        <div className={styles.dockTop}>
          <p className={styles.dockHeading}>안건 맥락</p>
          {mobileOpen ? (
            <button
              ref={closeRef}
              type="button"
              className={styles.disclosureBtn}
              aria-label="맥락 패널 닫기"
              onClick={onCloseMobile}
            >
              <span>닫기</span>
              <X size={13} aria-hidden="true" />
            </button>
          ) : (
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
          )}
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

        {/* Card 3 — 보완 의견·이의(제출 뒤) 또는 내 입장 메모(제출 전) 빠른 작성 */}
        {send && !composeOff ? (
          <InspectorComposeCard
            view={view}
            tab={tab}
            send={send}
            navigate={navigate}
            activeAgenda={activeAgenda}
            activeDivergence={matchedDivergence}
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
        <p className={styles.sectionLabel}>선택한 갈린 지점 근거</p>
        {activeDivergence ? (
          <>
            {authors.length > 0 ? (
              <div className={styles.peopleList}>
                {authors.map((pid) => {
                  const who = rolePerson(view, pid);
                  return (
                    <div key={pid} className={styles.personEntry}>
                      <RoleToken size="sm" tone={who.tone} initial={who.initial} avatarSrc={roleAvatarSrc(who.tone)} />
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
                  {activeDivergence.route === "decide" ? "회의에서 정할 것" : "사전 공유"}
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
        <p className={styles.sectionLabel}>안건별 사례 현황</p>
        <div className={styles.kvList}>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>등록 사례</span>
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
        <p className={styles.sectionLabel}>결정 · 이의 점검</p>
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
            <span className={styles.kvKey}>후속 작업</span>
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
          <span className={styles.kvKey}>내 입장 카드</span>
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

// ── 빠른 작성(Card 3) ─────────────────────────────────────

interface Jump { tab: WorkspaceTab; targetId: string | null }

type ComposeTarget =
  | {
      kind: "concern";
      /** 같은 대상인지 비교하는 열쇠 */
      key: string;
      targetType: "decision" | "divergence";
      targetId: string;
      /** 입력칸 위 대상 줄 */
      targetLine: string;
      /** 남기면 생기는 일 */
      effect: string;
      placeholder: string;
      jump: Jump;
    }
  | {
      kind: "card";
      key: string;
      agendaId: string | null;
      /** 제출 뒤 카드는 만들자마자 참석자 전원에게 공유된다: 한 번 더 눌러 확인받는다. */
      share: boolean;
      targetLine: string;
      effect: string;
      placeholder: string;
    };

const CONCERN_TITLE = "보완 의견 · 이의 남기기";
const CARD_TITLE = "보완 의견 · 입장 메모 남기기";
const SHARE_TITLE = "보완 의견 · 공유 카드 남기기";

function agendaName(view: MeetingView, agendaId: string | null): string {
  if (!agendaId) return "회의 목적";
  const i = view.agenda.findIndex((a) => a.id === agendaId);
  return i >= 0 ? `안건 ${i + 1}` : "안건";
}

/** 갈린 지점이 들어간 게시 브리프 항목(id = item.key). 없으면 null. */
function briefKeyOf(view: MeetingView, divergenceId: string): string | null {
  const sections = view.brief.published?.content.sections;
  if (!sections) return null;
  for (const items of Object.values<BriefItem[]>(sections)) {
    const hit = items.find((it) => it.divergenceIds.includes(divergenceId));
    if (hit) return hit.key;
  }
  return null;
}

function decisionTarget(view: MeetingView, d: Decision): ComposeTarget {
  return {
    kind: "concern",
    key: `decision:${d.id}`,
    targetType: "decision",
    targetId: d.id,
    targetLine: `대상: ${agendaName(view, d.agendaId)} · 결정 초안`,
    effect: "열린 이의가 있으면 승인이 보류됩니다.",
    placeholder: "예: 이 결정에 더할 조건이나 반대 이유",
    jump: { tab: "decisions", targetId: d.id },
  };
}

function divergenceTarget(view: MeetingView, d: Divergence): ComposeTarget {
  return {
    kind: "concern",
    key: `divergence:${d.id}`,
    targetType: "divergence",
    targetId: d.id,
    targetLine: `대상: ${agendaName(view, d.agendaId)} · 갈린 지점`,
    effect: "열린 이의가 있으면 관련 결정의 승인이 보류됩니다.",
    placeholder: "예: 절충안이나 예외 조건",
    jump: { tab: "brief", targetId: briefKeyOf(view, d.id) },
  };
}

/**
 * 작성칸이 무엇에 남는지 고른다.
 * 제출 전: 보고 있는 안건의 내 입장 카드(초안, 본인만 봄).
 * 제출 뒤: 보고 있는 안건 안에서 결정 초안(반려·미룸·승인 제외) → 수락된 갈린 지점 → 회의 목적의 갈린 지점
 *          → (다른 안건) 결정 초안 → 수락된 갈린 지점. 아무것도 없으면 공유 카드(확인을 한 번 더 받는다).
 */
function resolveComposeTarget(
  view: MeetingView,
  activeAgenda: AgendaItem | null,
  activeDivergence: Divergence | null,
  activeDecision: Decision | null,
): ComposeTarget {
  const agendaId = activeAgenda?.id ?? view.agenda[0]?.id ?? null;
  const where = agendaName(view, agendaId);

  if (!view.me.submitted) {
    return {
      kind: "card",
      key: `card:${agendaId ?? "goal"}`,
      agendaId,
      share: false,
      targetLine: `대상: ${where} · 내 입장 카드`,
      effect: "제출 전까지 본인만 봅니다. 내 입장 탭에서 고치거나 지울 수 있습니다.",
      placeholder: "예: 이 안건에서 지켜야 할 조건",
    };
  }

  const inAgenda = <T extends { agendaId: string | null }>(x: T) => agendaId !== null && x.agendaId === agendaId;
  const draft = (d: Decision) => d.status === "draft";
  const accepted = (d: Divergence) => d.status === "accepted";

  const decision =
    (activeDecision && draft(activeDecision) && inAgenda(activeDecision) ? activeDecision : null)
    ?? view.decisions.find((d) => draft(d) && inAgenda(d))
    ?? null;
  if (decision) return decisionTarget(view, decision);

  const divergence =
    (activeDivergence && accepted(activeDivergence) && inAgenda(activeDivergence) ? activeDivergence : null)
    ?? view.divergences.find((d) => accepted(d) && inAgenda(d))
    ?? view.divergences.find((d) => accepted(d) && d.agendaId === null)
    ?? null;
  if (divergence) return divergenceTarget(view, divergence);

  const otherDecision = view.decisions.find(draft);
  if (otherDecision) return decisionTarget(view, otherDecision);
  const otherDivergence = view.divergences.find(accepted);
  if (otherDivergence) return divergenceTarget(view, otherDivergence);

  return {
    kind: "card",
    key: `share:${agendaId ?? "goal"}`,
    agendaId,
    share: true,
    targetLine: `대상: ${where} · 공유 카드`,
    effect: "남기면 참석자 전원에게 바로 공유됩니다.",
    placeholder: "예: 회의 전에 함께 알아야 할 조건",
  };
}

function InspectorComposeCard({
  view,
  tab,
  send,
  navigate,
  activeAgenda,
  activeDivergence,
  activeDecision,
}: {
  view: MeetingView;
  tab: WorkspaceTab;
  send: TabProps["send"];
  navigate?: TabProps["navigate"];
  activeAgenda: AgendaItem | null;
  activeDivergence: Divergence | null;
  activeDecision: Decision | null;
}): ReactElement {
  const inputId = useId();
  const targetLineId = `${inputId}-target`;
  const effectId = `${inputId}-effect`;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // 두 번 눌러도 한 번만 보낸다(상태 갱신 전 같은 프레임의 두 번째 호출을 막는 동기 잠금).
  const savingRef = useRef(false);
  const composingRef = useRef(false);
  const submitAfterCompose = useRef(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmShare, setConfirmShare] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; msg: string; jump: Jump | null } | null>(null);
  // 글을 쓰기 시작한 때의 대상. 쓰는 동안 본문을 스크롤해도 대상이 바뀌지 않는다.
  const [pinned, setPinned] = useState<ComposeTarget | null>(null);

  const live = useMemo(
    () => resolveComposeTarget(view, activeAgenda, activeDivergence, activeDecision),
    [view, activeAgenda, activeDivergence, activeDecision],
  );
  const target = pinned ?? live;
  const title = target.kind === "concern" ? CONCERN_TITLE : target.share ? SHARE_TITLE : CARD_TITLE;

  // org-created-stance(실제 회의·제출 전 내 입장 탭)만 본문 첫 화면 버튼이 6개이므로 입력 전에는 단축키 안내를 보이고 입력 즉시 버튼을 노출한다.
  const hideIdleSubmit = !view.demo && tab === "stance" && !view.me.submitted && text.trim().length === 0;

  /** 높이를 글에 맞춘다(border-box라 위아래 테두리를 더한다). 100~260px, 그 위는 칸 안 스크롤. */
  function syncHeight(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(Math.max(el.scrollHeight + border, 100), 260)}px`;
  }

  async function submitNote(raw?: string) {
    const value = (raw ?? inputRef.current?.value ?? text).trim();
    if (!value) {
      inputRef.current?.focus();
      return;
    }
    if (savingRef.current) return;
    const t = target;
    if (t.kind === "card" && t.share && !confirmShare) {
      setConfirmShare(true);
      setFeedback(null);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setFeedback(null);
    try {
      let saved: Jump | null;
      let msg: string;
      if (t.kind === "concern") {
        await send({ type: "raise-concern", targetType: t.targetType, targetId: t.targetId, text: value });
        saved = t.jump;
        msg = "의견을 등록했습니다";
      } else {
        const result = await send<{ cardId?: string }>({
          type: "create-card",
          agendaId: t.agendaId,
          kind: t.agendaId ? "requirement" : "goal",
          text: value,
        });
        saved = { tab: "stance", targetId: result?.cardId ? `mycard-${result.cardId}` : null };
        msg = t.share ? "공유 카드로 남겼습니다" : "입장 카드에 추가했습니다";
      }
      setText("");
      setPinned(null);
      setConfirmShare(false);
      if (inputRef.current) inputRef.current.style.height = "";
      setFeedback({ tone: "ok", msg, jump: saved });
    } catch (err) {
      const msg = err && typeof err === "object" && "message" in err && typeof err.message === "string"
        ? err.message
        : "저장에 실패했습니다";
      setFeedback({ tone: "err", msg, jump: null });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submitNote();
  }

  // ⌘/Ctrl+Enter. 한글 조합 중이면 조합이 끝나 마지막 글자가 값에 들어간 다음 프레임에 지금 값으로 보낸다.
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    if (e.nativeEvent.isComposing || composingRef.current) {
      submitAfterCompose.current = true;
      // 조합 끝 이벤트가 오지 않는 브라우저를 위한 대비
      window.setTimeout(() => {
        if (!submitAfterCompose.current || composingRef.current) return;
        submitAfterCompose.current = false;
        void submitNote(inputRef.current?.value);
      }, 120);
      return;
    }
    const el = e.currentTarget;
    window.requestAnimationFrame(() => void submitNote(el.value));
  }

  function onCompositionEnd() {
    composingRef.current = false;
    if (!submitAfterCompose.current) return;
    submitAfterCompose.current = false;
    window.requestAnimationFrame(() => void submitNote(inputRef.current?.value));
  }

  const hint = feedback
    ? feedback.msg
    : confirmShare
      ? "한 번 더 누르면 참석자 전원에게 공유됩니다"
      : hideIdleSubmit
        ? "⌘+Enter로 바로 저장"
        : "⌘+Enter로 남기기";
  const hintClass = feedback?.tone === "ok"
    ? styles.composeHintOk
    : feedback?.tone === "err" || confirmShare
      ? styles.composeHintErr
      : styles.composeHint;
  const jump = feedback?.tone === "ok" ? feedback.jump : null;

  return (
    <form className={styles.railCard} onSubmit={onSubmit}>
      <label htmlFor={inputId} className={styles.composeLabel}>
        {title}
      </label>
      <div className={styles.composeMeta}>
        <p id={targetLineId} className={styles.composeTarget}>
          {target.targetLine}
          {pinned ? <span className="sr-only"> (쓰는 동안 고정)</span> : null}
        </p>
        <p id={effectId} className={target.kind === "card" && target.share ? styles.composeEffectWarn : styles.composeEffect}>
          {target.effect}
        </p>
      </div>
      <textarea
        ref={inputRef}
        id={inputId}
        rows={4}
        value={text}
        maxLength={1000}
        readOnly={saving}
        aria-describedby={`${targetLineId} ${effectId}`}
        placeholder={target.placeholder}
        className={styles.composeTextarea}
        onKeyDown={onKeyDown}
        onCompositionStart={() => { composingRef.current = true; }}
        onCompositionEnd={onCompositionEnd}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          syncHeight(e.currentTarget);
          if (next.trim()) {
            if (!pinned) setPinned(live);
          } else {
            if (pinned) setPinned(null);
            if (confirmShare) setConfirmShare(false);
          }
          if (feedback) setFeedback(null);
        }}
      />
      <div className={styles.composeFoot}>
        <p className={hintClass} role={feedback || confirmShare ? "status" : undefined}>
          {hint}
          {jump && navigate ? (
            <>
              {" "}
              <button
                type="button"
                className={styles.composeJump}
                onClick={() => navigate(jump.tab, jump.targetId)}
              >
                확인하기
              </button>
            </>
          ) : null}
        </p>
        {!hideIdleSubmit ? (
          <button type="submit" className={styles.composeSubmit} disabled={saving}>
            {saving ? "저장 중" : confirmShare ? "공유하고 남기기" : "남기기"}
          </button>
        ) : null}
      </div>
    </form>
  );
}
