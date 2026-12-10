// /casebook/[code] 결정 노트 상세. 담당: B3. 명세: docs/spec/screens.md "/casebook/[code]"
// 결정 노트는 링크 토큰(이 브라우저의 localStorage)으로만 열 수 있어 내용은 클라이언트에서 불러온다.
import type { Metadata } from "next";
import { isTestMode } from "@/server/settings";
import { PrecedentScreen } from "@/ui/casebook/PrecedentScreen";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ code: string }>;
}

/** 잘못된 % 인코딩이면 받은 그대로 쓴다(서버가 "결정 노트를 찾지 못했습니다"로 답한다). */
function decode(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  return { title: `${decode(code)} — 결정 노트 — beforeMeet` };
}

export default async function PrecedentPage({ params }: Props) {
  const { code } = await params;
  // 셸은 화면이 그린다(체험 링크로 연 결정 노트면 체험 띠를 함께 그린다). testMode만 서버 초기값으로 전달해 CLS를 줄인다.
  return <PrecedentScreen code={decode(code)} testMode={isTestMode()} />;
}
