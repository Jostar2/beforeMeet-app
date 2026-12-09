// /settings: 단계별 모델·추론 강도, 게이트웨이 상태. 담당: B3. 명세: docs/spec/screens.md "/settings"
import type { Metadata } from "next";
import { isTestMode } from "@/server/settings";
import { AppShell } from "@/ui/kit/AppShell";
import { SettingsScreen } from "@/ui/settings/SettingsScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "설정 — beforeMeet" };

export default function SettingsPage() {
  return (
    <AppShell testMode={isTestMode()}>
      <SettingsScreen />
    </AppShell>
  );
}
