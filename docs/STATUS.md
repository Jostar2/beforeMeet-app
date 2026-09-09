# 현재 개발 상태

2026-09-09 · M1 최초 배포 검증 완료. Claude 검토 후 입력·복구 수정은 로컬 검사 완료이며, 최초 배포 기록과 구분한다.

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
한 브라우저의 단일 작업 공간이다. 원문과 검토 기록은 서버에 전송되지 않고 IndexedDB에 저장된다. 다른 기기로 동기화하지 않는다. 새 검토본 확정은 마지막 확정본을 교체하며 전체 확정 이력 탐색은 아직 없다. Markdown은 현재 유효한 확정본만 내보낸다. 실제 AI 생성·GitHub 수집·계정·팀 공유·MD/TXT 외 문서 처리는 다음 단계다.

## 다음 작업
[M2 · 원문에 연결되는 실제 AI 초안](https://github.com/Jostar2/beforeMeet-app/issues/2). 서버 키/계정 연결, 입력 범위와 생성 근거 검증, 사용자의 명시적 확인을 한 흐름으로 구현한다. 다른 provider나 가상 결과로 준비되지 않은 연동을 우회하지 않는다.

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
- 최초 E2E 실행에서 복구 후 비어 있는 화면의 heading selector 1개가 맞지 않아 실패했다. selector를 실제 heading에 맞춘 뒤 앱 코드를 바꾸지 않고 8개 전체를 재실행해 통과했다.
- 이 항목은 로컬 검증 기록이다. 이 수정의 새 GitHub CI·공개 배포 확인은 아직 이 기록에 포함하지 않는다. [수정 범위와 검증 상세](reviews/2026-09-09-review-fixes.md).
