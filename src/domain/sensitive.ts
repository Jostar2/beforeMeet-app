// 민감 파일 이름 판정. 서버(작업물 검사)와 화면(폴더·ZIP 자동 제외)이 같이 쓴다. 순수.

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

