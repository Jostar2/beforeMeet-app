// /settings: 요금제·단계별 모델·AI 연결 상태. 명세: docs/spec/screens.md "/settings"
import type { Metadata } from "next";
import { isTestMode } from "@/server/settings";
import { AppShell } from "@/ui/kit/AppShell";
import { SettingsScreen } from "@/ui/settings/SettingsScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "설정 — beforeMeet" };

export default function SettingsPage() {
  return (
    <AppShell testMode={isTestMode()} canvas="band">
      <SettingsScreen />
    </AppShell>
  );
}
