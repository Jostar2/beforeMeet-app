# 현재 개발 상태

2026-09-09 · M1에 이어 M2 로컬 AI 초안 생성·검토 경로를 구현했다. 공개 Vercel AI는 비활성이다. 아래 과거 기록은 당시 상태이며, 최신 범위는 [로컬 AI 안내](LOCAL_AI.md)와 이 문서 마지막 항목을 기준으로 확인한다.

## 구현
실제 MD/TXT·폴더·대화 붙여넣기, 읽기 상태와 범위, SHA-256 원문 버전, 실제 줄 인용, 사람의 메모·확인·제외, 변경 후 재검토, 결정 질문과 현재 검토본 확정, Markdown 내보내기, IndexedDB 저장/복원과 다른 탭 충돌 방지.

## 최초 M1 배포 검증 — `37e195a`
- `npm run check`: ESLint·Next 타입 생성·TypeScript·단위 테스트 22개 통과.
- `npm run build`: Next 16.3.4 production build 통과.
- `npm run test:e2e`: production 서버 Chromium 4개 통과. 실제 파일→근거→확정→다운로드→새로고침→변경 원문, 폴더/제외/중복, 동시 탭 충돌, 모바일 입력/삭제 포함.
- 모바일 390×844 빈 상태·자료 상태의 Axe WCAG A/AA 검사 위반 없음, 수평 넘침 없음.
- 설치된 전체 의존성 audit 0, production 의존성 audit 0.
- 코드 커밋 `37e195ad1751d98bdb89b8c4234d74f518da0694`의 [GitHub CI #34296128699](https://github.com/Jostar2/beforeMeet-app/actions/runs/34296128699): 설치·린트·타입·단위 테스트·production build·브라우저 테스트 전체 성공.
- [공개 배포 주소](https://beforemeet-app.vercel.app) HTTP 200 및 에고 브라우저에서 실제 MD 파일 가져오기 → 2–4줄 근거 선택 → 메모 작성·확인 → 결정 질문 저장 → 검토본 확정까지 확인.
- UI를 에고 브라우저에서 실제 파일로 확인함. 아래 이미지는 QA를 위해 직접 작성한 MD 파일을 가져온 결과이며 기본 탑재 샘플이 아니다.

![실제 자료와 줄 근거 검토](screenshots/source-review.png)

![공개 배포에서 확정한 검토본](screenshots/approved-brief.png)

## 인프라
GitHub `Jostar2/beforeMeet-app`, private, branch main. Vercel `whtjrgh2-4591s-projects/beforemeet-app`, Next.js·Node24. GitHub Vercel 앱은 이 새 저장소 하나에만 연결했다. 기존 `Jostar2/BeforeMeet`과 `beforemeet-ai` 배포는 보존했다.

- 공개 주소: https://beforemeet-app.vercel.app
- Vercel 프로젝트: https://vercel.com/whtjrgh2-4591s-projects/beforemeet-app
- 검증한 production 배포: `dpl_EPH8TPYqNM4gFHfHafjuYyvazM9L`, READY. GitHub main push에 의해 자동 생성됨.
- 위 GitHub 검사·공개 배포 검증은 코드 커밋 `37e195a`를 기준으로 한다. 이후 검토와 코드 수정의 검증은 아래 날짜별 기록에서 구분한다.

## 현재 한계
한 브라우저의 단일 작업 공간이다. 저장된 자료와 검토 기록은 IndexedDB에 있으며 기기 간 동기화하지 않는다. 로컬 AI를 명시적으로 실행할 때만 선택 원문과 질문을 같은 Mac의 서버/모델로 전달한다. 새 검토본 확정은 마지막 확정본을 교체하며 전체 이력 탐색은 아직 없다. Markdown은 현재 유효한 확정본만 내보낸다. 공개 AI·GitHub 수집·계정·팀 공유·MD/TXT 외 문서 처리는 다음 단계다.

## 다음 작업
로컬 통합의 실제 결과를 검토한 뒤, 공개 앱에서 API 없이 사용할 검토팩 복사/답변 가져오기를 별도 단위로 진행한다. [현재 대안](decisions/2026-09-09-no-cost-ai.md)을 참조한다. Supabase 인증이나 외부 provider 키는 이 단계의 선행 조건이 아니다.

## 2026-09-09 · Claude 검토 준비
- 현재 요청에 따라 [검토 안내](REVIEW_GUIDE.md)와 [Supabase 연결 현황](INFRASTRUCTURE.md)을 추가했다. 새 앱의 Supabase·AI·계정·클라우드 자료 저장은 미연동/미구현이다.
- 다음 M2의 공개 AI 호출 전에 최소 인증·요청 제한이 필요함을 명시하고, 전체 자료 저장·공유는 M3로 구분했다. 이 문서 보완은 해당 기능의 구현이나 Supabase 선정 완료가 아니다.
- 상위 작업실 PROJECT.md의 오래된 개발 경로를 바로잡고, 기존 안내는 작업실의 맥락 이력에 보관했다. 상위 작업실 정리는 이 Git 저장소 밖의 로컬 문서다.
- 이번 변경은 문서와 Claude 진입 안내뿐이다. 앱 소스·테스트·의존성은 변경하지 않았으며 위 구현 커밋의 검증 기록을 유지한다. 현재 요청의 다음 행동은 Claude 독립 검토다.

## 2026-09-09 · Claude 독립 검토 완료
- 실제 Claude Code 2.1.266 / Claude Opus 5가 `ba28607` 추적 파일 복사본을 읽기 전용으로 검토했다. [보고서 원문·실행 근거·추가 확인](reviews/README.md)을 보관했다. Claude는 테스트·브라우저·실서비스 확인을 실행하지 않았다.
- Codex가 별도 최소 재현으로 질문 양끝 공백의 확정 차단, 형식 불일치 기록의 반복 복원 실패, 빈 줄 선택에서 UI/core 검증 불일치를 확인했다. UI 전체의 브라우저 재현은 이 추가 확인에서 수행하지 않았다.
- 지적에는 현재 결함·문서화된 제한·추후 위험이 섞여 있어 원문과 추가 판단을 구분했다. 이 기록은 앱 수정이 아니다. 다음에는 확인된 입력 문제와 원본 보존 복구 경로를 다듬고 M2로 진행한다.

## 2026-09-09 · 검토에 따른 M1 입력·복구 수정
- 질문 저장이 성공했을 때만 입력란을 정규화된 저장 값과 맞춘다. 변경 없는 질문은 그대로 유지했다고 안내하며, 저장 실패나 다른 작업의 저장으로 작성 중인 질문을 지우지 않는다.
- 공백만 있는 원문 구간은 제출 전에 안내하고 맥락 작성 버튼을 비활성화한다. 입력·복원·저장·다운로드 오류를 구분해 입력 오류를 저장 실패로 표시하지 않는다.
- 읽을 수 없는 저장 기록은 원본 JSON 다운로드 → 사용자의 보관·삭제 확인 → 새 작업 시작으로 이어진다. 삭제 직전 같은 트랜잭션에서 현재 기록이 내보내기 대상으로 읽었던 손상 기록과 일치하는지 확인하며, 다른 탭의 변경을 덮어쓰는 강제 초기화는 없다.
- 순환 참조·BigInt·undefined·Map·Blob 등 JSON으로 손실 없이 표현할 수 없는 원본은 보존하고 초기화하지 않는다. 내려받은 복구 JSON을 앱으로 다시 가져오는 기능은 아직 없다.
- 검토 상태 계산은 프로젝트가 바뀔 때 재사용하며, core의 근거 검증은 유지했다. 체감 성능 향상을 측정한 결과는 아니다.
- 이번 수정의 로컬 `npm run check` 통과: 린트·타입·단위 테스트 **32개**. `npm run build` 통과. `CI=1 npm run test:e2e` production Chromium **8개 통과**(12.4초). 질문 정규화·입력 오류·복구 다운로드/확인·복구 중 다른 탭의 교체를 회귀 검증했다.
- 최초 E2E 실행에서 값이 있는 「맥락 내용」 입력란의 getByLabel selector가 실패했다. 접근성 기록으로 값 보존을 확인하고 getByRole textbox로 변경한 뒤 앱 코드를 바꾸지 않고 8개 전체를 재실행해 통과했다.
- 이 항목은 로컬 검증 기록이다. 이 수정의 새 GitHub CI·공개 배포 확인은 아직 이 기록에 포함하지 않는다. [수정 범위와 검증 상세](reviews/2026-09-09-review-fixes.md).

## 2026-09-09 · 수정 배포와 추가 비용 금지 전환
- 수정 코드 `5d58eeb8069e5045dc603fe099f6fc830f9da56a`의 [GitHub CI #34301548228](https://github.com/Jostar2/beforeMeet-app/actions/runs/34301548228)는 최종 success다. 이전 턴의 실행 중 안내를 갱신한다.
- 같은 코드의 Vercel production `dpl_GaDatA9u94nVF9ZHE6dSpAjibRGq`가 Ready이며 공개 주소에 연결됐다. 새 배포 페이지도 에고에서 열었다. 로컬 에고에서는 앞뒤 공백이 있는 질문이 저장 후 정규화되고 성공 문구가 표시됨을 확인했다.
- Supabase 새 Free 프로젝트는 생성 완료했지만 앱 런타임과 API 키는 미연동이다. [정확한 연결 상태](INFRASTRUCTURE.md)를 참조한다.
- 이후 사용자가 API 연결을 거부하고 추가 비용 금지를 명시했다. 이전 OpenAI 로그인 대기와 서버 AI 선행 계획을 중단하고, 이미 설치된 로컬 모델의 실제 추론을 시험한다.
- 이 변경으로 앱 기능이 자동 생성까지 구현된 것은 아니다. 아래 로컬 실험 결과와 웹 앱의 구현 상태를 구분한다.

## 2026-09-09 · 유료 API 없는 로컬 추론 시험
- 기존 Qwen 3.5 9B 모델로 직접 작성한 한국어 6줄에서 fact/interpretation/question을 생성했다. 외부 모델 요청·추가 다운로드·계정 연결 없이 고정 loopback 통신만 사용했다.
- 직접 인용 작성 방식은 약 36초에 생성됐지만 정확 인용 0/3으로 실패했다. 줄 ID 선택 후 코드가 원문 인용을 구성하는 별도 계약은 약 43초, 3/3 인용 일치로 구조 검사를 통과했다. 두 호출 모두 모델 로드 시간을 포함한다.
- 두 번째 결과도 해석이 사실의 재서술에 가깝고 질문의 초점이 일부 바뀌었다. 이 시험을 제품 수준의 맥락 정렬 품질 통과로 평가하지 않는다.
- [실험 원문·실측·한계](experiments/2026-09-09-local-ai.md)와 [재현 스크립트](../scripts/local-ai-smoke.mjs)를 보존했다. 스크립트 구문·린트 검사를 수행했다. 앱 화면·모델·저장 형식·런타임 기능은 이번 실험에서 변경하지 않았다.
- GitHub M2 이슈 #2도 외부 API 연결·추가 비용 없는 조건으로 갱신했다. 실제 앱에서 생성 결과를 저장·검토하는 M2 통합은 아직 남아 있다.

## 2026-09-09 · M2 로컬 AI 앱 통합
- 실제 로컬 모델 요청, 선택 구간·원문 버전·저장된 질문 고정, 구조화 초안 미리보기, 명시적인 pending 저장, 편집·사람 확인·검토본 확정과 출처 내보내기를 구현했다.
- 모델은 줄 번호만 선택하며 앱이 원문 인용을 조립한다. 요청/결과 검증, 늦은 응답·자료 변경 차단, 같은 요청의 생성/반영 중복 방지, 저장 실패 후 미리보기 보존을 추가했다.
- `dev:local`/`start:local`이 loopback으로만 실행한다. 모델 주소/digest 고정, 외부 Origin 거부, Vercel 비활성, 입력·출력·시간·동시 요청 한도를 적용했다. 외부 AI API·키·유료 자원·추가 모델 다운로드는 없다.
- 단위 테스트 **47개**, production build, Chromium E2E **13개**(11.5초)가 통과했다. AI E2E는 명시적 테스트 응답으로 화면 상태와 실패를 검증하며 실제 모델 생성과 구분한다.
- 에고 브라우저의 실제 로컬 생성은 **17.29초**, 초안 3개, 조립 인용 **3/3 일치**였다. pending 저장 → 해석 편집 → 근거 열기 → 세 항목 확인 → 확정·Markdown 실제 다운로드 → 새로고침 복원 → 변경 원문에서 stale 3개/내보내기 차단까지 확인했다. 한 번의 짧은 입력 검증이며 제품 전반의 의미 정확성을 보장하지 않는다.
- 에고 캡처 timeout 때문에 같은 실제 저장 기록을 별도 Chromium에 복원해 스크린샷을 촬영·시각 검토했다. [원문·실제 응답·검토본·시각 검증 기록](experiments/local-app-qa/README.md).
- 로컬 검사 완료 상태다. 이 변경의 원격 CI와 Vercel 결과는 다음 배포 확인 항목에 기록한다.

## 2026-09-09 · M2 원격 검사와 공개 배포 확인
- 구현 커밋 `e10af97ce6ea7fcf2af02c467ee0bf4f2e15d147`의 [GitHub CI #34305329400](https://github.com/Jostar2/beforeMeet-app/actions/runs/34305329400)가 최종 **success**다. 설치·린트·타입·단위·build·브라우저 검사 모두 성공했다.
- 같은 커밋의 Vercel production `91JYb5Urjk16u696F4PtmYbSuGDA`가 완료됐다. GitHub production deployment `6341566702`도 success다. [공개 주소](https://beforemeet-app.vercel.app)에서 `/api/local-ai` GET/POST가 **404 DISABLED**를 반환하며, 화면 진입 시 자동 로컬 AI 요청이 0건임을 에고에서 확인했다.
- [M2 #2](https://github.com/Jostar2/beforeMeet-app/issues/2)는 첫 로컬 앱 통합 단위로 완료 처리한다. 공개 앱의 사용자 매개 [검토팩 복사·답변 가져오기 #4](https://github.com/Jostar2/beforeMeet-app/issues/4)는 후속 미구현 작업이다.
- 실제 QA의 기록을 모두 파일로 보관한 뒤, 별도로 생성했던 127.0.0.1 검증용 작업만 ID와 revision을 대조해 앱의 삭제 기능으로 정리했다. 기존 localhost 작업·사용자 자료·기존 서비스는 보존했다. 로컬 실행 서버는 127.0.0.1:3010에서 사용 가능하다.
