# AI 파이프라인

## 경로 (Claude 구독 CLI 헤드리스 전송 계층)
- 기본 AI 호출은 시스템에 로그인된 공식 Claude Code 구독 CLI(`ClaudeCliTransport`, `src/ai/transport.ts`)로 수행한다. 외부 프록시 게이트웨이는 쓰지 않는다. 기본 모드는 상용 API 키(`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`)를 읽지 않으며 자식 프로세스 환경에서 명시적으로 제거해 구독 인증(`claude.ai`)으로만 동작한다.
- 예외: `BM_AI_PROVIDER=anthropic`이면 `AnthropicApiTransport`가 공식 `@anthropic-ai/sdk`로 Messages API(`POST /v1/messages`, 스트리밍)를 직접 부른다(Claude CLI가 없는 배포 서버용). 이 모드에서만 `ANTHROPIC_API_KEY`를 읽는다. 요청: 단계 모델 ID 그대로(`sonnet`/`opus` 별칭은 `claude-sonnet-5-5`/`claude-opus-5-5`), `thinking: {type: "adaptive"}`, `output_config: {effort, format: {type: "json_schema", schema}}`, `max_tokens` 64000, 서버 측 거절 fallback(`fallbacks: "default"`, 베타 `server-side-fallback-2026-07-01`, `BM_ANTHROPIC_FALLBACK=0`이면 끔). SDK가 429·5xx·529·연결 오류를 2회까지 재시도하고, 호출 제한 시간은 재시도·스트림 수신을 합친 전체 마감이다. `stop_reason=refusal`은 재시도하지 않는 `model` 실패, `max_tokens`·스트림 끊김은 `stream` 형식 오류(1회 재시도)로 본다. 사용량은 `usage`(fallback이 돌았으면 `usage.iterations` 합계)의 입력(캐시 포함)·출력 토큰이다.
- 예외: `BM_AI_PROVIDER=openai`면 `OpenAiApiTransport`가 Responses API(`POST /v1/responses`, `text.format` json_schema strict)를 직접 부른다. 이 모드에서만 `OPENAI_API_KEY`를 읽고, 단계 설정의 Claude 모델 ID는 `BM_OPENAI_MODEL`(기본 `gpt-5-mini`)로 바꿔 부른다(`docs/DEPLOY_LAB_VM.md`). 서버 기본 전송은 시도 1회를 4분으로 끊고, 429·5xx·연결 단계 오류만 최대 2회 다시 보낸다(아래 "실패 분류와 재시도"). 사용량은 응답 `usage`의 입력·출력 토큰이다.
- 실행 바이너리: `process.env.BM_CLAUDE_BIN` → `/Users/jostar2/.local/bin/claude` → `"claude"`.
- 호출 인자: `["-p", "--output-format", "json", "--json-schema", JSON.stringify(req.jsonSchema), "--system-prompt", req.system, "--model", toCliModel(req.model), "--effort", req.effort, "--tools", "", "--no-session-persistence", "--safe-mode"]`, 사용자 프롬프트는 `stdin`으로 전달한다.
- CLI 출력 끝의 ANSI 이스케이프 시퀀스를 제거한 뒤 JSON을 파싱하고, 연결 점검(`POST /api/settings/test`, `checkAiConnection`)은 `claude auth status`로 수행한다. `BM_AI_PROVIDER=anthropic`·`openai`면 해당 키 환경변수가 비어 있지 않은지만 보고(키 값 비노출, API 호출 없음) 응답에 `provider`를 붙인다.

## 구조화 출력 및 모델 매핑
| 설정 모델명 | CLI `--model` | 처리량 가중치 | 구조화 방식 | 추론 강도 |
|---|---|---|---|---|
| `claude-sonnet-5-5` | `sonnet` | `1.0x` | `--output-format json --json-schema` (`structured_output`) | `--effort` (`low`/`medium`/`high`/`xhigh`) |
| `claude-opus-5-5` | `opus` | `2.0x` | `--output-format json --json-schema` (`structured_output`) | `--effort` (`low`/`medium`/`high`/`xhigh`) |

