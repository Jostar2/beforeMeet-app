# Claude 독립 검토 안내

실행된 검토 결과: [2026-09-09 Claude 원문과 추가 확인 기록](reviews/README.md). 아래는 재검토에도 사용할 수 있는 기준과 방법이다.

기준일: 2026-09-09. 사용자는 실제 개발을 새 저장소에서 시작했고, 첫 구현과 Supabase 도입 순서를 별도 검토받으려 한다. **기존 평가를 지지하는 것이 목표가 아니다. 코드·테스트·문서가 일치하는지 확인하고 다음 구현의 막힘을 찾아 달라.**

## 검토 대상과 기준점

- 작업 디렉토리: 이 파일을 포함한 저장소 루트 `beforeMeet/`.
- 저장소: https://github.com/Jostar2/beforeMeet-app · 소유자 **Jostar2**, private.
- 앱: https://beforemeet-app.vercel.app
- 구현 기준: `37e195ad1751d98bdb89b8c4234d74f518da0694`.
- 그 구현의 상태·스크린샷 기록: `5f4c36a3d995044199aa8196befbbf26bdfb772c`.
- 이후 이번 정리는 문서와 진입 안내만 변경한다. 검토 시작 시 `git status --short`, `git log -5 --oneline`, `git diff 37e195a..HEAD -- src tests e2e package.json package-lock.json`으로 현재 차이를 직접 확인한다.

상위 작업실의 `repo/`와 `beforemeet-release-20260909/`는 기존 프로젝트다. 기존 브랜드·지원서·배포는 보존한다. 과거 HANDOFF나 CLAUDE 문서가 새 개발 위치를 덮어쓰지 않는다.

## 먼저 읽을 문서

1. [AGENTS.md](../AGENTS.md) — 작업 경계와 코드 변경 규칙.
2. [PRODUCT.md](PRODUCT.md) — 제품 문제, M1 범위, 완료 기준.
3. [STATUS.md](STATUS.md) — 실제 구현·검증 결과·제약.
4. [ARCHITECTURE.md](ARCHITECTURE.md) — 모듈 책임과 근거·버전 불변 조건.
5. [INFRASTRUCTURE.md](INFRASTRUCTURE.md) — Supabase 미연동 근거, M2 최소 인증과 M3 저장·공유의 구분.
6. [ROADMAP.md](ROADMAP.md)와 [ADR 0002](decisions/0002-local-first-milestone.md) — 순서와 현재 선택의 대가.

브랜드를 검토해야 할 때만 [BRAND.md](BRAND.md)를 읽는다. 이번 검토에서 심볼이나 워드마크를 다시 설계할 필요는 없다. 전체 대화 이력·지원서 원문·환경변수 값은 검토에 필요하지 않다.

## 구현을 읽는 순서

| 경로 | 검토할 책임 |
| --- | --- |
| [model.ts](../src/core/model.ts) | 자료 버전, 근거, 메모, 확정 스냅샷의 관계 |
| [import.ts](../src/core/import.ts) | 실제 바이트 읽기, 경로 제외, 크기 제한, 해시·정규화·중복 |
| [review.ts](../src/core/review.ts) | 근거 검증, 사람의 확인, 변경 후 무효화, 확정·내보내기 |
| [storage.ts](../src/core/storage.ts) | IndexedDB 복원·저장 오류, 같은 트랜잭션의 ID/revision 비교 |
| [Workspace.tsx](../src/components/Workspace.tsx) | 비동기 저장 결과와 UI 상태, 실제 사용자 흐름·실패 복구 |
| [core.test.ts](../tests/core.test.ts), [storage.test.ts](../tests/storage.test.ts) | 공개 인터페이스로 확인하는 도메인·저장 동작 |
| [workspace.spec.ts](../e2e/workspace.spec.ts) | 실제 입력·파일 변경·여러 탭·모바일 시나리오 |

## 우선 검토할 다섯 가지

