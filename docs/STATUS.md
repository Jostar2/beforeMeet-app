# 현재 개발 상태

2026-09-09 · M1, M2 로컬 AI에 이어 공개 앱의 검토팩 복사·AI 답변 가져오기(#4)를 구현했다. 공개 Vercel에서 로컬 모델을 실행하지는 않는다. 아래 과거 기록은 당시 상태이며, 최신 범위는 [검토팩 안내](REVIEW_PACK.md)와 이 문서 마지막 항목을 기준으로 확인한다.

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
한 브라우저의 단일 작업 공간이다. 저장된 자료와 검토 기록은 IndexedDB에 있으며 기기 간 동기화하지 않는다. 로컬 AI를 명시적으로 실행할 때만 선택 원문과 질문을 같은 Mac의 서버/모델로 전달한다. 새 검토본 확정은 마지막 확정본을 교체하며 전체 이력 탐색은 아직 없다. Markdown은 현재 유효한 확정본만 내보낸다. 검토팩을 통한 답변 가져오기를 제공한다. 서버의 공개 AI 실행·GitHub 수집·계정·팀 공유·MD/TXT 외 문서 처리는 구현하지 않았다.

## 다음 작업
이번 검토팩 교환 다음에는 여러 자료를 함께 검토하는 입력 범위와 사용성을 평가한다. 계정·기기 간 복원은 별도 #3이며 기존 무료 조건에서 검증하기 전 도입하지 않는다. [현재 대안](decisions/2026-09-09-no-cost-ai.md)을 참조한다. Supabase 인증이나 외부 provider 키는 이 단계의 선행 조건이 아니다.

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


## 2026-09-09 · #4 검토팩 복사와 AI 답변 가져오기
- 공개/일반 실행에서 원문 범위·저장 질문을 팩으로 준비하고 전체 텍스트 확인·복사·TXT 다운로드를 제공한다. 사용자가 다른 AI에 직접 옮기며 앱의 AI API 호출은 없다.
- 답변의 요청 ID·엄격한 JSON 계약·실제 줄을 검증하고, 미리보기와 별도 pending 저장을 분리했다. 원문/질문 변경·중복 답변·다른 탭 저장 충돌에서 기존 자료와 사람의 확인을 보존한다.
- pack은 프로젝트와 별도 키로 저장해 준비/삭제가 기존 확정을 무효화하지 않는다. 자료와 팩의 일치 검사를 같은 저장 트랜잭션에서 수행한다. 손상 팩은 정상 프로젝트를 유지하며 별도 원본 다운로드와 명시적 정리로 복구한다.
- 외부 실행 출처는 미확인으로 표시하며 모델명은 사용자 입력이다. 앱의 가져온 시각과 외부 모델 실행 기록을 혼동하지 않는다. 직접 작성·관측된 로컬 AI·가져온 답변의 혼합 기록도 확정/내보내기에 유지한다.
- 단위 68개·린트·타입·build, 전체 Chromium E2E 22개 통과. 실제 모델에서 범위 밖 줄을 반환해 반영을 거절한 실패를 기록하고, 프롬프트 안내 보강 후 check/build와 관련 E2E 9개를 다시 통과했다.
- 실제 에고 클립보드 교환은 기존 Qwen을 QA 실행자가 별도 호출했다. 두 번째 실행 31.32초, 초안 3개, 인용 3/3 일치. 질문을 편집한 뒤 개별 확인·확정·Markdown 다운로드·복원을 검증했다. [실제 결과·실패·한계·스크린샷](experiments/review-pack-qa/README.md).
- [Claude 재검토 안내](REVIEW_GUIDE.md), 제품·아키텍처·로드맵·인프라 문서를 갱신했다. 이 항목은 로컬 완료 기록이며 원격 CI/배포는 아래 후속 기록에서 확인한다.


## 2026-09-09 · #4 원격 검사와 공개 배포 확인
- 구현 커밋 `fdd102ade30af6d482929d13f42a5880278d1cac`의 [GitHub CI #34308367480](https://github.com/Jostar2/beforeMeet-app/actions/runs/34308367480)가 최종 **success**다. 설치·린트·타입·단위 68개·build·Chromium E2E 22개를 통과했다.
- Vercel production `HKAWB3b4Kb1vUqwSzyYt5j4NT18S`와 GitHub deployment `6342074151`이 **success**이며 [공개 앱](https://beforemeet-app.vercel.app)에 연결됐다.
- 에고의 공개 페이지에서 새 검토팩 진입점과 기존 작업 복원을 확인했다. 자동 로컬 AI 요청 0건, `/api/local-ai` GET/POST는 404 DISABLED다. 기존 공개 브라우저 자료는 변경하지 않았다.
- 별도 임시 Chromium context에 직접 작성한 QA의 준비 기록을 복원하고 실제 모델의 답변 문자열을 변경 없이 가져왔다. 공개 앱에서 검증 → pending 3개 저장 → 새로고침 후 3개 복원을 통과했으며 이 교환 중 POST/PUT/PATCH 요청은 0건이었다. 저장소 복원은 QA 세팅이며 제품의 JSON 가져오기 기능이 아니다. [공개 검증 결과](experiments/review-pack-qa/public-verification.json).
- #4를 완료 처리한다. Claude가 검토할 변경 범위는 `fa70a33..fdd102a`다. 새 비용이나 API 연결 없이 다음 개발을 이어갈 수 있다. Supabase 앱 연결·계정·공유는 여전히 미구현이며 #3과 구분한다.
- 실제 테스트용 작업은 승인 기록을 파일로 보관한 뒤 ID/revision과 내용 전체가 동일한지 대조하여 로컬 앱의 삭제 기능으로만 정리했다. 현재 사용자의 공개 작업과 기존 서비스는 보존했다.

## 2026-09-09 · M2.2 여러 자료를 한 결정 질문으로 비교

- 기준 `b113d0e`, 작업 브랜치 `feat/multi-source-comparison`. 별도 브랜치에서 구현하고 PR 검토로 전달한다. 아래는 로컬 완료 기록이며 GitHub CI/preview는 후속 원격 기록과 구분한다.
- **비교** 화면에서 읽힌 자료 2–4개를 저장한 같은 질문에 연결한다. 공통점·이견·미결정 사항을 직접 남기거나 전체 선택 원문을 담은 비교팩으로 답변을 가져온다. 자료당 80행, 전체 160행·8,000바이트를 제한하며 모든 분류에 서로 다른 두 자료 이상 근거를 요구한다.
- 비교 당시 질문·전체 비교 기준(`basis`)·실제 인용(`evidence`)을 보관한다. 인용에 쓰지 않은 기준 자료가 바뀌어도 다시 검토하며, 질문/포함 상태를 되돌려도 이전 확인이 자동으로 살아나지 않는다. 문장 작성·AI 초안·사람 확인·확정을 분리한다.
- 첫 비교 저장에만 프로젝트 v2로 전환한다. 기존 v1 기록과 확정 스냅샷을 보존한다. 비교만으로도 확정/Markdown이 가능하고, 메모와 함께 있으면 활성 항목 모두를 확인하거나 제외해야 한다. v1 단일 팩과 v2 비교팩은 같은 key와 프로젝트/팩 CAS·손상 복구를 사용한다.
- 독립 코드 검토에서 배열 형태의 비교 종류가 미리보기를 통과하는 문제를 재현해 문자열 검사를 보강했다. 미저장 비교 작성·편집 동안 이전 저장 문장을 확정하지 않도록 차단했고, 끝나지 않는 클립보드 호출에는 5초 후 전체 선택·다운로드 대안으로 복귀한다.
- 최종 로컬 검사: `npm run check`의 **단위 93개·린트·타입**, `npm run build` 통과. 새 comparison E2E **6/6**(25.6초), 기존 workspace/local-ai/exchange **22/22**(24.5초)로 현재 빌드의 총 **28개** 통과. 동일 production 서버를 두 테스트 실행에서 재사용했다. 비교/팩 320px axe·가로 넘침, 원문 이동/필터/저장 실패의 입력 보존, 두 탭 팩 교체 충돌, 미저장 편집 확정 차단도 포함한다.
- 실제 Ego에서 예시 파일 세 개를 가져오고 팩 TXT를 다운로드했다. 기존 Qwen에 정확한 텍스트를 앱 밖에서 전달한 결과 **47.24초·초안 5개·인용 11/11 일치**였다. 의미 검토에서는 합의 단정·잘못 선택한 근거 때문에 **2개 제외**, 나머지 **3개 편집 후 각각 확인**했다. 확정/실제 Markdown 다운로드/새로고침 전체 기록 일치를 검증했다. [원본 답변·실패와 한계·검토 기록·스크린샷](experiments/comparison-qa/README.md).
- 외부 AI API·새 유료 자원·모델 다운로드는 추가하지 않았다. GitHub 자료 연결, PDF 등 새 형식, Supabase 앱 연동, 계정·공유·당사자 합의 확인은 이번 범위에 포함되지 않는다.
- [자료 비교 사용법](COMPARISON.md), 제품·아키텍처·로드맵·[독립 검토 안내](REVIEW_GUIDE.md)를 현재 구현에 맞춰 갱신했다.

## 2026-09-09 · M2.2 PR과 원격 검증

- 구현 커밋 `d7bfa7e8be7cf8a8e627b8b0eea5f294e0b6ef9a`를 `Jostar2/beforeMeet-app`의 `feat/multi-source-comparison` 브랜치에 push하고 [PR #5](https://github.com/Jostar2/beforeMeet-app/pull/5)를 생성했다. 원격 쓰기 전에 `gh api user`가 **Jostar2**임을 확인했다. main에 직접 push하거나 PR을 merge하지 않았다.
- 구현 커밋의 [GitHub CI #34317108578](https://github.com/Jostar2/beforeMeet-app/actions/runs/34317108578)가 **success**다. 설치·린트·타입·단위 93개·build·전체 Chromium E2E 28개를 검사했다.
- Vercel preview 배포 `9JmpdRRyEvmraJ8b5z6qNpukDBPu`, GitHub deployment `6343559072`가 **success**다. [브랜치 미리보기](https://beforemeet-app-git-feat-multi-so-b94fbb-whtjrgh2-4591s-projects.vercel.app)에서 Ego로 실제 파일 두 개의 비교 작성·확인·확정·복원을 확인했고, 로컬 AI GET은 404 DISABLED였다. [preview 검증 값](experiments/comparison-qa/preview-verification.json).
- 로컬/preview QA 기록은 확정 파일로 보관하고 정확한 ID·revision·내용 대조 후 앱 기능으로만 삭제했다. 기존 공개 앱의 사용자 자료는 보존했다. 위 CI/배포 ID는 구현 커밋의 기록이며, 후속 문서 커밋의 최신 검사는 PR checks를 기준으로 본다.
- 공개 production main은 `b113d0e`이고 새 자료 비교는 PR review/preview 단계다. 검토 기준은 `git diff b113d0e...feat/multi-source-comparison`이다.

## 2026-09-09 · M2.2 병합·정식 배포와 후속 검토

- 사용자 요청에 따라 [PR #5](https://github.com/Jostar2/beforeMeet-app/pull/5)를 merge했다. 직전 head `0f9610b32ea86d672c1653ab7492f2672aa74c9a`가 최신 검사 성공·MERGEABLE/CLEAN임을 확인하고, 해당 head와 일치할 때만 merge하도록 실행했다. 병합 커밋은 `02a28d5e0bc5e4e7d3583c229477930c46803048`이다.
- 병합된 main의 [GitHub CI #34318604304](https://github.com/Jostar2/beforeMeet-app/actions/runs/34318604304)가 **success**다. PR 최신 검사 [#34317489056](https://github.com/Jostar2/beforeMeet-app/actions/runs/34317489056)도 단위 93개·Chromium E2E 28개를 포함해 성공했다.
- GitHub production deployment `6343823548`이 success이며 [정식 앱](https://beforemeet-app.vercel.app)에 새 비교 기능이 배포됐다. Ego에서 기존 v1 자료·맥락·확정본을 정상 복원하고 비교 화면으로 이동했다. 읽기 전후 전체 프로젝트가 동일함을 확인했고 기존 사용자 기록은 수정·삭제·내용 내보내기하지 않았다. 공개 로컬 AI GET은 404 DISABLED다. [정식 배포 검증](experiments/comparison-qa/production-verification.json).
- 고정 범위 `b113d0e...0f9610b`에 대해 Standards와 Spec 독립 검토를 수행했다. 명시 규칙 위반 0건, 확정된 명세 위반 0건이며 배포 차단 문제를 발견하지 못했다. 검토는 전체 무결점 선언이 아니며 기존 테스트 수를 근거로 코드 대조를 생략하지 않았다.
- 후속 개발 우선순위는 **정상 작업 전체 백업·복원 → 비교 답변 의미 품질 평가 → 변경된 비교 재작성 동선**이다. 외부 AI API·추가 비용·계정 연결을 다음 단위의 선행 조건으로 두지 않는다. [검토 근거와 구체적인 다음 단위](reviews/2026-09-09-comparison-release-review.md).
- 병합 전 상태 문구를 현재 제품·아키텍처·로드맵·사용법에 맞게 정리했다. 기존 QA·PR 전 검증 기록은 당시 이력으로 보존한다. 이슈 #3의 오래된 M2 인증·이미 연결된 Supabase 전제도 계정·공유라는 기존 목적을 유지하면서 현재 사실에 맞게 본문을 갱신했다.
