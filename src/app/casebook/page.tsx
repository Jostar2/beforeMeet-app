// /casebook 판례집. 담당: B3. 명세: docs/spec/screens.md "/casebook"
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME } from "@/server/auth";
import { casebookFrame } from "@/server/frame";
import { CasebookScreen } from "@/ui/casebook/CasebookScreen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "판례집 — beforeMeet" };

export default async function CasebookPage() {
  // 셸은 화면이 그린다(체험 링크의 판례집이면 체험 띠를 함께 그린다). 띠는 마지막으로 연 회의 링크로 첫 그림부터 정한다.
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? null;
  return <CasebookScreen frame={casebookFrame(session, null)} />;
}
