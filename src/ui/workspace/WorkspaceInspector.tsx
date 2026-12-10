"use client";
import type { RefObject } from "react";
import type { MeetingView } from "@/domain/view-types";
import type { WorkspaceTab } from "../format";

export interface WorkspaceInspectorProps {
  view: MeetingView;
  tab: WorkspaceTab;
  mainRef: RefObject<HTMLElement | null>;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

export function WorkspaceInspector({ collapsed }: WorkspaceInspectorProps) {
  if (collapsed) return null;
  return <aside aria-label="안건 맥락 및 실시간 근거" />;
}
