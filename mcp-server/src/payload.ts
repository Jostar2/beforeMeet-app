/**
 * submit_stance 입력 검증 및 브리프 포맷팅(순수 함수).
 *
 * 이 모듈은 파일 시스템을 읽지 않는다. 받은 문자열만 검사한다.
 * 원문 보관: 여기서는 아무것도 저장하지 않는다. 서버는 제출 시점에 원문을 지우고
 * 이름·sha256·줄 수와 후보의 evidence.quote만 남긴다(Artifact.purgedAt).
 */

/** 서버 add-artifact 상한과 맞춘 파일당 상한(1 MiB). 넘으면 여기서 먼저 막아 오류를 빨리 보여 준다. */
export const MAX_BYTES = 1_048_576;
/** 한 번에 넘길 수 있는 파일 수. */
export const MAX_FILES = 20;
/** 직렬화된 전체 전송 본문 상한(4 MiB, 서버 readJson 5 MiB 한도 내 안전 여유). */
export const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;

/** 서버(src/domain/file.ts)와 같은 목록. 에이전트가 PDF·이미지를 넘기면 여기서 먼저 걸러 낸다. */
const TEXT_EXTENSIONS = [
  '.md', '.markdown', '.txt', '.text', '.log', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.properties',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.sql', '.css', '.scss', '.html', '.htm', '.csv', '.tsv', '.xml',
  '.sh', '.bash', '.zsh', '.go', '.java', '.kt', '.kts', '.swift', '.rb', '.rs', '.php', '.c', '.h', '.cpp', '.hpp', '.cs',
  '.vue', '.svelte', '.graphql', '.gql', '.proto', '.tf', '.dockerfile', '.gradle', '.r', '.scala', '.dart', '.lua',
];

/** 서버(src/domain/sensitive.ts)와 동일한 민감 파일명 패턴. */
export const SENSITIVE_NAME_PATTERNS: RegExp[] = [
  /^\.env/i,
  /\.pem$/i,
  /^id_rsa/i,
  /\.key$/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /\.tfvars$/i,
  /^secrets/i,
  /^credentials/i,
];

/** 서버(src/domain/sensitive.ts)와 동일한 본문 민감정보 스캐너 규칙. */
export const SENSITIVE_CONTENT_RULES: readonly { pattern: RegExp; message: string }[] = [
  {
    pattern: /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/,
    message: '개인키(PRIVATE KEY) 블록이 포함되어 있어 보낼 수 없습니다.',
  },
  {
    pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/,
    message: 'Anthropic API 비밀키(sk-ant-...)가 포함되어 있어 보낼 수 없습니다.',
  },
  {
    pattern: /\bsk-(?:proj-|live-|test-|svcacct-)?[A-Za-z0-9_-]{20,}\b/,
    message: 'API 비밀키(sk-...) 패턴이 포함되어 있어 보낼 수 없습니다.',
  },
  {
    pattern: /(?<![0-9A-Za-z-])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-[1-8]\d{6}(?![0-9A-Za-z-])/,
    message: '주민등록번호 패턴이 포함되어 있어 보낼 수 없습니다.',
  },
];

export function isSensitiveName(name: string): boolean {
  return name
    .split(/[\\/]/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
    .some((segment) => SENSITIVE_NAME_PATTERNS.some((pattern) => pattern.test(segment)));
}

export function scanSensitiveContent(content: string): string | null {
  for (const rule of SENSITIVE_CONTENT_RULES) {
    if (rule.pattern.test(content)) return rule.message;
  }
  return null;
}

export function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower === 'dockerfile' || lower.endsWith('/dockerfile')) return '.dockerfile';
  const dot = lower.lastIndexOf('.');
  return dot > 0 ? lower.slice(dot) : '';
}

export const isTextFileName = (name: string) => TEXT_EXTENSIONS.includes(extensionOf(name));

const KINDS = ['doc', 'code', 'config', 'design-note', 'ai-chat', 'other'] as const;
export type ArtifactKind = (typeof KINDS)[number];

const CARD_KINDS = ['requirement', 'constraint', 'priority', 'assumption', 'question', 'goal'] as const;
export type CardKind = (typeof CARD_KINDS)[number];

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

