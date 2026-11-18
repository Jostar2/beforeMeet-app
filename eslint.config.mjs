import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".claude/**", ".claude/worktrees/**", ".next/**", ".next-*/**", "mcp-server/dist/**", "mcp-server/node_modules/**", "test-results/**", "playwright-report/**", "next-env.d.ts", "docs/**", ".data/**", ".e2e-data/**", "evals/results/**", ".private-submissions/**"]),
  {
    // 클라이언트 컴포넌트는 서버·AI 모듈을 가져오지 않는다(키·원문 누출 방지).
    files: ["src/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [
        { group: ["@/server/*", "@/server", "@/ai/*", "@/ai", "node:*"], message: "src/ui는 서버·AI 모듈을 import하지 않는다. API를 fetch로 부른다." },
      ] }],
    },
  },
]);
