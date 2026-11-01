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

공통: 게이트웨이는 지원하지 않는 파라미터를 400 없이 무시한다. 그래서 **모든 출력을 zod로 검증**한다. 실패하면 같은 모델로 1회 재시도(검증 오류를 프롬프트에 붙임), 그래도 실패하면 AiRun `failed`와 오류 메시지를 화면에 그대로 보인다. 조용히 비우지 않는다. 호출 제한 시간 9분.

## 단계
| 단계 | 기본 모델 / 강도 | 입력 (이것만) | 출력 | 결과 상태 |
|---|---|---|---|---|
| `extract` | gpt-6-sol / low | 회의 목적, 안건 목록, 본인 역할, **본인** 작업물(줄 번호 붙임) | 입장 후보[]: agendaId?, kind, text, evidence[{artifactId,startLine,endLine}], needsConfirmation | StanceCandidate `pending`, privateTo 본인 |
| `cases` | gpt-6-astra / medium | 목적, 안건 1개, 그 안건의 shared 카드(역할·카드 id·문장) | 사례 2~4개: scenario, question, rationale, predicted[{participantId, answer, cardIds}], distinctGroups | Case `draft`, discriminating = distinctGroups ≥ 2 |
| `compare` | gpt-6-astra / high | 목적, 안건 1개(또는 목적 비교), 공개된 사례와 답, shared 카드, 거절된 바꿔 말하기 | Divergence 후보[]: category, summary, participantIds, citations[Ref], route, inform? | Divergence `candidate` |
| `decision-draft` | gpt-6-luna / low | 안건, accepted Divergence, 인용된 카드·답 | statement, rationale, dissent?, consequences?, confirmation? | Decision `draft`, origin `ai-draft` |

단계별 모델·강도는 설정(settings 테이블)에서 바꾼다. 설정 화면은 모델 목록과 계열별 구조화 방식, "effort 적용 확인 불가" 경고를 보여 준다.

## 근거 처리 규칙
- 모델은 줄 번호와 id만 고른다. 인용 문장은 **앱이** 원문·카드에서 잘라 붙인다(옛 저장소 `ai.ts`의 방식).
- 검증: agendaId·artifactId·cardId·participantId가 입력에 실제 있던 것인지, 줄 범위가 원문 안인지, 공유 단계 인용이 shared 카드/공개 답인지. 틀린 근거는 버리고, 근거가 0개가 된 항목은 `extract`면 `needsConfirmation=true`로 남기고 다른 단계면 버린다. 버린 수는 AiRun에 기록하고 화면에 보인다.
- `cases`, `compare`, `decision-draft`는 Artifact와 StanceCandidate를 절대 입력에 넣지 않는다(권한 경계). 코드에서 입력 조립 함수가 shared 데이터만 받도록 타입으로 막는다.

## 프롬프트 원칙
- 시스템 지시: 역할(사전 조율 분석기), 하지 말 것(합의 결론 내리기, 누가 옳은지 판정, 입력에 없는 사실 만들기), 출력 언어(한국어), 분류 정의(product.md 표).
- `cases`: "두 해석이 실제로 다른 답을 내는 구체 상황"만. 정책과 코드가 같은 답을 내는 사례는 판별력이 없다. predicted에서 서로 다른 답 묶음 수를 스스로 센다.
- `compare`: 답이 같은데 이유가 다른 것도 찾는다(`term` 후보). 한 역할만 다른 답을 낸 경우 그 역할의 제약이 원인인지 본다(`constraint`). 정보를 다 알아도 갈리면 `priority`. route는 `constraint`→`inform`, `priority`→`decide`, `goal`→`clarify-goal`을 기본으로 제안한다.
- 프롬프트 파일은 `src/ai/prompts/*.ts`에 버전 상수와 함께 둔다. 프롬프트를 바꾸면 버전을 올리고 평가를 다시 돌린다.

## 전송 계층 (테스트 경계)
- `AiTransport` 인터페이스 하나. 실제 구현 `LabGatewayTransport`. 테스트 구현 `FixtureTransport`는 `BM_TEST_MODE=1`이고 `BM_AI_TRANSPORT=fixture`일 때만 서버가 고른다. 이때 모든 화면 상단에 "테스트 모드: 고정 AI 응답" 띠가 보인다.
- 단위 테스트는 transport를 직접 주입한다.

## 평가 (`npm run eval`)
- `evals/scenarios/*.json`: 합성 회의(목적, 안건, 역할 4~6명, 역할별 작업물 텍스트, 사례 답 대본, 심어 둔 갈림 정답: 분류·관련 역할·요지).
- 실행: 실제 게이트웨이로 extract → (대본으로 후보 포함) → cases → (대본 답) → compare. 결과를 정답과 비교한다. 의미 일치 판정은 별도 모델(기본 gpt-6-astra high) 판정기로 한다.
- 지표: 추출 근거 유효율, 사례 판별력 비율, 심은 갈림 재현율·분류 정확도, 정답에 없는 후보 수(사람이 볼 몫), 단계별 지연·비용.
- 결과는 `evals/results/<시각>.json`과 요약 `evals/results/<시각>.md`. 결과 폴더는 git에 넣지 않는다. 평가는 비용이 들므로 수동 실행만 한다.
- 시나리오에는 실제 사람·회사 자료를 넣지 않는다.
