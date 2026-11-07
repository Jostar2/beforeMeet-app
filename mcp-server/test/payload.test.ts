// submit_stance 입력 검증(src/payload.ts). 파일 시스템을 읽지 않는 순수 함수만 검사한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStancePayload, baseName, guessKind, MAX_BYTES, MAX_FILES } from '../src/payload.ts';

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
