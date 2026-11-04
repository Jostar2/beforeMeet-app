import type { Metadata } from "next";
import { Workspace } from "@/ui/workspace/Workspace";

// 링크 토큰이 경로에 있으므로 다른 사이트로 나가는 요청에 Referer를 붙이지 않고, 검색에 올리지 않는다.
export const metadata: Metadata = {
  title: "회의 — beforeMeet",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <Workspace token={token} />;
}
