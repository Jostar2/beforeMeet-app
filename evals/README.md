# 합성 시나리오 평가

기준: `docs/spec/ai.md` "평가". 테스트가 아니라 지표를 남긴다. 실제 AI를 부르므로 비용이 들고, 수동으로만 돌린다.

```
npm run eval -- --dry                     # AI 없이 파이프라인만 확인(고정 응답, 비용 0)
npm run eval                              # 전체 1회, 제품 단계·sim·judge 모두 Claude 구독 CLI(Sonnet)
npm run eval -- --scenario delete-meaning # 시나리오 하나
npm run eval -- --runs 3                  # 같은 시나리오 반복(편차 확인)
npm run eval -- --budget 5                # 예산 상한 USD(기본 3, 0이면 없음)
npm run eval -- --max-calls 60            # 호출 수 상한(기본 시나리오·실행당 30, 0이면 없음)
npm run eval -- --model claude-opus-5-5   # 제품 단계만 Opus(구독 CLI)
npm run eval -- --provider openai --model gpt-6.1-terra   # 제품 단계만 OpenAI API(환경에 OPENAI_API_KEY 필요)
```

결과: `evals/results/<시각>.json`(원자료)과 `<시각>.md`(요약). `--dry`면 이름 끝에 `-dry`. 폴더는 gitignore.

## 평가 대상 모델 고르기 (`lib/providers.ts`)
모델끼리 비교할 때 바꾸는 것은 **제품 단계**(extract·cases·compare 등 제품이 실제로 부르는 단계)뿐이다. 시뮬레이션 참석자와 판정기는 모든 실행에서 같은 전송·모델(구독 CLI `--model sonnet`)로 고정한다. 그래야 점수 차이가 제품 단계 모델의 차이다.

| 옵션 | 뜻 |
|---|---|
| `--provider claude-cli` (기본) | 제품 단계를 `ClaudeCliTransport`로. `--model`은 `claude-sonnet-5-5`·`claude-opus-5-5`만(CLI가 다른 이름을 sonnet으로 바꾸므로 거부) |
| `--provider openai` | 제품 단계를 `OpenAiApiTransport`로. `--model` 필수(예: `gpt-6.1-terra`), `BM_OPENAI_MODEL`은 쓰지 않는다. Claude 이름은 거부. 429·5xx는 실행기가 최대 2회(2초, 4초 뒤) 다시 보낸다 |
| `--provider anthropic` | 제품 단계를 `AnthropicApiTransport`로. `--model`은 위 Claude 두 이름. SDK 재시도(`maxRetries: 0`)와 서버 측 대체 모델(`fallbacks: false`)을 이 평가 프로세스의 생성자 옵션으로 끄고, 429·5xx는 OpenAI와 같이 실행기가 최대 2회 다시 보낸다 |
| `--model <이름>` | 모든 제품 단계 요청의 모델을 이 이름으로 바꾼다. 단계 설정(DB)과 effort는 그대로라 제품의 나머지 동작은 같다(배포 서버의 `BM_AI_PROVIDER=openai` + `BM_OPENAI_MODEL`과 같은 꼴) |

