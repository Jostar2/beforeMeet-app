"use client";
// 공통 틀(E4 6차): 맨 위 줄(로고 + 내 회의·판례집·설정) + 가운데 본문 + 맨 아래 AI 안내 한 줄. 사이드바 없음.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Compass, Inbox, Plus, Settings } from "lucide-react";
import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { BrandSymbol } from "../brand/BrandSymbol";
import { BrandWordmark } from "../brand/BrandWordmark";
import { openScreenGuide, SpotlightTour } from "../guide/SpotlightTour";
import { useServerSettings, useTestMode } from "../store";
import { TestModeBanner } from "./TestModeBanner";
import { FRAME_TEXT } from "../labels";
import styles from "./AppShell.module.css";

export interface AppShellProps {
  children: ReactNode;
  /** 작성 중인 내용이 있는 화면에서 메뉴 이동을 확인한다. */
  onNavigate?: (href: string, event: { preventDefault: () => void }) => void;
  /** 오른쪽 패널. ≥1024px에서 고정, 그보다 좁으면 본문 아래로 쌓인다. */
  aside?: ReactNode;
  asideLabel?: string;
  /**
   * 테스트 모드 띠. 뷰나 설정 응답에 값이 있으면 넘긴다.
   * 넘기지 않으면 /api/settings 응답(또는 이 탭에서 이미 받은 뷰)의 값을 쓴다.
   */
  testMode?: boolean;
  /** 혼자 체험 회의 띠(작업공간이 뷰 demo로 그려 넘긴다). 있으면 테스트 모드 띠 아래에 함께 그린다. */
  demoBanner?: ReactNode;
  /** 셸 배경 톤. 기본 "white", 교차 구역 캔버스는 "band". */
  canvas?: "white" | "band";
}

type NavKey = "meetings" | "new" | "casebook" | "settings";

/** 경로 → 현재 메뉴. */
function activeNav(pathname: string, showNewLink: boolean): NavKey | null {
  if (pathname === "/new" || pathname.startsWith("/new/")) return showNewLink ? "new" : "meetings";
  if (pathname === "/" || pathname.startsWith("/p/")) return "meetings";
  if (pathname === "/casebook" || pathname.startsWith("/casebook/")) return "casebook";
  if (pathname === "/settings" || pathname.startsWith("/settings/")) return "settings";
  return null;
}

function NavLink({ href, active, icon, children, onNavigate }: { href: string; active: boolean; icon: ReactNode; children: string; onNavigate?: AppShellProps["onNavigate"] }) {
  return (
    <li className={[styles.navItem, active ? styles.navItemActive : ""].filter(Boolean).join(" ")}>
      <Link href={href} className={styles.navLink} aria-current={active ? "page" : undefined} onNavigate={(event) => onNavigate?.(href, event)}>
        {icon}
        {children}
      </Link>
    </li>
  );
}

/**
 * 위 막대 오른쪽 "화면 가이드" 링크. 버튼이 아니라 링크라 ui:audit의 첫 화면 버튼 수(1280 최대 6)에 들지 않는다.
 * Enter는 링크 기본 동작(click), Space도 같은 일을 한다. 좌은 화면은 아이콘만 보이고 이름은 aria-label로 남는다.
 */
function GuideLink() {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => { event.preventDefault(); openScreenGuide(); };
  const onKeyDown = (event: KeyboardEvent<HTMLAnchorElement>) => {
    if (event.key === " ") { event.preventDefault(); openScreenGuide(); }
  };
  return (
    <a href="#screen-guide" className={styles.guideLink} aria-haspopup="dialog" aria-label="화면 가이드" onClick={onClick} onKeyDown={onKeyDown}>
      <Compass size={14} aria-hidden="true" />
      <span className={styles.guideText} aria-hidden="true">화면 가이드</span>
    </a>
  );
}