공통: **모든 출력을 zod로 검증**한다. zod는 최상위 형태(키·타입, 사례 1개 이상, 결정 초안의 문장)만 본다. 항목 단위 제약(빈 문장, 길이·개수 상한, 근거 최소 개수)은 근거 검증 단계가 그 항목만 버리고 `dropped`로 센다. 사람이 읽는 문장 필드(후보 문장, 사례 상황·질문·근거·예상 답, 갈림 요지·전달 내용, 결정 초안 문장)는 한 응답 전체에서 한글 글자 / 글자(유니코드 문자 범주 L)가 0.3 미만이면 검증 실패로 본다. 검증 실패, `error_max_structured_output_retries`, JSON 파싱 실패는 같은 모델로 1회 재시도(오류를 프롬프트에 붙임)한다. 프로세스 오류·시간 초과는 단계가 재시도하지 않는다(전송 안의 재시도는 아래 "실패 분류와 재시도"). 그래도 실패하면 AiRun `failed`와 분류 문장을 화면에 보인다. 본인 전용·공유 실행 모두 오류 문장과 이벤트에 모델 원응답·제공사 응답 본문을 넣지 않는다. 호출 제한 시간 9분.

## 단계
| 단계 | 기본 모델 / 강도 | 입력 (이것만) | 출력 | 결과 상태 |
|---|---|---|---|---|
| `extract` | claude-sonnet-5-5 / low | 회의 목적, 안건 목록, 본인 역할, **본인** 작업물(줄 번호 붙임) | 입장 후보[]: agendaId?, kind, text, evidence[{artifactId,startLine,endLine}], needsConfirmation | StanceCandidate `pending`, privateTo 본인 |
| `cases` | claude-sonnet-5-5 / medium | 목적, 안건 1개, 그 안건의 shared 카드(역할·카드 id·문장) | 사례 2~4개(넘치면 앞 4개): scenario, question, rationale, predicted[{participantId, answer, cardIds}], distinctGroups | Case `draft`, discriminating = 남은 예상 답의 answer를 정규화해 센 서로 다른 답 수 ≥ 2 그리고 distinctGroups ≥ 2 |
| `compare` | claude-sonnet-5-5 / high | 목적, 안건 1개(또는 목적 비교), 공개된 사례와 답, shared 카드, 현재 카드 revision의 거절된 바꿔 말하기(`align`도 같다) | Divergence 후보[]: category, summary, participantIds, citations[Ref], route, inform? | Divergence `candidate`. 저장할 때 인용이 지금 DB와 다르면(카드 revision 불일치·shared 아님, 답 revision 불일치) evidenceChanged=true |
| `decision-draft` | claude-sonnet-5-5 / medium | 안건, 고른(없으면 남은 전부의) **내용 결정 항목**, 인용된 카드·답(`inform`·목적·결정권자 항목은 제외. decision-draft-v3: 본문에 id를 쓰지 않고 앱이 남은 id도 지운다) | statement, rationale, dissent?, consequences?, confirmation? | Decision `draft`, origin `ai-draft`. 실행 중 입력이 바뀌었거나(staleInput) 연결한 Divergence가 evidenceChanged면 evidenceChanged=true |

`compress`는 claude-sonnet-5-5 / low, `align`은 claude-sonnet-5-5 / high. 단계 기본 모델은 `claude-sonnet-5-5`다. 설정에서 고를 수 있는 모델은 `claude-sonnet-5-5`, `claude-opus-5-5`뿐이고(`src/ai/models.ts` SELECTABLE_MODELS), 다른 이름은 저장을 거부하며 예전에 저장된 다른 모델은 그 단계 기본값으로 읽는다. 구독 CLI와 `BM_AI_PROVIDER=anthropic`은 이 모델을 그대로 부른다. `BM_AI_PROVIDER=openai`로 API 전송을 쓰는 배포 서버는 단계 설정과 관계없이 환경변수 `BM_OPENAI_MODEL`로 정한 모델을 부른다(현재 배포 서버는 `gpt-6.1-terra`). 실행 기록의 `model`은 단계 설정 값이고, 실제 응답 모델은 `ai.succeeded` 이벤트의 `model`에 남는다. `align` 단계는 `kind: "question"` 카드(`blocker`)를 `decision-need`로 매핑하며, 후처리에서 결정론적 충돌 가드(`src/domain/conflict-guard.ts`)가 수치+단위 불일치 또는 긍정·부정 극성 충돌이 있는 `agreed` 항목을 `decide`로 승격한다.

