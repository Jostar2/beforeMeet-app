# 구조와 API

## 실행
- `npm run dev`, `npm run start`: `BM_ADMIN=1`, `-H 127.0.0.1 --port 3010`. 이 컴퓨터에서만 열리고, 들어오는 요청은 모두 관리자다.
- `npm run start:lan`: 같은 네트워크의 팀원이 링크로 들어올 때. `BM_LAN=1`, `BM_ADMIN=0`, `0.0.0.0` 바인딩. 관리자는 `x-admin-token` 헤더로만 된다. 시작 뒤 첫 요청 때 서버 콘솔에 `관리자 토큰 파일: <경로>`를 한 번 남긴다(토큰 값은 출력하지 않는다).
- 데이터: `.data/`(gitignore, 컨테이너에서는 `/app/.data` 볼륨) 아래 `beforemeet.sqlite` (`SCHEMA_VERSION = 11`, WAL + `PRAGMA secure_delete = ON`, 권한 600), `secret`(링크 서명 및 Slack·GitHub 설정 암호화 파생 키, 권한 600), `admin-token`(관리자 토큰, runtime 시작 때 없으면 randomBytes로 만든다, 권한 600).
- 컨테이너 배포: `Dockerfile`(Node 24 slim 멀티스테이지), `docker-compose.yml`(`beforemeet_data:/app/.data`), 온라인 백업 `scripts/backup-sqlite.mjs`(`VACUUM INTO`).
- 백업 파일에는 원문 본문을 두지 않는다: `scripts/backup-sqlite.mjs`는 `VACUUM INTO`로 임시 사본을 만들고, 그 사본에서 `artifacts.content = ''`, `pastes.content = NULL`(`purgedAt`이 비었으면 백업 시각)로 바꾼 뒤 `VACUUM`해 백업 이름으로 옮긴다. 원본 DB는 바꾸지 않는다. VM 일일 백업(`scripts/vm-bootstrap.sh` cron, 14일 보관)과 `scripts/pull-vm-backup.sh` 회수본도 이 스크립트를 쓴다. 이유: 백업 시점에 제출하지 않은 참석자가 나중에 제출하면 원본에서는 원문이 지워지는데, 백업에는 보관 기간 동안 남는다(domain.md "제출과 원문 파기"). 대가: 이 백업으로 복원하면 백업 시점에 제출하지 않은 참석자의 작업물·붙여넣기 원문은 돌아오지 않고 "원문 지움"으로 보인다. 그 참석자는 자료를 다시 올리거나 붙여넣는다(같은 파일은 "원문 지움" 항목을 지운 뒤 올린다). 뽑아 둔 입장 후보, 초안 카드, 저장한 답변 초안은 복원된다. 앱의 회의 JSON 내보내기(`GET /api/meetings/export`)는 처음부터 원문·초안을 넣지 않는다.

## 관리자 및 요청 보안
- 관리자 = 서버를 `BM_ADMIN=1`로 띄움(`adminVia: "local"`) 또는 요청 헤더 `x-admin-token`이 `admin-token` 파일 값과 같음(timingSafeEqual, `adminVia: "token"`). Host 헤더는 신뢰하지 않는다(요청자가 바꿀 수 있다).
- **로컬/LAN DNS Rebinding 방어 및 CSRF 검증**:
  - 로컬 실행(`BM_ADMIN=1`)에서도 `Host` 헤더가 로컬 허용 목록(`127.0.0.1`, `localhost`, `[::1]`)과 일치하는지 검증해 DNS Rebinding을 차단한다.
  - 쿠키 기반 변이 요청(`POST`/`PUT`/`PATCH`/`DELETE`)은 동일 출처(`Origin`/`Sec-Fetch-Site`) 및 `application/json` `Content-Type`(multipart 제외)을 검증해 CSRF를 차단한다.
  - 모든 응답에 보안 헤더(`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`)를 포함한다.
- 관리자만: 회의 만들기(`POST /api/meetings`), 설정 저장(`PUT /api/settings`), 연결 시험(`POST /api/settings/test`), 알림 발송(`POST /api/notify`), Slack 설정(`GET`/`PUT`/`POST /api/slack`). 셋 다 Origin이 있으면 Host와 같아야 한다.
- 예외: 혼자 체험 회의(`POST /api/demo`)는 관리자 검사 없이 만든다. `BM_DEMO=0`이면 끈다(기본 켜짐, `BM_ADMIN`과 무관). 관리자 검사(`requireAdmin`)는 그대로다.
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
  plan.ts        요금제 값(PLANS)·모델 가중치(weightedChars)·처리량 판정·초과 요금 계산 (순수)
  conflict-guard.ts 수치+단위 불일치·극성 충돌 결정론적 승격 가드 (순수)
  backup.ts      회의·판례 JSON 내보내기/가져오기 검증 스키마 (순수)
  sensitive.ts   민감 파일 이름 및 본문 민감정보(주민등록번호·API 키·개인키) 스캐너 (순수)
