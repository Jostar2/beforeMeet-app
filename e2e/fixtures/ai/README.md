# 고정 AI 응답 (테스트 모드 전용)

`BM_TEST_MODE=1` 이고 `BM_AI_TRANSPORT=fixture` 일 때만 서버가 `FixtureTransport`(`src/ai/transport.ts`)를 고른다. 그 밖에서는 이 파일들을 읽지 않는다. 폴더는 `BM_AI_FIXTURE_DIR`로 바꿀 수 있다(기본 `e2e/fixtures/ai`).

출력은 실제 경로와 똑같이 zod 스키마 검증과 근거 검증(`src/ai/stages/*.ts`)을 거친다. 모든 문장은 `[고정 응답]`으로 시작해 화면에서 구분된다.

## 파일
| 파일 | 단계 | 쓰는 때 |
|---|---|---|
| `extract.json` | 입장 후보 추출 | `run-extraction` |
| `cases.json` | 사례 만들기 | `generate-cases` |
| `compare.json` | 안건 비교 | `run-comparison` (agendaId 있음) |
| `compare.goal.json` | 목적 비교 | `run-comparison` (agendaId null). 없으면 `compare.json` |
| `align.json` | 직접 답변 정렬 | `run-align` (안건에 공유 입장 2명 이상) |
| `decision-draft.json` | 결정문 초안 | `draft-decision` |

## 자리표시자
문자열 값 **전체**가 `$경로`이면 그 단계 입력 객체에서 경로의 값으로 바꾼다. 값의 타입(문자열, 숫자, 배열)을 그대로 넣는다. 문자열 일부에 섞인 `$`는 바꾸지 않는다.

- 경로 문법: `$이름(.이름 | [숫자])*`. 예: `$agenda[0].id`, `$artifacts[0].id`, `$participants[1].cards[0].id`, `$cases[0].answers[1].participantId`.
- 경로가 입력에 없으면 그 실행은 `ai_failed`로 실패하고 오류 문장에 자리표시자를 적는다. 조용히 비우지 않는다.

## 단계별 입력 형태 (경로의 뿌리)
- extract: `purpose{goal,nonGoals,successCriteria}`, `agenda[]{id,question,context}`(position 순), `me{participantId,roleLabel}`, `artifacts[]{id,name,kind,lines[]}`(요청한 순서).
- cases: `purpose`, `agenda{id,question,context}`, `participants[]{id,name,roleLabel,cards[],goalCards[]}`. 그 안건에 shared 카드가 있는 참석자만, 참석자 createdAt·id 순(회의 생성 때 입력한 순서, 여는 사람 먼저. 다른 단계의 `participants[]`도 같다). `cards[]{id,kind,text,revision}`.
- compare(안건): `scope:"agenda"`, `purpose`, `agenda`, `participants[]{id,name,roleLabel,cards[]}`(그 안건 카드가 있거나, 공개된 답·거절된 바꿔 말하기를 쓴 참석자), `cases[]{id,scenario,question,answers[]{id,participantId,stance,answer,reason,cardIds,revision}}`(revealed만), `rejectedParaphrases[]`.
- compare(목적): `scope:"goal"`, `purpose`, `agenda:null`, `participants[]{…,cards[]}`(목적 이해 카드가 있는 참석자), `cases:[]`.
- decision-draft: `agenda{id,question,context,ownerId}`, `divergences[]`(그 안건의 accepted), `participants[]`, `cards[]`, `answers[]`(인용된 것만). 이 파일은 id 자리표시자가 없다.

## e2e 시나리오가 맞춰야 할 조건
- extract: 작업물 1개 이상, 안건 1개 이상, 첫 작업물 1번 줄이 빈 줄이 아니어야 한다(빈 줄이면 근거가 버려져 "확인 필요"로 남는다).
- cases: 그 안건에 shared 카드를 낸 참석자 2명 이상.
- compare(안건): 그 안건의 첫 공개 사례에 답 3개 이상, `participants[0]`·`participants[1]` 모두 그 안건 카드가 있어야 한다. 1번 후보는 첫 답과 세 번째 답(제출 순서)을 인용한다. 합성 회의(씨앗·e2e)에서는 PM과 백엔드처럼 실제로 다른 답을 가리키도록 백엔드가 세 번째로 답한다.
- compare(목적): 목적 이해 카드를 낸 참석자 2명 이상(실행 조건과 같다).
- decision-draft: 그 안건에 accepted 갈린 지점 1개 이상(실행 조건과 같다).

## 기대 결과
- extract: 후보 3개(pending). 1·2번은 첫 작업물 1번 줄 인용, 3번은 근거 없음으로 "확인 필요". 같은 문장은 다시 뽑아도 새로 만들지 않는다.
- cases: 사례 2개(draft). 1번 판별력 있음, 2번 "판별력 낮음"(distinctGroups 1).
- compare(안건): 후보 2개(constraint/inform, priority/decide). compare(목적): goal/clarify-goal 1개.
- decision-draft: 결정 초안 1개(origin ai-draft).

- align: `purpose`, `agenda`, `owner`, `participants[]{id,name,roleLabel,statements[]{id,type,kind,text,revision}}`, `missing[]`. 실제 공유 카드 ID 두 개를 인용한 decide 제안 1개를 반환한다. `tests/response-flow.test.ts`가 직접 답변 제출부터 AI 실행·수락·근거 변경·재정렬까지 검증한다.
