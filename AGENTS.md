# beforeMeet 개발 규칙

브랜치 `redesign/pre-meeting`에서 회의 전 역할 간 사전 조율 서비스로 다시 만든다. 이전 제품은 `main@faa2b5d`에 있다. 형제 폴더 `../repo`, `../beforemeet-release-20260909`는 보존용이며 고치거나 배포하지 않는다.

## 먼저 읽기
1. `docs/spec/product.md` — 문제, 흐름, 원칙, v0 범위
2. `docs/spec/domain.md` — 엔티티, 상태 전이, 권한, 불변 조건
3. `docs/spec/architecture.md` — 코드 배치, API, 토큰, 제한
4. `docs/spec/ai.md` — 게이트웨이 호출 방식, 단계, 근거 검증, 평가
5. `docs/spec/screens.md` — 화면(무엇을 보이는가)
6. `docs/spec/ui-rules.md` — 화면 규칙(어떻게 보이는가, `npm run ui:audit` 기준)
7. `docs/spec/harness.md` — 검증 단계와 완료 기준

## 지켜야 할 것
- AI 호출은 모두의 AI 실험실 게이트웨이(`https://gateway.aitestbed.kr`)로만 한다. 다른 provider, 개인 구독, 새 유료 자원을 붙이지 않는다. 키는 `LAB_API_KEY` 또는 macOS 키체인 `aitestbed-team-key`에서 서버가 읽고, 출력·저장·로그에 남기지 않는다.
- AI는 합의를 만들지 않는다. AI 결과는 `pending`/`candidate`/`draft`까지만. 확정 전이는 사람 명령에만 둔다.
- 작업물 원문, 입장 후보, 근거 인용은 소유자만 본다. 서버의 `view.ts`가 거른다. UI에서 숨기는 것으로 대신하지 않는다.
- 승인·확인은 대상 revision에 묶는다. 판례는 고치지 않고 대체한다.
- 실제 흐름에 가짜 결과를 넣지 않는다. 고정 AI 응답은 테스트 모드에서만, 화면 띠와 함께.
- 로고 SVG와 윤곽선 워드마크는 그대로 쓴다. 폰트로 대체하지 않는다(`docs/BRAND.md`).
- 이 Next.js는 16이다. 코드를 쓰기 전에 `node_modules/next/dist/docs/`의 해당 가이드를 읽는다. route handler는 `runtime = "nodejs"`, `dynamic = "force-dynamic"`.
- `src/ui/`는 `src/server/`, `src/ai/`를 import하지 않는다.

## git
- 미추적 `docs/submissions/`, `.private-submissions/`에는 개인 지원 자료가 있다. `git add -A`, `git add .`, `git add docs`를 쓰지 않는다. 경로를 지정해서 add한다.
- GitHub owner는 `Jostar2`. 원격에 쓰기 전에 `gh api user --jq .login`을 확인한다. push와 PR은 사용자가 요청할 때만.

## 완료 기준
`docs/spec/harness.md`의 완료 기준을 따른다. 최소 `npm run check`, 화면·route를 바꿨으면 `npm run verify`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
