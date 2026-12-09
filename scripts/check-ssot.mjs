#!/usr/bin/env node
// 정본(SSOT) 프리플라이트 검사:
// 1) 소스·활성 문서에 폐기된 브랜드명(# Align) 및 폐기된 게이트웨이 문자열(gateway.aitestbed.kr, aitestbed-team-key) 잔존 여부 검사
// 2) DB SCHEMA_VERSION >= 10 확인
// 3) mcp-server 빌드·타입체크·단위 테스트 통과 확인
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SELF = resolve(fileURLToPath(import.meta.url));

const TARGETS = [
  "README.md",
  "HANDOFF.md",
  "CLAUDE.md",
  "AGENTS.md",
  "docs/BRAND.md",
  "docs/spec",
  "src",
  "scripts",
  "evals",
  "mcp-server/src",
  "mcp-server/test",
  "mcp-server/README.md",
  "mcp-server/EXAMPLES.md",
];

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  ".next",
  "results",
  "baseline",
]);

const TEXT_EXT = /\.(?:ts|tsx|js|mjs|cjs|md|json|yml|yaml)$/i;

const BANNED_RULES = [
  { name: "폐기 브랜드 제목(# Align)", re: /^#\s+Align\b/m },
  { name: "폐기 실험실 게이트웨이 URL(gateway.aitestbed.kr)", re: /gateway\.aitestbed\.kr/ },
  { name: "폐기 키체인 항목(aitestbed-team-key)", re: /aitestbed-team-key/ },
];

function collectFiles(absPath, acc = []) {
  if (!existsSync(absPath)) return acc;
  const st = statSync(absPath);
  if (st.isFile()) {
    if (absPath !== SELF && TEXT_EXT.test(absPath)) acc.push(absPath);
    return acc;
  }
  if (!st.isDirectory()) return acc;
  for (const entry of readdirSync(absPath)) {
    if (SKIP_DIRS.has(entry) || entry.startsWith(".next")) continue;
    collectFiles(join(absPath, entry), acc);
  }
  return acc;
}

const violations = [];
const files = TARGETS.flatMap((t) => collectFiles(join(ROOT, t)));

for (const file of files) {
  const content = readFileSync(file, "utf8");
  const lines = content.split(/\r?\n/);
  for (const rule of BANNED_RULES) {
    if (!rule.re.test(content)) continue;
    lines.forEach((line, idx) => {
      if (rule.re.test(line)) {
        violations.push(`${relative(ROOT, file)}:${idx + 1} — ${rule.name}: ${line.trim().slice(0, 120)}`);
      }
    });
  }
}

// SCHEMA_VERSION >= 10 검증
const dbTs = readFileSync(join(ROOT, "src/server/db.ts"), "utf8");
const verMatch = /export\s+const\s+SCHEMA_VERSION\s*=\s*(\d+)/.exec(dbTs);
const schemaVer = verMatch ? Number(verMatch[1]) : 0;
if (schemaVer < 10) {
  violations.push(`src/server/db.ts — SCHEMA_VERSION이 10 미만입니다(현재 ${schemaVer}).`);
}

// 아키텍처 경계 검증: src/ui/ 에서 src/server/, src/ai/, node:* import 금지
const uiFiles = collectFiles(join(ROOT, "src/ui")).filter((f) => /\.(?:ts|tsx|js|mjs)$/i.test(f));
const UI_BOUNDARY_RE = /(?:from|require\(|import\()\s*["'](?:@\/(?:server|ai)\/|(?:\.\.\/)+(?:server|ai)\/|node:)[^"']*["']/;
for (const uiFile of uiFiles) {
  const lines = readFileSync(uiFile, "utf8").split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
    if (UI_BOUNDARY_RE.test(line)) {
      violations.push(`${relative(ROOT, uiFile)}:${idx + 1} — src/ui/ 경계 위반(server/ai/node:* import 금지): ${trimmed.slice(0, 120)}`);
    }
  });
}

if (violations.length > 0) {
  console.error("[check:ssot] 정본 일관성 위반이 발견되었습니다:");
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}

console.log(`[check:ssot] 문서·소스 정본 검사 통과 (${files.length}개 파일, SCHEMA_VERSION=${schemaVer})`);

// mcp-server 빌드·타입체크·테스트 검증
try {
  execFileSync("npm", ["--prefix", "mcp-server", "run", "build"], { cwd: ROOT, stdio: "inherit" });
  execFileSync("npm", ["--prefix", "mcp-server", "run", "typecheck"], { cwd: ROOT, stdio: "inherit" });
  execFileSync("npm", ["--prefix", "mcp-server", "test"], { cwd: ROOT, stdio: "inherit" });
} catch {
  console.error("[check:ssot] mcp-server 빌드·타입체크·테스트 검증에 실패했습니다.");
  process.exit(1);
}

if (!existsSync(join(ROOT, "mcp-server/dist/index.js"))) {
  console.error("[check:ssot] mcp-server/dist/index.js 산출물이 없습니다.");
  process.exit(1);
}

console.log("[check:ssot] 모든 정본·MCP 검증을 통과했습니다.");