export interface ResponseInput {
  agendaId: string;
  thought: string;
  blocker?: string | null;
}

export interface CardInput {
  agendaId: string | null;
  kind: CardKind;
  text: string;
}

export interface StancePayload {
  artifacts: { name: string; kind: ArtifactKind; content: string }[];
  message: string;
  goal?: string;
  cards?: CardInput[];
  responses?: ResponseInput[];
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
export function buildStancePayload(input: {
  artifacts?: ArtifactInput[];
  message?: string;
  goal?: string;
  cards?: CardInput[];
  responses?: ResponseInput[];
}): StancePayload {
  const artifacts = input.artifacts ?? [];
  const hasResponses = Array.isArray(input.responses) && input.responses.length > 0;
  const hasCards = Array.isArray(input.cards) && input.cards.length > 0;

  if (!Array.isArray(artifacts) || (artifacts.length === 0 && !hasResponses && !hasCards)) {
    throw new Error('artifacts가 비어 있습니다. 호스트의 파일 읽기 도구로 파일을 읽어 name·content로 넘기거나 responses를 함께 넘기세요.');
  }
  if (artifacts.length > MAX_FILES) {
    throw new Error(`한 번에 ${MAX_FILES}개까지만 보낼 수 있습니다(받은 ${artifacts.length}개). 나눠서 보내세요.`);
  }

  const seen = new Set<string>();
  const out = artifacts.map((art, i) => {
    const rawName = String(art?.name ?? '');
    const name = baseName(rawName);
    if (!name) throw new Error(`${i + 1}번째 항목에 name이 없습니다. 파일 이름을 넘기세요.`);
    if (isSensitiveName(rawName) || isSensitiveName(name)) {
      throw new Error(`"${name}": 비밀 정보가 담길 수 있는 파일 이름(.env, *.pem, id_rsa, *.key, secrets, credentials 등)은 보낼 수 없습니다.`);
    }
    if (!isTextFileName(name)) {
      throw new Error(`"${name}": 텍스트 파일이 아닙니다. .md .txt .json .ts 같은 텍스트 파일만 보낼 수 있습니다(PDF·이미지·압축 파일 불가).`);
    }
    const content = String(art?.content ?? '');
    if (content.trim() === '') throw new Error(`"${name}": 내용이 비어 있습니다.`);
    if (Buffer.byteLength(content, 'utf8') > MAX_BYTES) {
      throw new Error(`"${name}": 1 MiB를 넘습니다. 나눠서 보내세요.`);
    }
    const sensitive = scanSensitiveContent(content);
    if (sensitive) {
      throw new Error(`"${name}": ${sensitive}`);
    }
    if (seen.has(name)) throw new Error(`"${name}"이 두 번 들어 있습니다. 파일 이름을 구분해 주세요.`);
    seen.add(name);
    const kind = art?.kind ?? guessKind(name);
    if (!KINDS.includes(kind)) throw new Error(`${i + 1}번째 항목의 kind가 올바르지 않습니다: ${String(kind)}`);
    return { name, kind, content };
  });

  const payload: StancePayload = { artifacts: out, message: input.message ?? '' };

  if (input.goal !== undefined) {
    const g = String(input.goal).trim();
    if (!g) throw new Error('goal이 비어 있습니다.');
    const sensitive = scanSensitiveContent(g);
    if (sensitive) throw new Error(`goal: ${sensitive}`);
    payload.goal = g;
  }

  if (hasCards) {
    payload.cards = input.cards!.map((c, i) => {
      if (!CARD_KINDS.includes(c.kind)) throw new Error(`${i + 1}번째 카드의 kind가 올바르지 않습니다: ${String(c.kind)}`);
      const text = String(c.text ?? '').trim();
      if (!text) throw new Error(`${i + 1}번째 카드의 text가 비어 있습니다.`);
      const sensitive = scanSensitiveContent(text);
      if (sensitive) throw new Error(`${i + 1}번째 카드: ${sensitive}`);
      return { agendaId: c.agendaId ?? null, kind: c.kind, text };
    });
  }

  if (hasResponses) {
    payload.responses = input.responses!.map((r, i) => {
      const agendaId = String(r.agendaId ?? '').trim();
      const thought = String(r.thought ?? '').trim();
      const blocker = r.blocker ? String(r.blocker).trim() : null;
      if (!agendaId) throw new Error(`${i + 1}번째 답변에 agendaId가 없습니다.`);
      if (!thought) throw new Error(`${i + 1}번째 답변에 thought가 비어 있습니다.`);
      const sensitive = scanSensitiveContent(thought) ?? (blocker ? scanSensitiveContent(blocker) : null);
      if (sensitive) throw new Error(`${i + 1}번째 답변: ${sensitive}`);
      return { agendaId, thought, ...(blocker ? { blocker } : { blocker: null }) };
    });
  }

  const payloadBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  if (payloadBytes > MAX_PAYLOAD_BYTES) {
    throw new Error(`전송 본문 전체 크기가 4 MiB를 넘습니다(${(payloadBytes / (1024 * 1024)).toFixed(1)} MiB). 파일을 나눠서 보내세요.`);
  }

  return payload;
}

/**
 * 서버 전송 본문 정리. 사람이 쓰지 않은 고정 목적 문구는 임의로 주입하지 않으며,
 * responses·goal 없이 message만 명시된 경우에만 message를 goal로 넘긴다.
 */
export function resolveStanceRequestBody(payload: StancePayload): StancePayload {
  const trimmedMessage = payload.message.trim();
  const body = !payload.responses && !payload.goal && trimmedMessage
    ? { ...payload, goal: trimmedMessage }
    : payload;
  const totalBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
  if (totalBytes > MAX_PAYLOAD_BYTES) {
    throw new Error(`전송 본문 전체 크기가 4 MiB를 넘습니다(${(totalBytes / (1024 * 1024)).toFixed(1)} MiB). 파일을 나눠서 보내세요.`);
  }
  return body;
}

export interface PublishedBriefShape {
  published?: {
    version?: number;
    publishedAt?: string;
    organizerNote?: string | null;
    content?: {
      sections?: Record<string, Array<{ title?: string; body?: string; categories?: string[] }>>;
      metrics?: { participants?: number; submitted?: number; openConcerns?: number };
    };
  } | null;
}

const SECTION_LABELS: ReadonlyArray<[string, string]> = [
  ['goal', '목적 정렬 (Goal)'],
  ['owner', '결정권자 확인 (Owner)'],
  ['decide', '회의에서 정할 것 (Decide)'],
  ['inform', '정보 공유로 풀리는 것 (Inform)'],
  ['aligned', '이미 맞는 것 (Aligned)'],
  ['pending', '아직 남은 것 (Pending)'],
  ['precedents', '관련 결정 노트 (Precedents)'],
];

/** /api/participant/brief 응답의 brief.published.content.sections 구조를 Markdown으로 변환한다. */
export function formatBriefMarkdown(brief: PublishedBriefShape | null | undefined, fullViewUrl: string): string {
  const pub = brief?.published;
  if (!pub?.content?.sections) {
    return `# Meeting Brief\n\nNo published brief content available.\n\nFull view: ${fullViewUrl}`;
  }

  const lines: string[] = [`# Meeting Brief (v${pub.version ?? 1})`];
  if (pub.publishedAt) lines.push(`Published at: ${pub.publishedAt}`);
  if (pub.content.metrics) {
    const m = pub.content.metrics;
    lines.push(`Submitted: ${m.submitted ?? 0}/${m.participants ?? 0} participants · Open concerns: ${m.openConcerns ?? 0}`);
  }
  if (pub.organizerNote?.trim()) {
    lines.push('', '## Organizer Note', pub.organizerNote.trim());
  }

  for (const [key, heading] of SECTION_LABELS) {
    const items = pub.content.sections[key];
    if (!Array.isArray(items) || items.length === 0) continue;
    lines.push('', `## ${heading}`);
    items.forEach((item, idx) => {
      const cat = item.categories && item.categories.length > 0 ? ` [${item.categories.join(', ')}]` : '';
      lines.push(`### ${idx + 1}. ${item.title ?? '(제목 없음)'}${cat}`);
      if (item.body) lines.push(item.body);
    });
  }

  lines.push('', `Full view: ${fullViewUrl}`);
  return lines.join('\n');
}
