// submit_stance 입력 검증 및 get_brief 포맷팅(src/payload.ts). 파일 시스템을 읽지 않는 순수 함수만 검사한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStancePayload,
  baseName,
  formatBriefMarkdown,
  guessKind,
  isSensitiveName,
  MAX_BYTES,
  MAX_FILES,
  MAX_PAYLOAD_BYTES,
  resolveStanceRequestBody,
  scanSensitiveContent,
} from '../src/payload.ts';

test('buildStancePayload: 파일마다 artifact 하나. 이름은 마지막 조각만, kind는 확장자로 짐작', () => {
  const p = buildStancePayload({
    artifacts: [
      { name: '/Users/me/work/design-docs/api-proposal.md', content: '# 제안\nA안' },
      { name: 'examples.rs', content: 'fn main() {}' },
    ],
    message: '설계안',
  });
  assert.deepEqual(p.artifacts.map((a) => [a.name, a.kind]), [['api-proposal.md', 'doc'], ['examples.rs', 'code']]);
  assert.equal(p.message, '설계안');
});

test('buildStancePayload: 비텍스트·빈 내용·1 MiB 초과·중복 이름을 거부한다', () => {
  assert.throws(() => buildStancePayload({ artifacts: [{ name: '보고서.pdf', content: '%PDF-1.7' }] }), /텍스트 파일이 아닙니다/);
  assert.throws(() => buildStancePayload({ artifacts: [{ name: 'shot.png', content: 'x' }] }), /텍스트 파일이 아닙니다/);
  assert.throws(() => buildStancePayload({ artifacts: [{ name: 'a.md', content: '   \n' }] }), /내용이 비어/);
  assert.throws(() => buildStancePayload({ artifacts: [{ name: 'big.txt', content: 'a'.repeat(MAX_BYTES + 1) }] }), /1 MiB/);
  assert.throws(
    () => buildStancePayload({ artifacts: [{ name: 'a.md', content: 'x' }, { name: 'dir/a.md', content: 'y' }] }),
    /두 번 들어/,
  );
});

test('buildStancePayload: 빈 목록·개수 상한·이름 없는 항목을 거부한다', () => {
  assert.throws(() => buildStancePayload({ artifacts: [] }), /비어 있습니다/);
  const many = Array.from({ length: MAX_FILES + 1 }, (_, i) => ({ name: `f${i}.md`, content: 'x' }));
  assert.throws(() => buildStancePayload({ artifacts: many }), /20개까지만/);
  assert.throws(() => buildStancePayload({ artifacts: [{ name: '  ', content: 'x' }] }), /name이 없습니다/);
});

test('buildStancePayload: 넘긴 kind를 그대로 쓰고, 목록에 없는 kind는 거부한다', () => {
  const p = buildStancePayload({ artifacts: [{ name: 'notes.txt', content: 'x', kind: 'design-note' }] });
  assert.equal(p.artifacts[0].kind, 'design-note');
  assert.throws(
    () => buildStancePayload({ artifacts: [{ name: 'notes.txt', content: 'x', kind: 'binary' as never }] }),
    /kind가 올바르지 않습니다/,
  );
});

test('buildStancePayload: 민감 파일명과 본문 민감정보(주민등록번호·API 키·개인키)를 거부한다', () => {
  assert.equal(isSensitiveName('config/.env.production'), true);
  assert.equal(isSensitiveName('secrets.json'), true);
  assert.throws(() => buildStancePayload({ artifacts: [{ name: 'config/.env.local', content: 'A=1' }] }), /비밀 정보/);
  assert.throws(() => buildStancePayload({ artifacts: [{ name: 'secrets.json', content: '{"a":1}' }] }), /비밀 정보/);
  assert.throws(
    () => buildStancePayload({ artifacts: [{ name: 'memo.md', content: '주민번호 900101-1234567 테스트' }] }),
    /주민등록번호/,
  );
  assert.throws(
    () => buildStancePayload({ artifacts: [{ name: 'memo.md', content: `KEY=sk-ant-${'a'.repeat(24)}` }] }),
    /sk-ant-/,
  );
  assert.throws(
    () => buildStancePayload({ artifacts: [{ name: 'memo.md', content: '-----BEGIN RSA PRIVATE KEY-----\nMIIE...' }] }),
    /PRIVATE KEY/,
  );
  assert.equal(scanSensitiveContent('일반 회의 메모 2026-11-18 010-1234-5678'), null);
});