1. **제품의 핵심 가치:** 현재 M1은 사람이 메모를 쓰는 실제 기반 기능이다. AI의 맥락 추출·관점 정렬은 아직 없다. 첫 실제 AI 기능을 어떤 최소 흐름으로 검증해야 하는지 제안하라. M1 완료를 전체 제품 완성으로 평가하지 말라.
2. **자료와 근거의 정확성:** 변경·재가져오기·사용자 제외·실패 버전에서도 원문 인용과 확인 상태가 일관적인가? raw bytes SHA-256과 줄바꿈을 정규화한 text를 구분하라. M2 서버가 클라이언트의 해시·ID·본문을 그대로 신뢰하면 안 된다.
3. **저장과 복구:** 충돌/삭제/할당량 초과/손상 데이터의 복구 UX, 누적 버전의 저장 비용, 단일 프로젝트와 마지막 확정본만 남는 제약을 검토하라. 객체 형태 검증이 의미상 근거 일치를 보증한다고 가정하지 말라. 가져오기당 최대 200개, 파일당 1 MiB, 배치 읽기 예산 5 MiB이며 전체 프로젝트의 누적 상한은 아니다.
4. **AI와 서버 경계:** 현재 모델에는 생성 주체·모델·generation ID가 없고 내보내기는 사람이 만든 기록으로 설명한다. M2에서 출처 기록과 문구를 함께 바꾸고 서버 인증·요청 제한을 선행해야 한다. Supabase 전체 저장을 앞당길지, 최소 Auth부터 도입할지 근거를 제시하라.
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

브라우저 테스트는 production 서버를 자동 실행하며 포트 3010이 필요하다. 기존 사용자가 실행한 서버가 점유하면 임의 종료하지 말고 현재 프로세스를 확인한다. 수동 검토는 `npm run dev` 후 http://localhost:3010 에서 한다. 기존 서비스의 3006 포트와 혼동하지 않는다.

재현 예: 새 MD 파일 가져오기 → 원문 줄 선택 → 맥락 작성 → 내용 확인 → 결정 질문 저장 → 검토본 확정 → Markdown 다운로드 → 새로고침 → 같은 경로의 내용 수정 파일 가져오기 → 이전 근거 재검토 확인.

기록된 검증은 단위 테스트 22개·production Chromium E2E 4개, 타입·린트·build 및 [GitHub CI 성공](https://github.com/Jostar2/beforeMeet-app/actions/runs/34296128699)이다. 이는 구현 커밋의 실행 기록이다. 이번 문서 정리만으로 동일 검사를 다시 실행했다고 주장하지 않는다. 리뷰에서 새로 실행한 검사와 기존 기록을 구분해 보고하라.

## 기대하는 검토 결과

- 먼저 실제 결함을 심각도 순으로 제시한다. 각 항목은 **파일:행 → 재현/근거 → 영향 → 최소 수정 방향**을 포함한다.
- 현재 결함, 문서 과장, 아직 구현하지 않은 다음 단계, 제품 선택의 장단점을 구분한다.
- M1 완료 판단을 유지할지 수정할지, 그 근거와 확인하지 못한 범위를 적는다.
- Supabase 도입 시점과 M2의 첫 구현 단위를 제안한다. 계정 연결이나 데이터 이전을 검토 단계에서 실행하지 않는다.
- 이미 통과한 테스트 수를 근거로 새로운 검토를 생략하지 않는다. 반대로 미구현이라고 명시한 기능을 현재 기능의 버그로 분류하지 않는다.

출력 파일이 필요하면 `docs/reviews/YYYY-MM-DD-claude-review.md`에 새로 작성한다. 기존 완료 기록을 덮어쓰지 않는다. 자동 수정·커밋·배포보다 검토 결과를 먼저 사용자에게 제시한다.

## 다음 작업의 연결

- [M1 완료 이슈 #1](https://github.com/Jostar2/beforeMeet-app/issues/1)
- [M2 실제 AI 초안 #2](https://github.com/Jostar2/beforeMeet-app/issues/2)
- [M3 계정별 저장과 공유 #3](https://github.com/Jostar2/beforeMeet-app/issues/3)

사용자의 최신 요청은 Supabase의 현재 상태를 이해하고 Claude 검토를 준비하는 것이다. 이번 작업에서 Supabase 프로젝트나 모델 계정은 새로 연결하지 않았다.
