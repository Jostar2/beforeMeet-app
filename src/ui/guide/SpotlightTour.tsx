"use client";
// 화면 가이드(다크 스포트라이트 코치마크). 화면 전체를 어둡게 덮고, 지금 단계의 대상만 둥근 구멍(SVG mask)과 흰 발광 링으로 비춘다.
// 여는 길: 위 막대의 "화면 가이드" 링크·홈 안내 링크(openScreenGuide → "bm:open-guide" 이벤트), 주소에 ?guide=1.
// 평소 접속·e2e·ui:audit에서는 스스로 열리지 않는다(?guide=1일 때만). 닫혀 있으면 아무것도 그리지 않는다(첫 화면 버튼·글자 수에 들지 않는다).
// 위치 계산은 React 상태가 아니라 DOM에 바로 쓴다(스크롤·크기 바뀜마다 다시 그리지 않게). 움직임은 220ms 한 번, 무한 반복 없음.
import { ArrowRight, Lightbulb, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../kit/Button";
import { isGuideTab, placeCard, resolveTourSteps, spotlightHole, tourStepsFor, type ResolvedTourStep, type TourTarget } from "./tour-steps";
import styles from "./SpotlightTour.module.css";

/** 화면 가이드를 여는 창 이벤트 이름. */
export const GUIDE_OPEN_EVENT = "bm:open-guide";

/** 어느 화면에서든 화면 가이드를 연다(위 막대의 AppShell이 듣는다). */
export function openScreenGuide(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(GUIDE_OPEN_EVENT));
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 가이드 자신(덮개·카드) 안의 요소는 대상으로 고르지 않는다. */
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

function resolveNow(): ResolvedTourStep[] {
  return resolveTourSteps(tourStepsFor(window.location.pathname), findTarget, currentTab());
}

/** 위 막대(띠 묶음 포함)가 가리는 높이. */
function stickyTop(): number {
  const nav = document.querySelector('nav[aria-label="주 메뉴"]');
  if (!nav) return 0;
  const r = nav.getBoundingClientRect();
  return getComputedStyle(nav).position === "sticky" || getComputedStyle(nav).position === "fixed" ? Math.max(0, r.bottom) : 0;
}

/** 대상이 화면 밖(또는 위 막대 밑)이면 화면 안으로 옮긴다. 화면보다 큰 대상은 머리를 위 막대 아래에 맞춘다. */
function bringIntoView(el: Element) {
  const behavior: ScrollBehavior = reducedMotion() ? "auto" : "smooth";
  const r = el.getBoundingClientRect();
  const top = stickyTop();
  const vh = window.innerHeight;
  if (r.top >= top + 8 && r.bottom <= vh - 8) return;
  if (r.height <= vh - top - 240) el.scrollIntoView({ behavior, block: "center" });
  else if (r.top < top + 8 || r.top > vh * 0.5) window.scrollBy({ top: r.top - top - 16, behavior });
}

function setGeometry(el: SVGRectElement, x: number, y: number, w: number, h: number) {
  for (const [k, v] of [["x", x], ["y", y], ["width", w], ["height", h]] as const) {
    el.setAttribute(k, String(v));
    el.style.setProperty(k, `${v}px`);
  }
}

export function SpotlightTour() {
  const [open, setOpen] = useState(false);
  const [steps, setSteps] = useState<ResolvedTourStep[]>([]);
  const [index, setIndex] = useState(0);
  const restoreRef = useRef<HTMLElement | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const holeRef = useRef<SVGRectElement>(null);
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const maskId = `guide-mask-${uid}`;
  const titleId = `guide-title-${uid}`;
  const bodyId = `guide-body-${uid}`;

  const begin = useCallback((resolved: ResolvedTourStep[]) => {
    const active = document.activeElement;
    restoreRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setSteps(resolved);
    setIndex(0);
    setOpen(true);
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    const back = restoreRef.current;
    restoreRef.current = null;
    requestAnimationFrame(() => { if (back && back.isConnected) back.focus({ preventScroll: true }); });
  }, []);

  // 여는 이벤트(위 막대 링크·홈 안내 링크).
  useEffect(() => {
    const onOpen = () => begin(resolveNow());
    window.addEventListener(GUIDE_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(GUIDE_OPEN_EVENT, onOpen);
  }, [begin]);

  // 주소에 ?guide=1이 있으면 화면이 그려진 뒤 연다(작업공간은 뷰를 받아야 대상이 생겨 최대 4초 기다린다).
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("guide") !== "1") return;
    let tries = 0;
    let timer = 0;
    const attempt = () => {
      const resolved = resolveNow();
      tries += 1;
      if (resolved.every((s) => s.target !== null) || tries >= 20) begin(resolved);
      else timer = window.setTimeout(attempt, 200);
    };
    timer = window.setTimeout(attempt, 300);
    return () => window.clearTimeout(timer);
  }, [begin]);

  const step = open ? steps[index] ?? null : null;
  const last = index >= steps.length - 1;

  const next = useCallback(() => {
    if (last) close();
    else setIndex((i) => Math.min(i + 1, steps.length - 1));
  }, [last, close, steps.length]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  // 위치: 대상(없으면 가운데) → 구멍·링·카드. 스크롤·크기 바뀜마다 다음 프레임에 다시 잰다.
  useEffect(() => {
    if (!open || !step) return;
    const card = cardRef.current;
    const ring = ringRef.current;
    const hole = holeRef.current;
    if (!card || !ring || !hole) return;
    let target = step.target;
    const locate = () => {
      if (target && target.isConnected && isVisible(target)) return target;
      target = null;
      for (const t of step.targets) { target = findTarget(t); if (target) break; }
      return target;
    };
    const first = locate();
    if (first) bringIntoView(first);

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
        // 대상 없음: 가운데 카드. 구멍은 화면 가운데 한 점으로 줄인다(다음 단계로 넘어갈 때 그 자리에서 커진다).
        setGeometry(hole, vw / 2, vh / 2, 0, 0);
        ring.style.opacity = "0";
      }
      const pos = placeCard(spot, card.offsetWidth, card.offsetHeight, vw, vh);
      card.style.transform = `translate(${Math.round(pos.left)}px, ${Math.round(pos.top)}px)`;
      if (!placed) {
        placed = true;
        // 첫 자리를 잡은 다음 프레임부터 전환을 켠다(왼쪽 위에서 날아오지 않게).
        requestAnimationFrame(() => { card.dataset.placed = "true"; ring.dataset.placed = "true"; hole.dataset.placed = "true"; });
      }
    };
    const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(layout); };
    layout();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(card);
    if (first) observer.observe(first);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, { capture: true });
      observer.disconnect();
    };
  }, [open, step]);

  // 처음 열면 주 버튼으로 포커스(카드는 단계가 바뀌어도 같은 요소라 포커스가 남는다).
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const primary = cardRef.current?.querySelector<HTMLElement>("[data-guide-primary]");
      (primary ?? cardRef.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // 키보드: → 다음, ← 이전, Esc 닫기, Tab은 카드 안에서 돈다.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight") { e.preventDefault(); next(); return; }
      if (e.key === "ArrowLeft") { e.preventDefault(); prev(); return; }
      if (e.key === "Tab") {
        const card = cardRef.current;
        if (!card) return;
        const items = Array.from(card.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]"));
        if (items.length === 0) { e.preventDefault(); card.focus(); return; }
        const firstItem = items[0];
        const lastItem = items[items.length - 1];
        const active = document.activeElement;
        if (!card.contains(active)) { e.preventDefault(); firstItem.focus(); }
        else if (e.shiftKey && (active === firstItem || active === card)) { e.preventDefault(); lastItem.focus(); }
        else if (!e.shiftKey && active === lastItem) { e.preventDefault(); firstItem.focus(); }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, next, prev, close]);

  if (!open || !step || typeof document === "undefined") return null;
  const total = steps.length;

  return createPortal(
    <div className={styles.layer} data-screen-guide="">
      <svg className={styles.shade} aria-hidden="true" focusable="false">
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            <rect ref={holeRef} className={styles.hole} rx="16" ry="16" fill="black" />
          </mask>
        </defs>
        <rect x="0" y="0" width="100%" height="100%" fill="rgba(10, 14, 24, 0.72)" mask={`url(#${maskId})`} />
      </svg>
      <div ref={ringRef} className={styles.ring} aria-hidden="true" />
      <div ref={cardRef} className={styles.card} role="dialog" aria-modal="true" aria-label="화면 가이드" aria-describedby={bodyId} tabIndex={-1}>
        <div className={styles.head}>
          <p className={styles.stepMeta}>
            화면 가이드 · {index + 1} / {total}
            <span className="sr-only">, {total}단계 중 {index + 1}단계</span>
          </p>
          <span className={styles.dots} aria-hidden="true">
            {steps.map((s, i) => <span key={s.id} className={i === index ? styles.dotOn : styles.dot} />)}
          </span>
          <button type="button" className={styles.close} aria-label="화면 가이드 닫기" onClick={close}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className={styles.copy} aria-live="polite">
          <h2 id={titleId} className={styles.title}>{step.title}</h2>
          <p id={bodyId} className={styles.body}>{step.body}</p>
          {step.tip ? (
            <p className={styles.tip}>
              <Lightbulb size={14} aria-hidden="true" className={styles.tipIcon} />
              <span><strong>지금 해 볼 것</strong> {step.tip}</span>
            </p>
          ) : null}
        </div>
        <div className={styles.foot}>
          {!last ? <button type="button" className={styles.skip} onClick={close}>건너뛰기</button> : <span className={styles.footSpacer} />}
          {index > 0 ? <Button size="sm" variant="secondary" onClick={prev}>이전</Button> : null}
          <Button size="sm" variant="primary" data-guide-primary="" onClick={next}>
            {last ? "완료" : <>다음<ArrowRight size={15} aria-hidden="true" /></>}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