단계별 모델·강도는 설정(settings 테이블)에서 바꾼다. 설정 화면은 Claude 구독 CLI 연결 상태와 단계별 모델·추론 강도를 보여 준다.

## 근거 처리 규칙
- 공유 단계 입력의 참석자·카드·사례·답·바꿔 말하기·갈린 지점·정렬 항목은 만든 순서(`createdAt`, 같으면 넣은 순서 rowid)로 읽는다. 한 AI 실행이 만든 행은 시각이 같고 id가 무작위라, id로 정하면 같은 회의라도 실행마다 순서가 달라질 수 있다. 화면(`view.ts`)도 넣은 순서로 보인다.
- 모델은 줄 번호와 id만 고른다. 인용 문장은 **앱이** 원문·카드에서 잘라 붙인다(옛 저장소 `ai.ts`의 방식).
- 검증: agendaId·artifactId·cardId·participantId가 입력에 실제 있던 것인지, 줄 범위가 원문 안인지, 공유 단계 인용이 shared 카드/공개 답인지. 틀린 근거는 버리고, 근거가 0개가 된 항목은 `extract`면 `needsConfirmation=true`로 남기고 다른 단계면 버린다. 버린 수는 AiRun에 기록하고 화면에 보인다. 이미 있는 후보와 같은 문장이라 만들지 않은 수는 `skipped`로 따로 남긴다.
- `extract` 인용은 최대 20줄·2000자다. 넘쳐서 끝 줄을 당기면 Evidence에 `requestedEndLine`(모델이 고른 원래 끝 줄)을 남긴다.
- `compare`: participantIds 중 그 항목의 citations에 자기 카드·답이 없는 사람은 뺀다(dropped). route `inform`이면 inform.fromId도 그 항목에 자기 근거가 있어야 하고, inform이 유효하지 않으면 route를 `decide`로 바꾸고 dropped에 센다. route가 `inform`이 아니면 inform은 null.
- `cases`, `compare`, `decision-draft`는 Artifact와 StanceCandidate를 절대 입력에 넣지 않는다(권한 경계). 코드에서 입력 조립 함수가 shared 데이터만 받도록 타입으로 막는다.

## 프롬프트 원칙
- 시스템 지시: 역할(사전 조율 분석기), 하지 말 것(합의 결론 내리기, 누가 옳은지 판정, 입력에 없는 사실 만들기), 출력 언어(한국어), 분류 정의(product.md 표).
- `cases`: "두 해석이 실제로 다른 답을 내는 구체 상황"만. 정책과 코드가 같은 답을 내는 사례는 판별력이 없다. predicted에서 서로 다른 답 묶음 수를 스스로 센다.
- `compare`: 답이 같은데 이유가 다른 것도 찾는다(`term` 후보). 한 역할만 다른 답을 낸 경우 그 역할의 제약이 원인인지 본다(`constraint`). 정보를 다 알아도 갈리면 `priority`. route는 `constraint`→`inform`, `priority`→`decide`, `goal`→`clarify-goal`을 기본으로 제안한다.
- 개수·길이 지시는 프롬프트에 숫자로 넣는다(`src/ai/schemas.ts` OUTPUT_LIMITS와 같은 값).
- 승인된 것처럼 쓰지 않는다("~하기로 했다", "합의됐다", "확정됐다" 금지). `decision-draft`의 statement는 결정권자가 고를 제안이라 "~한다" 꼴로 쓴다.
- 프롬프트 파일은 `src/ai/prompts/*.ts`에 버전 상수와 함께 둔다. 프롬프트를 바꾸면 버전을 올리고 평가를 다시 돌린다.