src/server/      서버 전용. UI에서 import 금지(eslint로 막음).
  db.ts          node:sqlite 열기, 스키마 v11 마이그레이션, secure_delete, 권한 0600, purgeVacuum
  auth.ts        링크 토큰 발급·검증(HMAC), Bearer 우선 + HttpOnly 세션 쿠키 해석
  backup.ts      회의·판례 JSON 백업 내보내기 및 ID 재매핑 복원
  brief-view.ts  게시 브리프 열람 계측(briefViews)
  commands/      명령별 처리기. dispatch.ts가 진입점
  view.ts        getMeetingView(ctx, actor): 행위자 기준으로 거른 뷰
  runtime.ts     프로세스 싱글턴 Ctx. 시작할 때 끝나지 못한 AI 실행을 failed로 닫고, 링크 서명 키·관리자 토큰을 읽거나 만든다
  casebook.ts    판례 목록·상세, 소속 회의·연결 판례 격리(casebookScope)
  settings.ts    단계별 모델 설정, 실행 모드(BM_ADMIN·BM_LAN), 테스트 모드
  slack.ts       Slack 설정 HKDF+AES-256-GCM 암호화 저장 및 서명 검증
  github.ts      GitHub PAT AES-256-GCM 암호화 저장(원문·오류 마스킹), 저장소 폴더·파일 읽기(민감 파일·본문 비밀키 제외), 승인 결정 PR 생성 및 웹 fallback URL 조립
  invite.ts      회의 초대코드(BM-XXXXXX) 생성·정규화, 비공개 격리 미리보기(lookupJoinPreview), 셀프 합류 및 서명 토큰 발급(joinMeetingByCode)
  assistant.ts   작업공간 우측 맥락 패널용 회의 안내 도우미(행위자 뷰 범위 내 읽기 전용 안내, 확정 전이 없음)
  http.ts        route 공용: 응답·오류, 본문 읽기, 행위자 해석, 관리자 판정(adminAccess)
  limits.ts      작업물 크기·형식·민감 경로·민감 본문 검사, AI 호출 한도
  demo/          혼자 체험 회의: marker.ts(settings 표식·뷰·명령 거부), scenario.ts(합성 시나리오·재생 대본), answers.ts(open-case 뒤 합성 답), lifecycle.ts(만들기·한도·정리)
  usage.ts       모델 가중치 반영 처리량 집계(회의별·달력 월별), 화면용 요금제·사용량(PlanView)
  chat-export.ts AI 대화 내보내기 JSON → 대화 텍스트
  frame.ts       첫 그림의 틀(FrameHint: 테스트 모드·체험 띠). 작업공간 페이지(/p/[token])가 경로의 링크로 읽기만 한다(쿠키는 쓰지 않는다)
