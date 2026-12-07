# 개발 하네스

에이전트와 사람이 같은 기준으로 "다 됐다"를 판정하게 하는 장치다.

## 검증 단계
| 명령 | 내용 | 언제 |
|---|---|---|
| `npm run check` | eslint → `next typegen && tsc --noEmit` → 단위·통합 테스트 | 모든 변경 |
| `npm run build` | 프로덕션 빌드 | 화면·route 변경 |
| `npm run test:e2e` | Playwright(고정 AI 응답 테스트 모드, 임시 DB) | 화면·흐름 변경 |
| `npm run verify` | check → build → e2e | 커밋 전, PR 전 |
| `npm run check:ssot` | 폐기 브랜드·게이트웨이 문자열 검사, 스키마 버전 및 `mcp-server` 빌드·테스트 검증 | 모든 변경 |
| `npm run eval` | 합성 시나리오 평가. 제품 단계는 `--provider claude-cli\|openai\|anthropic`·`--model`로 고른 전송(기본 Claude 구독 CLI), 시뮬레이션 참석자·판정기는 언제나 Claude 구독 CLI(Sonnet) | 프롬프트·모델·AI 단계 변경 뒤, 수동 |

## 완료 기준 (변경 하나마다)
1. 동작을 바꿨으면 `docs/spec/`의 해당 문장을 같은 커밋에서 고친다.
2. 새 명령·상태 전이에는 성공 테스트 1개 이상과 **거부 테스트**(권한 없음, 잘못된 상태, revision 불일치 중 해당하는 것)를 둔다.
3. 공유 데이터가 늘면 `tests/privacy.test.ts`의 누출 검사 대상에 넣는다.
4. 화면을 바꿨으면 e2e에서 그 화면을 거치고 axe 검사(wcag2a, wcag2aa, wcag21aa)를 통과한다. 320px, 1280px 둘 다. `npm run ui:audit`(docs/spec/ui-rules.md 기준)도 통과한다. 공통 부품 변경은 열린 메뉴·일반/위험 대화상자·모달 안 달력·긴 도움말·복구 상태도 320px/1280px와 낮은 화면에서 실제 검토하고 `design-system-quality.spec.ts`의 기준 이미지와 동작 검사를 통과한다.
5. `npm run verify` 통과. 실패를 건너뛰거나 테스트를 지워서 통과시키지 않는다.

