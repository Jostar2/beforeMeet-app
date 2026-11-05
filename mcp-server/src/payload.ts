/**
 * submit_stance 입력 검증. 호스트가 읽어 넘긴 파일 내용을 서버가 받는 형태로 바꾼다.
 *
 * 이 모듈은 파일 시스템을 읽지 않는다. 받은 문자열만 검사한다.
 * 원문 보관: 여기서는 아무것도 저장하지 않는다. 서버는 제출 시점에 원문을 지우고
 * 이름·sha256·줄 수와 후보의 evidence.quote만 남긴다(Artifact.purgedAt).
 */

/** 서버 add-artifact와 같은 상한(파일당 1 MiB). 넘으면 여기서 먼저 막아 오류를 빨리 보여 준다. */
export const MAX_BYTES = 1_048_576;
/** 한 번에 넘길 수 있는 파일 수. 예전 readPath의 maxFiles와 같다. */
export const MAX_FILES = 20;

/** 서버(src/domain/file.ts)와 같은 목록. 에이전트가 PDF·이미지를 넘기면 여기서 먼저 걸러 낸다. */
const TEXT_EXTENSIONS = [
  '.md', '.markdown', '.txt', '.text', '.log', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.properties',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.sql', '.css', '.scss', '.html', '.htm', '.csv', '.tsv', '.xml',
  '.sh', '.bash', '.zsh', '.go', '.java', '.kt', '.kts', '.swift', '.rb', '.rs', '.php', '.c', '.h', '.cpp', '.hpp', '.cs',
  '.vue', '.svelte', '.graphql', '.gql', '.proto', '.tf', '.dockerfile', '.gradle', '.r', '.scala', '.dart', '.lua',
];

export function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower === 'dockerfile' || lower.endsWith('/dockerfile')) return '.dockerfile';
  const dot = lower.lastIndexOf('.');
  return dot > 0 ? lower.slice(dot) : '';
}

export const isTextFileName = (name: string) => TEXT_EXTENSIONS.includes(extensionOf(name));

const KINDS = ['doc', 'code', 'config', 'design-note', 'ai-chat', 'other'] as const;
export type ArtifactKind = (typeof KINDS)[number];

/** 파일 이름으로 종류를 짐작한다. 이름에 chat·claude·gpt가 있어도 ai-chat으로 짐작하지 않는다. */
export function guessKind(name: string): ArtifactKind {
  const ext = extensionOf(name);
  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.sql', '.css', '.scss', '.html', '.htm', '.sh', '.bash', '.zsh',
    '.go', '.java', '.kt', '.kts', '.swift', '.rb', '.rs', '.php', '.c', '.h', '.cpp', '.hpp', '.cs', '.vue', '.svelte',
    '.graphql', '.gql', '.proto', '.r', '.scala', '.dart', '.lua'].includes(ext)) return 'code';
  if (['.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.properties', '.tf', '.dockerfile', '.gradle', '.xml', '.json'].includes(ext)) return 'config';
  if (['.md', '.markdown', '.txt', '.text', '.csv', '.tsv', '.log'].includes(ext)) return 'doc';
  return 'other';
}

export interface ArtifactInput {
  name: string;
  content: string;
  kind?: ArtifactKind;
}

export interface StancePayload {
  artifacts: { name: string; kind: ArtifactKind; content: string }[];
  message: string;
}

/** 파일 하나의 이름만 남긴다. 호스트가 절대 경로를 넘겨도 서버에는 마지막 조각만 간다. */
export function baseName(name: string): string {
  const parts = name.split(/[\\/]/).map((s) => s.trim()).filter((s) => s.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

/**
 * 입력을 검사해 POST 본문을 만든다. 문제가 있으면 Error를 던지고 아무것도 보내지 않는다.
 * 여러 파일을 넘기면 파일마다 artifact 하나로 보낸다(합쳐서 한 덩어리로 만들지 않는다).
 */
export function buildStancePayload(input: { artifacts: ArtifactInput[]; message?: string }): StancePayload {
  const artifacts = input.artifacts ?? [];
  if (!Array.isArray(artifacts) || artifacts.length === 0) {
    throw new Error('artifacts가 비어 있습니다. 호스트의 파일 읽기 도구로 파일을 읽어 name·content로 넘기세요.');
  }
  if (artifacts.length > MAX_FILES) {
    throw new Error(`한 번에 ${MAX_FILES}개까지만 보낼 수 있습니다(받은 ${artifacts.length}개). 나눠서 보내세요.`);
  }

  const seen = new Set<string>();
  const out = artifacts.map((art, i) => {
    const name = baseName(String(art?.name ?? ''));
    if (!name) throw new Error(`${i + 1}번째 항목에 name이 없습니다. 파일 이름을 넘기세요.`);
    if (!isTextFileName(name)) {
      throw new Error(`"${name}": 텍스트 파일이 아닙니다. .md .txt .json .ts 같은 텍스트 파일만 보낼 수 있습니다(PDF·이미지·압축 파일 불가).`);
    }
    const content = String(art?.content ?? '');
    if (content.trim() === '') throw new Error(`"${name}": 내용이 비어 있습니다.`);
    if (Buffer.byteLength(content, 'utf8') > MAX_BYTES) {
      throw new Error(`"${name}": 1 MiB를 넘습니다. 나눠서 보내세요.`);
    }
    if (seen.has(name)) throw new Error(`"${name}"이 두 번 들어 있습니다. 파일 이름을 구분해 주세요.`);
    seen.add(name);
    const kind = art?.kind ?? guessKind(name);
    if (!KINDS.includes(kind)) throw new Error(`${i + 1}번째 항목의 kind가 올바르지 않습니다: ${String(kind)}`);
    return { name, kind, content };
  });

  return { artifacts: out, message: input.message ?? '' };
}
