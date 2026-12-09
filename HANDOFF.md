# 핸드오프 (2026-11-18 통합본)

이 문서는 2026-11-18에 `redesign/pre-meeting`과 `main`(`fix/code-review-2026-11-05` 포함)을 단일 코드베이스로 무손실 통합하고, Claude 구독 CLI 전송 계층 전환·보안 강화·컨테이너 패키징을 마친 현행 정본 상태를 기록한다.

## 현재 상태 요약

| 항목 | 값 | 확인 방법 |
|---|---|---|
| 정본 브랜치 | `main` (`redesign/pre-meeting`과 동기화) | `git log -1 --oneline main` |
| 안전 백업 태그 | `backup/pre-unify-20261118` (`c3fcec9`) | `git tag -l 'backup/*'` |
| DB 스키마 | `SCHEMA_VERSION = 10` (`node:sqlite`, WAL + `secure_delete = ON`, 권한 `0600`) | `src/server/db.ts` |
| AI 전송 계층 | 기본: 공식 Claude Code 구독 CLI (`ClaudeCliTransport`, `claude -p --safe-mode`)<br>배포 선택: `AnthropicApiTransport` (`BM_AI_PROVIDER=anthropic`), `OpenAiApiTransport` (`BM_AI_PROVIDER=openai`)<br>체험 전용: `DemoReplayTransport` / 테스트 전용: `FixtureTransport` | `src/ai/transport.ts`, `src/ai/demo-replay.ts` |
| 선택 가능 모델 | `claude-sonnet-5-5` (가중치 1.0x), `claude-opus-5-5` (가중치 2.0x) | `src/ai/models.ts`, `src/domain/plan.ts` |
| 단위·통합·MCP 테스트 | 725+건 통과 (앱 716+건 + `mcp-server` 9건) | `npm test` |
| 브라우저 E2E·UI 감사 | Playwright E2E 45/45 통과 · UI 규칙 감사 70/70 통과 | `npm run test:e2e`, `npm run ui:audit` |
| 정본 프리플라이트 | 폐기 브랜드·게이트웨이 문자열 0건 + 스키마 v10 + MCP 빌드/테스트 | `npm run check:ssot` |
| 배포 패키징 | `Dockerfile`, `docker-compose.yml`, `scripts/backup-sqlite.mjs` (`/app/.data` 단일 볼륨) | `npm run backup:db` |

## 핵심 아키텍처·보안 반영 사항

1. **스키마 v9 통합 및 원문 완전 파기 (`src/server/db.ts`, `stance.ts`, `response.ts`)**
   - `meetingDraftRuns`(v8)와 `briefViews`·`artifacts.purgedAt`(v9)을 단일 마이그레이션 체인으로 통합했다.
   - 입장 제출(`submit-stance` 및 전 안건 `submit-response`) 시 `artifacts`와 `pastes` 원문을 비우고 커밋 직후 `VACUUM` + `PRAGMA wal_checkpoint(TRUNCATE)`를 실행해 디스크에 원문 바이트가 남지 않는다.

2. **AI 전송 계층 및 혼자 체험 재생 (`src/ai/transport.ts`, `src/ai/demo-replay.ts`, `SettingsScreen.tsx`)**
   - 기본 모드는 로컬에 로그인된 공식 `claude` CLI(`claude -p --output-format json --json-schema ... --no-session-persistence --safe-mode`)로 구조화 출력을 호출하며 외부 API 키 환경변수를 제거한다.
   - 배포 서버용으로 `BM_AI_PROVIDER=anthropic`(`AnthropicApiTransport`, `ANTHROPIC_API_KEY` 격리)과 `BM_AI_PROVIDER=openai`(`OpenAiApiTransport`, `OPENAI_API_KEY` 격리)를 지원하며, 혼자 체험 회의에 한해 `DemoReplayTransport`가 미리 준비한 시나리오를 재생한다. 테스트 모드(`BM_TEST_MODE=1 BM_AI_TRANSPORT=fixture`)는 `FixtureTransport`를 사용한다.
   - 설정 화면(`/settings`)과 `POST /api/settings/test`는 `claude auth status`를 통해 실시간 구독 연결 상태(플랜 티어·이메일·지연 시간)를 점검한다.

3. **정렬-브리프-결정 불변 조건 단일화 및 결정론적 충돌 가드**
   - `briefInputHash`에 `alignments` 투영을 포함(`BRIEF_FORMAT = 3`)하고, 브리프 게시·재정렬·결정 작성 할 일(`computeTodos`) 및 `blockingConcerns`(`decide-aln:<agendaId>`, `inform-aln:<id>`), `draft-decision`, `buildPrecedentSnapshot`이 수락된 `decide` 정렬 항목을 일관되게 수용한다.
   - `src/domain/conflict-guard.ts`가 참석자 간 수치+단위 불일치(예: `25초` vs `60초`, 단위 정규화 지원) 및 긍정/부정 극성 충돌을 감지해 `agreed` 오분류를 `decide`로 승격한다.
   - 판례집(`POST /api/casebook/import`) 및 회의 공유 산출물(`GET /api/meetings/export`, `POST /api/meetings/import`)의 스키마 검증 백업·복원 경로를 제공한다.

4. **보안 강화·스코프 격리·MCP 정상화·AI 기본법 고지**
   - Slack 연동 설정(`webhookUrl`, `botToken`, `signingSecret`)을 `.data/secret` 파생 키(HKDF-SHA256 + AES-256-GCM, `enc:v1:...`)로 암호화 저장하고, `signingSecret` 미설정 시 `/api/slack/interactions` 요청을 즉시 `401`로 차단하며, `select_identity` 계정 가로채기 및 기존 웹 초안 노출을 막았다.
   - 스트리밍 ZIP 해제(`src/ui/workspace/stance/zip.ts`)로 누적 해제 상한을 넘는 ZIP bomb을 즉시 중단하고, `scanSensitiveContent`(`src/domain/sensitive.ts`)로 주민등록번호·API 비밀키·개인키 블록 업로드를 차단한다.
   - 참석자 토큰의 판례집 조회 범위를 본인 회의(제출 완료 후) 및 `precedentLinks` 연결 판례로 격리했으며(관리자는 전체 열람), `/p/[token]` 진입 시 `HttpOnly; SameSite=Lax` 쿠키를 설정한다.
   - `mcp-server`가 민감 파일명·본문 스캐너, 안건별 `responses` 제출, 현행 `published.content.sections` 브리프 포맷과 완전히 호환되며 루트 `npm test`와 CI에서 함께 검증된다.
   - 홈(`/`), 새 회의(`/new`), 작업공간(`/p/[token]`)에 AI 기본법 제31조 고지 문구를 일관되게 표시한다.
