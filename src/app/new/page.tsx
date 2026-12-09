import type { Metadata } from "next";
import { isTestMode } from "@/server/settings";
import { NewMeetingPage } from "@/ui/new/NewMeetingPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "새 회의 — beforeMeet" };

export default function Page() {
  return <NewMeetingPage testMode={isTestMode()} />;
}
