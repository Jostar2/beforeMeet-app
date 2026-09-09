# Claude 독립 검토 안내

실행된 검토 결과: [2026-09-09 Claude 원문과 추가 확인 기록](reviews/README.md). 아래는 재검토에도 사용할 수 있는 기준과 방법이다.

기준일: 2026-09-09. 첫 구현의 독립 검토 후 M1 복구 수정과 M2 로컬 AI 통합을 진행했고, `fdd102a`에서 공개 앱의 검토팩 복사·답변 가져오기(#4)를 추가했다. 원격 반영과 최종 통합 검증 여부는 [STATUS.md](STATUS.md)에서 별도로 확인한다. 재검토에서는 [검토 후 수정 기록](reviews/2026-09-09-review-fixes.md)을 함께 읽는다. **기존 평가를 지지하는 것이 목표가 아니다. 코드·테스트·문서가 일치하는지 확인하고 다음 구현의 막힘을 찾아 달라.**

## 검토 대상과 기준점

- 작업 디렉토리: 이 파일을 포함한 저장소 루트 `beforeMeet/`.
- 저장소: https://github.com/Jostar2/beforeMeet-app · 소유자 **Jostar2**, private.
- 앱: https://beforemeet-app.vercel.app
- 최초 M1 구현 기준: `37e195ad1751d98bdb89b8c4234d74f518da0694`.
- 그 구현의 상태·스크린샷 기록: `5f4c36a3d995044199aa8196befbbf26bdfb772c`.
- Claude가 읽은 코드 복사본의 기준은 `ba28607`, 원문·추가 확인 기록은 `01e7275`다. 검토 후에는 앱과 테스트를 실제 수정했으므로 문서 변경만 있었다고 가정하지 않는다.
- 검토 시작 시 `git status --short`, `git log -5 --oneline`, `git diff 01e7275 -- src tests e2e package.json package-lock.json`으로 검토 이후 차이를 확인한다. 마지막 명령은 기준 커밋 이후 커밋된 변경과 현재 작업 트리 변경을 함께 보여준다. 최초 M1부터 비교하려면 기준을 `37e195a`로 바꾼다.
- 공개 앱의 검토팩 교환만 검토하려면 로컬 AI 통합·검증 기록의 기준 `fa70a33`에서 `git diff fa70a33 -- src tests e2e docs`를 읽는다. 미커밋 파일은 `git status`와 함께 직접 확인한다. 이 기준 커밋에 #4가 이미 들어 있다고 가정하지 않는다.

상위 작업실의 `repo/`와 `beforemeet-release-20260909/`는 기존 프로젝트다. 기존 브랜드·지원서·배포는 보존한다. 과거 HANDOFF나 CLAUDE 문서가 새 개발 위치를 덮어쓰지 않는다.

## 먼저 읽을 문서

1. [AGENTS.md](../AGENTS.md) — 작업 경계와 코드 변경 규칙.
2. [PRODUCT.md](PRODUCT.md) — 제품 문제, M1 범위, 완료 기준.
3. [STATUS.md](STATUS.md) — 실제 구현·검증 결과·제약.
4. [ARCHITECTURE.md](ARCHITECTURE.md) — 모듈 책임과 근거·버전 불변 조건.
5. [INFRASTRUCTURE.md](INFRASTRUCTURE.md) — Supabase 프로젝트 생성과 앱 미연동의 구분, 최신 비용 제약.
6. [ROADMAP.md](ROADMAP.md)와 [ADR 0002](decisions/0002-local-first-milestone.md) — 순서와 현재 선택의 대가.

브랜드를 검토해야 할 때만 [BRAND.md](BRAND.md)를 읽는다. 이번 검토에서 심볼이나 워드마크를 다시 설계할 필요는 없다. 전체 대화 이력·지원서 원문·환경변수 값은 검토에 필요하지 않다.

## 구현을 읽는 순서

| 경로 | 검토할 책임 |
| --- | --- |
| [model.ts](../src/core/model.ts) | 자료 버전, 근거, 메모, 확정 스냅샷의 관계 |
| [import.ts](../src/core/import.ts) | 실제 바이트 읽기, 경로 제외, 크기 제한, 해시·정규화·중복 |
| [review.ts](../src/core/review.ts) | 근거 검증, 사람의 확인, 변경 후 무효화, 확정·내보내기 |
| [storage.ts](../src/core/storage.ts) | IndexedDB 복원·저장 오류, ID/revision 비교, 원본 다운로드와 복구 스냅샷의 원자적 삭제 |
| [ai.ts](../src/core/ai.ts), [provenance.ts](../src/core/provenance.ts) | 요청/결과 계약, 최신 원문 대조, 일괄 추가·중복 방지·출처 검증 |
| [exchange.ts](../src/core/exchange.ts) | 검토팩 고정·복사 텍스트, 외부 JSON 답변·줄 근거 검증, 가져오기 출처와 중복 반영 |
| [local-ai.ts](../src/server/local-ai.ts), [route.ts](../src/app/api/local-ai/route.ts) | 고정 로컬 통신, 공개 환경 차단, 입력 예산·timeout·요청 캐시 |
| [LocalAiPanel.tsx](../src/components/LocalAiPanel.tsx) | 생성 미리보기·대기 중 변경·실패 보존·명시적 저장 |
| [ReviewPackPanel.tsx](../src/components/ReviewPackPanel.tsx) | 전체 전달 내용·복사 실패 대안, 답변 입력과 검증, 미리보기와 저장 분리 |
| [Workspace.tsx](../src/components/Workspace.tsx) | 비동기 저장 결과와 UI 상태, 실제 사용자 흐름·실패 복구 |
| [core.test.ts](../tests/core.test.ts), [storage.test.ts](../tests/storage.test.ts) | 공개 인터페이스로 확인하는 도메인·저장 동작 |
| [exchange.test.ts](../tests/exchange.test.ts), [exchange-storage.test.ts](../tests/exchange-storage.test.ts) | 외부 답변 형식/출처, 별도 pack CAS, 승인 보존, 원자적 삭제와 손상·운영 오류 구분 |
| [workspace.spec.ts](../e2e/workspace.spec.ts) | 실제 입력·파일 변경·여러 탭·모바일 시나리오 |
| [local-ai.spec.ts](../e2e/local-ai.spec.ts), [exchange.spec.ts](../e2e/exchange.spec.ts) | 로컬 생성 UI와 사용자 매개 교환 UI의 실제 입력·실패 처리; 테스트 더블과 실제 모델 실행 기록은 별도로 평가 |

## 우선 검토할 다섯 가지

1. **제품의 핵심 가치:** M2는 로컬에서 선택한 원문의 AI 초안을 실제 생성·검토한다. #4는 공개 앱에서 검토팩을 복사하고 사용자가 직접 가져온 답변을 검토하는 흐름이다. 외부 AI 사이트 자동 조작이나 서버 추론이 아니다. 여러 자료 간 관점 비교·의도 정렬은 아직 없다. [로컬 AI 범위](LOCAL_AI.md), [검토팩 구조](ARCHITECTURE.md#사용자-매개-검토팩-교환-4)와 실제 결과를 읽고 각각의 타당성을 검토하라. 한 단위의 완료를 전체 제품 완성으로 평가하지 말라.
2. **자료와 근거의 정확성:** 변경·재가져오기·사용자 제외·실패 버전에서도 원문 인용과 확인 상태가 일관적인가? raw bytes SHA-256과 줄바꿈을 정규화한 text를 구분하라. M2에서도 모델 응답·가져온 답변의 해시·ID·인용을 실제 원문과 대조해야 한다.
3. **저장과 복구:** 충돌/삭제/할당량 초과/손상 데이터의 복구 UX, 누적 버전의 저장 비용, 단일 프로젝트와 마지막 확정본만 남는 제약을 검토하라. 검토팩은 `active` Project와 별도 key로 저장하며, 준비·삭제는 기존 확정을 무효화하지 않아야 한다. 응답 반영에서는 프로젝트 revision과 검토팩의 같은 스냅샷을 한 write 트랜잭션에서 확인하는지 검사하라. pack 손상 때문에 정상 Project를 초기화하지 않는지, WebCrypto 운영 오류를 손상으로 오인해 삭제 권한을 발급하지 않는지 확인하라. 객체 형태 검증이 의미상 근거 일치를 보증한다고 가정하지 말라. 가져오기당 최대 200개, 파일당 1 MiB, 배치 읽기 예산 5 MiB이며 전체 프로젝트의 누적 상한은 아니다.
4. **AI와 서버 경계:** 선택적 `FindingProvenance`에서 직접 작성·앱이 관측한 로컬 생성·사용자가 가져온 외부 답변을 구분하라. 외부 서비스·모델 이름은 사용자의 자기 신고이고, 앱의 가져오기 시각은 생성 시각이 아니다. 요청/현재 원문/근거 재검증, 사람이 편집·확인하는 별도 단계, 같은 응답 재반영에서 기존 편집·확인 보존을 검토하라. 빈 응답은 저장하거나 반영 이력을 만들지 않는 정책이다. sourceLine 일치는 의미 정확성이나 실제 AI 실행 증명이 아니다. 로컬 경로의 digest 고정, 한 프로세스의 10분 결과 캐시와 100개 요청 ID 제한, 기다림 취소와 모델 종료의 차이, 서버 재시작 뒤 중복 보장 부재도 유지되는지 확인하라. 공개 Vercel의 로컬 AI 실행은 비활성이다. 검토팩 교환을 외부 AI API·새 비용·서버 인증/과금 ledger의 선행 조건으로 바꾸지 말라.
5. **검증과 화면 설명의 일치:** 실제 테스트가 주장하는 범위를 확인하라. 모바일 Chromium의 접근성 검사 통과를 모든 브라우저·모든 상태의 보장으로 확대하지 말라. 특정 테스트의 POST/PUT/PATCH 검사도 모든 전송 경로를 포괄하지 않는다.

## 재현과 검사

M1에는 API 키나 Supabase 로그인이 필요 없다. Node 22 또는 24를 사용한다. 새 저장소 루트에서 실행한다.

```sh
git status --short
npm ci
npm run check
npm run build
npx playwright install chromium
CI=1 npm run test:e2e
```

브라우저 테스트는 production 서버를 자동 실행하며 포트 3010이 필요하다. 기존 사용자가 실행한 서버가 점유하면 임의 종료하지 말고 현재 프로세스를 확인한다. 일반 수동 검토는 `npm run dev` 후 http://localhost:3010 에서 한다. 실제 로컬 AI 검토는 [LOCAL_AI.md](LOCAL_AI.md)의 환경에서 `npm run dev:local` 후 http://127.0.0.1:3010 에서 한다. 기존 서비스의 3006 포트와 혼동하지 않는다.

재현 예: 새 MD 파일 가져오기 → 원문 줄 선택 → 맥락 작성 → 내용 확인 → 결정 질문 저장 → 검토본 확정 → Markdown 다운로드 → 새로고침 → 같은 경로의 내용 수정 파일 가져오기 → 이전 근거 재검토 확인.

#4 검토 예: 원문 범위·질문 저장 → 검토팩 준비 → 전체 내용 확인·복사 → 새로고침 후 같은 요청 복원 → 그 요청 ID가 들어 있는 JSON 답변 붙여넣기 → 미리보기 → 미확인 초안 저장 → 근거 열기 → 편집·확인 → 확정·Markdown. 계약 검사를 위해 만든 답변이나 테스트 더블을 실제 외부 AI 실행 결과로 보고하지 않는다. 외부 실행 여부와 모델 이름은 앱이 검증하지 않는다.

실패 시나리오는 잘못된 요청 ID·범위 밖 줄·추가 속성·초과 입력·빈 배열, 답변 검증 중 입력 수정, 원문 교체·제외·질문 변경, 같은 응답 재반영, 저장 실패, 두 탭의 pack 교체·삭제를 포함한다. 특히 pack만 바뀐 충돌에서 프로젝트를 먼저 다시 불러와도 검토팩 갱신 안내가 남는지 확인한다. 붙여넣은 답변은 저장 전 새로고침하면 사라지고, 다른 pack을 명시적으로 열 때도 사라질 수 있으므로 화면 안내와 실제 동작이 일치해야 한다. 클립보드 권한 실패에는 전체 선택·파일 다운로드로 이어지는 대안이 있어야 한다.

최초 M1 커밋의 기록은 단위 테스트 22개·production Chromium E2E 4개, 타입·린트·build 및 [GitHub CI 성공](https://github.com/Jostar2/beforeMeet-app/actions/runs/34296128699)이다. 검토 후 입력·복구 수정에서는 로컬 `npm run check`의 단위 테스트 32개, build, production Chromium E2E 8개를 통과했다. [최신 수정 검증 기록](reviews/2026-09-09-review-fixes.md)은 최초 배포와 이후 로컬 실행을 구분한다. 재검토에서 새로 실행한 검사와 이전 기록을 구분해 보고하라.

## 기대하는 검토 결과

- 먼저 실제 결함을 심각도 순으로 제시한다. 각 항목은 **파일:행 → 재현/근거 → 영향 → 최소 수정 방향**을 포함한다.
- 현재 결함, 문서 과장, 아직 구현하지 않은 다음 단계, 제품 선택의 장단점을 구분한다.
- M1 완료 판단을 유지할지 수정할지, 그 근거와 확인하지 못한 범위를 적는다.
- M2 로컬 통합과 현재 #4 검토팩 교환의 범위, 브라우저 추론·여러 자료 비교·Supabase 도입 시점을 구분해 검토한다. 기기 간 동기화·공유·GitHub 연결·미지원 문서 형식은 현재 구현 완료로 평가하지 않는다. 계정 연결이나 데이터 이전을 검토 단계에서 실행하지 않는다.
- 이미 통과한 테스트 수를 근거로 새로운 검토를 생략하지 않는다. 반대로 미구현이라고 명시한 기능을 현재 기능의 버그로 분류하지 않는다.

출력 파일이 필요하면 `docs/reviews/YYYY-MM-DD-claude-review.md`에 새로 작성한다. 기존 완료 기록을 덮어쓰지 않는다. 자동 수정·커밋·배포보다 검토 결과를 먼저 사용자에게 제시한다.

## 다음 작업의 연결

- [M1 완료 이슈 #1](https://github.com/Jostar2/beforeMeet-app/issues/1)
- [공개 앱의 검토팩 복사·답변 가져오기 #4](https://github.com/Jostar2/beforeMeet-app/issues/4)
- [M2 실제 AI 초안 #2](https://github.com/Jostar2/beforeMeet-app/issues/2)
- [M3 계정별 저장과 공유 #3](https://github.com/Jostar2/beforeMeet-app/issues/3)

검토 원문은 당시 상태의 기록으로 보존한다. 현재 코드 수정과 검증 상태는 [STATUS.md](STATUS.md), 계정·서버 연결 상태는 [INFRASTRUCTURE.md](INFRASTRUCTURE.md)를 기준으로 확인한다.
