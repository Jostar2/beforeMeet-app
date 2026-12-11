"use client";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, ChevronUp, X } from "lucide-react";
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
  type ReactNode,
  type RefObject,
} from "react";
import type { AgendaItem, Decision, Divergence } from "@/domain/types";
import type { BriefItem, MeetingView } from "@/domain/view-types";
import { preferToken } from "../casebook/access";
import { personShort, type WorkspaceTab } from "../format";
import { RoleToken } from "../kit/RoleToken";
import { roleAvatarSrc, rolePerson } from "../role";
import { liveOpenConcerns } from "./lock";
import type { TabProps } from "./types";
import { WorkspaceAssistant } from "./WorkspaceAssistant";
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
  token?: string;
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
    map.set(`decision-statement-new-${a.id}`, match);
    map.set(`decide:${a.id}`, match);
    map.set(`decide:${a.id}-title`, match);
    map.set(`decide-aln:${a.id}`, match);
    map.set(`decide-aln:${a.id}-title`, match);
    map.set(`owner:${a.id}`, match);
    map.set(`owner:${a.id}-title`, match);
    map.set(`pending:agenda:${a.id}`, match);
    map.set(`pending:agenda:${a.id}-title`, match);
  }

  for (const c of view.cases) {
    const match: SpyMatch = { caseId: c.id, agendaId: c.agendaId };
    map.set(c.id, match);
    map.set(`${c.id}-answers`, match);
    map.set(`${c.id}-cards`, match);
    map.set(`${c.id}-answer`, match);
    map.set(`aligned:${c.id}`, match);
    map.set(`aligned:${c.id}-title`, match);
    map.set(`pending:case:${c.id}`, match);
    map.set(`pending:case:${c.id}-title`, match);
  }

  for (const d of view.divergences) {
    const match: SpyMatch = { divergenceId: d.id, agendaId: d.agendaId ?? undefined };
    map.set(d.id, match);
    map.set(`${d.id}-q`, match);
    map.set(`${d.id}-title`, match);
    map.set(`inform:${d.id}`, match);
    map.set(`inform:${d.id}-title`, match);
    map.set(`owner-div:${d.id}`, match);
    map.set(`owner-div:${d.id}-title`, match);
  }

  for (const dec of view.decisions) {
    const match: SpyMatch = { decisionId: dec.id, agendaId: dec.agendaId };
    map.set(dec.id, match);
    map.set(`decision-concerns-${dec.id}`, match);
    map.set(`decision-statement-${dec.id}`, match);
    map.set(`decision-approve-${dec.id}`, match);
  }

  for (const aln of view.alignments) {
    const match: SpyMatch = { agendaId: aln.agendaId ?? undefined };
    map.set(aln.id, match);
    map.set(`aligned:${aln.id}`, match);
    map.set(`aligned-aln:${aln.id}`, match);
    map.set(`aligned-aln:${aln.id}-title`, match);
    map.set(`inform-aln:${aln.id}`, match);
    map.set(`inform-aln:${aln.id}-title`, match);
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
  token,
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
  const draftSeqRef = useRef(0);
  const [assistantDraft, setAssistantDraft] = useState<{ seq: number; text: string } | null>(null);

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

  // 모든 안건의 결정이 승인된 완료 회의만 작성칸을 닫는다(체험 회의에서도 입장 메모·보완 의견을 직접 작성·확인할 수 있다).
  const everyAgendaApproved = view.readiness.agendas.length > 0 && view.readiness.agendas.every((a) => a.decision === "approved");
  const composeOff = everyAgendaApproved;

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

        {/* 섹션 ① — 지금 할 일 바로가기 + 안건 맥락 · 실시간 현황 */}
        <div className={styles.railCard}>
          {view.todos.length > 0 && navigate ? (
            <div className={styles.todoStrip}>
              <p className={styles.todoHeading}>지금 할 일 ({view.todos.length})</p>
              <ul className={styles.todoList}>
                {view.todos.slice(0, 2).map((todo, i) => (
                  <li key={`${todo.kind}:${todo.targetId ?? i}`}>
                    <a
                      href={`#ws-tab-${todo.tab}`}
                      className={styles.todoLink}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(todo.tab, todo.targetId);
                      }}
                    >
                      <span className={styles.todoText}>{todo.label}</span>
                      <ArrowRight size={13} aria-hidden="true" className={styles.todoArrow} />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {activeAgenda ? (
            <>
              <p className={styles.cardEyebrow}>
                안건 {agendaIndex + 1}{view.agenda.length > 1 ? ` / ${view.agenda.length}` : ""}
                {" · "}
                {inspectorStageLabel(view, tab, activeAgenda.id)}
              </p>
              <p className={styles.cardTitle}>{activeAgenda.question}</p>
            </>
          ) : (
            <p className={styles.emptyText}>등록된 안건 없음</p>
          )}
          <InspectorSummary
            token={token}
            view={view}
            tab={tab}
            activeAgendaId={activeAgenda?.id ?? null}
            activeDivergence={activeDivergence}
            decisionMaker={activeAgenda ? (decisionMaker
              ? personShort(decisionMaker.name, decisionMaker.roleLabel)
              : "결정권자 없음") : null}
          />
        </div>

        {/* 섹션 ② — 우측 AI 회의 도우미 챗봇(현재 탭·안건 기반 조언 및 1-클릭 초안 채우기) */}
        {token ? (
          <WorkspaceAssistant
            className={styles.railCard}
            token={token}
            view={view}
            tab={tab}
            activeAgendaId={activeAgenda?.id ?? null}
            onApplyDraft={send && !composeOff ? (nextText) => {
              draftSeqRef.current += 1;
              setAssistantDraft({ seq: draftSeqRef.current, text: nextText });
            } : undefined}
          />
        ) : null}

        {/* 섹션 ③ — 보완 의견·이의(제출 뒤) 또는 내 입장 메모(제출 전) 빠른 작성 */}
        {send && !composeOff ? (
          <InspectorComposeCard
            view={view}
            tab={tab}
            send={send}
            navigate={navigate}
            activeAgenda={activeAgenda}
            activeDivergence={matchedDivergence}
            activeDecision={activeDecision}
            externalDraft={assistantDraft}
          />
        ) : null}
      </div>
    </aside>
  );
}

/** 현재 탭·제출 상태를 사람 정렬(Human Alignment) 단계 꼬리표로 요약한다. */
function inspectorStageLabel(view: MeetingView, tab: WorkspaceTab, agendaId: string): string {
  if (!view.me.submitted) return "비공개 의도 준비";
  if (tab === "cases" || tab === "align") return "의도 · 사례 대조";
  if (tab === "triage") return "갈린 지점 사람 분류";
  if (tab === "brief") return "사전 정렬 브리프";
  if (tab === "decisions") {
    const approved = view.decisions.some((d) => d.agendaId === agendaId && d.status === "approved");
    return approved ? "사람 확정 완료" : "사람 결정 확정";
  }
  if (tab === "stance") return "공유된 역할별 의도";
  return "의도 정렬 현황";
}

/** 섹션 ① 아래의 한 목록: 결정권자 + 지금 탭의 핵심 수치 두세 줄(따로 상자를 두지 않는다). */
function InspectorSummary({
  token,
  view,
  tab,
  activeAgendaId,
  activeDivergence,
  decisionMaker,
}: {
  token?: string;
  view: MeetingView;
  tab: WorkspaceTab;
  activeAgendaId: string | null;
  activeDivergence: Divergence | null;
  /** 안건이 있을 때 결정권자 표기("이름(역할)" 또는 "결정권자 없음"). 안건이 없으면 null. */
  decisionMaker: string | null;
}): ReactElement {
  const row = (key: string, value: ReactNode, ok = false) => (
    <div key={key} className={styles.kvRow}>
      <span className={styles.kvKey}>{key}</span>
      <strong className={ok ? styles.kvValueOk : styles.kvValue}>{value}</strong>
    </div>
  );
  const codeLinkRow = (key: string, codes: readonly string[]) => (
    <div key={key} className={styles.kvRow}>
      <span className={styles.kvKey}>{key}</span>
      <div className={styles.kvLinks}>
        {codes.map((code) => (
          <Link
            key={code}
            href={`/casebook/${encodeURIComponent(code)}`}
            onClick={token ? () => preferToken(token) : undefined}
            className={styles.precedentLink}
          >
            {code}
          </Link>
        ))}
      </div>
    </div>
  );

  const rows: ReactElement[] = [];
  if (decisionMaker !== null) rows.push(row("결정권자", decisionMaker));
  let people: ReactElement | null = null;
  const links: ReactElement[] = [];
  let hint: ReactElement | null = null;

  const waiting = view.participants.filter((p) => !p.submittedAt);
  const waitingLabel = waiting.length <= 2
    ? waiting.map((p) => p.name).join(", ")
    : `${waiting[0].name} 외 ${waiting.length - 1}명`;

  // 제출 전 열람 차단 불변 조건(ui-rules 17.3절): 어느 탭을 눌러도 제출 전에는 타인의 사례·분류·승인·결정 노트를 노출하지 않는다.
  if (!view.me.submitted) {
    if (waiting.length === 1 && waiting[0].id === view.me.participantId) {
      rows.push(row("입장 수집", `${view.readiness.submitted}/${view.readiness.participants}명 완료 · 내 차례`));
    } else if (waiting.length > 0) {
      rows.push(row("미제출", waitingLabel));
    } else {
      rows.push(row("입장 수집", "전원 제출 완료", true));
    }
    const activeCards = view.myCards.filter((c) => c.status !== "withdrawn").length;
    const submittedResponses = view.myResponses.filter((r) => r.state === "submitted").length;
    const myDraftStatus = activeCards > 0
      ? `${activeCards}장 확인 중`
      : submittedResponses > 0
        ? `${submittedResponses}/${view.agenda.length}건 작성`
        : "제출 전 · 비공개";
    rows.push(row("내 입장", myDraftStatus));
    hint = (
      <p className={styles.privacyHint}>
        AI 대화·작업물 원문은 본인만 보며 제출 즉시 파기됩니다. 남의 입장은 내 제출 뒤에 열립니다.
      </p>
    );
    return (
      <>
        <div className={styles.kvList}>{rows}</div>
        {hint}
      </>
    );
  }

  const approvedCodes = [...new Set(
    view.decisions
      .filter((d) => d.status === "approved" && typeof d.precedentCode === "string" && d.precedentCode.length > 0)
      .map((d) => d.precedentCode as string),
  )];
  const linkedCodes = view.precedentLinks
    .map((p) => p.code)
    .filter((code, idx, arr) => !approvedCodes.includes(code) && arr.indexOf(code) === idx);

  if (tab === "triage") {
    const pendingCount = view.divergences.filter((d) => d.status === "candidate" || d.status === "snoozed").length;
    if (activeDivergence) {
      const authors = divergenceAuthors(view, activeDivergence);
      if (authors.length > 0) {
        people = (
          <div className={styles.peopleList} role="group" aria-label="선택한 갈린 지점 근거 인원">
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
        );
      }
      if (activeDivergence.citations.length > 0) {
        rows.push(row("연결 근거", `${activeDivergence.citations.length}건`));
      }
    }
    rows.push(row("남은 분류", pendingCount > 0 ? `${pendingCount}건` : "분류 완료", pendingCount === 0 && view.divergences.length > 0));
    hint = <p className={styles.privacyHint}>AI가 찾은 갈림은 후보일 뿐입니다. 사람이 수락한 항목만 브리프에 담깁니다.</p>;
  } else if (tab === "cases" || tab === "align") {
    const agendaCases = activeAgendaId ? view.cases.filter((c) => c.agendaId === activeAgendaId) : view.cases;
    const revealed = agendaCases.filter((c) => c.status === "revealed").length;
    if (tab === "align" && agendaCases.length === 0) {
      const alnCount = view.alignments.filter((a) => (!activeAgendaId || a.agendaId === activeAgendaId) && a.status !== "dismissed").length;
      rows.push(row("정렬 항목", alnCount > 0 ? `${alnCount}건` : "정렬 실행 전"));
    } else {
      rows.push(row("공개된 사례", agendaCases.length > 0 ? `${revealed}/${agendaCases.length}건` : "생성 전", agendaCases.length > 0 && revealed === agendaCases.length));
    }
    rows.push(row("제출 인원", `${view.readiness.submitted}/${view.readiness.participants}명`, view.readiness.participants > 0 && view.readiness.submitted >= view.readiness.participants));
    const hasOpenCase = agendaCases.some((c) => c.status === "open");
    hint = (
      <p className={styles.privacyHint}>
        {hasOpenCase
          ? "공개 전에는 여는 사람도 남의 답을 볼 수 없습니다. 모두 내면 한꺼번에 열립니다."
          : "각자 확정한 의도를 구체 사례에 대조해 실제로 갈리는 지점만 추립니다."}
      </p>
    );
  } else if (tab === "brief" || tab === "decisions") {
    const approvedCount = view.agenda.filter((a) => view.decisions.some((d) => d.agendaId === a.id && d.status === "approved")).length;
    const allApproved = view.agenda.length > 0 && approvedCount === view.agenda.length;
    const openConcerns = liveOpenConcerns(view.concerns);
    if (view.agenda.length > 0) {
      rows.push(row("승인 완료", `${approvedCount}/${view.agenda.length}건`, allApproved));
    }
    if (openConcerns > 0) {
      rows.push(row("열린 이의", `${openConcerns}건`));
    } else if (tab === "brief") {
      const briefState = view.brief.published
        ? (view.brief.draftDiffersFromPublished ? `v${view.brief.published.version} · 변경 초안` : `게시본 v${view.brief.published.version}`)
        : "게시 전 초안";
      rows.push(row("브리프 판", briefState, !!view.brief.published && !view.brief.draftDiffersFromPublished));
    } else {
      rows.push(row("확정 단계", allApproved ? "사람 승인 완료" : "결정권자 승인 대기", allApproved));
    }
    if (approvedCodes.length > 0) links.push(codeLinkRow("확정 결정 노트", approvedCodes));
    if (linkedCodes.length > 0) links.push(codeLinkRow("연결 결정 노트", linkedCodes));
    hint = (
      <p className={styles.privacyHint}>
        {allApproved
          ? "사람이 승인한 결정 노트가 팀과 다음 AI 에이전트의 기준선으로 고정되었습니다."
          : "AI는 초안만 작성합니다. 최종 결정과 결정 노트 발행은 결정권자가 확정합니다."}
      </p>
    );
  } else {
    // overview · stance (제출 완료 뒤)
    if (waiting.length > 0) {
      rows.push(row("미제출", waitingLabel));
    } else {
      rows.push(row("입장 수집", "전원 제출 완료", true));
    }
    const sharedCards = view.myCards.filter((c) => c.status === "shared").length;
    rows.push(row("내 입장", sharedCards > 0 ? `제출 완료 · ${sharedCards}장` : "제출 완료", true));
    if (approvedCodes.length > 0) links.push(codeLinkRow("확정 결정 노트", approvedCodes));
    hint = <p className={styles.privacyHint}>제출 시 원본 자료는 파기되며, 본인이 확정한 의도만 팀 정렬에 쓰입니다.</p>;
  }

  return (
    <>
      {people}
      <div className={styles.kvList}>
        {rows}
        {links}
      </div>
      {hint}
    </>
  );
}

// ── 빠른 작성(섹션 ②) ─────────────────────────────────────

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
    effect: "AI 초안은 확정 전입니다. 열린 이의가 있으면 결정권자의 승인이 보류됩니다.",
    placeholder: "예: 사람 승인 전에 보완할 조건이나 반대 이유",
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
    effect: "열린 이의가 있으면 관련 결정의 사람 승인이 보류됩니다.",
    placeholder: "예: 갈린 기준을 좁힐 절충안이나 예외 조건",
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
  tab: WorkspaceTab,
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
      effect: "제출 전까지 본인만 보며, 내 입장 탭에서 확인·제출해 확정합니다(원문 파기).",
      placeholder: "예: 내 AI 작업물에서 지켜야 할 제약이나 기준",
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

  const hasOpenCaseNeedingMe = tab === "cases" && view.cases.some(
    (c) => c.status === "open" && c.answerTargets.includes(view.me.participantId) && !c.myAnswer,
  );

  return {
    kind: "card",
    key: `share:${agendaId ?? "goal"}`,
    agendaId,
    share: true,
    targetLine: `대상: ${where} · 공유 카드`,
    effect: hasOpenCaseNeedingMe
      ? "사례의 비공개 답은 왼쪽 사례 카드에 제출하세요. 이 칸의 공유 카드는 전원에게 바로 보입니다."
      : "남기면 내가 확정한 추가 의도로 참석자 전원에게 바로 공유됩니다.",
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
  externalDraft,
}: {
  view: MeetingView;
  tab: WorkspaceTab;
  send: TabProps["send"];
  navigate?: TabProps["navigate"];
  activeAgenda: AgendaItem | null;
  activeDivergence: Divergence | null;
  activeDecision: Decision | null;
  externalDraft?: { seq: number; text: string } | null;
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
    () => resolveComposeTarget(view, tab, activeAgenda, activeDivergence, activeDecision),
    [view, tab, activeAgenda, activeDivergence, activeDecision],
  );
  const target = pinned ?? live;
  const title = target.kind === "concern" ? CONCERN_TITLE : target.share ? SHARE_TITLE : CARD_TITLE;

  // 제출 전 내 입장 탭·사례 공개/브리프 5버튼 화면에서 첫 화면 버튼 예산(<=6)을 지키기 위해 입력 전에는 단축키를 보이고 입력 즉시 버튼을 노출한다.
  const hideIdleSubmit = (tab === "stance" && !view.me.submitted && text.trim().length === 0)
    || (!!view.demo && (tab === "cases" || tab === "brief") && text.trim().length === 0);

  /** 높이를 글에 맞춘다(border-box라 위아래 테두리를 더한다). 100~260px, 그 위는 칸 안 스크롤. */
  function syncHeight(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(Math.max(el.scrollHeight + border, 100), 260)}px`;
  }

  // AI 회의 도우미에서 "아래 메모·의견칸에 채우기"를 누르면 초안을 채우고 포커스를 옮긴다(저장은 사람이 직접 확정).
  const [seenDraftSeq, setSeenDraftSeq] = useState(0);
  if (externalDraft && externalDraft.seq !== seenDraftSeq) {
    setSeenDraftSeq(externalDraft.seq);
    const next = externalDraft.text.slice(0, 1000);
    setText(next);
    if (next.trim() && !pinned) setPinned(live);
    setConfirmShare(false);
    setFeedback(null);
  }
  useEffect(() => {
    if (!seenDraftSeq) return;
    const id = window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      syncHeight(el);
      el.focus({ preventScroll: false });
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    return () => window.cancelAnimationFrame(id);
  }, [seenDraftSeq]);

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
    <form id="ws-compose" className={styles.railCard} onSubmit={onSubmit}>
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