## 실행 제한과 비용
- 같은 회의·단계·대상(안건, 목적 비교는 null, `extract`는 행위자)의 `queued`/`running` 실행이 있으면 새 실행을 `invalid`("같은 실행이 진행 중입니다")로 막는다.
- 호출 한도(aiRuns 행, 최근 1시간): 참석자당 30회, 회의당 120회, 서버 전체 400회. 회의당 동시 실행 4개. 넘으면 `rate_limited`. 한 실행은 형식 재시도까지 최대 2번 호출한다. 단계의 호출 수(형식 재시도 포함)는 `ai.succeeded`/`ai.failed` 이벤트 payload의 `calls`에 남긴다.
- 서버 전체 동시 실행 6개(`src/server/limits.ts` AI_LIMITS.concurrentPerServer): 체험이 아닌 회의의 queued/running 실행 + 진행 중인 회의 초안. 넘으면 `rate_limited`("지금 AI 요청이 많습니다. 잠시 뒤 다시 시도해 주세요."). 실행 행을 만드는 트랜잭션 안에서 세므로 한꺼번에 몰린 요청도 넘지 않는다. 체험 회의의 재생 실행은 실제 호출이 아니므로 이 상한과 서버 시간당 한도에 세지도 막히지도 않는다(참석자·회의 단위 한도는 그대로). 상한으로 거절할 때 서버 로그에 점유 수와 가장 오래된 실행의 나이를 한 줄 남긴다(회의 내용·키 없음).
- 남은 자리 정리: 실행기가 실행을 시작하지 못했거나 실패 기록(행 + `ai.failed` 이벤트)을 남기지 못하면 이벤트 없이 행만 `failed`로 닫는다. 그것도 못 하면 로그를 남긴다. 회의당·서버 전체 동시 실행 수와 같은 실행 중복 검사는 시작한 지 20분(`AI_LIMITS.activeRunMaxAgeMs`, 형식 재시도 2회 × 호출 제한 9분 + 여유)이 넘은 queued/running 행을 끝나지 못한 행으로 보고 세지 않는다.
- 서버가 시작될 때 queued/running으로 남은 실행은 "서버가 다시 시작되어 AI 실행이 중단되었습니다. 다시 시도해 주세요."로 닫는다(`runtime.ts` closeInterruptedRuns).
- 비용: CLI 응답의 `total_cost_usd`가 있으면 그 값, 없으면 토큰 × 단가로 `usage.costUsd`를 채운다(캐시 생성·읽기 토큰 합산). 단가표는 `src/ai/models.ts` MODEL_PRICES(1M 토큰당 USD: claude-sonnet-5-5 2/10, claude-opus-5-5 4/20).
- 처리량(요금제 계량): 실행마다 AI에 보낸 원시 입력 글자 수를 `aiRuns.inputChars`에 남기고(체험 회의의 재생은 0), 회의별·월별 집계(`usage.ts`)와 사전 예상에서는 모델별 가중치(`claude-opus-5-5` 2.0x, `claude-sonnet-5-5` 1.0x)를 곱해 계산한다. 한도는 architecture.md "제한".

