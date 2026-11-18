// 텍스트 파일 확장자 판정. 서버(라우트·검증)와 UI가 같은 목록을 쓴다.
// 클라이언트 검사는 우회할 수 있으므로 서버가 따로 검사한다(limits.ts·api/participant/stance).

/** 올릴 수 있는 텍스트 확장자(소문자, 점 포함). 바이너리는 v0 범위 밖. */
export const TEXT_EXTENSIONS = [
  ".md", ".markdown", ".txt", ".text", ".log", ".json", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".properties",
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".sql", ".css", ".scss", ".html", ".htm", ".csv", ".tsv", ".xml",
  ".sh", ".bash", ".zsh", ".go", ".java", ".kt", ".kts", ".swift", ".rb", ".rs", ".php", ".c", ".h", ".cpp", ".hpp", ".cs",
  ".vue", ".svelte", ".graphql", ".gql", ".proto", ".tf", ".dockerfile", ".gradle", ".r", ".scala", ".dart", ".lua",
] as const;

/** 팀 요금제에서 서버 사이드 텍스트 변환(/api/parse)을 거쳐 올릴 수 있는 문서 확장자. */
export const PARSE_EXTENSIONS = [".docx", ".pdf"] as const;
export type ParseExtension = (typeof PARSE_EXTENSIONS)[number];

export function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower === "dockerfile" || lower.endsWith("/dockerfile") || lower.endsWith("\\dockerfile")) return ".dockerfile";
  const dot = lower.lastIndexOf(".");
  return dot > 0 ? lower.slice(dot) : "";
}

export const isTextFileName = (name: string) => (TEXT_EXTENSIONS as readonly string[]).includes(extensionOf(name));
export const isParseFileName = (name: string): boolean => (PARSE_EXTENSIONS as readonly string[]).includes(extensionOf(name));
