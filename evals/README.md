# 합성 시나리오 평가

기준: `docs/spec/ai.md` "평가". 테스트가 아니라 지표를 남긴다. 실제 게이트웨이를 부르므로 비용이 들고, 수동으로만 돌린다.

```
npm run eval -- --dry                     # 게이트웨이 없이 파이프라인만 확인(고정 응답, 비용 0)
npm run eval                              # 전체 1회, 실제 게이트웨이
npm run eval -- --scenario delete-meaning # 시나리오 하나
npm run eval -- --runs 3                  # 같은 시나리오 반복(편차 확인)
npm run eval -- --budget 5                # 예산 상한 USD(기본 3, 0이면 없음)
```

결과: `evals/results/<시각>.json`(원자료)과 `<시각>.md`(요약). `--dry`면 이름 끝에 `-dry`. 폴더는 gitignore.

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
4. 시뮬레이션 참석자(`lib/sim.ts`, gpt-6-luna/low): 역할 × 안건마다 따로 1회 호출. 그 역할의 페르소나·작업물·자기가 공유한 카드와 열린 사례만 본다(남의 카드·답 없음). 출력은 `answer-case`로 낸다. 모든 답이 모이면 제품이 자동 공개한다. 못 받은 답이 있으면 여는 사람이 강제 공개(미제출 기록).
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

## 채점 (`lib/judge.ts`, gpt-6-astra/high)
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

## 비용
`/v1/responses` 스트림은 비용 헤더를 주지 않는다. 그래서 토큰 × 단가로 추정한다(`lib/calls.ts` `PRICES`, 2026-11-01 chat 경로 비용 헤더로 역산: 1M 토큰당 입력/출력 luna $0.1/$0.5, sol $2/$10, astra $10/$50). 출력 토큰에는 추론 토큰이 들어 있다. 예산 상한(`--budget`)을 넘을 호출은 보내지 않고 실패로 기록한다(결과의 `budgetRefused`).

## 보안
키는 `src/server/settings.ts readApiKey`가 읽고 `LabGatewayTransport` 안에서만 쓴다. 평가 코드는 키·헤더를 다루지 않고, 오류 문장은 `redact`를 거쳐 저장한다. 결과에는 원문 대신 입력 요약(역할·작업물 이름·줄 수·개수)을 남긴다. 단, 추출 후보 문장·공유 카드·사례·답은 결과 JSON에 들어간다(전부 합성 자료).