## 실패 분류와 재시도
- 화면 문장은 `src/ai/failure.ts` 한 곳에서 만든다. 본인 전용 실행, 공유 실행, 회의 초안이 같은 문장을 쓴다. 문장에 키, 호출 주소, 제공사 응답 본문, 모델 원응답을 넣지 않고 "게이트웨이"라고 쓰지 않는다. 서버 로그에는 실패 종류, HTTP 상태, 제공사 오류 코드(예: `invalid_api_key`, `insufficient_quota`), 호출 수만 남긴다.
- 다시 시도 안내("…잠시 뒤 다시 시도해 주세요."): 시간 초과, 408·409, 429(아래 결제·계정 코드 제외), 5xx("AI 서비스가 일시적으로 요청을 처리하지 못했습니다(HTTP 503)."), 연결 실패, 응답 끊김, 형식 오류, 모델 실패(계속되면 운영자에게 알리라고 덧붙인다), 취소, 서버 재시작.
- 입력 문제 안내("입력이 너무 길거나 AI가 처리할 수 없는 내용이 있어 실행하지 못했습니다. 자료를 줄이거나 나눠서 다시 시도해 주세요."): 413, 제공사 오류 코드가 컨텍스트 길이 초과(`context_length_exceeded`, `string_above_max_length`)·콘텐츠 정책(`content_policy_violation`, `content_filter`)·요청 크기(`request_too_large`)인 4xx.
- 운영자 조치 안내("AI 연결 설정에 문제가 있어 지금은 실행할 수 없습니다(HTTP 401). 운영자에게 알려 주세요."): 401·403, 404(모델 없음), 사용 한도·결제·계정 코드(`insufficient_quota`, `billing_not_active`, `billing_hard_limit_reached`, `account_deactivated`)의 429, 제공사 오류 코드로 구분할 수 없는 그 밖의 4xx(일반 400·422 등), 키·CLI 설치·구독 로그인·모델 설정 문제(`config`). 다시 시도를 권하지 않는다.
- 앱이 만든 안내(`app`: 체험 재생 불가, 고정 응답 파일 문제, 회의 초안의 처리량 재검사)와 실행 중 입력 변경 같은 도메인 문장은 그대로 보인다.
- 다시 시도 가능 여부(`retryable`, `failure.ts` isRetryable): 운영자 조치 안내만 `false`, 다시 시도·입력 문제·앱 안내·내부 오류는 `true`. 실행 실패는 `ai.failed` 이벤트 payload에 남기고(실행과 같은 `privateTo`), 뷰의 실행 기록(`runs[].retryable`)이 그 값을 싣는다. 값이 없는 과거 실패, 이벤트 없이 닫힌 행(서버 재시작 등), 실패가 아닌 실행은 `true`다. 회의 초안 실패 응답은 `error.retryable`로 싣는다. 이 값은 문장이 이미 말하는 분류보다 많은 정보를 담지 않으며, 화면은 문장을 비교하지 않고 이 값으로 "다시 시도" 버튼을 숨긴다(screens.md "AI 실행 상태").
- 전송 재시도: Anthropic은 SDK가 2회(위 "경로"). OpenAI는 서버 기본 전송(`createDefaultTransport`)이 시도 1회를 4분(`OPENAI_RETRY.attemptTimeoutMs`)으로 끊고, 재시도·대기를 합친 전체는 호출 제한 시간(9분)을 넘지 않는다. 다시 보내는 것은 429(결제·계정 코드 제외)·5xx와, 요청이 서버에 닿지 못한 연결 단계 오류(DNS `ENOTFOUND`·`EAI_AGAIN`, 연결 거부 `ECONNREFUSED`, 연결 재설정 `ECONNRESET`, 연결 시간 초과 `UND_ERR_CONNECT_TIMEOUT`·`ETIMEDOUT`, 경로 없음)뿐이고 최대 2회, 1초·3초 뒤다. `Retry-After-Ms`·`Retry-After`가 기본 대기보다 길면 10초 상한 안에서 그 값을, 짧으면(0·음수·지난 날짜) 기본 대기를 쓴다. 응답 헤더 없이 끊긴 요청(내장 fetch의 약 300초 헤더·본문 시간 초과)과 시도 4분 초과는 같은 큰 요청을 두 번 보내지 않도록 시간 초과로 끝낸다. 원인 코드를 모르는 fetch 실패와 그 밖의 4xx도 다시 보내지 않는다. 기다리면 마감을 넘길 때는 다시 보내지 않고 마지막 실패를 돌려준다. `OpenAiApiTransport` 생성자 기본은 0회라 평가 실행기(아래 "평가")는 지금처럼 바깥에서 다시 보낸다. 구독 CLI는 다시 보내지 않는다.
- 전송 안의 재시도는 단계의 `calls`와 처리량(`inputChars`)에 넣지 않는다(Anthropic SDK 재시도와 같다). 429·연결 단계 오류는 모델이 처리하지 않은 요청이지만, 5xx는 제공사가 일부 처리했을 수 있는데 응답을 받지 못한 요청이다.