src/ai/          서버 전용.
  transport.ts   AiTransport 인터페이스, ClaudeCliTransport(claude -p), checkClaudeAuthStatus, FixtureTransport, API 전송(Anthropic·OpenAI)
  failure.ts     실패 분류 → 화면 문장(다시 시도 / 입력 문제 / 운영자 조치), 서버 로그 꼬리표(ai.md "실패 분류와 재시도")
  demo-replay.ts DemoReplayTransport(체험 회의 전용 재생, jobs.ts transportForRun만 고른다)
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
| `POST /api/meeting-draft` | 관리자 | 생성 전 자료 분석. `estimate`로 파일·모델·설정에 묶인 해시와 처리량 확인, `generate`로 제목·목적·질문·배경 초안과 검증한 원문 줄 반환. 회의·참석자를 만들지 않음 |
| `GET /api/view` | `Authorization: Bearer <token>` | 행위자 기준 `MeetingView` |
| `POST /api/command` | Bearer | 본문 `Command`(zod 검증). 응답 `{ok:true, result, view}` 또는 `{ok:false, error:{code, message}}` |
| `GET /api/casebook` | Bearer(아무 회의든 유효 링크) | 판례 목록(쿼리 status: active/superseded/all, category, q). 역할 필터는 화면에서. 범위는 domain.md "판례집 열람 범위" |
| `GET /api/casebook/[code]` | Bearer | 판례 상세. `?format=md`면 Markdown. 범위 밖이면 `not_found` |
| `POST /api/estimate` | Bearer | 본문 AI 명령. 실행하지 않고 처리량 예상 `estimate`(이번 처리량, 회의·월 누적, 실행 뒤 남는 월 처리량, team 초과 요금, 막히면 `blocked{code,message}`) |
| `POST /api/parse` | 관리자 또는 유효 참석자 | 같은 출처의 multipart `file`. DOCX·PDF·AI 대화 JSON → 텍스트. team 요금제만. 파일 상한+64KiB까지 스트림으로 읽고 원본은 저장하지 않는다. 체험 회의의 링크면 본문을 읽기 전에 `invalid` |
| `GET /api/meetings/export` | Bearer(여는 사람) | 공유 산출물만 담은 회의 백업 JSON 내보내기(원문·초안 제외). 체험 회의는 `invalid` |
| `POST /api/meetings/import` | 관리자 | 내보낸 회의 JSON 검증·복원(새 ID 재매핑 및 새 링크 발급). 체험 회의의 링크(Bearer·세션 쿠키)를 함께 보내면 관리자 검사 전에 `invalid` |
| `POST /api/casebook/import` | 관리자 또는 여는 사람 | 내보낸 판례 JSON(`PrecedentDetail`) 검증·복원(여는 사람 호출 시 해당 회의에 자동 연결). 체험 회의의 링크면 본문을 읽기 전에 `invalid` |
| `GET /api/settings` | 없음 | 단계별 설정, Claude 구독 CLI 연결 요약, 이 요청의 관리자 여부(`admin`, `adminVia`), `lan`, 테스트 모드, 요금제·이번 달 처리량(`plan`), 고를 수 있는 모델 |
| `PUT /api/settings` | 관리자 | 단계별 모델·강도(`stages`), 요금제(`plan`: free/team) 저장 |
| `POST /api/settings/test` | 관리자 | Claude 구독 CLI(`claude auth status`) 연결 상태 점검 |
| `GET /api/demo` | 없음 | `{ok: true, enabled}`. `BM_DEMO=0`이면 `enabled: false` |
| `POST /api/demo` | 없음(같은 출처) | 혼자 체험 회의 만들기. 본문 없음(`{}` 허용). 201 `{ok, meetingId, token, path: "/p/<token>"}`(방문자 링크만, 합성 참석자 링크 없음). 꺼짐 `not_found`(404), 한도 초과 `rate_limited`(429) |
| `POST /api/notify` | 관리자 | 수집 창 알림 대상 계산 및 Slack/Webhook 발송(`kind`, `dryRun`) |
| `GET /api/participant` | Bearer(참석자) | MCP·외부 클라이언트용 내 참여 회의·안건·제출 상태 요약 |
| `GET /api/participant/brief` | Bearer(참석자) | MCP·외부 클라이언트용 최신 게시 브리프 JSON/Markdown 조회 |
| `POST /api/participant/stance` | Bearer(참석자) | MCP·외부 클라이언트용 안건별 답변(`responses`)·작업물(`artifacts`)·카드 일괄 제출 |
| `GET`/`PUT`/`POST /api/slack` | 관리자 | Slack 연동 설정 조회·암호화 저장·연결 테스트 |
| `POST /api/slack/interactions` | Slack 서명(`X-Slack-Signature`) | Slack 인터랙션(버튼·답변 모달 제출) 처리. `signingSecret` 미설정·서명 불일치 시 401 |
| `GET /api/join?code=` | 없음 | 초대코드(`BM-XXXXXX`) 회의 사전 미리보기(제목·목적·안건 질문·주관자·인원·요금제 상한만, 원문·입장·토큰 비노출). 체험·닫힌 초대는 거부 |
| `POST /api/join` | 없음(같은 출처 CSRF 검증) | 초대코드로 새 참석자 합류(`name`, `roleLabel`) 및 개인 서명 토큰 발급(`participant.joined`). 중복 이름 `conflict`, 인원 상한 `invalid` |
| `GET`/`PUT`/`POST /api/settings/github` | 관리자 | GitHub 연동 상태 조회(토큰 원문 비노출)·PAT/기본 저장소 암호화 저장·토큰 연결 시험(`/user`) |
| `POST /api/github/import` | 관리자 또는 유효 참석자 | GitHub 저장소 폴더·파일 텍스트 읽기(`.env*`·키·잠금·바이너리·본문 민감정보 자동 제외). 체험 링크는 `invalid` |
| `POST /api/github/pr` | Bearer(여는 사람·결정권자·후속 작업 담당자) | 승인된 결정 노트 마크다운으로 GitHub 브랜치·커밋·PR 생성(`mode: "api"`, 후속 작업 지정 시 `action.reflected` 자동 기록) 또는 토큰 미설정 시 `mode: "web-fallback"` URL 반환. 체험 링크는 `invalid` |
| `POST /api/assistant` | Bearer(참석자) | 행위자에게 허용된 회의 뷰 범위 안에서만 현재 단계·사용법을 안내하는 읽기 전용 도우미(확정 전이 없음) |
| `GET /api/health` | 없음 | 컨테이너·배포 헬스체크(선택적 상태 점검 라우트) |

