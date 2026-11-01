// /casebook 판례집. 담당: B3. 명세: docs/spec/screens.md "/casebook"
import type { Metadata } from "next";
import { CasebookScreen } from "@/ui/casebook/CasebookScreen";
import { AppShell } from "@/ui/kit/AppShell";

export const metadata: Metadata = { title: "판례집 — beforeMeet" };

export default function CasebookPage() {
  return (
    <AppShell>
      <CasebookScreen />
    </AppShell>
  );
}
