// /casebook/[code] 판례 상세. 담당: B3. 명세: docs/spec/screens.md "/casebook/[code]"
// 판례는 링크 토큰(이 브라우저의 localStorage)으로만 열 수 있어 내용은 클라이언트에서 불러온다.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME } from "@/server/auth";
import { casebookFrame } from "@/server/frame";
import { PrecedentScreen } from "@/ui/casebook/PrecedentScreen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ code: string }>;
}

/** 잘못된 % 인코딩이면 받은 그대로 쓴다(서버가 "판례를 찾지 못했습니다"로 답한다). */
function decode(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  return { title: `${decode(code)} — 판례집 — beforeMeet` };
}

export default async function PrecedentPage({ params }: Props) {
  const { code } = await params;
  const decoded = decode(code);
  // 셸은 화면이 그린다(체험 링크로 연 판례면 체험 띠를 함께 그린다). 띠는 마지막으로 연 회의 링크로 첫 그림부터 정한다.
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? null;
  return <PrecedentScreen code={decoded} frame={casebookFrame(session, decoded)} />;
}
