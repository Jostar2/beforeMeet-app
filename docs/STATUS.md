# 현재 개발 상태

2026-09-09 · M1 실제 자료와 검토 기록 구현·자동 검사·배포 검증 완료.

## 구현
실제 MD/TXT·폴더·대화 붙여넣기, 읽기 상태와 범위, SHA-256 원문 버전, 실제 줄 인용, 사람의 메모·확인·제외, 변경 후 재검토, 결정 질문과 현재 검토본 확정, Markdown 내보내기, IndexedDB 저장/복원과 다른 탭 충돌 방지.

## 검증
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
- GitHub 검사·공개 배포 검증은 위 코드 커밋을 기준으로 하며, 이후 완료 기록과 스크린샷만 문서 커밋으로 추가한다.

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
