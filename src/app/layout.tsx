import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Pretendard Variable(OFL-1.1, public/fonts/Pretendard-LICENSE.txt). 애플 기기는 시스템 글꼴을 먼저 쓰고(--font-sans),
// 그 밖에서 이 글꼴을 쓴다. 저장소의 파일을 같은 출처로 내려 외부 CDN을 부르지 않는다(E4 6차).
const pretendard = localFont({
  src: "../../public/fonts/PretendardVariable.woff2",
  display: "swap",
  preload: false,
  variable: "--font-pretendard",
  weight: "45 920",
});

const DESCRIPTION = "AI가 쓰고 AI가 반박하는 시대, 각자 AI와 나눈 대화·작업물에서 숨겨진 사람의 진짜 의도를 뽑아 갈린 지점만 미팅에 올리는 사람 정렬 서비스.";

function resolveMetadataBase(): URL {
  const raw = process.env.BM_URL?.trim();
  if (raw) {
    try {
      return new URL(raw);
    } catch {
      // 잘못된 환경 변수면 기본 로컬 URL로 폴백한다.
    }
  }
  return new URL("http://127.0.0.1:3010");
}

export const metadata: Metadata = {
  metadataBase: resolveMetadataBase(),
  title: "beforeMeet — AI가 쓰고 AI가 반박하는 시대, 숨겨진 사람의 의도부터 맞춥니다",
  description: DESCRIPTION,
  icons: { icon: "/brand/favicon.svg" },
  openGraph: {
    type: "website",
    locale: "ko_KR",
    siteName: "beforeMeet",
    title: "beforeMeet — AI가 쓰고 AI가 반박하는 시대, 숨겨진 사람의 의도부터 맞춥니다",
    description: DESCRIPTION,
  },
};

// 밝은 화면만 둔다(다크 모드 없음). 주소창 색은 페이지 바탕(--bg)과 같게.
export const viewport: Viewport = {
  themeColor: "#ffffff",
  colorScheme: "light",
  viewportFit: "cover",
};

// 셸(맨 위 줄·테스트 모드 띠)은 각 페이지가 src/ui/kit/AppShell로 감싼다. 오른쪽 속성 열 내용이 페이지마다 달라서다.
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko" className={pretendard.variable}><body>{children}</body></html>;
}
