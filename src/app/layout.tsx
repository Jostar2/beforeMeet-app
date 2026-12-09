import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Pretendard Variable(OFL-1.1, public/fonts/Pretendard-LICENSE.txt). 애플 기기는 시스템 글꼴을 먼저 쓰고(--font-sans),
// 그 밖에서 이 글꼴을 쓴다. 저장소의 파일을 같은 출처로 내려 외부 CDN을 부르지 않는다(E4 6차).
const pretendard = localFont({
  src: "../../public/fonts/PretendardVariable.woff2",
  display: "swap",
  variable: "--font-pretendard",
  weight: "45 920",
});

export const metadata: Metadata = {
  title: "beforeMeet — 회의 전에 입장을 맞추는 곳",
  description: "역할마다 다른 입장을 회의 전에 모아, 이미 맞는 것, 정보 공유로 풀리는 것, 회의에서 누가 정해야 하는 것을 미리 가려 줍니다.",
  icons: { icon: "/brand/favicon.svg" },
};

// 밝은 화면만 둔다(다크 모드 없음). 주소창 색은 페이지 바탕(--bg)과 같게.
export const viewport: Viewport = {
  themeColor: "#ffffff",
  colorScheme: "light",
};

// 셸(맨 위 줄·테스트 모드 띠)은 각 페이지가 src/ui/kit/AppShell로 감싼다. 오른쪽 속성 열 내용이 페이지마다 달라서다.
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko" className={pretendard.variable}><body>{children}</body></html>;
}
