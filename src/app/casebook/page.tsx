// /casebook 판례집. 담당: B3. 명세: docs/spec/screens.md "/casebook"
import type { Metadata } from "next";
import { isTestMode } from "@/server/settings";
import { CasebookScreen } from "@/ui/casebook/CasebookScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "판례집 — beforeMeet" };

export default function CasebookPage() {
  // 셸은 화면이 그린다(체험 링크의 판례집이면 체험 띠를 함께 그린다). testMode만 서버 초기값으로 전달해 CLS를 줄인다.
  return <CasebookScreen testMode={isTestMode()} />;
}