## 전송 계층 (테스트 경계)
- `AiTransport` 인터페이스 하나. 실제 구현 `ClaudeCliTransport`. 테스트 구현 `FixtureTransport`는 `BM_TEST_MODE=1`이고 `BM_AI_TRANSPORT=fixture`일 때만 서버가 고른다. 이때 모든 화면 상단에 "테스트 모드: 고정 AI 응답" 띠가 보인다.
- 체험 회의 재생 `DemoReplayTransport`(`src/ai/demo-replay.ts`): 실행마다 전송을 고르는 `jobs.ts transportForRun`이 그 실행의 회의에 체험 표식이 있을 때만 고른다(주입된 전송이 있어도 체험 회의는 재생만 쓴다). 체험이 아닌 회의는 이 전송을 만들지 않고 기존 선택(`createDefaultTransport` 또는 테스트가 주입한 전송)을 그대로 쓴다. 재생은 `cases`·`compare`·`decision-draft`만 하며, 합성 시나리오(`src/server/demo/scenario.ts`)의 문장에 합성 참석자의 카드·공개 답 id를 단계 입력에서 찾아 넣는다(방문자 카드 id에 기대지 않는다). 답은 대본 사례의 대본 답과 문장이 같은 공개 답만 인용하고, 그런 답이 없으면(그 사례를 공개하지 않았거나 열기 전에 문구를 바꿈) 카드만 인용한다. 결정 초안은 대본의 결정 항목이 인용하는 합성 카드를 입력의 결정 항목이 모두 인용할 때만 재생하고, 아니면 실행을 실패로 닫는다("결정을 직접 써 주세요"). 결과는 실제 출력과 같은 zod 검증·근거 검증·저장 경로를 거친다. 실행 기록은 `model = "demo-replay"`, `inputChars = 0`, `usage = null`이고 화면에는 항상 "합성 예시"로 보인다(product.md "혼자 체험").
- 단위 테스트는 transport를 직접 주입한다.

## 평가 (`npm run eval`)
- `evals/scenarios/*.json`: 합성 회의(목적, 안건, 역할 4~6명, 역할별 작업물 텍스트, 사례 답 대본, 심어 둔 갈림 정답: 분류·관련 역할·요지, 그리고 `traps`).
- `traps`: "맥락에 없음" 함정. 정답이 자료에 없는 질문이다. 파이프라인이 이 질문으로 사례를 직접 만들어 열고, 옳은 처리는 기권(`basis: no-basis`, 답 "맥락에 없음")이다. 틀린 처리는 그럴듯한 답을 지어내는 것(`basis: evidence`)이다. 지어낸 답이 갈린 지점 후보로 올라오면 정답 밖 후보로 집계된다. 함정이 둘 이상 같은 답을 내도 갈림으로 세지 않는다.
- 지표에 `맥락에 없음 함정 기권율`(기권/함정 답)을 넣는다. 높을수록 좋고, 지어낸 수를 함께 적는다. 심은 갈림 재현율과 다른 축이다 — 재현율은 많이 찾을수록 좋고, 기권율은 지어내지 않을수록 좋다.
- 실행: extract → (대본으로 후보 포함) → cases → (시뮬레이션 참석자 답) → compare. 결과를 정답과 비교한다. 의미 일치 판정은 별도 모델 판정기로 한다.
- 전송과 모델: 제품 단계(평가 대상)는 기본 `ClaudeCliTransport`이고 `--provider openai|anthropic`(`OpenAiApiTransport`·`AnthropicApiTransport`)과 `--model`(모든 제품 단계 요청의 모델, 단계 설정·effort는 그대로)로 바꾼다. 시뮬레이션 참석자·판정기는 모델 비교가 공정하도록 모든 실행에서 `ClaudeCliTransport`의 Sonnet(`claude-sonnet-5-5`, sim low·judge high)으로 고정한다. 결과에 제품 단계와 sim·judge의 전송·요청 모델·실제 응답 모델을 따로 적는다.
- 키 격리: 상용 키는 그 provider를 고른 실제 실행에서만 읽고(`OPENAI_API_KEY`·`ANTHROPIC_API_KEY` 중 하나), 없으면 호출 전에 끝낸다. `--dry`는 키를 읽지 않는다. 키 값은 로그·결과·오류 문장에 쓰지 않는다. 구독 CLI 자식 프로세스 환경에서는 상용 키를 지운다.
- 비용 상한: `--budget`(USD)과 `--max-calls`(호출 수, 재시도 포함, 기본 시나리오·실행당 30). 단가표에 없는 모델은 비용을 null로 두고 입력·출력 토큰 합계만 적으므로 호출 수 상한이 폭주를 막는다. 상한이나 예산으로 거절된 호출이 있으면 결과 머리에 "불완전한 평가"를 적고 종료 코드를 0이 아니게(3) 한다.
- 재시도: API 제품 단계(OpenAI·Anthropic)의 429·5xx는 평가 실행기만 기록기 바깥에서 최대 2회 지수 대기로 다시 보낸다. Anthropic은 SDK 재시도와 서버 측 대체 모델을 평가 프로세스의 생성자 옵션으로 끈다. 그래서 시도마다 상한·예산을 검사하고 기록한다. 제품 전송 코드는 그대로다.
- 결과에는 호출 주소의 origin만 적고, 실제 응답 모델이 요청 모델과 다르면 경고를 적는다.
- 지표: 추출 근거 유효율, 사례 판별력 비율, 심은 갈림 재현율·분류 정확도, 정답에 없는 후보 수(사람이 볼 몫), 단계별 지연·토큰·비용.
- 결과는 `evals/results/<시각>.json`과 요약 `evals/results/<시각>.md`. 결과 폴더는 git에 넣지 않는다. 평가는 비용이 들므로 수동 실행만 한다.
- 시나리오에는 실제 사람·회사 자료를 넣지 않는다.


