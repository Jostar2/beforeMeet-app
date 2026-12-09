"use client";
// 공통 틀(E4 6차): 맨 위 줄(로고 + 내 회의·판례집·설정) + 가운데 본문 + 맨 아래 AI 안내 한 줄. 사이드바 없음.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Inbox, Settings, ArrowUpRight, LockKeyhole } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { BrandSymbol } from "../brand/BrandSymbol";
import { BrandWordmark } from "../brand/BrandWordmark";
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
}

type NavKey = "meetings" | "casebook" | "settings";

/** 경로 → 현재 메뉴. 새 회의(/new)와 회의 작업공간(/p/...)은 "내 회의" 아래. */
function activeNav(pathname: string): NavKey | null {
  if (pathname === "/" || pathname === "/new" || pathname.startsWith("/new/") || pathname.startsWith("/p/")) return "meetings";
  if (pathname === "/casebook" || pathname.startsWith("/casebook/")) return "casebook";
  if (pathname === "/settings" || pathname.startsWith("/settings/")) return "settings";
  return null;
}

function NavLink({ href, active, icon, children, onNavigate }: { href: string; active: boolean; icon: ReactNode; children: string; onNavigate?: AppShellProps["onNavigate"] }) {
  return (
    <li>
      <Link href={href} className={styles.navLink} aria-current={active ? "page" : undefined} onNavigate={(event) => onNavigate?.(href, event)}>
        {icon}
        {children}
      </Link>
    </li>
  );
}

export function AppShell({ children, aside, asideLabel = "보조 패널", testMode, demoBanner, onNavigate }: AppShellProps) {
  const pathname = usePathname() ?? "/";
  const known = useTestMode();
  const showBanner = testMode ?? known;
  // 새 회의 바로가기: 관리자일 때만(관리자 토큰 화면으로 보내지 않게). 체험 중에는 두지 않는다.
  const settings = useServerSettings();
  const showNewLink = settings?.admin === true && !demoBanner;
  const active = activeNav(pathname);
  const banners = showBanner || !!demoBanner;
  const cls = [styles.shell, banners ? styles.withBanner : "", aside ? styles.hasAside : ""].filter(Boolean).join(" ");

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
            {/* 좁은 화면(540px 이하)은 로고 기호만 두어 메뉴 세 개와 한 줄에 든다(링크 이름은 그대로) */}
            <BrandWordmark className={styles.wordmark} />
            <BrandSymbol className={styles.symbol} />
            <span className="sr-only">beforeMeet 내 회의</span>
          </Link>
          <p className={styles.brandNote}>대화 전에, 생각을 나란히.</p>
          <div className={styles.navGroups}>
            <p className={styles.navLabel}>워크스페이스</p>
            <ul className={styles.navList}>
              <NavLink href="/" active={active === "meetings"} icon={<Inbox size={18} aria-hidden="true" />} onNavigate={onNavigate}>내 회의</NavLink>
              <NavLink href="/casebook" active={active === "casebook"} icon={<BookOpen size={18} aria-hidden="true" />} onNavigate={onNavigate}>판례집</NavLink>
            </ul>
            <div className={styles.navBottom}>
              <div className={styles.sidebarNote}>
                <span className={styles.noteMark} aria-hidden="true"><LockKeyhole size={14} /></span>
                <p>공유는 내 손으로.</p>
                <span className={styles.noteDetail}>내 자료는 비공개로 보관해요.</span>
                {showNewLink ? <Link href="/new" onNavigate={(event) => onNavigate?.("/new", event)}>회의 준비 시작하기 <ArrowUpRight size={14} aria-hidden="true" /></Link> : null}
              </div>
              <ul className={styles.navList}>
              <NavLink href="/settings" active={active === "settings"} icon={<Settings size={18} aria-hidden="true" />} onNavigate={onNavigate}>설정</NavLink>
              </ul>
            </div>
          </div>
        </nav>
        <main id="main" className={styles.main} tabIndex={-1}>
          <div className={styles.mainInner}>{children}</div>
        </main>
        {aside ? <aside className={styles.aside} aria-label={asideLabel}>{aside}</aside> : null}
      </div>
      {/* AI 기본법 제31조 안내: 모든 화면 맨 아래 한 줄(E4 6차. 머리에서 옮김, 서버 렌더에도 있다) */}
      <footer className={styles.footer}><p>{`${FRAME_TEXT.aiLaw}.`}</p></footer>
    </div>
  );
}
