"use client";
// 화면 가이드(다크 스포트라이트 레이어 코치마크, Wave B). 흰 카드 없이, 어두운 반투명 덮개 위에 흰 글자가 직접 떠서 설명한다.
// 구멍(SVG mask, rx 16) + 흰 2px 링이 대상을 비추고, 구멍 변 가운데에서 설명 쪽으로 곡선 지시선(발광 점 → 화살촉)이 이어진다.
// 대상이 커서 설명이 밝은 구멍 위에 겹칠 때(over)와 대상이 없을 때(center)만 설명 뒤에 어두운 유리 받침을 깐다.
// 여는 길: 첫 진입 시 자동 1회(autoOpen && !localStorage seen, 테스트 모드 제외), 위 막대의 "화면 가이드" 링크·홈 안내 링크(openScreenGuide), 주소 ?guide=1.
// 테스트 모드(e2e·ui:audit)에서는 ?guide=1이 아니면 스스로 열리지 않는다. 닫혀 있으면 아무것도 그리지 않는다.
// 위치 계산은 React 상태가 아니라 DOM에 바로 쓴다. 단계가 바뀔 때만 220ms 전환 한 번(스크롤·크기 바뀜은 즉시 따라간다), 무한 반복 없음.
import { ArrowRight, Lightbulb, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { guideFlowMediaFor, guideSeenKey, isGuideTab, leaderPath, placeCard, resolveTourSteps, shouldAutoOpenGuide, spotlightHole, tourStepsFor, type NoteSide, type ResolvedTourStep, type TourTarget } from "./tour-steps";
import styles from "./SpotlightTour.module.css";

/** 화면 가이드를 여는 창 이벤트 이름. */
export const GUIDE_OPEN_EVENT = "bm:open-guide";

/** 어느 화면에서든 화면 가이드를 연다(위 막대의 AppShell이 듣는다). */
export function openScreenGuide(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(GUIDE_OPEN_EVENT));
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 단계 전환 시간(ms). CSS의 220ms와 같다. */
const STEP_MS = 220;

/** 가이드 자신(덮개·설명) 안의 요소는 대상으로 고르지 않는다. */
const ROOT_ATTR = "data-screen-guide";

function isVisible(el: Element): boolean {
  if (el.closest(`[${ROOT_ATTR}]`)) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  return getComputedStyle(el).visibility !== "hidden";
}

/** 대상 하나를 화면에서 찾는다(처음 보이는 것). 잘못된 선택자는 없는 것으로 본다. */
function findTarget(t: TourTarget): Element | null {
  const selector = typeof t === "string" ? t : t.selector;
  let list: Element[];
  try { list = Array.from(document.querySelectorAll(selector)); } catch { return null; }
  for (const el of list) {
    const target = typeof t === "string" ? el : el.closest(t.closest);
    if (target && isVisible(target)) return target;
  }
  return null;
}

/** 작업공간에서 지금 열린 탭(없으면 null). */
function currentTab() {
  const id = document.querySelector('[role="tab"][aria-selected="true"][id^="ws-tab-"]')?.id.slice("ws-tab-".length) ?? null;
  return isGuideTab(id) ? id : null;
}

function resolveNow(pathname?: string): ResolvedTourStep[] {
  const path = pathname ?? window.location.pathname;
  return resolveTourSteps(tourStepsFor(path), findTarget, currentTab(), guideFlowMediaFor(path));
}

/** 위 막대(띠 묶음 포함)가 가리는 높이. */
function stickyTop(): number {
  const nav = document.querySelector('nav[aria-label="주 메뉴"]');
  if (!nav) return 0;
  const position = getComputedStyle(nav).position;
  return position === "sticky" || position === "fixed" ? Math.max(0, nav.getBoundingClientRect().bottom) : 0;
}

/** 대상이 화면 밖(또는 위 막대 밑)이면 화면 안으로 옮긴다. 화면보다 큰 대상은 머리를 위 막대 아래에 맞춘다.
 * 완전히 뷰포트 밖에 있는 원거리 타깃은 즉시("auto") 이동해 첫 layout() 측정 시 링이 0x0으로 소실·점프하지 않게 한다. */
function bringIntoView(el: Element) {
  const r = el.getBoundingClientRect();
  const top = stickyTop();
  const vh = window.innerHeight;
  if (r.top >= top + 8 && r.bottom <= vh - 8) return;
  const farOffscreen = r.bottom < top || r.top > vh;
  const behavior: ScrollBehavior = reducedMotion() || farOffscreen ? "instant" : "smooth";
  if (r.height <= vh - top - 240) el.scrollIntoView({ behavior, block: "center" });
  else if (r.top < top + 8 || r.top > vh * 0.5) window.scrollBy({ top: r.top - top - 16, behavior });
}

function setGeometry(el: SVGRectElement, x: number, y: number, w: number, h: number) {
  for (const [k, v] of [["x", x], ["y", y], ["width", w], ["height", h]] as const) {
    el.setAttribute(k, String(v));
    el.style.setProperty(k, `${v}px`);
  }
}

/** 받침(유리)이 필요한 자리: 밝은 구멍 위에 겹치거나 대상이 없을 때. */
const needsBacking = (side: NoteSide) => side === "over" || side === "center";

function readGuideSeen(pathname: string): boolean {
  try { return window.localStorage.getItem(guideSeenKey(pathname)) === "1"; } catch { return false; }
}

function markGuideSeen(pathname: string): void {
  try { window.localStorage.setItem(guideSeenKey(pathname), "1"); } catch { /* 저장소 차단 환경 무시 */ }
}

export function SpotlightTour({ autoOpen = false }: { autoOpen?: boolean } = {}) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [openedPath, setOpenedPath] = useState(pathname);
  const activeOpen = open && openedPath === pathname;
  const [steps, setSteps] = useState<ResolvedTourStep[]>([]);
  const [index, setIndex] = useState(0);
  const restoreRef = useRef<HTMLElement | null>(null);
  const autoTimerRef = useRef(0);
  /** 이번에 연 뒤 첫 단계를 이미 그렸는지(그다음 단계부터 전환한다). */
  const shownRef = useRef(false);
  const layerRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const holeRef = useRef<SVGRectElement>(null);
  const leaderRef = useRef<SVGGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const haloRef = useRef<SVGCircleElement>(null);
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const maskId = `guide-mask-${uid}`;
  const arrowId = `guide-arrow-${uid}`;
  const titleId = `guide-title-${uid}`;
  const bodyId = `guide-body-${uid}`;

  const clearAutoTimer = useCallback(() => {
    if (autoTimerRef.current) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = 0;
    }
  }, []);

  const begin = useCallback((resolved: ResolvedTourStep[], targetPath?: string) => {
    clearAutoTimer();
    const resolvedPath = targetPath ?? pathname;
    markGuideSeen(resolvedPath);
    const active = document.activeElement;
    restoreRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    shownRef.current = false;
    setOpenedPath(resolvedPath);
    setSteps(resolved);
    setIndex(0);
    setOpen(true);
  }, [clearAutoTimer, pathname]);

  const close = useCallback(() => {
    clearAutoTimer();
    markGuideSeen(pathname);
    setOpen(false);
    const back = restoreRef.current;
    restoreRef.current = null;
    requestAnimationFrame(() => { if (back && back.isConnected) back.focus({ preventScroll: true }); });
  }, [clearAutoTimer, pathname]);

  // 여는 이벤트(위 막대 링크·홈 안내 링크).
  useEffect(() => {
    const onOpen = () => begin(resolveNow(pathname), pathname);
    window.addEventListener(GUIDE_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(GUIDE_OPEN_EVENT, onOpen);
  }, [begin, pathname]);

  // 화면(홈·새 회의·작업공간·결정 노트·결정 노트 상세)별 첫 진입 시(또는 ?guide=1) 화면이 그려진 뒤 자동으로 연다.
  useEffect(() => {
    clearAutoTimer();
    const mode = shouldAutoOpenGuide({ autoOpen, search: window.location.search, seen: readGuideSeen(pathname) });
    if (!mode) return;
    let tries = 0;
    const attempt = () => {
      autoTimerRef.current = 0;
      if (mode !== "forced" && readGuideSeen(pathname)) return;
      const resolved = resolveNow(pathname);
      tries += 1;
      if (resolved.every((s) => s.target !== null)) {
        begin(resolved, pathname);
        return;
      }
      if (tries >= 20) {
        if (mode === "forced" || resolved.some((s) => s.target !== null)) begin(resolved, pathname);
        return;
      }
      autoTimerRef.current = window.setTimeout(attempt, 200);
    };
    autoTimerRef.current = window.setTimeout(attempt, 380);
    return () => clearAutoTimer();
  }, [autoOpen, begin, clearAutoTimer, pathname]);

  const step = activeOpen ? steps[index] ?? null : null;
  const last = index >= steps.length - 1;

  const next = useCallback(() => {
    if (last) close();
    else setIndex((i) => Math.min(i + 1, steps.length - 1));
  }, [last, close, steps.length]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  // 위치: 대상(없으면 가운데) → 구멍·링 → 설명 자리 → 지시선. 스크롤·크기 바뀜마다 다음 프레임에 다시 잰다.
  useEffect(() => {
    if (!activeOpen || !step) return;
    const layer = layerRef.current;
    const note = noteRef.current;
    const ring = ringRef.current;
    const hole = holeRef.current;
    const leader = leaderRef.current;
    const path = pathRef.current;
    const dot = dotRef.current;
    const halo = haloRef.current;
    if (!layer || !note || !ring || !hole || !leader || !path || !dot || !halo) return;

    let target = step.target;
    const locate = () => {
      if (target && target.isConnected && isVisible(target)) return target;
      target = null;
      for (const t of step.targets) { target = findTarget(t); if (target) break; }
      return target;
    };
    const first = locate();
    if (first) bringIntoView(first);

    // 단계 사이 전환: 처음 연 단계는 제자리에서 나타나고, 그다음 단계부터 220ms 옮긴다. 옮기는 동안 지시선은 숨긴다.
    let animTimer = 0;
    if (shownRef.current && !reducedMotion()) {
      layer.dataset.anim = "true";
      animTimer = window.setTimeout(() => { delete layer.dataset.anim; }, STEP_MS + 40);
    }
    shownRef.current = true;

    let raf = 0;
    let placed = false;
    const layout = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const el = locate();
      const r = el?.getBoundingClientRect();
      const spot = r ? spotlightHole({ x: r.left, y: r.top, w: r.width, h: r.height }, vw, vh) : null;
      if (spot) {
        setGeometry(hole, spot.x, spot.y, spot.w, spot.h);
        ring.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
        ring.style.width = `${spot.w}px`;
        ring.style.height = `${spot.h}px`;
        ring.style.opacity = "1";
      } else {
        // 대상 없음: 가운데 설명. 구멍은 화면 가운데 한 점으로 줄인다(다음 단계로 넘어갈 때 그 자리에서 커진다).
        setGeometry(hole, vw / 2, vh / 2, 0, 0);
        ring.style.opacity = "0";
      }

      // 자리를 고르고, 받침이 필요한 자리면 받침(안쪽 여백)을 켠 크기로 한 번 더 잰다.
      let pos = placeCard(spot, note.offsetWidth, note.offsetHeight, vw, vh);
      const backing = needsBacking(pos.side);
      if ((note.dataset.backing === "true") !== backing) {
        if (backing) note.dataset.backing = "true";
        else delete note.dataset.backing;
        pos = placeCard(spot, note.offsetWidth, note.offsetHeight, vw, vh);
      }
      const left = Math.round(pos.left);
      const top = Math.round(pos.top);
      note.style.transform = `translate(${left}px, ${top}px)`;
      note.dataset.side = pos.side;

      const line = leaderPath(spot, { left, top, w: note.offsetWidth, h: note.offsetHeight }, pos.side);
      if (line) {
        path.setAttribute("d", line.d);
        for (const c of [dot, halo]) { c.setAttribute("cx", String(line.sx)); c.setAttribute("cy", String(line.sy)); }
        leader.dataset.visible = "true";
      } else {
        delete leader.dataset.visible;
      }

      if (!placed) {
        placed = true;
        // 첫 자리를 잡은 다음 프레임에 나타낸다(왼쪽 위에서 날아오지 않게).
        requestAnimationFrame(() => { note.dataset.placed = "true"; ring.dataset.placed = "true"; });
      }
    };
    const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(layout); };
    layout();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(note);
    if (first) observer.observe(first);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(animTimer);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, { capture: true });
      observer.disconnect();
    };
  }, [activeOpen, step]);

  // 처음 열면 주 버튼으로 포커스(설명은 단계가 바뀌어도 같은 요소라 포커스가 남는다).
  useEffect(() => {
    if (!activeOpen) return;
    const frame = requestAnimationFrame(() => {
      const primary = noteRef.current?.querySelector<HTMLElement>("[data-guide-primary]");
      (primary ?? noteRef.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeOpen]);

  // 키보드: → 다음, ← 이전, Esc 닫기, Tab은 설명 안에서 돈다.
  useEffect(() => {
    if (!activeOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight") { e.preventDefault(); next(); return; }
      if (e.key === "ArrowLeft") { e.preventDefault(); prev(); return; }
      if (e.key === "Tab") {
        const note = noteRef.current;
        if (!note) return;
        const items = Array.from(note.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]"));
        if (items.length === 0) { e.preventDefault(); note.focus(); return; }
        const firstItem = items[0];
        const lastItem = items[items.length - 1];
        const active = document.activeElement;
        if (!note.contains(active)) { e.preventDefault(); firstItem.focus(); }
        else if (e.shiftKey && (active === firstItem || active === note)) { e.preventDefault(); lastItem.focus(); }
        else if (!e.shiftKey && active === lastItem) { e.preventDefault(); firstItem.focus(); }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [activeOpen, next, prev, close]);

  if (!activeOpen || !step || typeof document === "undefined") return null;
  const total = steps.length;
  const pad = (n: number) => String(n).padStart(2, "0");

  return createPortal(
    <div ref={layerRef} className={styles.layer} data-screen-guide="">
      <svg className={styles.shade} aria-hidden="true" focusable="false">
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            <rect ref={holeRef} className={styles.hole} rx="16" ry="16" fill="black" />
          </mask>
          <marker id={arrowId} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M 1.5 1.5 L 8.5 5 L 1.5 8.5" fill="none" stroke="rgba(255, 255, 255, 0.85)" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
          </marker>
        </defs>
        <rect x="0" y="0" width="100%" height="100%" fill="rgba(7, 10, 18, 0.88)" mask={`url(#${maskId})`} />
        <g ref={leaderRef} className={styles.leader}>
          <path ref={pathRef} fill="none" stroke="rgba(255, 255, 255, 0.85)" strokeWidth="1.75" strokeLinecap="round" markerEnd={`url(#${arrowId})`} />
          <circle ref={haloRef} r="7" fill="rgba(255, 255, 255, 0.18)" />
          <circle ref={dotRef} r="2.5" fill="#ffffff" />
        </g>
      </svg>
      <div ref={ringRef} className={styles.ring} aria-hidden="true" />
      <div ref={noteRef} className={styles.note} role="dialog" aria-modal="true" aria-label="화면 가이드" aria-describedby={bodyId} tabIndex={-1}>
        <div className={styles.head}>
          <p className={styles.stepMeta}>
            <span aria-hidden="true">{pad(index + 1)} / {pad(total)} · 화면 가이드</span>
            <span className="sr-only">화면 가이드, {total}단계 중 {index + 1}단계</span>
          </p>
          <span className={styles.dots} aria-hidden="true">
            {steps.map((s, i) => <span key={s.id} className={i === index ? styles.dotOn : styles.dot} />)}
          </span>
          <button type="button" className={styles.close} aria-label="화면 가이드 닫기" onClick={close}>
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <div className={styles.copy} aria-live="polite">
          <h2 id={titleId} className={styles.title}>{step.title}</h2>
          <p id={bodyId} className={styles.body}>{step.body}</p>
          {step.media ? (
            <figure className={styles.mediaStage}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={reducedMotion() ? step.media.poster : step.media.src}
                alt={step.media.alt}
                width={720}
                height={300}
                className={styles.mediaImg}
              />
              <figcaption className={styles.mediaCaption}>{step.media.caption}</figcaption>
            </figure>
          ) : null}
          {step.tip ? (
            <p className={styles.tip}>
              <Lightbulb size={15} aria-hidden="true" className={styles.tipIcon} />
              <span><strong>지금 해 볼 것</strong> {step.tip}</span>
            </p>
          ) : null}
        </div>
        <div className={styles.foot}>
          {!last ? <button type="button" className={styles.skip} onClick={close}>건너뛰기</button> : <span className={styles.footSpacer} />}
          {index > 0 ? <button type="button" className={styles.prev} onClick={prev}>이전</button> : null}
          <button type="button" className={styles.next} data-guide-primary="" onClick={next}>
            {last ? "완료" : <>다음<ArrowRight size={15} aria-hidden="true" /></>}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