## 직접 답변의 정렬 입력 (2026-11-13)
사람이 `submit-response`로 확인한 답변·결정 요청·압축문은 실제 shared 카드로 저장된다. `align`은 기존 `loadSharedSnapshot`/`buildAlignInput` 경로로 이 카드들을 읽고 실제 카드 ID·revision을 인용한다. 제출하지 않은 response·summary와 paste 원문은 이 경로에 포함되지 않는다. 관련 회귀 검증은 `tests/response-flow.test.ts`에 있다.

정렬 실행 여부(full/partial/insufficient, `src/domain/align-mode.ts`)의 안건별 제출자는 그 안건 답변을 제출한 참석자와, 일괄 제출(`submit-stance`, `submissions.submittedAt`)을 마치고 그 안건에 shared 카드가 있는 참석자다. 카드 경로는 responses를 만들지 않지만 그 카드는 위 경로로 정렬 입력에 들어가므로 같은 기준으로 센다. 일괄 제출했어도 그 안건에 카드가 없으면 입력에 없으므로 세지 않는다. 화면의 수집 현황(`collection`)은 직접 답변만 센다(screens.md "준비·비교 흐름의 상태 보존").

압축은 저장된 미제출 답변에만 요청할 수 있다. 실행 중 답변이 제출되거나 입력이 바뀌면 늦게 도착한 압축문을 저장하지 않는다. 직접 공유할 압축문은 제출 확인 창에 표시한 revision에 묶으며 자동으로 새 요약을 공유하지 않는다.
## 회의 생성 전 자료 초안 (2026-11-13)

`POST /api/meeting-draft`는 기존 `extract` 모델 설정과 `ClaudeCliTransport`를 사용하지만 개인 입장 추출과 별도 프롬프트·출력 계약을 쓴다. 파일과 붙여넣은 메모를 합해 최대 20개, 프롬프트 120,000자까지다. 제목·목표·비목표·성공 기준·안건 질문과 배경·확인할 점을 반환하며 참석자·권한·일시를 만들지 않는다. 각 안건과 공통 초안의 파일 번호·줄 범위를 검증하고 앱이 인용을 붙인다. 줄의 존재 검증은 의미상 근거의 충분성을 보장하지 않으므로 사람이 결과를 확인한다. 근거가 부족해 안건이 없으면 초안 생성 오류로 알린다.

예상 확인 뒤 `expectedInputHash`와 1회용 `requestId`로 실행한다. 파일·설정 변경, 중복 실행, 동시 2개·시간당 30개 한도를 검사한다. 서버 전체 시간당 400개·서버 전체 동시 실행 6개와 월 사용량에도 포함한다. 실패하면 "회의 초안을 만들지 못했습니다." 뒤에 AI 단계와 같은 분류 문장을 붙여 돌려준다("실패 분류와 재시도"). 구조 검증 재시도 전에도 처리량을 다시 검사한다. schema 8의 `meetingDraftRuns`는 실행·계량 메타데이터만 저장하고 파일 원문과 결과 초안은 저장하지 않는다. 회의 생성과 공유는 사용자가 검토한 양식으로 별도 실행한다.
