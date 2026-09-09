import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const suit = localFont({
  src: "../../public/fonts/SUIT-Variable.ttf",
  display: "swap",
  variable: "--font-suit",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "beforeMeet — 흩어진 작업을, 함께 볼 맥락으로",
  description: "작업 자료의 원문을 읽고, 근거에 연결된 맥락을 검토하는 beforeMeet 작업 공간입니다.",
  icons: { icon: "/brand/favicon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko" className={suit.variable}><body>{children}</body></html>;
}
