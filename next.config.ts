import type { NextConfig } from "next";

// BM_DIST_DIR: 여러 빌드·서버를 동시에 돌릴 때(병렬 화면 확인) 출력 폴더를 나눈다.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
];

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  distDir: process.env.BM_DIST_DIR || ".next",
  async headers() {
    return [
      {
        source: "/:path*",
        headers: SECURITY_HEADERS,
      },
    ];
  },
};
export default config;
