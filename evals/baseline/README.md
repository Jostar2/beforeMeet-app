# 평가 기준선 v0

봉인된 기준선이다. 프롬프트·모델을 바꾸기 전 비교 기준으로 쓴다. `evals/results/`는 gitignore라 저장소에 안 남기 때문에, 이 디렉터리로 고정 복사본을 둔다.

## 기준선 실행

| 항목 | 값 |
|---|---|
| 원본 결과 | `evals/results/2026-11-03T07-26-39Z.{json,md}` (로컬만) |
| 봉인 복사본 | `v0-baseline.json`, `v0-baseline.md` (저장소 추적) |
| 실행 커밋 | `09964d0` (남은 시나리오 2개에 함정 4건 추가) |
| HEAD | `1db6ac2` — 평가 시작 로그만 고침. AI 파이프라인 무관, 기준선 유효 |
| 모드 | gateway 1회, 예산 $3, 비용 추정 $2.951 |

## 프롬프트·모델

- 프롬프트: extract=extract-v2, cases=cases-v2, compare=compare-v2, decision-draft=decision-draft-v2, sim=sim-v2, judge=judge-v1
- 제품 모델: extract=gpt-6-sol/low, cases=gpt-6-astra/medium, compare=gpt-6-astra/high, decision-draft=gpt-6-luna/low
- 평가 전용: sim=gpt-6-luna/low, judge=gpt-6-astra/high

## 평가셋 v0

시나리오 3개: `payment-offline`, `delete-meaning`, `dashboard-beta` (`evals/scenarios/`).
함정: "맥락에 없음" 함정 각 시나리오 2건(총 6건). 정답 15개(갈림 후보 기준), 역할 4~5명.

## 기준선 지표 (전체)

| 지표 | 값 |
|---|---|
| 심은 갈림 재현율 | 93% (14/15) |
| 분류 정확도(매칭 중) | 86% (12/14) |
| 맥락에 없음 함정 기권율 | 100% (26/26) |
| 추출 근거 유효율 | 97% (76/78) |
| 사례 판별력 비율 | 100% (10/10) |
| 정답 밖 후보 | 10 (그럴듯 5 / 잡음 5) |
| 단계 실패 | 0 (extract/cases/sim/compare/judge 전부) |
| 호출 | 44회, 실패 0 |

## 봉인 규칙

- 이 기준선은 고정값이다. 프롬프트나 모델을 바꾼 뒤 새 평가 결과와 이 기준선을 비교한다.
- 기준선을 바꾸려면 새 디렉터리(예: `v1-baseline/`)를 만들고 변경 이유를 적는다. 기존 v0를 덮어쓰지 않는다.
- 평가셋(시나리오·함정)을 바꾸면 기준선도 다시 봉인한다.
- 비용이 드는 실제 게이트웨이 실행 결과이므로, 같은 프롬프트·같은 평가셋에서는 재실행하지 않고 이 값을 쓴다.