test('buildStancePayload: 파일 없이도 안건별 responses만으로 입장을 구성할 수 있다', () => {
  const p = buildStancePayload({
    responses: [{ agendaId: 'agd_1', thought: '결제 안정화가 먼저입니다', blocker: 'PG사 일정 확인' }],
  });
  assert.deepEqual(p.artifacts, []);
  assert.deepEqual(p.responses, [{ agendaId: 'agd_1', thought: '결제 안정화가 먼저입니다', blocker: 'PG사 일정 확인' }]);
});

test('formatBriefMarkdown: 현행 published.content.sections 구조를 정확히 렌더링한다', () => {
  const md = formatBriefMarkdown(
    {
      published: {
        version: 2,
        publishedAt: '2026-11-18T00:00:00.000Z',
        organizerNote: '사전 검토 부탁드립니다.',
        content: {
          metrics: { participants: 3, submitted: 3, openConcerns: 1 },
          sections: {
            goal: [],
            owner: [],
            decide: [{ title: '다국어를 포함하는가?', body: '일정 대 범위 우선순위 차이', categories: ['priority'] }],
            inform: [{ title: '응답 한도 공유', body: '나(백엔드) → 가(PM): 200ms', categories: ['constraint'] }],
            aligned: [{ title: '알림 채널', body: '슬랙 통일', categories: ['term'] }],
            pending: [],
            precedents: [{ title: 'BM-0001', body: '매주 수요일 배포' }],
          },
        },
      },
    },
    'http://127.0.0.1:3010/p/tok',
  );
  assert.match(md, /# Meeting Brief \(v2\)/);
  assert.match(md, /사전 검토 부탁드립니다/);
  assert.match(md, /다국어를 포함하는가\? \[priority\]/);
  assert.match(md, /응답 한도 공유/);
  assert.match(md, /BM-0001/);
});

test('guessKind: 파일 이름에 chat·claude·gpt가 있어도 ai-chat으로 짐작하지 않는다', () => {
  assert.equal(guessKind('claude-session.md'), 'doc');
  assert.equal(guessKind('gpt-chat.json'), 'config');
  assert.equal(guessKind('chat.log'), 'doc');
  assert.equal(guessKind('Dockerfile'), 'config');
  assert.equal(guessKind('unknown.bin'), 'other');
});

test('baseName: 윈도·유닉스 경로 모두 마지막 조각만 남긴다', () => {
  assert.equal(baseName('C:\\work\\a.md'), 'a.md');
  assert.equal(baseName('/tmp/x/y.md'), 'y.md');
  assert.equal(baseName('plain.md'), 'plain.md');
});

test('buildStancePayload: 개별 파일이 1 MiB 이하라도 직렬화 총합이 4 MiB를 넘으면 거부한다', () => {
  assert.equal(MAX_PAYLOAD_BYTES, 4 * 1024 * 1024);
  const chunk = 'a'.repeat(900 * 1024);
  const fiveFiles = Array.from({ length: 5 }, (_, i) => ({ name: `part-${i}.txt`, content: chunk }));
  assert.throws(() => buildStancePayload({ artifacts: fiveFiles }), /4 MiB/);
});

test('resolveStanceRequestBody: 사람이 쓰지 않은 고정 목적 문구를 넣지 않고 goal·message가 있을 때만 goal로 전달한다', () => {
  const withoutGoal = buildStancePayload({
    artifacts: [{ name: 'notes.md', content: '검토 메모' }],
  });
  const reqWithoutGoal = resolveStanceRequestBody(withoutGoal);
  assert.equal(reqWithoutGoal.goal, undefined);

  const withMessage = buildStancePayload({
    artifacts: [{ name: 'notes.md', content: '검토 메모' }],
    message: '  결제 장애 재시도 기준 합의  ',
  });
  assert.equal(resolveStanceRequestBody(withMessage).goal, '결제 장애 재시도 기준 합의');

  const withExplicitGoal = buildStancePayload({
    artifacts: [{ name: 'notes.md', content: '검토 메모' }],
    message: '보조 메모',
    goal: '명시한 목적',
  });
  assert.equal(resolveStanceRequestBody(withExplicitGoal).goal, '명시한 목적');

  const withResponses = buildStancePayload({
    responses: [{ agendaId: 'agd_1', thought: 'A안 찬성' }],
    message: '응답 요약',
  });
  assert.equal(resolveStanceRequestBody(withResponses).goal, undefined);
});