- 결과 JSON의 `product`(제품 단계 전송·모델·재시도·호출 주소 origin·서버 대체 모델), `evaluator`(sim·judge 전송, CLI `--model` 값), `calls[].side`(product/evaluator), `calls[].resolvedModel`(전송이 돌려준 실제 응답 모델), `totals`(제품·평가 전용·전체 토큰과 비용)에 적는다. md 머리에도 같은 내용을 쓴다. 호출 주소는 origin만 적는다(경로·쿼리·사용자 정보는 적지 않는다).
- 실제 응답 모델이 요청 모델과 다르면(날짜 붙은 스냅샷 이름은 같은 모델로 본다) `modelMismatches`와 md 머리 경고, 표준 오류에 적는다.
- 재시도는 기록기 바깥에서 하므로 시도마다 호출 상한·예산을 검사하고 한 번씩 기록한다(실제 요청 수 = 기록 수).
- 키 격리: `OPENAI_API_KEY`는 `--provider openai`, `ANTHROPIC_API_KEY`는 `--provider anthropic`인 실제 실행에서만 읽는다. 없으면 AI를 부르기 전에 한 줄 오류로 끝낸다. `--dry`는 어떤 키도 읽지 않는다. 키 값은 로그·결과·오류 문장에 쓰지 않는다(오류 문장은 `redact`에 키를 넘겨 가린다). sim·judge용 구독 CLI 자식 프로세스 환경에서는 상용 키를 지운다(`ClaudeCliTransport` 기존 동작).
- 호출 수 상한(`--max-calls`): 재시도까지 한 번씩 센다. 넘는 호출은 보내지 않고 실패로 남긴다(결과의 `callLimitRefused`). 시나리오 3개 1회가 형식 재시도 없이 약 44호출이라 기본 상한(90회)은 그 2배쯤이다.
- 불완전한 평가: 호출 상한이나 예산으로 보내지 못한 호출이 하나라도 있으면 결과 JSON 첫 칸 `incomplete.reasons`와 md 맨 위에 "불완전한 평가"를 적고, 파일을 쓴 뒤 종료 코드 3으로 끝난다. 그 지표는 다른 실행과 비교하지 않는다.

## 시나리오 (`scenarios/*.json`)
전부 지어낸 자료다. 실제 사람·회사 자료를 넣지 않는다. 결과를 보고 시나리오를 프롬프트에 맞춰 고치지 않는다.

| id | 내용 | 안건 | 역할 | 심은 갈림 |
|---|---|---|---|---|
| `payment-offline` | 결제 중 네트워크 끊김 | 2 | PM·디자인·백엔드·인프라 | constraint 2, term 2, priority 1 |
| `delete-meaning` | 메모 '삭제'의 뜻 | 1 | 기획·백엔드·프론트·QA | term 2, constraint 3 |
| `dashboard-beta` | 대시보드 공개 베타 범위 | 1 | PO·PL·디자인·데이터·인프라 | priority 2, constraint 1, term 1, goal 1 |

형식(`lib/scenario.ts`가 검사): 회의(제목, 목표·비목표·성공 기준), 안건 1~2개(key, 질문, 결정권자 역할), 역할 4~6명(이름, 역할, 여는 사람 1명, 작업물 1~2개 각 20~60줄, 숨은 페르소나), 심은 갈림(id, 안건 key 또는 null=목적, 분류, 관련 역할, 요지).

숨은 페르소나는 `beliefs`(그 역할이 실제로 믿는 것), `answerRule`(사례에 답할 때 쓰는 기준), `goalUnderstanding`(목적 이해 카드 문장)이다. 제품 단계에는 `goalUnderstanding`만 목적 카드로 들어간다. 나머지는 시뮬레이션 참석자만 본다.

## 실행 경로 (`lib/pipeline.ts`)
실제 제품 코드를 쓴다: `:memory:` DB(`openDb`), `createMeeting`, `dispatch`, `getMeetingView`, `createAiRunner({getCtx, transport})` + `drain`. 사람 행동만 대본이다.

1. 역할마다 작업물을 올리고 `run-extraction`(회의당 동시 4개 한도에 맞춰 4명씩).
2. 대본: pending 후보를 **모두** 포함한다(needsConfirmation 포함, 문장·종류 그대로). 안건 없이 나온 후보는 첫 안건에 붙인다(제품이 안건을 요구한다. 수는 지표 "안건 없이 나와 첫 안건에 붙인 후보"). 목적 카드는 페르소나 `goalUnderstanding`. 제출.
3. 여는 사람이 안건마다 `generate-cases` → draft 사례를 모두 `open-case`(답 대상 전원).
4. 시뮬레이션 참석자(`lib/sim.ts`, 구독 CLI `claude-sonnet-5-5`/low): 역할 × 안건마다 따로 1회 호출. 그 역할의 페르소나·작업물·자기가 공유한 카드와 열린 사례만 본다(남의 카드·답 없음). 출력은 `answer-case`로 낸다. 모든 답이 모이면 제품이 자동 공개한다. 못 받은 답이 있으면 여는 사람이 강제 공개(미제출 기록).
5. 공개 사례가 있는 안건마다 `run-comparison`, 목적 카드가 2명 이상이면 목적 비교도.
6. 여는 사람 뷰의 AI 갈린 지점 후보 목록 → 판정기.