오류 코드: `unauthorized`(401), `forbidden`(403), `not_found`(404), `conflict`(409, revision 불일치), `invalid`(422, 검증·불변 조건 위반), `rate_limited`(429), `ai_failed`(502), `internal`(500). 메시지는 한국어 사용자 문장. 회의 초안의 `ai_failed`는 `error.retryable`(다시 시도 가능 여부)을 함께 싣는다(ai.md "실패 분류와 재시도").

AI 명령(`run-extraction`, `generate-cases`, `run-comparison`, `draft-decision`)은 AiRun을 만들고 바로 `result: {runId}`로 응답한다. 클라이언트는 뷰의 `runs`에 실행 중인 것이 있으면 1.5초마다 `GET /api/view`를 다시 부른다.

## 링크 토큰
- 형식 `<participantId>.<mac>`, mac = base64url(HMAC-SHA256(secret, `${participantId}:${tokenVersion}`)). DB에는 토큰을 저장하지 않는다. 비교는 timingSafeEqual.
- 링크는 발급 응답에서만 나간다: 회의 생성 응답의 `participants[].token`, 초대코드 합류(`POST /api/join`) 응답의 `token`, `add-participant`·`rotate-link`·`rotate-own-link` 결과의 `token`. 뷰(`MeetingView`)에는 누구의 링크도 넣지 않는다.
- 재발급 = tokenVersion+1, 옛 링크는 바로 무효. `rotate-link`는 여는 사람이 남의 링크를 재발급(공유 이벤트 `participant.link-rotated`), `rotate-own-link`는 본인이 자기 링크를 새로 받음(공유 이벤트 `participant.link-claimed`). 두 이벤트 모두 링크 값은 넣지 않는다.
- 링크는 URL 경로(`/p/<token>`)에 있고, 클라이언트는 API 호출 때 Authorization 헤더로 보낸다. 서버 로그에 쿼리·헤더를 남기지 않는다.

## 명령 처리 규칙
1. zod로 본문 검증 → 2. 토큰으로 행위자 해석 → 3. `permissions.ts` 판정 → 4. 트랜잭션 안에서 대상 로드, revision 비교, 불변 조건 검사, 쓰기, 이벤트 추가 → 5. 커밋 뒤 AI 작업이면 큐에 넣기 → 6. 새 뷰 반환.
- 모든 사람 확정 이벤트(포함, 제출, 확인, 수락, 게시, 해결, 기각, 승인, 반영)는 Event 행을 남긴다.
- AI 작업 결과 저장은 별도 트랜잭션. 실행 시작 때 계산한 입력 해시와 저장 직전 해시가 다르면 결과는 저장하되 AiRun에 `staleInput=true`, 화면에 "실행 중 입력이 바뀌었습니다" 표시.

