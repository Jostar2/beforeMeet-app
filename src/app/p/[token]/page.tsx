import type { Metadata } from "next";
import { meetingFrame } from "@/server/frame";
import { Workspace } from "@/ui/workspace/Workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 링크 토큰이 경로에 있으므로 다른 사이트로 나가는 요청에 Referer를 붙이지 않고, 검색에 올리지 않는다.
export const metadata: Metadata = {
  title: "회의 — beforeMeet",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // 띠(테스트 모드·체험)는 첫 그림부터 그린다: 뷰를 받은 뒤 붙으면 화면이 띠 높이만큼 밀린다.
  return <Workspace token={token} frame={meetingFrame(token)} />;
}
