# AI 파이프라인

## 경로
- 모든 호출은 실험실 게이트웨이 `https://gateway.aitestbed.kr`(LiteLLM)로만 한다. 다른 provider, 개인 구독, 로컬 모델 경로를 만들지 않는다.
- 키: 환경변수 `LAB_API_KEY`, 없으면 macOS 키체인 `security find-generic-password -a jostar2 -s aitestbed-team-key -w`. 키는 서버 메모리에만 두고 로그·응답·파일에 쓰지 않는다.
- 모델 목록은 `GET /v1/models`로 받는다.
- 측정 근거: 재설계 작업실 `게이트웨이_측정/측정보고.md`(2026-11-01).

## 모델 계열별 호출 방식 (측정 결과로 고정)
| 계열 | 엔드포인트 | 구조화 | 추론 강도 | 비고 |
|---|---|---|---|---|
| `gpt-*`, `codex` | `POST /v1/responses`, `stream: true` | `text.format: {type:"json_schema", name, schema, strict:true}` | `reasoning: {effort}` (`low`/`medium`/`high`/`xhigh`) | 스트림이 0.7초 안에 열린다. 5분 무응답 502 회피 |
| `claude-*`, `anthropic/*` | `POST /v1/messages`, `stream: true` | `tools:[{name:"emit", input_schema}]`, `tool_choice:{type:"tool", name:"emit"}` | `output_config: {effort}` (적용 여부 확인 불가, 화면에 표시) | 다른 구조화 방식은 오류 없이 무시된다. thinking과 tool_choice 강제는 같이 쓰지 않는다 |
| `gemini-*` | `POST /v1/chat/completions` | `response_format: json_schema strict` | `reasoning_effort` | 스트리밍이 실제로 안 된다. 기본값으로 쓰지 않는다 |

공통: 게이트웨이는 지원하지 않는 파라미터를 400 없이 무시한다. 그래서 **모든 출력을 zod로 검증**한다. zod는 최상위 형태(키·타입, 사례 1개 이상, 결정 초안의 문장)만 본다. 항목 단위 제약(빈 문장, 길이·개수 상한, 근거 최소 개수)은 근거 검증 단계가 그 항목만 버리고 `dropped`로 센다. 사람이 읽는 문장 필드(후보 문장, 사례 상황·질문·근거·예상 답, 갈림 요지·전달 내용, 결정 초안 문장)는 한 응답 전체에서 한글 글자 / 글자(유니코드 문자 범주 L)가 0.3 미만이면 검증 실패로 본다. 검증 실패, JSON 아님, 스트림 끊김(응답 헤더를 받은 뒤 본문이 끊기면 "모델 응답 스트림이 N초 뒤 끊겼습니다")은 같은 모델로 1회 재시도(오류를 프롬프트에 붙임)한다. HTTP 오류·연결 실패·시간 초과는 재시도하지 않는다. 그래도 실패하면 AiRun `failed`와 오류 문장을 화면에 보인다. 조용히 비우지 않는다. 공유 실행(privateTo 없음)의 오류 문장과 이벤트에는 원응답·게이트웨이 본문을 넣지 않고 분류 문장만 쓴다: "모델 응답 형식 오류", "게이트웨이 HTTP <상태>", "시간 초과", "스트림 끊김", "모델 호출 실패", "게이트웨이 연결 실패". 자세한 문장은 서버 콘솔에만 남긴다(키 가림). 본인 전용 실행(`extract`)은 자세한 문장을 그대로 보인다. 호출 제한 시간 9분.