## 제한
요금제 값은 `src/domain/plan.ts`, 작업물 텍스트 한도는 `src/server/limits.ts`.
- 작업물(저장하는 텍스트, 요금제 공통): UTF-8, NUL 바이트 거부, 파일당 2 MiB, 참석자당 합계 10 MiB, 파일 2,000개. 원본 파일 크기·형식은 요금제(free 5 MiB 텍스트만, team 20 MiB + DOCX·PDF·AI 대화 JSON 변환). 변환 텍스트가 2 MiB를 넘으면 앞부분만 받고 끝에 잘림 안내를 붙인다. 명령 본문은 5 MiB까지.
- 폴더·ZIP 올리기(화면): 한 번에 2,000개, ZIP 200 MB. 자동 제외: `.git`, `node_modules`, `dist`, `build`, `.next`, `out`, `coverage`, `vendor`, `__pycache__`, `.venv` 폴더, 잠금 파일(`package-lock.json`, `yarn.lock`, `*.lock` 등), 바이너리·이미지 확장자, UTF-8로 읽히지 않는 파일, 민감 이름, 같은 내용(sha256, 이미 올린 것 포함). 뺀 파일과 이유를 목록으로 보인다. `add-artifacts`로 200개·2.5 MB씩 나눠 보내고, 한 묶음은 한 트랜잭션(하나라도 거부되면 그 묶음 전체를 올리지 않고 파일 이름을 알린다). `.env*`, `*.pem`, `id_rsa*`, `*.key`, `.npmrc`, `.netrc`, `*.tfvars`, `secrets*` 이름은 거부(옛 `import.ts` 규칙 확장). 이름 필터는 내용 속 비밀을 보장하지 않으므로 업로드 화면에 그렇게 적는다.
- AI 입력: 한 번 호출의 최대 입력 120k자. 넘으면 조용히 자르지 않고 `invalid`로 거부하며 어떤 작업물을 빼야 하는지 알린다.
- 처리량: `aiRuns.inputChars`(만들 때 예상값, 실행 뒤 재시도까지 실제로 보낸 글자 수로 고침, 대기·실행 중도 센다). 회의당 합이 `perMeetingChars`를 넘으면 `invalid`, free는 이번 달(서울 달력 월, 서버 전체) 합이 `monthlyChars`를 넘으면 `rate_limited`. 문장은 이미 쓴 양·이번 양·뺄 작업물(extract, 큰 것부터)을 알린다. team은 월 한도를 넘어도 실행하고 초과 요금만 계산해 보인다.
- 참석자: free는 3명을 넘기는 회의 생성·참석자 추가를 `invalid`로 거부. team은 허용하고 뷰 `plan.extraParticipantFeeKRW`에 추가 요금을 보인다.
- AI 호출 한도: 참석자당 최근 1시간 30회, 회의당 최근 1시간 120회, 서버 전체 최근 1시간 400회(체험 회의의 재생 실행은 세지 않는다), 회의당 동시 4개, 서버 전체 동시 6개(체험이 아닌 회의의 queued/running 실행 + 진행 중인 회의 초안, 체험 회의의 재생 실행은 세지도 막히지도 않는다). 넘으면 `rate_limited`(서버 전체 동시 상한은 "지금 AI 요청이 많습니다. 잠시 뒤 다시 시도해 주세요."). 같은 회의·단계·대상(extract는 행위자)의 실행이 queued/running이면 `invalid`.
- 동시 실행·중복 실행 검사는 시작한 지 20분이 넘은 queued/running 행을 세지 않는다(끝나지 못하고 남은 행. 실행기 시작 실패·실패 기록 실패 때는 행을 바로 `failed`로 닫는다). 서버 전체 동시 상한으로 거절하면 서버 로그에 점유 수와 가장 오래된 실행의 나이를 남긴다.
- AI 실패 문장: 다시 시도할 실패(시간 초과, 408·409, 429·5xx, 연결 실패, 형식 오류), 입력 문제(413, 컨텍스트 길이 초과·콘텐츠 정책 400: 자료를 줄이거나 나눠 다시 시도), 운영자 조치가 필요한 실패(401·403, 모델 없음, 사용 한도·결제·계정 비활성, 코드로 구분할 수 없는 4xx, 키·설정 없음)를 나눠 보인다. 키·호출 주소·제공사 응답 본문은 화면과 서버 로그에 쓰지 않는다(ai.md "실패 분류와 재시도").
- 체험 회의 만들기(`POST /api/demo`, 서버 전체, `src/server/demo/lifecycle.ts` DEMO_LIMITS): 최근 1시간 60개, 최근 24시간 600개. 넘으면 `rate_limited`("체험 회의가 잠시 많이 만들어졌습니다. 잠시 뒤 다시 시도해 주세요."). 보관 중 300개가 차면 만든 지 1시간이 지난 가장 오래된 체험부터 지우고 만들며, 지울 것이 없으면 같은 `rate_limited`. 수는 DB(표식과 생성 기록)로 세어 재시작해도 유지된다. 보관 7일, 서버 시작·새 체험 생성 때 지난 것을 지운다(domain.md "혼자 체험 회의").
- 체험 생성에는 요청자별 한도를 두지 않는다. 앱은 요청자 주소를 읽지 않고(`X-Forwarded-For`를 믿는 곳이 없다), 앞단 프록시가 그 헤더를 덮어쓰는지와 앱 포트(3010)가 외부에 닫혀 있는지를 앱이 보장하지 못한다. 세션 쿠키는 요청자가 버리면 그만이다. 헤더를 그대로 믿는 한도는 우회되므로 넣지 않는다.
