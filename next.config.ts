import type { NextConfig } from "next";

// BM_DIST_DIR: 여러 빌드·서버를 동시에 돌릴 때(병렬 화면 확인) 출력 폴더를 나눈다.
const config: NextConfig = { poweredByHeader: false, devIndicators: false, distDir: process.env.BM_DIST_DIR || ".next" };
export default config;
