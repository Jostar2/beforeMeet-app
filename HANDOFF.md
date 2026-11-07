# 핸드오프

이 문서는 2026-11-03에 재작성됐다. 이전 판에는 "6 commits ahead", 마지막 커밋 `ae0fc93`, "claude-sonnet·claude-opus", "추론 강도 5단계", "판례집 검색 없음", "시나리오 1개"가 적혀 있었으나 모두 실제와 다르다. 아래 내용은 2026-11-03에 저장소에서 직접 확인한 값이다.

## 현재 상태

### 브랜치·커밋
| 항목 | 값 | 확인 방법 |
|---|---|---|
| 브랜치 | `redesign/pre-meeting` | `git branch --show-current` |
| main 대비 앞선 커밋 | 30 | `git rev-list --count main..HEAD` |
| main | `faa2b5d` (이전 제품) | `git rev-parse --short main` |
| 마지막 커밋 | `f5797bb docs: 핸드오프 문서 추가` | `git log -1 --oneline` |

### AI 모델·추론 강도
- 단계별 기본 모델은 gpt-6 계열이다. `src/ai/models.ts`의 `STAGE_DEFAULTS`:
  - `extract` → `gpt-6-sol`, effort `low`
  - `cases` → `gpt-6-astra`, effort `medium`
  - `compare` → `gpt-6-astra`, effort `high`
  - `decision-draft` → `gpt-6-luna`, effort `low`
- 추론 강도는 4단계다. `EFFORTS = ["low", "medium", "high", "xhigh"]` (`src/ai/models.ts`). `max`는 없다.
- 호출 계열은 모델 이름으로 고른다(`modelFamily`). `gpt-`/`codex` → openai, `claude-` → anthropic, `gemini-` → gemini. 모르는 이름이면 호출하지 않는다.
- 전송 경로는 모두의 AI 실험실 게이트웨이(`https://gateway.aitestbed.kr`) 하나다. Fable 전환은 이미 끝난 일이므로 해당 체크리스트는 이 문서에서 삭제했다.

### 테스트·평가
| 항목 | 값 | 근거 |
|---|---|---|
| 단위 테스트 | 322 | `tests/*.test.ts` |
| e2e spec 파일 | 4 (`a11y`, `flow`, `privacy`, `visual`) | `e2e/` |
| e2e 측정(실행되는 test) | 14 (a11y 6단계 + flow 1 + privacy 1 + visual 6화면) | `e2e/a11y.spec.ts`의 `STAGES`, `e2e/visual.spec.ts`의 `SCREENS` |
| 합성 시나리오 | 3 (`payment-offline`, `delete-meaning`, `dashboard-beta`) | `evals/scenarios/` |
| e2e 포트 | 3020 (개발 3010과 분리) | `playwright.config.ts` |

### 구현 완료 항목
- 판례집 거르기·검색: 상태·분류·역할·검색어를 한 줄에 두고 서버로 보낸다. `src/ui/casebook/CasebookScreen.tsx`.
- MCP 서버: `list_meetings`에 단계·제출 인원·본인 제출 상태·공유 카드 수를 담는다. `mcp-server/{README,EXAMPLES}.md`.
- RFC 입장 추출 검증: RFC 4021·3128. Precision·Recall 100%, F1 1.0. 문서 `test-data/`.
- 화면 기준선(e2e visual): macOS 기준 이미지 6장만 있다(`e2e/__screenshots__/visual.spec.ts/*-darwin.png`).

## 남은 일

### 1. AI provider 기준 — 해결됨 (2026-11-03)
게이트웨이 단일(2026-11-01 결정)을 기준으로 삼아 코드를 문서에 맞췄다. `readApiKey()`는 이제 `LAB_API_KEY` → macOS 키체인 `aitestbed-team-key`만 본다. `OPENAI_API_KEY`·`ANTHROPIC_API_KEY`는 읽지 않는다.
이유는 문서 불일치만이 아니라 실제 결함이었다. `LabGatewayTransport`는 주소를 항상 `gatewayBaseUrl()`로 잡고 다른 엔드포인트 분기가 없다(`src/ai/transport.ts:357`). 그 상태에서 개인 OpenAI 키가 셸에 남아 있으면 그 키를 게이트웨이 Bearer로 보내 401이 나고, 키체인의 팀 키를 가로챈다.
회귀 테스트: `tests/ai-transport.test.ts` "readApiKey: 게이트웨이 단일이므로 OPENAI_API_KEY·ANTHROPIC_API_KEY는 집지 않는다".
근거: `src/server/settings.ts:99-108`, `AGENTS.md`, `docs/spec/product.md` "AI 경로"

### 2. `product.md`의 MCP 범위 — 해결됨 (2026-11-03)
MCP 서버를 v0 범위에 포함한다. `docs/spec/product.md`의 "들어감"에 추가하고 "안 들어감" 줄에서 제거했다.

### 3. 기준선 봉인·평가셋 v0 — 해결됨 (2026-11-04)
평가셋 v0는 시나리오 3개(`payment-offline`, `delete-meaning`, `dashboard-beta`) + "맥락에 없음" 함정 6건으로 확정. 2026-11-03T07:26:39Z 실행(커밋 `09964d0`, 프롬프트 v2) 결과를 `evals/baseline/v0-baseline.{json,md}`로 봉인(커밋 `d7ef768`). 재현율 93%, 함정 기권율 100%, 단계 실패 0. 프롬프트·모델을 바꾸면 이 기준선과 비교한다. 기준선 교체는 새 디렉터리(`v1-baseline/`)로, v0를 덮어쓰지 않는다.
근거: `evals/baseline/README.md`, `evals/scenarios/`

### 현재 미결
- 리눅스 스크린샷 기준선(남은 일 5번)
- 7절 1번(직접 겪은 동상이몽 사건)·2번(파일럿 팀) 답 — 측정 불가 구간
- 7절 4번(제품 형태): 독립 웹 외 스킬·CLI + 얇은 웹도 허용. 기준선을 못 이기면 스킬·플러그인으로 전환(30_종합.md:86).

### 4. 390px 재측정 — 해결됨 (2026-11-04)
`npm run ui:audit`로 1280×860·390×844 전체 64화면 측정. 실패 0/64. 390px 최대 화면 높이 1.81(org-precedent·par-precedent), 글자 크기 4종·굵기 2종 기준 합격. 결과: `ui-audit/results/2026-11-04T02-32-01-733Z/`.
근거: `scripts/ui-audit.mjs`, `docs/spec/ui-rules.md`

### 5. 리눅스 스크린샷 기준선
화면 기준선 이미지는 darwin 것만 있다. 리눅스에서 e2e를 돌리면 기준 이미지가 없어 실패한다.
근거: `e2e/__screenshots__/visual.spec.ts/`, `playwright.config.ts`

### 6. main 병합 — 해결됨 (2026-11-04)
`npm run verify` (lint·typecheck·단위 322·e2e 14) 모두 통과 확인 후 `redesign/pre-meeting`을 main에 --no-ff 병합(커밋 `608764a`). e2e flow 플리키(datalist 열린 채 안건 입력)도 함께 수정(`0051c5b`).
근거: `git log --oneline main`, `docs/spec/harness.md`
