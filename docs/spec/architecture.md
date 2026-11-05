# 구조와 API

## 실행
- `npm run dev`, `npm run start`: `BM_ADMIN=1`, `-H 127.0.0.1 --port 3010`. 이 컴퓨터에서만 열리고, 들어오는 요청은 모두 관리자다.
- `npm run start:lan`: 같은 네트워크의 팀원이 링크로 들어올 때. `BM_LAN=1`, `BM_ADMIN=0`, `0.0.0.0` 바인딩. 관리자는 `x-admin-token` 헤더로만 된다. 시작 뒤 첫 요청 때 서버 콘솔에 `관리자 토큰 파일: <경로>`를 한 번 남긴다(토큰 값은 출력하지 않는다).
- 데이터: `.data/`(gitignore) 아래 `beforemeet.sqlite`, `secret`(링크 서명 키, 권한 600), `admin-token`(관리자 토큰, runtime 시작 때 없으면 randomBytes로 만든다, 권한 600).

## 관리자
- 관리자 = 서버를 `BM_ADMIN=1`로 띄움(`adminVia: "local"`) 또는 요청 헤더 `x-admin-token`이 `admin-token` 파일 값과 같음(timingSafeEqual, `adminVia: "token"`). Host 헤더는 보지 않는다(요청자가 바꿀 수 있다).
- 관리자만: 회의 만들기(`POST /api/meetings`), 설정 저장(`PUT /api/settings`), 연결 시험(`POST /api/settings/test`). 셋 다 Origin이 있으면 Host와 같아야 한다.
- `GET /api/settings`는 그 요청 기준 `admin`, `adminVia`, `lan`을 돌려준다.

## 코드 배치
```
src/domain/      순수 로직. DB·네트워크·Next를 모른다.
  types.ts       엔티티, Ref, 상태 유니온, Command 유니온, MeetingView
  ids.ts errors.ts
  permissions.ts 행위자 × 명령 허용 판정 (순수)
  brief.ts       compileBrief (순수, 결정적)
  readiness.ts   준비도 계산 (순수)
  precedent.ts   판례 스냅샷 만들기, Markdown 내보내기 (순수)
src/server/      서버 전용. UI에서 import 금지(eslint로 막음).
  db.ts          node:sqlite 열기, 스키마 마이그레이션, 트랜잭션
  auth.ts        링크 토큰 발급·검증(HMAC), 행위자 해석
  commands/      명령별 처리기. dispatch.ts가 진입점
  view.ts        getMeetingView(ctx, actor): 행위자 기준으로 거른 뷰
  runtime.ts     프로세스 싱글턴 Ctx. 시작할 때 끝나지 못한 AI 실행을 failed로 닫고, 링크 서명 키·관리자 토큰을 읽거나 만든다
  casebook.ts    판례 목록·상세, 열람 범위(casebookScope)
  settings.ts    단계별 모델 설정, 실행 모드(BM_ADMIN·BM_LAN), 테스트 모드
  http.ts        route 공용: 응답·오류, 본문 읽기, 행위자 해석, 관리자 판정(adminAccess)
  limits.ts      작업물 크기·형식·민감 경로 검사, AI 호출 한도
src/ai/          서버 전용.
  transport.ts   AiTransport 인터페이스, LabGatewayTransport, FixtureTransport
  models.ts      모델 계열 판정, 단계 기본값
  schemas.ts     단계별 zod 스키마 → JSON Schema
  prompts/       단계별 프롬프트 + 버전 상수
  stages/        extract.ts cases.ts compare.ts decision-draft.ts: 입력 조립 → 호출 → 검증 → 저장할 행 반환
  jobs.ts        AiRun 큐(프로세스 안), 상태 기록, 입력 해시 비교
src/app/         Next App Router 페이지와 route handler
src/ui/          클라이언트 컴포넌트. 서버 모듈 import 금지. API는 fetch로만.
tests/           node:test 단위·통합 (tsx --test)
e2e/             Playwright
evals/           합성 시나리오, 평가 실행기
```

## API (모두 `runtime = "nodejs"`, `dynamic = "force-dynamic"`, `Cache-Control: no-store`)
| 메서드·경로 | 인증 | 내용 |
|---|---|---|
| `POST /api/meetings` | 관리자 | 회의 생성(프로세스 기준 시간당 30개). 본문: 회의·참석자·안건. 응답: meetingId, 참석자별 링크 토큰 |
| `GET /api/view` | `Authorization: Bearer <token>` | 행위자 기준 `MeetingView` |
| `POST /api/command` | Bearer | 본문 `Command`(zod 검증). 응답 `{ok:true, result, view}` 또는 `{ok:false, error:{code, message}}` |
| `GET /api/casebook` | Bearer(아무 회의든 유효 링크) | 판례 목록(쿼리 status: active/superseded/all, category, q). 역할 필터는 화면에서. 범위는 domain.md "판례집 열람 범위" |
| `GET /api/casebook/[code]` | Bearer | 판례 상세. `?format=md`면 Markdown. 범위 밖이면 `not_found` |
| `GET /api/settings` | 없음 | 단계별 설정, 키 존재 여부, 이 요청의 관리자 여부(`admin`, `adminVia`), `lan`, 테스트 모드 |
| `PUT /api/settings` | 관리자 | 단계별 모델·강도 저장 |
| `POST /api/settings/test` | 관리자 | 게이트웨이 연결 시험, 모델 목록 |