export function AppShell({ children, aside, asideLabel = "보조 패널", testMode, demoBanner, canvas = "white", onNavigate }: AppShellProps) {
  const pathname = usePathname() ?? "/";
  const known = useTestMode();
  const showBanner = testMode ?? known;
  // 새 회의 바로가기: 관리자일 때만(관리자 토큰 화면으로 보내지 않게). 체험 중에는 두지 않는다.
  const settings = useServerSettings();
  const showNewLink = settings?.admin === true && !demoBanner;
  const active = activeNav(pathname, showNewLink);
  // 화면 가이드는 제품 화면용이다. 내부 부품 목록(/design-system)에는 두지 않는다(그 화면의 외관 기준 이미지를 바꾸지 않게).
  const showGuide = !pathname.startsWith("/design-system");
  const banners = showBanner || !!demoBanner;
  const cls = [styles.shell, canvas === "band" ? styles.canvasBand : "", banners ? styles.withBanner : "", aside ? styles.hasAside : ""].filter(Boolean).join(" ");

  // 체험 띠는 좁은 화면에서 줄을 바꿔 높이가 바뀐다. 그때만 띠 묶음의 실제 높이(--banners-h)를 재서 고정 위치를 맞춘다.
  // --sticky-top(띠 묶음 + 위 막대, 본문이 가려지는 높이)은 CSS가 이 값에서 계산한다.
  // 테스트 모드 띠만 있으면 지금까지처럼 CSS 값(.withBanner)을 쓴다.
  const shellRef = useRef<HTMLDivElement>(null);
  const bannersRef = useRef<HTMLDivElement>(null);
  const hasDemo = !!demoBanner;
  useLayoutEffect(() => {
    const shell = shellRef.current;
    const el = bannersRef.current;
    if (!shell || !el || !hasDemo) return;
    const set = () => shell.style.setProperty("--banners-h", `${el.offsetHeight}px`);
    set();
    const observer = new ResizeObserver(set);
    observer.observe(el);
    return () => { observer.disconnect(); shell.style.removeProperty("--banners-h"); };
  }, [banners, hasDemo]);

  return (
    <div className={cls} ref={shellRef}>
      {demoBanner ? (
        // 체험 띠가 있으면 두 띠를 한 묶음으로 고정한다(테스트 모드 띠만 있으면 지금까지처럼 그 띠 하나가 고정된다).
        <div className={styles.banners} ref={bannersRef}>
          {showBanner ? <TestModeBanner /> : null}
          {demoBanner}
        </div>
      ) : showBanner ? <TestModeBanner /> : null}
      <a href="#main" className={styles.skip}>본문으로 건너뛰기</a>
      <div className={styles.frame}>
        <nav className={styles.sidebar} aria-label="주 메뉴">
          <Link href="/" className={styles.brand} onNavigate={(event) => onNavigate?.("/", event)}>
            {/* 좁은 화면(540px 이하)은 로고 기호만 두어 메뉴와 한 줄에 든다(링크 이름은 그대로) */}
            <BrandWordmark className={styles.wordmark} />
            <BrandSymbol className={styles.symbol} />
            <span className="sr-only">beforeMeet 내 회의</span>
          </Link>
          <div className={styles.navPills}>
            <ul className={styles.navList}>
              <NavLink href="/" active={active === "meetings"} icon={<Inbox size={18} aria-hidden="true" />} onNavigate={onNavigate}>내 회의</NavLink>
              {showNewLink ? <NavLink href="/new" active={active === "new"} icon={<Plus size={18} aria-hidden="true" />} onNavigate={onNavigate}>새 회의</NavLink> : null}
              <NavLink href="/casebook" active={active === "casebook"} icon={<BookOpen size={18} aria-hidden="true" />} onNavigate={onNavigate}>결정 노트</NavLink>
              <NavLink href="/settings" active={active === "settings"} icon={<Settings size={18} aria-hidden="true" />} onNavigate={onNavigate}>설정</NavLink>
            </ul>
          </div>
          <div className={styles.navEnd}>{showGuide ? <GuideLink /> : null}</div>
        </nav>
        <main id="main" className={styles.main} tabIndex={-1}>
          <div className={styles.mainInner}>{children}</div>
        </main>
        {aside ? <aside className={styles.aside} aria-label={asideLabel}>{aside}</aside> : null}
      </div>
      {/* AI 기본법 제31조 안내: 모든 화면 맨 아래 한 줄(E4 6차. 머리에서 옮김, 서버 렌더에도 있다) */}
      <footer className={styles.footer}><p>{`${FRAME_TEXT.aiLaw}.`}</p></footer>
      <SpotlightTour autoOpen={showGuide && !showBanner && (testMode !== undefined || settings !== null)} />
    </div>
  );
}