## 단계
| 단계 | 기본 모델 / 강도 | 입력 (이것만) | 출력 | 결과 상태 |
|---|---|---|---|---|
| `extract` | claude-sonnet-5-5 / low | 회의 목적, 안건 목록, 본인 역할, **본인** 작업물(줄 번호 붙임) | 입장 후보[]: agendaId?, kind, text, evidence[{artifactId,startLine,endLine}], needsConfirmation | StanceCandidate `pending`, privateTo 본인 |
| `cases` | claude-sonnet-5-5 / medium | 목적, 안건 1개, 그 안건의 shared 카드(역할·카드 id·문장) | 사례 2~4개(넘치면 앞 4개): scenario, question, rationale, predicted[{participantId, answer, cardIds}], distinctGroups | Case `draft`, discriminating = 남은 예상 답의 answer를 정규화해 센 서로 다른 답 수 ≥ 2 그리고 distinctGroups ≥ 2 |
| `compare` | claude-sonnet-5-5 / high | 목적, 안건 1개(또는 목적 비교), 공개된 사례와 답, shared 카드, 거절된 바꿔 말하기 | Divergence 후보[]: category, summary, participantIds, citations[Ref], route, inform? | Divergence `candidate`. 저장할 때 인용이 지금 DB와 다르면(카드 revision 불일치·shared 아님, 답 revision 불일치) evidenceChanged=true |
| `decision-draft` | claude-sonnet-5-5 / medium | 안건, accepted Divergence, 인용된 카드·답 | statement, rationale, dissent?, consequences?, confirmation? | Decision `draft`, origin `ai-draft`. 실행 중 입력이 바뀌었거나(staleInput) 연결한 Divergence가 evidenceChanged면 evidenceChanged=true |

`compress`는 claude-sonnet-5-5 / low, `align`은 claude-sonnet-5-5 / high. 제품 AI는 Claude Sonnet 5.5 이상만 쓴다: 설정에서 고를 수 있는 모델은 `claude-sonnet-5-5`, `claude-opus-5-5`뿐이고(`src/ai/models.ts` SELECTABLE_MODELS), 다른 이름은 저장을 거부하며 예전에 저장된 다른 모델은 그 단계 기본값으로 읽는다. 호출은 `/v1/messages` + `tool_choice` emit 강제(thinking 없음). 평가(`evals/`)의 모델은 따로 정한다.

단계별 모델·강도는 설정(settings 테이블)에서 바꾼다. 설정 화면은 모델 목록과 계열별 구조화 방식, "effort 적용 확인 불가" 경고를 보여 준다.

## 근거 처리 규칙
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
- 호출 한도(aiRuns 행, 최근 1시간): 참석자당 30회, 회의당 120회, 서버 전체 400회. 회의당 동시 실행 4개. 넘으면 `rate_limited`. 한 실행은 재시도까지 최대 2번 호출한다. 실제 호출 수(재시도 포함)는 `ai.succeeded`/`ai.failed` 이벤트 payload의 `calls`에 남긴다.
- 비용: 응답 헤더 `x-litellm-response-cost`가 있으면 그 값, 없으면(`/v1/responses` 스트림) 토큰 × 단가로 `usage.costUsd`를 채운다. 그래서 gpt 계열의 costUsd는 추정값이다(캐시 입력 할인 미반영, 과대 추정 쪽). 단가표는 `src/ai/models.ts` MODEL_PRICES(1M 토큰당 USD, 2026-11-01 측정: gpt-6-luna 0.1/0.5, gpt-6-sol 2/10, gpt-6-astra 10/50; Claude: claude-sonnet-5-5 2/10, claude-opus-5-5 4/20). 단가표에 없는 모델은 null.
- 처리량(요금제 계량): 실행마다 AI에 보낸 입력 글자 수를 `aiRuns.inputChars`에 남기고 `ai.succeeded` payload에도 넣는다. 한도는 architecture.md "제한".

## 전송 계층 (테스트 경계)
- `AiTransport` 인터페이스 하나. 실제 구현 `LabGatewayTransport`. 테스트 구현 `FixtureTransport`는 `BM_TEST_MODE=1`이고 `BM_AI_TRANSPORT=fixture`일 때만 서버가 고른다. 이때 모든 화면 상단에 "테스트 모드: 고정 AI 응답" 띠가 보인다.
- 단위 테스트는 transport를 직접 주입한다.