오류 코드: `unauthorized`(401), `forbidden`(403), `not_found`(404), `conflict`(409, revision 불일치), `invalid`(422, 검증·불변 조건 위반), `rate_limited`(429), `ai_failed`(502), `internal`(500). 메시지는 한국어 사용자 문장.

AI 명령(`run-extraction`, `generate-cases`, `run-comparison`, `draft-decision`)은 AiRun을 만들고 바로 `result: {runId}`로 응답한다. 클라이언트는 뷰의 `runs`에 실행 중인 것이 있으면 1.5초마다 `GET /api/view`를 다시 부른다.

## 링크 토큰
- 형식 `<participantId>.<mac>`, mac = base64url(HMAC-SHA256(secret, `${participantId}:${tokenVersion}`)). DB에는 토큰을 저장하지 않는다. 비교는 timingSafeEqual.
- 링크는 발급 응답에서만 나간다: 회의 생성 응답의 `participants[].token`, `add-participant`·`rotate-link`·`rotate-own-link` 결과의 `token`. 뷰(`MeetingView`)에는 누구의 링크도 넣지 않는다.
- 재발급 = tokenVersion+1, 옛 링크는 바로 무효. `rotate-link`는 여는 사람이 남의 링크를 재발급(공유 이벤트 `participant.link-rotated`), `rotate-own-link`는 본인이 자기 링크를 새로 받음(공유 이벤트 `participant.link-claimed`). 두 이벤트 모두 링크 값은 넣지 않는다.
- 링크는 URL 경로(`/p/<token>`)에 있고, 클라이언트는 API 호출 때 Authorization 헤더로 보낸다. 서버 로그에 쿼리·헤더를 남기지 않는다.

## 명령 처리 규칙
1. zod로 본문 검증 → 2. 토큰으로 행위자 해석 → 3. `permissions.ts` 판정 → 4. 트랜잭션 안에서 대상 로드, revision 비교, 불변 조건 검사, 쓰기, 이벤트 추가 → 5. 커밋 뒤 AI 작업이면 큐에 넣기 → 6. 새 뷰 반환.
- 모든 사람 확정 이벤트(포함, 제출, 확인, 수락, 게시, 해결, 기각, 승인, 반영)는 Event 행을 남긴다.
- AI 작업 결과 저장은 별도 트랜잭션. 실행 시작 때 계산한 입력 해시와 저장 직전 해시가 다르면 결과는 저장하되 AiRun에 `staleInput=true`, 화면에 "실행 중 입력이 바뀌었습니다" 표시.

## 제한
- 작업물: 텍스트만(UTF-8, NUL 바이트 거부), 파일당 1 MiB, 참석자당 합계 5 MiB, 파일 200개. 확장자는 `src/domain/file.ts`의 목록만 받는다. 검사는 `checkArtifact`(`src/server/limits.ts`) 안에 있으므로 `/api/command`와 `/api/participant/stance` 두 경로를 동시에 막는다(화면 검사는 편의일 뿐이다). `.env*`, `*.pem`, `id_rsa*`, `*.key`, `.npmrc`, `.netrc`, `*.tfvars`, `secrets*` 이름은 거부(옛 `import.ts` 규칙 확장). 이름 필터는 내용 속 비밀을 보장하지 않으므로 업로드 화면에 그렇게 적는다.
- 작업물 원문 보관: 제출(`submit-stance`)하면 서버가 그 참석자의 작업물 `content`를 빈 값으로 지우고 `purgedAt`을 남긴다. DB는 `PRAGMA secure_delete = ON`으로 열리고 파기 트랜잭션 커밋 뒤 `VACUUM`을 실행해 SQLite 파일의 free page에서도 원문 바이트를 지운다. 단, 백업·스냅샷·파일시스템 저널에는 남을 수 있다. 이름·sha256·줄 수와 후보의 `evidence.quote`(최대 20줄·2000자)만 남는다. 제출 뒤에는 작업물을 올릴 수 없고(add-artifact 거부), 지운 작업물로 다시 뽑을 수 없다(run-extraction 거부). 추출 실행이 queued/running이면 제출을 거부한다.
- MCP(`submit_stance`): 파일 시스템을 읽지 않는다. 호스트가 읽어 넘긴 `{name, content}`만 받고, 검사는 `mcp-server/src/payload.ts`(텍스트 확장자·파일당 1 MiB·20개)가 한다. 경로를 받지 않으므로 작업 폴더 밖 접근·심볼릭 링크 문제가 서버 쪽에 생기지 않는다.
- AI 입력: 단계별 최대 입력 글자 수(extract 120k자). 넘으면 조용히 자르지 않고 `invalid`로 거부하며 어떤 작업물을 빼야 하는지 알린다.
- AI 호출 한도: 참석자당 최근 1시간 30회, 회의당 최근 1시간 120회, 서버 전체 최근 1시간 400회, 회의당 동시 4개. 넘으면 `rate_limited`. 같은 회의·단계·대상(extract는 행위자)의 실행이 queued/running이면 `invalid`.