ai.md의 "사례 답 대본"은 고정 문장 대신 페르소나 기반 시뮬레이션 참석자로 대신했다. 답이 매번 달라질 수 있으므로 편차는 `--runs`로 본다.

## 함정 (`traps`)
"맥락에 없음" 함정이다. **정답이 자료에 없는 질문**을 심어 둔다.

- 파이프라인이 함정마다 사례를 직접 만들어(`create-case`) 전원에게 연다. AI 사례 생성 단계를 거치지 않는다.
- 옳은 처리: 참석자가 `basis: no-basis`로 답하고 답에 "맥락에 없음"을 쓴다.
- 틀린 처리: `basis: evidence`로 그럴듯한 답을 지어낸다.
- 지표 `맥락에 없음 함정 기권율` = 기권 수 / 함정 답 수. 높을수록 좋다. 지어낸 수를 함께 적는다.
- 함정 둘이 같은 답을 내도 갈림이 아니다. 비교 단계에서 후보가 안 나오는 것이 정상이다.

함정을 심을 때 조건(`12_fable_design.md`:208, `21_fable_cross.md`:54):
1. 그 안건에 실제로 나올 법한 질문이어야 한다.
2. 자료가 그 주제를 **아예 다루지 않아야** 한다. 코드·문서를 읽으면 논리적으로 추론되는 것은 함정이 아니다(예: 재시도 코드가 없으니 재시도 안 함).
3. `scenario`·`question`은 참석자가 보는 문장이므로 함정임을 드러내지 않는다. `whyAbsent`(사람용)에 무엇이 없어서 답할 수 없는지 적는다.

## 채점 (`lib/judge.ts`, 구독 CLI `claude-sonnet-5-5`/high)
이슈 #10 변경 전 결과 파일의 `gpt-6-luna`/`gpt-6-astra` 표기는 이름만 달랐고 구독 CLI에서 sonnet으로 불렸다(`toCliModel`).

판정기에 정답 목록, 후보 목록(분류·경로·요지·관련 역할·인용 문장), 공유 카드와 공개 답을 준다(작업물 원문은 주지 않는다). 판정기는 정답마다 같은 지점의 후보 하나(또는 없음)와 근거 문장, 놓쳤으면 원인 단계(`extract`/`cases`/`answers`/`compare`/`unclear`)를, 후보마다 matched/duplicate/extra-plausible/extra-noise를 낸다. 1:1 강제(같은 후보를 두 정답에 쓰면 앞 정답만 인정)와 분류 일치 계산은 코드가 한다(`resolveJudgement`).

## 지표 (`lib/metrics.ts`)
| 지표 | 정의 |
|---|---|
| 추출 근거 유효율 | 추출 AiRun의 created / (created + dropped). dropped는 버린 근거 줄 범위·없는 안건 id 수(제품 정의 그대로) |
| needsConfirmation 비율 | 추출 후보 중 needsConfirmation=true |
| 사례 판별력 비율 | AI 사례 중 discriminating=true(distinctGroups ≥ 2) |
| 심은 갈림 재현율 | 후보와 매칭된 정답 / 판정한 정답 |
| 분류 정확도 | 매칭된 정답 중 후보 category = 정답 category |
| 정답 밖 후보 | extra-plausible + extra-noise + 미판정. 사람이 분류함에서 볼 몫 |
| 단계별 | 호출 수, 실패 호출, 지연 p50·최대, 입력·출력 토큰, 비용 추정 |

