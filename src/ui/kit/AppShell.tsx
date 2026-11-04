"use client";
// 쓰임새: 모든 화면의 셸. 왼쪽 사이드바(바탕 --bg) + 본문(흰 면) + 오른쪽 속성 열(320px, 있으면).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Inbox, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { BrandWordmark } from "../brand/BrandWordmark";
import { useTestMode } from "../store";
import { TestModeBanner } from "./TestModeBanner";
import styles from "./AppShell.module.css";

export interface AppShellProps {
  children: ReactNode;
  /** 오른쪽 패널. ≥1024px에서 고정, 그보다 좁으면 본문 아래로 쌓인다. */
  aside?: ReactNode;
  asideLabel?: string;
  /**
   * 테스트 모드 띠. 뷰나 설정 응답에 값이 있으면 넘긴다.
   * 넘기지 않으면 /api/settings 응답(또는 이 탭에서 이미 받은 뷰)의 값을 쓴다.
   */
  testMode?: boolean;
}

type NavKey = "meetings" | "casebook" | "settings";

/** 경로 → 현재 메뉴. 새 회의(/new)와 회의 작업공간(/p/...)은 "내 회의" 아래. */
function activeNav(pathname: string): NavKey | null {
  if (pathname === "/" || pathname === "/new" || pathname.startsWith("/new/") || pathname.startsWith("/p/")) return "meetings";
  if (pathname === "/casebook" || pathname.startsWith("/casebook/")) return "casebook";
  if (pathname === "/settings" || pathname.startsWith("/settings/")) return "settings";
  return null;
}

function NavLink({ href, active, icon, children }: { href: string; active: boolean; icon: ReactNode; children: string }) {
  return (
    <li>
      <Link href={href} className={styles.navLink} aria-current={active ? "page" : undefined}>
        {icon}
        {children}
      </Link>
    </li>
  );
}

export function AppShell({ children, aside, asideLabel = "보조 패널", testMode }: AppShellProps) {
  const pathname = usePathname() ?? "/";
  const known = useTestMode();
  const showBanner = testMode ?? known;
  const active = activeNav(pathname);
  const cls = [styles.shell, showBanner ? styles.withBanner : "", aside ? styles.hasAside : ""].filter(Boolean).join(" ");

  return (
    <div className={cls}>
      {showBanner ? <TestModeBanner /> : null}
      <a href="#main" className={styles.skip}>본문으로 건너뛰기</a>
      <div className={styles.frame}>
        <nav className={styles.sidebar} aria-label="주 메뉴">
          <Link href="/" className={styles.brand}>
            <BrandWordmark />
            <span className="sr-only">beforeMeet 내 회의</span>
          </Link>
          <div className={styles.navGroups}>
            <ul className={styles.navList}>
              <NavLink href="/" active={active === "meetings"} icon={<Inbox size={16} aria-hidden="true" />}>내 회의</NavLink>
              <NavLink href="/casebook" active={active === "casebook"} icon={<BookOpen size={16} aria-hidden="true" />}>판례집</NavLink>
            </ul>
            <ul className={styles.navList}>
              <NavLink href="/settings" active={active === "settings"} icon={<Settings size={16} aria-hidden="true" />}>설정</NavLink>
            </ul>
          </div>
        </nav>
        <main id="main" className={styles.main} tabIndex={-1}>
          <div className={styles.mainInner}>{children}</div>
        </main>
        {aside ? <aside className={styles.aside} aria-label={asideLabel}>{aside}</aside> : null}
      </div>
    </div>
  );
}
