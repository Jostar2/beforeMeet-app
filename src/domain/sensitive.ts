// 민감 파일 이름 및 본문 민감정보 스캐너. 서버(작업물·붙여넣기 검사)와 화면(폴더·ZIP 자동 제외)이 같이 쓴다. 순수.

// 이름의 경로 조각 하나라도 맞으면 거부한다. 대소문자 무시.
export const SENSITIVE_NAME_PATTERNS: RegExp[] = [
  /^\.env/i, // .env*
  /\.pem$/i, // *.pem
  /^id_rsa/i, // id_rsa*
  /\.key$/i, // *.key
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /\.tfvars$/i, // *.tfvars
  /^secrets/i, // secrets*
  /^credentials/i, // credentials*
];

/** 민감 파일 이름인지. "config/.env.local"처럼 경로가 붙어 와도 조각마다 본다. */
export function isSensitiveName(name: string): boolean {
  return name
    .split(/[\\/]/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
    .some((segment) => SENSITIVE_NAME_PATTERNS.some((pattern) => pattern.test(segment)));
}

export const SENSITIVE_CONTENT_RULES: readonly { pattern: RegExp; message: string }[] = [
  {
    pattern: /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/,
    message: "개인키(PRIVATE KEY) 블록이 포함되어 있어 올릴 수 없습니다. 민감정보를 지운 뒤 다시 시도하세요.",
  },
  {
    pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/,
    message: "Anthropic API 비밀키(sk-ant-...)가 포함되어 있어 올릴 수 없습니다. 키를 지운 뒤 다시 시도하세요.",
  },
  {
    pattern: /\bsk-(?:proj-|live-|test-|svcacct-)?[A-Za-z0-9_-]{20,}\b/,
    message: "API 비밀키(sk-...) 패턴이 포함되어 있어 올릴 수 없습니다. 키를 지운 뒤 다시 시도하세요.",
  },
  {
    pattern: /(?<![0-9A-Za-z-])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-[1-8]\d{6}(?![0-9A-Za-z-])/,
    message: "주민등록번호 패턴이 포함되어 있어 올릴 수 없습니다. 개인식별정보를 마스킹한 뒤 다시 시도하세요.",
  },
];

/** 본문 안에 주민등록번호, API 비밀키, 개인키 블록이 있으면 차단 사유를 돌려준다. 안전하면 null. */
export function scanSensitiveContent(content: string): string | null {
  for (const rule of SENSITIVE_CONTENT_RULES) {
    if (rule.pattern.test(content)) return rule.message;
  }
  return null;
}