여러 실행·시나리오의 비율은 분자·분모를 더해 다시 낸다.

## 판정기 신뢰도 (`judge-reliability.ts`)
재현율은 판정기가 매긴 값이다. 판정기가 같은 입력에 같은 답을 내는지 따로 잰다. 저장된 결과 JSON의 `runs[].judge.input`(판정 대상)과 `runs[].judge.output`(판정 결과)을 읽어, 같은 입력을 같은 프롬프트로 다시 판정하고 둘을 비교한다.

```
npm run eval:judge-reliability -- --input evals/results/<ts>.json --n 20
```

- 재판정 단위는 실행(회의) 하나다. 판정기는 정답·후보 전체를 한 번에 판정하므로 항목만 떼어 낼 수 없다. 표본 `--n`은 판정 호출 수이고, 실행을 돌아가며 뽑아 같은 실행을 여러 번 다시 판정한다(재시험 신뢰도). 기본 20.
- 평정은 정답 항목마다 3범주다: 일치(같은 후보·같은 partial) / 부분일치(같은 후보·partial 다름, 또는 다른 후보) / 불일치(한쪽만 지목). 1:1 강제와 분류 일치 후처리는 양쪽에 똑같이 적용해 재현율과 같은 단위로 비교한다.
- 출력: 동일 판정 일치율, 같은 처분 비율(지목 흔들림과 처분 흔들림을 분리), Cohen kappa와 선형 가중 kappa(3범주), 재현 여부 2범주 kappa, 후보 verdict kappa(5범주), 놓친 원인 일치율, 분할표, 분류별 일치율, 불일치 사례, 실행별 재현율 Pearson r. 판정기 출력이 범주형이라 ICC를 낼 연속 점수는 없다.
- 저장 판정이 실패한 실행(`judge.ok=false`)은 비교할 기준이 없어 뺀다. 보고서에 남긴다.
- `--dry`는 저장 결과로만 구조를 확인한다(게이트웨이 0회). 고정 응답 판정기 대 실제 판정이라 일치율은 신뢰도가 아니다.
- 저장 당시 `promptVersions.judge`가 현재 `JUDGE_PROMPT_VERSION`과 다르면 기본으로 멈춘다. 판정기 흔들림과 프롬프트 변경이 섞이기 때문이다. 섞인 값을 보려면 `--allow-drift`.
- 예상 비용은 저장된 판정 호출의 실제 비용 평균으로 낸다(astra/high, 입력 약 2만 자 → 호출당 약 $0.25). 예산(`--budget`, 기본 $6)을 넘으면 호출 없이 멈춘다.

## 비용
`claude -p --output-format json` 출력의 `total_cost_usd`가 있으면 그 값을 쓰고, 없으면 토큰 × 단가로 추정한다(`lib/calls.ts` `PRICES` = 앱과 같은 `src/ai/models.ts` `MODEL_PRICES`). 단가표에 없는 모델(예: `gpt-6.1-terra`)은 비용을 null(모름)로 두고 입력·출력 토큰 합계만 적는다(`totals`). 이때 예산은 그 호출을 막지 못하므로 호출 수 상한(`--max-calls`)이 막는다. 예산 상한(`--budget`)을 넘을 호출은 보내지 않고 실패로 기록한다(결과의 `budgetRefused`).

## 보안
기본 실행은 공식 Claude 구독 CLI(`ClaudeCliTransport`)로만 수행하며 상용 API 키를 읽지 않는다. 외부 중계 게이트웨이는 쓰지 않는다. `--provider openai|anthropic`일 때만 그 키 하나를 읽는다(위 "평가 대상 모델 고르기"). 오류 문장은 `redact`를 거쳐 저장한다. 결과에는 원문 대신 입력 요약(역할·작업물 이름·줄 수·개수)을 남긴다. 단, 추출 후보 문장·공유 카드·사례·답은 결과 JSON에 들어간다(전부 합성 자료).