## 테스트 층
- **domain 순수 함수** (`tests/brief.test.ts`, `tests/permissions.test.ts`, `tests/readiness.test.ts`): 입력 스냅샷 → 출력.
- **명령 통합** (`tests/commands-*.test.ts`): `:memory:` DB + `dispatch`. 흐름 전체를 한 테스트로 끝까지 도는 `tests/flow.test.ts`가 있어야 한다(등록 → 추출 → 제출 → 사례 → 답 → 공개 → 비교 → 분류 → 게시 → 결정 → 판례 → 대체).
- **개인정보 불변 조건** (`tests/privacy.test.ts`): 흐름의 매 단계에서 모든 참석자의 뷰를 JSON으로 직렬화해 다른 사람의 작업물 내용·후보 문장·근거 인용 문자열이 들어 있지 않은지 문자열 검색으로 확인한다. 제출 전 남의 카드, 공개 전 남의 답도 같은 방식. 뷰의 `demo` 필드가 모든 참석자에게 같고 토큰·비공개 표식이 없는지도 본다(체험 표식이 있는 회의와 없는 회의 둘 다).
- **혼자 체험** (`tests/demo.test.ts`): `:memory:` DB + `dispatch`로 체험 생성 → 방문자 제출 → 사례(재생) → 열기·합성 답 → 방문자 답·공개 → 비교(재생) → 분류 → 게시 → 결정 초안(재생) → 승인 → 판례, route 판(`BM_ADMIN=0`의 `POST /api/demo`), 거부(꺼짐 404, 한도 429와 그 HTTP 판, 보관 한도에서 1시간 지난 가장 오래된 체험 밀어내기와 1시간 미만 보호, 밀어내도 시간당·하루 수가 줄지 않음, 재생 불가 AI 422, 체험 행위자의 자료·붙여넣기·참석자 추가·안건 4종·수동 사례·갈린 지점 명령 422, 판례·회의 가져오기·파일 해석 422(Bearer·쿠키·관리자 토큰 동반)와 거부 뒤 회의·판례 수 불변, 일반 회의의 재생 전송 미선택, 공개 전 합성 답 비노출, 응답의 합성 토큰 없음), 재생 내용(대본 답이 아닌 답은 인용하지 않음, 대본 결정 항목이 없으면 결정 초안 재생 안 함), 정리(회의 범위 24개 테이블 전부에 행을 채운 상태에서 체험 회의만 지우고 남은 id 0·외래키 검사 통과·일반 회의 행 수 불변, 서버 시작 때 정리, 깨진 표식).
- **AI 단계** (`tests/ai-*.test.ts`): 고정 transport로 정상 출력, 스키마 위반(재시도 후 실패), 존재하지 않는 id·줄 범위(버림), 권한 경계(공유 단계 입력에 작업물이 없는지) 확인. `ClaudeCliTransport` 인자·환경변수 격리·ANSI 제거·타임아웃 처리도 단위 테스트로 확인. 실패 분류 문장(다시 시도 / 운영자 조치, 키·주소·제공사 본문 없음)과 OpenAI 전송 재시도(가짜 fetch)는 `tests/ai-failure.test.ts`, 연속 클릭·회의 20곳 동시 실행·서버 동시 실행 상한·체험 재생 제외·실패 기록이 안 된 행의 정리와 20분 뒤 해제는 `tests/ai-limits.test.ts`.
- **e2e** (`e2e/*.spec.ts`): 두 브라우저 컨텍스트 이상(여는 사람 + 참석자)으로 실제 화면을 끝까지 돈다. 고정 AI 응답은 `e2e/fixtures/ai/*.json`.
  - 실행: **빌드가 먼저 돼 있어야 한다**(`npm run build` 뒤 `npm run test:e2e`, `npm run verify`는 이 순서로 돈다). `playwright.config.ts`의 webServer는 `rm -rf .e2e-data && BM_ADMIN=1 BM_TEST_MODE=1 BM_AI_TRANSPORT=fixture BM_DATA_DIR=.e2e-data npx next start -H 127.0.0.1 --port 3020`만 한다. 빌드가 없거나 옛 빌드면 그 빌드로 돈다. `reuseExistingServer`는 끈다(테스트 모드가 아닌 서버를 재사용하지 않게). chromium 하나, 순서대로(`fullyParallel: false`, worker 1).
  - `flow.spec.ts`: 화면만으로 회의 1건 전체. 컨텍스트 4개(여는 사람 PM + 디자인·백엔드·인프라).
  - `a11y.spec.ts`: 회의 단계(created, submitted, revealed, triaged, published, approved)마다 `/`, `/new`, 작업공간 6개 탭(참석자는 분류함 제외), `/casebook`, `/casebook/[code]`, `/settings`를 320px·1280px에서 axe 위반 0, 문서 가로 넘침 0. 회의는 `e2e/helpers.ts`의 `seedMeeting`(scripts/seed-demo.ts와 같은 합성 회의)으로 API에서 만든다.
  - `demo.spec.ts`: 혼자 체험을 화면만으로 끝까지. 홈(키보드 Tab·Enter로 "혼자 체험해 보기") → 체험 띠 → 다음 행동만 따라 5단계 → 판례. 공개 전 합성 참석자의 답이 `page.content()`와 모든 `/api/*` 응답에 없고 공개 뒤 나타남, "합성 예시" 표시, 화면에 "demo-replay"·"[고정 응답]" 없음, 체험에서 422가 나는 조작이 화면에 없음, 홈으로 돌아오면 "이어서 하기"가 주 행동. 상태: 홈 불러오는 중·429·네트워크 실패와 다시 시도, 꺼짐(enabled false)이면 버튼 없음, 입장 카드 0장, 입장 제출·사례 만들기·결정 초안 실패(route 가로채기)와 다시, 분류함·결정의 빈 상태. 관리자 실행 서버에서도 체험 버튼이 보인다. `a11y.spec.ts`는 체험 단계별 화면과 이어서 하기 홈을 320·1280에서 검사한다(`helpers.seedDemo`).
  - `privacy.spec.ts`: 참석자마다 작업물·제출 전 카드·공개 전 답에 고유 표식을 넣고, 다른 참석자 화면의 `page.content()`와 그 화면이 받은 모든 `/api/*` 응답 본문에 표식이 없는지 본다(제출 전·후, 공개 전·후, 판례 뒤). 본인 화면에는 표식이 있는지도 본다.
  - 판례 코드는 서버 전체에서 차례로 붙으므로, 파일마다 코드 번호를 고정하지 않는다(`flow.spec.ts`는 승인 전 판례집 수 + 1 이상을 기대한다. 혼자 체험 회의의 판례는 판례집에 보이지 않지만 번호를 차지한다).
- **평가** (`evals/`): 품질. 테스트가 아니므로 통과/실패 대신 지표를 남긴다.

## 테스트용 AI 응답 규칙
- 고정 응답은 `BM_TEST_MODE=1` + `BM_AI_TRANSPORT=fixture`에서만. 이때 화면에 띠가 보인다. 실제 흐름 코드에 분기로 가짜 결과를 넣지 않는다.
- 고정 응답 파일도 실제 스키마 검증과 근거 검증을 그대로 통과해야 한다.
- 예외는 혼자 체험 회의의 재생(`DemoReplayTransport`) 하나다. 체험 표식이 있는 회의에 한해 미리 만든 결과를 재생하고, 화면에 항상 "합성 예시"로 표시한다(뷰 `demo`). 체험이 아닌 회의에는 재생 결과가 절대 들어가지 않는다. `tests/demo.test.ts`가 체험 생성부터 판례까지의 흐름, 일반 회의에서 재생 전송이 선택되지 않음, 정리가 일반 회의를 지우지 않음을 확인한다.

## 에이전트 작업 규칙
- 작업 전에 `AGENTS.md`, `docs/spec/product.md`, 맡은 영역의 spec을 읽는다. Next 코드를 쓰기 전에 `node_modules/next/dist/docs/`의 해당 가이드를 읽는다.
- 맡은 파일 밖을 고쳐야 하면 고치지 말고 보고한다(병렬 작업 충돌 방지). 공용 계약(`src/domain/types.ts`, `docs/spec/*`)을 바꿔야 하면 보고한다.
- 결과 보고에는 실제로 돌린 명령과 결과(통과 수/실패 수)를 적는다. 돌리지 않은 것은 "돌리지 않음"이라고 적는다.