## 평가 (`npm run eval`)
- `evals/scenarios/*.json`: 합성 회의(목적, 안건, 역할 4~6명, 역할별 작업물 텍스트, 사례 답 대본, 심어 둔 갈림 정답: 분류·관련 역할·요지, 그리고 `traps`).
- `traps`: "맥락에 없음" 함정. 정답이 자료에 없는 질문이다. 파이프라인이 이 질문으로 사례를 직접 만들어 열고, 옳은 처리는 기권(`basis: no-basis`, 답 "맥락에 없음")이다. 틀린 처리는 그럴듯한 답을 지어내는 것(`basis: evidence`)이다. 지어낸 답이 갈린 지점 후보로 올라오면 정답 밖 후보로 집계된다. 함정이 둘 이상 같은 답을 내도 갈림으로 세지 않는다.
- 지표에 `맥락에 없음 함정 기권율`(기권/함정 답)을 넣는다. 높을수록 좋고, 지어낸 수를 함께 적는다. 심은 갈림 재현율과 다른 축이다 — 재현율은 많이 찾을수록 좋고, 기권율은 지어내지 않을수록 좋다.
- 실행: 실제 게이트웨이로 extract → (대본으로 후보 포함) → cases → (대본 답) → compare. 결과를 정답과 비교한다. 의미 일치 판정은 별도 모델(기본 gpt-6-astra high) 판정기로 한다.
- 지표: 추출 근거 유효율, 사례 판별력 비율, 심은 갈림 재현율·분류 정확도, 정답에 없는 후보 수(사람이 볼 몫), 단계별 지연·비용.
- 결과는 `evals/results/<시각>.json`과 요약 `evals/results/<시각>.md`. 결과 폴더는 git에 넣지 않는다. 평가는 비용이 들므로 수동 실행만 한다.
- 시나리오에는 실제 사람·회사 자료를 넣지 않는다.


## 직접 답변의 정렬 입력 (2026-11-13)
사람이 `submit-response`로 확인한 답변·결정 요청·압축문은 실제 shared 카드로 저장된다. `align`은 기존 `loadSharedSnapshot`/`buildAlignInput` 경로로 이 카드들을 읽고 실제 카드 ID·revision을 인용한다. 제출하지 않은 response·summary와 paste 원문은 이 경로에 포함되지 않는다. 관련 회귀 검증은 `tests/response-flow.test.ts`에 있다.

압축은 저장된 미제출 답변에만 요청할 수 있다. 실행 중 답변이 제출되거나 입력이 바뀌면 늦게 도착한 압축문을 저장하지 않는다. 직접 공유할 압축문은 제출 확인 창에 표시한 revision에 묶으며 자동으로 새 요약을 공유하지 않는다.
## 회의 생성 전 자료 초안 (2026-11-13)

`POST /api/meeting-draft`는 기존 `extract` 모델 설정과 실험실 게이트웨이를 사용하지만 개인 입장 추출과 별도 프롬프트·출력 계약을 쓴다. 파일과 붙여넣은 메모를 합해 최대 20개, 프롬프트 120,000자까지다. 제목·목표·비목표·성공 기준·안건 질문과 배경·확인할 점을 반환하며 참석자·권한·일시를 만들지 않는다. 각 안건과 공통 초안의 파일 번호·줄 범위를 검증하고 앱이 인용을 붙인다. 줄의 존재 검증은 의미상 근거의 충분성을 보장하지 않으므로 사람이 결과를 확인한다. 근거가 부족해 안건이 없으면 초안 생성 오류로 알린다.

예상 확인 뒤 `expectedInputHash`와 1회용 `requestId`로 실행한다. 파일·설정 변경, 중복 실행, 동시 2개·시간당 30개 한도를 검사한다. 서버 전체 시간당 400개와 월 사용량에도 포함한다. 구조 검증 재시도 전에도 처리량을 다시 검사한다. schema 8의 `meetingDraftRuns`는 실행·계량 메타데이터만 저장하고 파일 원문과 결과 초안은 저장하지 않는다. 회의 생성과 공유는 사용자가 검토한 양식으로 별도 실행한다.
