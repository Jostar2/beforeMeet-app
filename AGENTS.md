# beforeMeet 개발 규칙

회의 전 역할 간 사전 조율 서비스 **beforeMeet**의 정본 저장소다. 형제 폴더 `../repo`, `../beforemeet-release-20260909`는 보존용이며 고치거나 배포하지 않는다.

## 먼저 읽기
1. `docs/spec/product.md` — 문제, 흐름, 원칙, v0 범위
2. `docs/spec/domain.md` — 엔티티, 상태 전이, 권한, 불변 조건
3. `docs/spec/architecture.md` — 코드 배치, API, 토큰, 제한, 컨테이너 배포
4. `docs/spec/ai.md` — Claude 구독 CLI 호출 방식, 단계, 충돌 가드, 근거 검증, 평가
5. `docs/spec/screens.md` — 화면(무엇을 보이는가)
6. `docs/spec/ui-rules.md` — 화면 규칙(어떻게 보이는가, `npm run ui:audit` 기준)
7. `docs/spec/harness.md` — 검증 단계와 완료 기준

## 지켜야 할 것
- AI 호출은 기본으로 로컬에 로그인된 공식 Claude Code 구독 CLI(`src/ai/transport.ts`의 `ClaudeCliTransport`, `claude -p --output-format json --json-schema ... --no-session-persistence --safe-mode`)로 한다. 폐기된 외부 게이트웨이는 쓰지 않는다. 기본 모드(`BM_AI_PROVIDER` 미지정 또는 `claude-cli`)는 상용 API 키(`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`)를 읽지 않으며 CLI 자식 프로세스 환경에서도 제거한다.
  - 키 격리 예외(이 모드 한정): Claude CLI가 없는 배포 서버는 `BM_AI_PROVIDER=anthropic`으로 `AnthropicApiTransport`(공식 `@anthropic-ai/sdk`, Messages API 스트리밍 + `output_config.format` JSON 스키마)를 쓴다. 이 모드에서만 `ANTHROPIC_API_KEY`를 호출 시점에 읽고, `ANTHROPIC_AUTH_TOKEN`·`ANTHROPIC_BASE_URL`·SDK 프로필·연합 인증 변수는 읽지 않는다. `BM_AI_PROVIDER=openai`(`OpenAiApiTransport`)도 같은 방식으로 `OPENAI_API_KEY`만 읽는다. 켜는 절차는 `docs/DEPLOY_LAB_VM.md`.
- AI는 합의를 만들지 않는다. AI 결과는 `pending`/`candidate`/`proposed`/`draft`까지만이며 확정 전이는 사람 명령에만 둔다. 주요 화면에는 AI 기본법 제31조 안내(`생성형 AI가 초안을 작성하며 최종 결정은 사람이 확정합니다`)를 유지한다.
- 작업물 원문, 입장 후보, 근거 인용은 소유자만 본다. 서버의 `view.ts`가 거르며 제출 시 작업물·붙여넣기 원문은 파기(`purgedAt` + `VACUUM`)한다.
- 승인·확인은 대상 revision에 묶는다. 판례는 고치지 않고 대체한다. 참석자 토큰은 본인 회의(제출 후) 및 `precedentLinks` 연결 판례만 열람한다.
- 실제 흐름에 가짜 결과를 넣지 않는다. 고정 AI 응답(`FixtureTransport`)은 테스트 모드에서만, 화면 상단 띠와 함께 사용한다. 예외는 혼자 체험 회의 하나다: 체험 표식이 있는 회의에 한해 미리 만든 결과를 재생(`DemoReplayTransport`)하고 화면에 합성 예시로 표시하며, 체험이 아닌 회의에는 재생 결과가 들어가지 않는다.
- 로고 SVG와 윤곽선 워드마크는 그대로 쓴다. 폰트로 대체하지 않는다(`docs/BRAND.md`).
- 이 Next.js는 16이다. 코드를 쓰기 전에 `node_modules/next/dist/docs/`의 해당 가이드를 읽는다. route handler는 `runtime = "nodejs"`, `dynamic = "force-dynamic"`. 미들웨어 파일명은 `src/proxy.ts`를 쓴다.
- `src/ui/`는 `src/server/`, `src/ai/`, `node:*`를 import하지 않는다.

## git
- 미추적 `docs/submissions/`, `.private-submissions/`에는 개인 지원 자료가 있다. `git add -A`, `git add .`, `git add docs`를 쓰지 않는다. 경로를 지정해서 add한다.
- GitHub owner는 `Jostar2`. 원격에 쓰기 전에 `gh api user --jq .login`을 확인한다. push와 PR은 사용자가 요청할 때만.

## 완료 기준
`docs/spec/harness.md`의 완료 기준을 따른다. 최소 `npm run check && npm run check:ssot`, 화면·route를 바꿨으면 `npm run verify`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
