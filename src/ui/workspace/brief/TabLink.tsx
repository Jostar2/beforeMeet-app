"use client";
// 다른 탭의 항목으로 가는 글자 링크(12px accent). 담당: B3.
import type { ReactNode } from "react";
import type { WorkspaceTab } from "../../format";
import type { TabProps } from "../types";
import { plainClick, tabHref } from "./shared";
import styles from "./brief.module.css";

export function TabLink({ token, tab, targetId, navigate, children, label }: {
  token: string;
  tab: WorkspaceTab;
  targetId?: string | null;
  navigate: TabProps["navigate"];
  children: ReactNode;
  /** 보이는 글자가 짧아 화면 안에서 겹칠 때 붙이는 이름(보이는 글자로 시작해야 한다) */
  label?: string;
}) {
  return (
    <a
      href={tabHref(token, tab)}
      className={styles.tabLink}
      aria-label={label}
      onClick={(e) => {
        if (!plainClick(e)) return;
        e.preventDefault();
        navigate(tab, targetId ?? null);
      }}
    >
      {children}
    </a>
  );
}
