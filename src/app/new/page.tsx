import type { Metadata } from "next";
import { NewMeetingPage } from "@/ui/new/NewMeetingPage";

export const metadata: Metadata = { title: "새 회의 — beforeMeet" };

export default function Page() {
  return <NewMeetingPage />;
}
