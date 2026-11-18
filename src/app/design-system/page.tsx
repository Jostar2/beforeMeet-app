import type { Metadata } from "next";
import { AppShell } from "@/ui/kit/AppShell";
import { DesignSystemScreen } from "@/ui/screens/DesignSystemScreen";

export const metadata: Metadata = {
  title: "디자인 시스템 — beforeMeet",
  robots: { index: false, follow: false },
};

export default function DesignSystemPage() {
  return <AppShell><DesignSystemScreen /></AppShell>;
}
